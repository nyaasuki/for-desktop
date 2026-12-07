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

#[cfg(windows)]
mod imp {
    use super::*;
    use std::collections::VecDeque;
    use std::sync::mpsc;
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

    pub fn spawn(channel: Channel<InvokeResponseBody>, running: Arc<AtomicBool>, target: Target) -> Result<(), String> {
        // report set-up errors back to the caller
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name("sysaudio".into())
            .spawn(move || {
                if let Err(e) = capture(&channel, &running, &ready_tx, target) {
                    eprintln!("[sysaudio] {e}");
                    let _ = ready_tx.send(Err(e));
                }
            })
            .map_err(|e| e.to_string())?;
        ready_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap_or_else(|_| Err("audio capture did not start".into()))
    }

    fn capture(
        channel: &Channel<InvokeResponseBody>,
        running: &AtomicBool,
        ready: &mpsc::Sender<Result<(), String>>,
        target: Target,
    ) -> Result<(), String> {
        let _ = wasapi::initialize_mta().ok();

        let format = WaveFormat::new(32, 32, SampleType::Float, 48000, 2, None);
        let block_align = format.get_blockalign() as usize;

        // 共享屏幕：排除自己的进程树（include_tree = false 是排除模式）；背景音乐：只要那个程序（和它的子进程）的声音
        let (pid, include) = match target {
            Target::AllButSelf => (std::process::id(), false),
            Target::Only(pid) => (pid, true),
        };
        let mut client = AudioClient::new_application_loopback_client(pid, include)
            .map_err(|e| format!("could not create loopback client: {e}"))?;
        client
            .initialize_client(
                &format,
                Direction::Capture,
                StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 0 },
                None,
            )
            .map_err(|e| format!("could not initialise loopback client: {e}"))?;
        let event = client.set_get_eventhandle().map_err(|e| e.to_string())?;
        let capture = client.get_audiocaptureclient().map_err(|e| e.to_string())?;
        // 启动期间已经被停掉（或者被新的一次顶掉）：不要再开声卡
        if !running.load(Ordering::SeqCst) {
            return Err("声音共享已停止".into());
        }
        client.start_stream().map_err(|e| e.to_string())?;
        let _ = ready.send(Ok(()));

        let chunk_bytes = CHUNK_FRAMES * block_align;
        let mut queue: VecDeque<u8> = VecDeque::with_capacity(chunk_bytes * 4);

        while running.load(Ordering::SeqCst) {
            // no event while nothing is playing: just check the flag again
            if event.wait_for_event(200).is_err() {
                continue;
            }
            loop {
                match capture.get_next_packet_size() {
                    Ok(Some(n)) if n > 0 => {
                        if let Err(e) = capture.read_from_device_to_deque(&mut queue) {
                            eprintln!("[sysaudio] read failed: {e}");
                            break;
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

        let _ = client.stop_stream();
        Ok(())
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub fn supported() -> bool {
        false
    }

    pub fn spawn(_: Channel<InvokeResponseBody>, _: Arc<AtomicBool>, _: Target) -> Result<(), String> {
        Err("native system audio capture is only implemented on Windows".into())
    }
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
    start(&state, on_chunk, target).await
}

async fn start(state: &SysAudio, on_chunk: Channel<InvokeResponseBody>, target: Target) -> Result<u64, String> {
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
    let flag = running.clone();
    let r = tauri::async_runtime::spawn_blocking(move || imp::spawn(on_chunk, running, target)).await.map_err(|e| e.to_string()).and_then(|r| r);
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

#[tauri::command]
pub async fn bgm_start(state: tauri::State<'_, Bgm>, pid: u32, on_chunk: Channel<InvokeResponseBody>) -> Result<u64, String> {
    if pid == 0 || pid == std::process::id() {
        return Err("不能选这个程序".into());
    }
    start(&state.0, on_chunk, Target::Only(pid)).await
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

    pub fn sources() -> Result<Vec<BgmSource>, String> {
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
        // 合并完再取名字和图标，同一个程序只取一次
        for s in by_exe.values_mut() {
            (s.name, s.icon) = meta(&s.path);
        }
        let mut out: Vec<BgmSource> = by_exe.into_values().collect();
        out.sort_by(|a, b| b.playing.cmp(&a.playing).then_with(|| a.exe.to_lowercase().cmp(&b.exe.to_lowercase())));
        Ok(out)
    }
}

#[cfg(not(windows))]
mod imp_bgm {
    use super::BgmSource;
    pub fn sources() -> Result<Vec<BgmSource>, String> {
        Ok(Vec::new())
    }
}
