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
}

impl SysAudio {
    /// id 是 None 就停掉现在的；否则只在现在的正好是它时才停
    pub fn stop(&self, id: Option<u64>) {
        let mut cur = self.running.lock().unwrap();
        if cur.as_ref().is_some_and(|(cid, _)| id.is_none_or(|i| i == *cid)) {
            if let Some((_, flag)) = cur.take() {
                flag.store(false, Ordering::SeqCst);
            }
        }
    }
}

pub fn supported() -> bool {
    imp::supported()
}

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
        unsafe { RtlGetVersion(&mut info) };
        info.build
    }

    pub fn spawn(channel: Channel<InvokeResponseBody>, running: Arc<AtomicBool>) -> Result<(), String> {
        // report set-up errors back to the caller
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name("sysaudio".into())
            .spawn(move || {
                if let Err(e) = capture(&channel, &running, &ready_tx) {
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
    ) -> Result<(), String> {
        let _ = wasapi::initialize_mta().ok();

        let format = WaveFormat::new(32, 32, SampleType::Float, 48000, 2, None);
        let block_align = format.get_blockalign() as usize;

        // exclude our own process tree (include_tree = false means EXCLUDE mode)
        let mut client = AudioClient::new_application_loopback_client(std::process::id(), false)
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

    pub fn spawn(_: Channel<InvokeResponseBody>, _: Arc<AtomicBool>) -> Result<(), String> {
        Err("native system audio capture is only implemented on Windows".into())
    }
}

#[tauri::command]
pub fn sysaudio_supported() -> bool {
    supported()
}

#[tauri::command]
pub async fn sysaudio_start(state: tauri::State<'_, SysAudio>, on_chunk: Channel<InvokeResponseBody>) -> Result<u64, String> {
    // 启动要等声卡回应，放到阻塞线程里
    let state: &SysAudio = &state;
    let id = state.next.fetch_add(1, Ordering::SeqCst) + 1;
    let running = {
        state.stop(None);
        let flag = Arc::new(AtomicBool::new(true));
        *state.running.lock().unwrap() = Some((id, flag.clone()));
        flag
    };
    let flag = running.clone();
    let r = tauri::async_runtime::spawn_blocking(move || imp::spawn(on_chunk, running)).await.map_err(|e| e.to_string()).and_then(|r| r);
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
