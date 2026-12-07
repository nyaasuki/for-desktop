//! 在 Windows 桌面上运行 cargo test --lib desktop_probe -- --ignored --nocapture。
//! 探针使用同一套 WGC 和 D3D11 读回代码，计时不含 WebView2。

use super::{
    gpu::{Graphics, Size},
    share_sources,
    sources::{self, Target},
    thumbnail,
    wgc::{Capture, Next, Rate},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    error::Error,
    process::{Child, Command},
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{FILETIME, HWND},
        Graphics::Gdi::{RedrawWindow, RDW_ERASE, RDW_INVALIDATE, RDW_UPDATENOW},
        System::Threading::{GetCurrentProcess, GetProcessTimes},
        UI::WindowsAndMessaging::*,
    },
};

const CHILD: &str = "STOAT_SCREENCAP_PROBE_CHILD";
type ProbeResult<T = ()> = Result<T, Box<dyn Error>>;

struct TargetProcess(Child);

impl Drop for TargetProcess {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn animate() -> ProbeResult {
    // SAFETY: STATIC 是系统注册的窗口类，窗口创建后在同一线程处理消息。
    let hwnd = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            w!("Stoat 捕获探针"),
            WS_OVERLAPPEDWINDOW | WS_VISIBLE,
            0,
            0,
            1200,
            760,
            None,
            None,
            None,
            None,
        )?
    };
    let mut msg = MSG::default();
    let until = Instant::now() + Duration::from_secs(45);
    for i in 0.. {
        let caption: Vec<u16> = format!("Stoat 捕获探针 #{i}").encode_utf16().chain(Some(0)).collect();
        // SAFETY: hwnd 归此线程，caption 在调用期间有效，msg 是可写的消息结构。
        unsafe {
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&msg);
            }
            if Instant::now() >= until || !IsWindow(Some(hwnd)).as_bool() {
                break;
            }
            SetWindowTextW(hwnd, PCWSTR(caption.as_ptr()))?;
            let _ = RedrawWindow(Some(hwnd), None, None, RDW_INVALIDATE | RDW_UPDATENOW | RDW_ERASE);
        }
        thread::sleep(Duration::from_millis(8));
    }
    Ok(())
}

fn cpu_time() -> ProbeResult<Duration> {
    let (mut creation, mut exit, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    // SAFETY: 使用当前进程的伪句柄，四个输出均可写。
    unsafe { GetProcessTimes(GetCurrentProcess(), &mut creation, &mut exit, &mut kernel, &mut user)? };
    let ticks = |time: FILETIME| (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime);
    Ok(Duration::from_nanos((ticks(kernel) + ticks(user)) * 100))
}

fn measure(graphics: &Graphics, capture: &mut Capture, name: &str, fps: u32) -> ProbeResult {
    let mut limit = Rate::for_capture(fps, capture.paced);
    let (mut count, mut last, mut size) = (0, None, Size { width: 0, height: 0 });
    let mut pixels = Vec::new();
    let (start, cpu) = (Instant::now(), cpu_time()?);
    while start.elapsed() < Duration::from_secs(10) {
        match capture.next(graphics)? {
            Next::Frame(sample) if limit.accepts(sample.ts_us) => {
                size = sample.size.fit(960, 540, true);
                let frame = capture.read(graphics, &sample, size)?;
                pixels.clear();
                pixels.reserve(size.bytes());
                for row in frame.rows() {
                    pixels.extend_from_slice(row);
                }
                std::hint::black_box(&pixels);
                if pixels.len() != size.bytes() || last.is_some_and(|last| sample.ts_us <= last) {
                    return Err("缓冲区大小或时间戳不符合规格".into());
                }
                last = Some(sample.ts_us);
                count += 1;
            }
            Next::Closed => return Err("测量中共享源已关闭".into()),
            _ => {}
        }
    }
    let elapsed = start.elapsed().as_secs_f64();
    let actual = f64::from(count) / elapsed;
    let cpu = (cpu_time()? - cpu).as_secs_f64() / elapsed * 100.0;
    println!(
        "{name}: {actual:.1}/{fps} fps, {}×{}, stride {}, CPU {cpu:.1}%（单核口径），系统限速 {}",
        size.width,
        size.height,
        size.stride(),
        if capture.paced { "已生效" } else { "未生效（老系统）" }
    );
    if actual < f64::from(fps) * 0.7 || actual > f64::from(fps) * 1.1 {
        return Err(format!("{name} 的帧率超出验收范围").into());
    }
    Ok(())
}

#[test]
#[ignore = "需要 Windows 桌面"]
fn desktop_probe() -> ProbeResult {
    if std::env::var_os(CHILD).is_some() {
        return animate();
    }
    let process = TargetProcess(
        Command::new(std::env::current_exe()?)
            .args(["--exact", "screencap::tests::desktop_probe", "--ignored"])
            .env(CHILD, "1")
            .spawn()?,
    );
    let until = Instant::now() + Duration::from_secs(5);
    let (window, screen) = loop {
        let start = Instant::now();
        let list = share_sources();
        let window = list.iter().find(|s| s.pid == Some(process.0.id()));
        let screen = list.iter().find(|s| s.kind == "screen" && s.primary);
        if let (Some(window), Some(screen)) = (window, screen) {
            println!(
                "枚举 {} 项，耗时 {:.1?}；测试窗口 {}×{}，主屏 {}×{}",
                list.len(),
                start.elapsed(),
                window.width,
                window.height,
                screen.width,
                screen.height
            );
            break (window.id.clone(), screen.id.clone());
        }
        if Instant::now() >= until {
            return Err(format!("找不到探针窗口或主屏幕（枚举 {} 项）", list.len()).into());
        }
        thread::sleep(Duration::from_millis(50));
    };
    let graphics = Graphics::new()?;
    super::gpu::probe_scale(&graphics, false)?;
    super::gpu::probe_scale(&graphics, true)?;
    super::gpu::probe_nv12(&graphics, false)?;
    super::gpu::probe_nv12(&graphics, true)?;
    println!("GPU 2×2 均值缩放（先拷 / 直接采样）、BGRA 行读回与 NV12 转色校验通过");
    for id in [&window, &screen] {
        let data = thumbnail(&graphics, id, 320).map_err(|error| format!("截不到缩略图 {id}：{error}"))?;
        let jpeg = data.strip_prefix("data:image/jpeg;base64,").ok_or("缩略图不是 JPEG")?;
        let image = image::load_from_memory(&STANDARD.decode(jpeg)?)?.into_rgb8();
        if image.width() > 320 || image.as_raw().iter().all(|&channel| channel == 0) {
            return Err(format!("缩略图 {id} 的尺寸或内容不正确").into());
        }
        println!("缩略图 {id}: {}×{}", image.width(), image.height());
    }
    let window = sources::resolve(&window).ok_or("找不到探针窗口")?;
    let screen = sources::resolve(&screen).ok_or("找不到主屏幕")?;
    let mut screen_capture = Capture::open(&graphics, screen, Some(true), Some(5))?;
    measure(&graphics, &mut screen_capture, "屏幕", 5)?;
    drop(screen_capture);
    let mut window_capture = Capture::open(&graphics, window, Some(false), Some(30))?;
    measure(&graphics, &mut window_capture, "窗口", 30)?;
    let Target::Window { handle, .. } = window else {
        return Err("探针目标不是窗口".into());
    };
    let hwnd = HWND(handle as *mut _);
    // SAFETY: 只向本测试创建的子进程窗口发最小化请求。
    unsafe { ShowWindowAsync(hwnd, SW_MINIMIZE) }.ok()?;
    thread::sleep(Duration::from_millis(300));
    if !matches!(window_capture.next(&graphics)?, Next::Idle) {
        return Err("最小化后仍在发帧或结束了会话".into());
    }
    // SAFETY: 只给本测试创建的子进程窗口发 WM_CLOSE。
    unsafe { PostMessageW(Some(hwnd), WM_CLOSE, Default::default(), Default::default())? };
    let until = Instant::now() + Duration::from_secs(5);
    while Instant::now() < until {
        if matches!(window_capture.next(&graphics)?, Next::Closed) {
            println!("WGC 检测到目标已关闭");
            return Ok(());
        }
    }
    Err("WGC 未检测到目标关闭".into())
}
