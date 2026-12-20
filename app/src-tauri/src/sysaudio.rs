//! System audio for screen sharing, captured natively.
//!
//! WebView2 may not return system audio from `getDisplayMedia`. As a
//! fallback, capture it with WASAPI process loopback in *exclude* mode, with
//! this app's process tree as the target: everything the PC plays except
//! our own window (and WebView2's child processes), so other people in the
//! call don't hear themselves back. Needs Windows 10 build 20348 or later
//! (any Windows 11).
//!
//! The PCM (48 kHz, stereo, f32 interleaved) is sent to the page through a
//! Tauri channel; `src/lib/voice/sysaudio.ts` turns it into a `MediaStreamTrack`.
//!
//! Ported from the old web-shell branch (claude/project-thread-wxyoq8).
//!
//! Mac: Core Audio process tap (macOS 14.2+), see `sysaudio_mac.rs`.

use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};

use tauri::ipc::{Channel, InvokeResponseBody};

/// 每次开始抓声音都有一个编号；停止时带上编号，旧的共享迟到的「停止」不会把新的停掉
#[derive(Default)]
pub struct SysAudio {
    running: Mutex<Option<(u64, Arc<AtomicBool>)>>,
    next: AtomicU64,
    /// 主窗口没了：之后排队到的启动也不能再占着声卡
    closed: AtomicBool,
}

impl SysAudio {
    /// id 是 None 就停掉现在的；否则只在现在的正好是它时才停
    pub fn stop(&self, id: Option<u64>) {
        let mut cur = self.running.lock().unwrap_or_else(|e| e.into_inner());
        if cur.as_ref().is_some_and(|(cid, _)| id.is_none_or(|i| i == *cid)) {
            if let Some((_, flag)) = cur.take() {
                flag.store(false, Ordering::SeqCst);
            }
        }
    }

    /// 主窗口销毁时：停掉现在的，之后到的启动直接拒绝
    pub fn close_with_main(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.stop(None);
    }
}

pub fn supported() -> bool {
    imp::supported()
}

/// 抓谁的声音
#[derive(Clone, Copy)]
pub enum Target {
    /// 共享整个屏幕：整台电脑除了 Stoat 自己
    AllButSelf,
    /// 共享一个窗口 / 背景音乐：只要这个进程（连同它的子进程）
    Only(u32),
}

/// 背景音乐那一路，和共享屏幕的系统声音各管各的
#[derive(Default)]
pub struct Bgm(pub SysAudio);

/// 背景音乐跟着程序走：选的那个进程退出了（程序关了、或者浏览器的音频进程重启了），
/// 就每秒找一次同名程序的声音会话，找到了接着抓，通话里的音轨不断。
/// notify(None) = 程序没了，正在等；notify(Some(pid)) = 又接上了（换成了这个进程）
pub struct Follow {
    pub exe: String,
    pub notify: Box<dyn Fn(Option<u32>) + Send>,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};
    use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat};

    /// 20 ms at 48 kHz
    const CHUNK_FRAMES: usize = 960;

    pub fn supported() -> bool {
        // Process loopback arrived in build 20348
        windows_build() >= 20348
    }

    fn windows_build() -> u32 {
        // RtlGetVersion is not affected by manifest-based version lying
        #[repr(C)]
        struct OsVersionInfo {
            size: u32,
            major: u32,
            minor: u32,
            build: u32,
            platform: u32,
            csd: [u16; 128],
        }
        #[link(name = "ntdll")]
        extern "system" {
            fn RtlGetVersion(info: *mut OsVersionInfo) -> i32;
        }
        let mut info = OsVersionInfo {
            size: std::mem::size_of::<OsVersionInfo>() as u32,
            major: 0,
            minor: 0,
            build: 0,
            platform: 0,
            csd: [0; 128],
        };
        // SAFETY: info 可写，size 已按 RtlGetVersion 的要求填好
        unsafe { RtlGetVersion(&mut info) };
        info.build
    }

    pub fn spawn(channel: Channel<InvokeResponseBody>, running: Arc<AtomicBool>, target: Target, follow: Option<Follow>) -> Result<(), String> {
        // report set-up errors back to the caller
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name("sysaudio".into())
            .spawn(move || {
                if let Err(e) = capture(&channel, &running, &ready_tx, target, follow.as_ref()) {
                    eprintln!("[sysaudio] {e}");
                    let _ = ready_tx.send(Err(e));
                }
            })
            .map_err(|e| e.to_string())?;
        ready_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap_or_else(|_| Err("audio capture did not start".into()))
    }

    /// 跟着程序走时多久看一次它退没退出、等它重开时多久找一次
    const FOLLOW_EVERY: Duration = Duration::from_secs(1);

    /// 系统那边的抓取缓冲：100 毫秒。以前给 0（系统给最小的，十来毫秒），
    /// 这个线程被别的程序（比如游戏）抢了 CPU 晚醒一下，缓冲就满了、声音被系统直接丢掉，听起来一卡一卡的
    const BUFFER_HNS: i64 = 1_000_000;

    /// 建好一个进程回环的抓取（还没开始）
    fn open(pid: u32, include: bool, format: &WaveFormat) -> Result<(AudioClient, wasapi::Handle, wasapi::AudioCaptureClient), String> {
        let init = |buffer_duration_hns: i64| -> Result<AudioClient, String> {
            let mut client = AudioClient::new_application_loopback_client(pid, include)
                .map_err(|e| format!("could not create loopback client: {e}"))?;
            client
                .initialize_client(format, Direction::Capture, StreamMode::EventsShared { autoconvert: true, buffer_duration_hns }, None)
                .map_err(|e| format!("could not initialise loopback client: {e}"))?;
            Ok(client)
        };
        // 万一大缓冲不被接受，退回以前的做法（Initialize 失败后同一个客户端不能再用，要重新建）
        let client = init(BUFFER_HNS).or_else(|e| {
            eprintln!("[sysaudio] {e}（100 ms 缓冲），改用默认缓冲");
            init(0)
        })?;
        let event = client.set_get_eventhandle().map_err(|e| e.to_string())?;
        let capture = client.get_audiocaptureclient().map_err(|e| e.to_string())?;
        Ok((client, event, capture))
    }

    /// 当前线程登记为 MMCSS「Audio」任务，drop 时撤销。登记失败（服务没开）就当普通线程，不影响抓声音
    struct Mmcss(windows_sys::Win32::Foundation::HANDLE);
    impl Mmcss {
        fn audio() -> Option<Self> {
            use windows_sys::Win32::System::Threading::AvSetMmThreadCharacteristicsW;
            let name: Vec<u16> = "Audio\0".encode_utf16().collect();
            let mut index = 0u32;
            // SAFETY: name 是以 0 结尾的 UTF-16，index 可写
            let h = unsafe { AvSetMmThreadCharacteristicsW(name.as_ptr(), &mut index) };
            if h.is_null() {
                None
            } else {
                Some(Self(h))
            }
        }
    }
    impl Drop for Mmcss {
        fn drop(&mut self) {
            // SAFETY: 句柄是本线程 AvSetMmThreadCharacteristicsW 返回的
            unsafe { windows_sys::Win32::System::Threading::AvRevertMmThreadCharacteristics(self.0) };
        }
    }

    /// 等同名程序重新出声音会话：找到了返回它的进程号；被停掉了返回 None
    fn wait_for(f: &Follow, running: &AtomicBool) -> Option<u32> {
        let mut next = Instant::now();
        while running.load(Ordering::SeqCst) {
            if Instant::now() >= next {
                next = Instant::now() + FOLLOW_EVERY;
                let found = super::imp_bgm::find(&f.exe)
                    .into_iter()
                    .find(|&p| crate::procs::Watch::open(p).is_some_and(|w| !w.exited()));
                if found.is_some() {
                    return found;
                }
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        None
    }

    fn capture(
        channel: &Channel<InvokeResponseBody>,
        running: &AtomicBool,
        ready: &mpsc::Sender<Result<(), String>>,
        target: Target,
        follow: Option<&Follow>,
    ) -> Result<(), String> {
        let _ = wasapi::initialize_mta().ok();
        // 这个线程要准时把声音从系统缓冲里取走：登记成 MMCSS 的「Audio」任务，系统给它高优先级，
        // 游戏占满 CPU 时也不会被饿着（和播放器、浏览器自己的音频线程一样）
        let _mmcss = Mmcss::audio();

        let format = WaveFormat::new(32, 32, SampleType::Float, 48000, 2, None);
        let block_align = format.get_blockalign() as usize;
        let chunk_bytes = CHUNK_FRAMES * block_align;
        let mut queue: VecDeque<u8> = VecDeque::with_capacity(chunk_bytes * 4);

        // 共享屏幕：排除自己的进程树（include_tree = false 是排除模式）；背景音乐：只要那个程序（和它的子进程）的声音
        let (mut pid, include) = match target {
            Target::AllButSelf => (std::process::id(), false),
            Target::Only(pid) => (pid, true),
        };
        // 已经告诉调用方启动成功了（之后出错就只能自己停）
        let mut started = false;
        // 上一轮是不是在等程序重开（接上时要通知界面）
        let mut waited = false;

        'outer: loop {
            // 跟着程序走：拿着进程句柄看它退没退出。打不开（权限不够）就不跟，和以前一样一直抓这个进程号
            let watch = follow.and_then(|_| crate::procs::Watch::open(pid));
            // 已经退出了（断线重连时拿旧进程号重新开始、或者选完程序马上关了）：对着空进程号抓不会报错，只会一直没声音。
            // 进程号还在但已经换成了别的程序（旧的关了、号被系统回收），也当成关了
            let gone_already = follow.is_some_and(|f| {
                let exited = match &watch {
                    Some(w) => w.exited(),
                    None => crate::procs::Watch::missing(pid),
                };
                let replaced = crate::procs::full_path(pid).is_some_and(|path| {
                    path.rsplit(['\\', '/']).next().unwrap_or(&path).to_lowercase() != f.exe.to_lowercase()
                });
                exited || replaced
            });
            if gone_already {
                let Some(f) = follow else { unreachable!() };
                eprintln!("[bgm] {} 已经关了，等它重新打开", f.exe);
                // 先告诉界面「在等」，再告诉调用方启动成功：页面发布音轨前就知道要先静音，别人那边音符不会闪一下
                if !waited {
                    waited = true;
                    (f.notify)(None);
                }
                if !started {
                    started = true;
                    let _ = ready.send(Ok(()));
                }
                match wait_for(f, running) {
                    Some(p) => {
                        pid = p;
                        continue 'outer;
                    }
                    None => break 'outer,
                }
            }
            // 程序还开着，回环却建不起来（或者开不了声卡）：没启动过就照实报错（界面显示原因）；
            // 已经在放了（重新接上那一下失败）就等 1 秒再试，不空转
            let started_stream = open(pid, include, &format).and_then(|(client, event, capture)| {
                // 启动期间已经被停掉（或者被新的一次顶掉）：不要再开声卡
                if !running.load(Ordering::SeqCst) {
                    return Err("声音共享已停止".to_string());
                }
                client.start_stream().map_err(|e| e.to_string())?;
                Ok((client, event, capture))
            });
            let (client, event, capture) = match started_stream {
                Ok(x) => x,
                Err(_) if !running.load(Ordering::SeqCst) => {
                    return if started { Ok(()) } else { Err("声音共享已停止".into()) };
                }
                Err(e) if !started => return Err(e),
                Err(e) => {
                    eprintln!("[sysaudio] {e}，1 秒后再试");
                    let until = Instant::now() + FOLLOW_EVERY;
                    while running.load(Ordering::SeqCst) && Instant::now() < until {
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    continue 'outer;
                }
            };
            if !started {
                started = true;
                let _ = ready.send(Ok(()));
            }
            if std::mem::take(&mut waited) {
                if let Some(f) = follow {
                    (f.notify)(Some(pid));
                }
            }

            let mut checked = Instant::now();
            let mut gone = false;
            // 刚开始抓的第一包系统常常也标「丢过」，不算
            let mut first = true;
            let drops = &DROPS[usize::from(follow.is_some())];
            while running.load(Ordering::SeqCst) {
                // no event while nothing is playing: just check the flag again
                if event.wait_for_event(200).is_ok() {
                    loop {
                        match capture.get_next_packet_size() {
                            Ok(Some(n)) if n > 0 => {
                                match capture.read_from_device_to_deque(&mut queue) {
                                    Ok(info) => {
                                        // 系统说这一包之前有声音没来得及取走、被丢了（抓取线程晚醒）
                                        if info.flags.data_discontinuity && !first {
                                            drops.fetch_add(1, Ordering::Relaxed);
                                            eprintln!("[sysaudio] 系统那边丢了一段声音");
                                        }
                                        first = false;
                                    }
                                    Err(e) => {
                                        eprintln!("[sysaudio] read failed: {e}");
                                        break;
                                    }
                                }
                            }
                            _ => break,
                        }
                    }
                    while queue.len() >= chunk_bytes {
                        let chunk: Vec<u8> = queue.drain(..chunk_bytes).collect();
                        if channel.send(InvokeResponseBody::Raw(chunk)).is_err() {
                            // the page went away
                            running.store(false, Ordering::SeqCst);
                            break;
                        }
                    }
                }
                // 选的程序退出了：进程回环不会报错，只是再也没有声音，所以要自己看
                if let Some(w) = &watch {
                    if checked.elapsed() >= FOLLOW_EVERY {
                        checked = Instant::now();
                        if w.exited() {
                            gone = true;
                            break;
                        }
                    }
                }
            }

            let _ = client.stop_stream();
            if !gone {
                break;
            }
            // 程序关了：剩下不满一块的半截声音丢掉，等同名程序重开
            queue.clear();
            let Some(f) = follow else { break };
            eprintln!("[bgm] {} 退出了，等它重新打开", f.exe);
            waited = true;
            (f.notify)(None);
            match wait_for(f, running) {
                Some(p) => pid = p,
                None => break,
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
#[path = "sysaudio_mac.rs"]
mod imp;

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    use super::*;

    pub fn supported() -> bool {
        false
    }

    pub fn spawn(_: Channel<InvokeResponseBody>, _: Arc<AtomicBool>, _: Target, _: Option<Follow>) -> Result<(), String> {
        Err("native system audio capture is only implemented on Windows".into())
    }
}

/// 抓取时系统报「丢过声音」的次数（[共享屏幕, 背景音乐]），从启动累计。测卡顿时和页面的 window.__pcmStats 一起看：
/// 这个在涨 = 卡在抓取这一段；页面的 underruns 在涨 = 卡在主线程送数据那一段
pub static DROPS: [AtomicU64; 2] = [AtomicU64::new(0), AtomicU64::new(0)];

#[tauri::command]
pub fn sysaudio_drops() -> [u64; 2] {
    [DROPS[0].load(Ordering::Relaxed), DROPS[1].load(Ordering::Relaxed)]
}

#[tauri::command]
pub fn sysaudio_supported() -> bool {
    supported()
}

#[tauri::command]
pub async fn sysaudio_start(state: tauri::State<'_, SysAudio>, on_chunk: Channel<InvokeResponseBody>, pid: Option<u32>) -> Result<u64, String> {
    // 共享一个窗口时只抓那个程序的声音；共享整个屏幕时抓除了自己以外的全部
    let target = match pid {
        Some(pid) if pid == 0 || pid == std::process::id() => return Err("不能抓这个程序的声音".into()),
        Some(pid) => Target::Only(pid),
        None => Target::AllButSelf,
    };
    start(&state, on_chunk, target, |_| None).await
}

async fn start(
    state: &SysAudio,
    on_chunk: Channel<InvokeResponseBody>,
    target: Target,
    follow: impl FnOnce(u64) -> Option<Follow>,
) -> Result<u64, String> {
    // 启动要等声卡回应，放到阻塞线程里
    // 停旧的、登记新的在同一把锁里做，两个同时到的启动不会互相漏停
    let (id, running) = {
        let mut cur = state.running.lock().unwrap_or_else(|e| e.into_inner());
        if state.closed.load(Ordering::SeqCst) {
            return Err("主窗口已关闭".into());
        }
        let id = state.next.fetch_add(1, Ordering::SeqCst) + 1;
        let flag = Arc::new(AtomicBool::new(true));
        if let Some((_, old)) = cur.replace((id, flag.clone())) {
            old.store(false, Ordering::SeqCst);
        }
        (id, flag)
    };
    let follow = follow(id);
    let flag = running.clone();
    let r = tauri::async_runtime::spawn_blocking(move || imp::spawn(on_chunk, running, target, follow)).await.map_err(|e| e.to_string()).and_then(|r| r);
    if let Err(e) = r {
        // 没启动成功（包括 5 秒超时）：让可能还在慢慢启动的抓取线程一起退出
        flag.store(false, Ordering::SeqCst);
        state.stop(Some(id));
        return Err(e);
    }
    Ok(id)
}

#[tauri::command]
pub fn sysaudio_stop(state: tauri::State<'_, SysAudio>, id: Option<u64>) {
    state.stop(id);
}

/* ---------- 背景音乐：把一个程序的声音放进通话 ---------- */

/// 正在出声（或者开着声音会话）的程序
#[derive(serde::Serialize)]
pub struct BgmSource {
    pid: u32,
    /// 可执行文件名，比如 cloudmusic.exe
    exe: String,
    path: String,
    /// 程序自己写的名字（版本信息里的说明，比如「Google Chrome」），没有就是 None
    name: Option<String>,
    /// 程序图标，48×48 PNG 的 data URL；取不到就是 None，界面显示首字母
    icon: Option<String>,
    /// 这会儿真的有声音
    playing: bool,
}

/// 列出开着声音会话的程序（所有播放设备上的），正在出声的排前面。不含 Stoat 自己和系统声音
#[tauri::command]
pub async fn bgm_sources() -> Result<Vec<BgmSource>, String> {
    tauri::async_runtime::spawn_blocking(imp_bgm::sources).await.map_err(|e| e.to_string())?
}

/// 背景音乐的来源程序关了 / 又接上了，发给主窗口（id 是 bgm_start 返回的编号；pid 为空 = 正在等程序重新打开）
#[derive(Clone, serde::Serialize)]
struct BgmSourceEvent {
    id: u64,
    pid: Option<u32>,
}

/// exe：选的程序名。给了就跟着程序走（关了以后同名程序重开自动接上），见 Follow
#[tauri::command]
pub async fn bgm_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, Bgm>,
    pid: u32,
    exe: Option<String>,
    on_chunk: Channel<InvokeResponseBody>,
) -> Result<u64, String> {
    use tauri::Emitter;
    if pid == 0 || pid == std::process::id() {
        return Err("不能选这个程序".into());
    }
    start(&state.0, on_chunk, Target::Only(pid), move |id| {
        exe.filter(|e| !e.is_empty()).map(|exe| Follow {
            exe,
            notify: Box::new(move |pid| {
                let _ = app.emit_to(crate::desktop::MAIN, "bgm-source", BgmSourceEvent { id, pid });
            }),
        })
    })
    .await
}

#[tauri::command]
pub fn bgm_stop(state: tauri::State<'_, Bgm>, id: Option<u64>) {
    state.0.stop(id);
}

#[cfg(windows)]
mod imp_bgm {
    use super::BgmSource;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use wasapi::{DeviceEnumerator, Direction, SessionState};

    /// 图标边长。界面上画 20px，150%/200% 缩放下也够清楚
    const ICON: u32 = 48;

    /// 面板开着时每 2 秒刷一次列表：名字和图标按 exe 路径记住，不每次都去读文件。
    /// 图标没取到（比如那一刻文件被更新程序、杀毒软件占着）只记一分钟，之后再试
    fn meta(path: &str) -> (Option<String>, Option<String>) {
        type Entry = (Option<String>, Option<String>, Option<Instant>);
        static CACHE: OnceLock<Mutex<HashMap<String, Entry>>> = OnceLock::new();
        const RETRY: Duration = Duration::from_secs(60);
        let key = path.to_lowercase();
        let cache = CACHE.get_or_init(Default::default);
        if let Some((name, icon, failed)) = cache.lock().ok().and_then(|m| m.get(&key).cloned()) {
            if failed.is_none_or(|t| t.elapsed() < RETRY) {
                return (name, icon);
            }
        }
        let name = crate::screencap::sources::describe(path).filter(|s| !s.is_empty());
        let icon = crate::screencap::sources::icon_of(path, ICON);
        if let Ok(mut m) = cache.lock() {
            if m.len() > 128 {
                m.clear();
            }
            let failed = icon.is_none().then(Instant::now);
            m.insert(key, (name.clone(), icon.clone(), failed));
        }
        (name, icon)
    }

    /// 这些不算「音乐来源」：系统声音、WebView2（Stoat 自己的页面也是它）、音频服务
    const SKIP: &[&str] = &["msedgewebview2.exe", "audiodg.exe", "svchost.exe", "explorer.exe", "shellexperiencehost.exe", "systemsettings.exe"];

    /// 程序名是 exe（不分大小写）、开着声音会话的进程，正在出声的排前面。背景音乐等程序重开时用
    pub fn find(exe: &str) -> Vec<u32> {
        let want = exe.to_lowercase();
        let mut hits: Vec<(bool, u32)> = sessions()
            .unwrap_or_default()
            .into_iter()
            .filter(|s| s.exe.to_lowercase() == want)
            .map(|s| (s.playing, s.pid))
            .collect();
        hits.sort_by_key(|h| std::cmp::Reverse(h.0));
        hits.into_iter().map(|(_, pid)| pid).collect()
    }

    pub fn sources() -> Result<Vec<BgmSource>, String> {
        let mut out = sessions()?;
        // 合并完再取名字和图标，同一个程序只取一次
        for s in out.iter_mut() {
            (s.name, s.icon) = meta(&s.path);
        }
        out.sort_by(|a, b| b.playing.cmp(&a.playing).then_with(|| a.exe.to_lowercase().cmp(&b.exe.to_lowercase())));
        Ok(out)
    }

    /// 所有播放设备上开着声音会话的程序，按程序名合并（有声音的那个进程优先）。还没取名字和图标
    fn sessions() -> Result<Vec<BgmSource>, String> {
        let _ = wasapi::initialize_mta().ok();
        let me = std::process::id();
        let devices = DeviceEnumerator::new().and_then(|e| e.get_device_collection(Direction::Render)).map_err(|e| e.to_string())?;
        // 同一个程序可能有好几个会话（好几个设备、好几个进程）：按程序名合并，有声音的那个进程优先
        let mut by_exe: HashMap<String, BgmSource> = HashMap::new();
        let n = devices.get_nbr_devices().map_err(|e| e.to_string())?;
        for i in 0..n {
            let Ok(dev) = devices.get_device_at_index(i) else { continue };
            let Ok(sessions) = dev.get_iaudiosessionmanager().and_then(|m| m.get_audiosessionenumerator()) else { continue };
            let count = sessions.get_count().unwrap_or(0);
            for j in 0..count {
                let Ok(s) = sessions.get_session(j) else { continue };
                let Ok(pid) = s.get_process_id() else { continue };
                if pid == 0 || pid == me {
                    continue;
                }
                if matches!(s.get_state(), Ok(SessionState::Expired) | Err(_)) {
                    continue;
                }
                let Some(path) = crate::procs::full_path(pid) else { continue };
                let exe = path.rsplit(['\\', '/']).next().unwrap_or(&path).to_owned();
                let key = exe.to_lowercase();
                if SKIP.contains(&key.as_str()) {
                    continue;
                }
                let active = matches!(s.get_state(), Ok(SessionState::Active));
                let peak = s.get_audiometerinformation().and_then(|m| m.get_peak_value()).unwrap_or(0.0);
                let playing = active && peak > 0.0005;
                match by_exe.get_mut(&key) {
                    Some(old) if old.playing || !playing => {}
                    _ => {
                        by_exe.insert(key, BgmSource { pid, exe, path, name: None, icon: None, playing });
                    }
                }
            }
        }
        Ok(by_exe.into_values().collect())
    }
}

#[cfg(target_os = "macos")]
mod imp_bgm {
    pub use super::imp::sources;
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp_bgm {
    use super::BgmSource;
    pub fn sources() -> Result<Vec<BgmSource>, String> {
        Ok(Vec::new())
    }
}
