//! WebView2 对象归 UI 线程，抓取线程只持有可写映射。每代三个槽位按帧号轮换。

use super::{
    gpu::{Graphics, Mapped, Size},
    sources::{Status, Target},
    wgc::{Capture, Next, Rate},
    Frame,
};
use serde::Serialize;
use std::{
    cell::{Cell, RefCell},
    ptr,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, webview::PlatformWebview, AppHandle, Emitter, Manager, WebviewWindow};
use tokio::sync::oneshot;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment12, ICoreWebView2SharedBuffer, ICoreWebView2_17, ICoreWebView2_2,
    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
};
use windows::core::{Interface, PCWSTR};

const SLOTS: usize = 3;

thread_local! {
    static NEXT_SESSION: Cell<u64> = const { Cell::new(0) };
    static ACTIVE: RefCell<Option<Active>> = const { RefCell::new(None) };
}

struct Active {
    session: u64,
    stopped: Arc<AtomicBool>,
    posted: Option<Posted>,
    worker: Option<JoinHandle<()>>,
}

impl Drop for Active {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
    }
}

pub(super) struct Settings {
    pub(super) fps: u32,
    pub(super) max_w: u32,
    pub(super) max_h: u32,
    /// 像素总量上限，0 = 不限
    pub(super) max_pixels: u64,
    pub(super) cursor: bool,
}

pub(super) async fn start(
    app: AppHandle,
    target: Target,
    settings: Settings,
    frames: Channel<Frame>,
) -> Result<u64, String> {
    let (tx, rx) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(start_on_ui(handle, target, settings, frames));
    })
    .map_err(|error| error.to_string())?;
    let ready = rx.await.map_err(|_| "主窗口已关闭")??;
    ready.await.map_err(|_| "抓取线程已退出")?
}

fn start_on_ui(
    app: AppHandle,
    target: Target,
    settings: Settings,
    frames: Channel<Frame>,
) -> Result<oneshot::Receiver<Result<u64, String>>, String> {
    let window = app.get_webview_window(crate::desktop::MAIN).ok_or("主窗口已关闭")?;
    let session = NEXT_SESSION.with(|next| {
        let session = next.get() + 1;
        next.set(session);
        session
    });
    let stopped = Arc::new(AtomicBool::new(false));
    let stop = Arc::clone(&stopped);
    let (ready_tx, ready_rx) = oneshot::channel();
    let worker = thread::Builder::new()
        .name("screencap".into())
        .spawn(move || {
            let mut output = Output {
                window,
                session,
                frames,
                stopped: stop,
                ready: Some(ready_tx),
            };
            let result = output.run(target, settings);
            let reason = match result {
                Ok(reason) => reason,
                Err(_) if target.status() == Status::Closed => Some(EndReason::Closed),
                Err(error) => {
                    if let Some(ready) = output.ready.take() {
                        let _ = ready.send(Err(error));
                    } else {
                        eprintln!("[screencap] {error}");
                    }
                    Some(EndReason::Error)
                }
            };
            if let Some(ready) = output.ready.take() {
                let _ = ready.send(Err("共享源或主窗口已关闭".into()));
            }
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(active) = take_active(Some(session)) {
                    drop(active);
                    if let Some(reason) = reason {
                        let _ = handle.emit_to(crate::desktop::MAIN, "share-ended", Ended { session, reason });
                    }
                }
            });
        })
        .map_err(|error| error.to_string())?;
    let previous = ACTIVE.with(|active| {
        active.replace(Some(Active {
            session,
            stopped,
            posted: None,
            worker: Some(worker),
        }))
    });
    drop(previous);
    Ok(ready_rx)
}

fn take_active(session: Option<u64>) -> Option<Active> {
    ACTIVE.with(|active| {
        active
            .borrow_mut()
            .take_if(|active| session.map_or(true, |id| active.session == id))
    })
}

pub(super) async fn stop(app: AppHandle, session: u64) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        let worker = take_active(Some(session)).and_then(|mut active| active.worker.take());
        let _ = tx.send(worker);
    })
    .map_err(|error| error.to_string())?;
    if let Some(worker) = rx.await.map_err(|_| "主窗口已关闭")? {
        tauri::async_runtime::spawn_blocking(move || worker.join().map_err(|_| "抓取线程异常退出"))
            .await
            .map_err(|error| error.to_string())??;
    }
    Ok(())
}

pub(super) fn close() {
    drop(take_active(None));
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum EndReason {
    Closed,
    Error,
}

#[derive(Clone, Copy, Serialize)]
struct Ended {
    session: u64,
    reason: EndReason,
}

struct Output {
    window: WebviewWindow,
    session: u64,
    frames: Channel<Frame>,
    stopped: Arc<AtomicBool>,
    ready: Option<oneshot::Sender<Result<u64, String>>>,
}

impl Output {
    fn run(&mut self, target: Target, settings: Settings) -> Result<Option<EndReason>, String> {
        if self.stopped.load(Ordering::Acquire) {
            return Ok(None);
        }
        let graphics = Graphics::new().map_err(|error| format!("初始化 D3D11 失败：{error}"))?;
        let mut capture = match Capture::open(&graphics, target, Some(settings.cursor), Some(settings.fps)) {
            Ok(capture) => capture,
            Err(_) if target.status() == Status::Closed => return Ok(Some(EndReason::Closed)),
            Err(error) => return Err(format!("初始化 Windows Graphics Capture 失败：{error}")),
        };
        let fit = |size: Size| {
            size.fit(settings.max_w, settings.max_h, true)
                .cap_pixels(settings.max_pixels, true)
        };
        let mut size = fit(capture.size);
        let (mut gen, mut seq) = (0, 0);
        let Some(mut ring) = self.buffers(gen, size)? else {
            return Ok(None);
        };
        if let Some(ready) = self.ready.take() {
            if ready.send(Ok(self.session)).is_err() {
                return Ok(None);
            }
        }
        let mut rate = Rate::for_capture(settings.fps, capture.paced);
        while !self.stopped.load(Ordering::Acquire) {
            let next = match capture.next(&graphics) {
                Ok(next) => next,
                Err(_) if capture.is_closed() => return Ok(Some(EndReason::Closed)),
                Err(error) => return Err(format!("抓取画面失败：{error}")),
            };
            let sample = match next {
                Next::Idle => continue,
                Next::Closed => return Ok(Some(EndReason::Closed)),
                Next::Frame(sample) => sample,
            };
            if !rate.accepts(sample.ts_us) {
                continue;
            }
            let output = fit(sample.size);
            if output != size {
                size = output;
                gen += 1;
                let Some(new_ring) = self.buffers(gen, size)? else {
                    return Ok(None);
                };
                ring = new_ring;
            }
            let mapped = capture
                .read(&graphics, &sample, size)
                .map_err(|error| format!("读回捕获纹理失败：{error}"))?;
            let slot = (seq % SLOTS as u64) as usize;
            if !self.stopped.load(Ordering::Acquire) && ring.write(slot, &mapped) {
                self.frames
                    .send(Frame {
                        slot,
                        gen,
                        seq,
                        width: size.width,
                        height: size.height,
                        stride: size.stride(),
                        ts_us: sample.ts_us,
                    })
                    .map_err(|error| error.to_string())?;
                seq += 1;
            }
        }
        Ok(None)
    }

    fn buffers(&self, gen: u64, size: Size) -> Result<Option<Arc<Mapping>>, String> {
        let (tx, rx) = mpsc::sync_channel(1);
        let session = self.session;
        self.window
            .with_webview(move |webview| {
                let _ = tx.send(install_buffers(&webview, session, gen, size));
            })
            .map_err(|error| error.to_string())?;
        let until = Instant::now() + Duration::from_secs(5);
        while !self.stopped.load(Ordering::Acquire) {
            match rx.recv_timeout(Duration::from_millis(50)) {
                Ok(result) => return result,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err("主窗口已关闭".into()),
                Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() >= until => {
                    return Err("等待 WebView2 共享内存超时".into())
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
        Ok(None)
    }
}

fn install_buffers(
    webview: &PlatformWebview,
    session: u64,
    gen: u64,
    size: Size,
) -> Result<Option<Arc<Mapping>>, String> {
    if !ACTIVE.with(|active| active.borrow().as_ref().is_some_and(|active| active.session == session)) {
        return Ok(None);
    }
    let posted = Posted::new(webview, session, gen, size)?;
    let mapping = Arc::clone(&posted.mapping);
    let old = ACTIVE.with(|active| {
        let mut active = active.borrow_mut();
        active
            .as_mut()
            .filter(|active| active.session == session)
            .map(|active| active.posted.replace(posted))
    });
    Ok(old.map(|old| {
        drop(old);
        mapping
    }))
}

struct Mapping {
    size: Size,
    addresses: Mutex<Option<[usize; SLOTS]>>,
}

impl Mapping {
    fn write(&self, slot: usize, frame: &Mapped<'_>) -> bool {
        if frame.size != self.size {
            return false;
        }
        let guard = self.addresses.lock().unwrap_or_else(|error| error.into_inner());
        let Some(&address) = guard.as_ref().and_then(|addresses| addresses.get(slot)) else {
            return false;
        };
        let pointer = address as *mut u8;
        let stride = frame.size.stride();
        for (y, row) in frame.rows().enumerate() {
            // SAFETY: 当前映射按 stride × height 创建，锁保证 UI 线程在整帧写完前不能关闭映射。
            unsafe { ptr::copy_nonoverlapping(row.as_ptr(), pointer.add(y * stride), stride) };
        }
        true
    }
}

struct SharedBuffer(ICoreWebView2SharedBuffer);

impl Drop for SharedBuffer {
    fn drop(&mut self) {
        // SAFETY: 对象的所有权始终留在 UI 线程，同代映射已经撤销或还没有交给抓取线程。
        let _ = unsafe { self.0.Close() };
    }
}

struct Posted {
    mapping: Arc<Mapping>,
    _buffers: Vec<SharedBuffer>,
}

impl Posted {
    fn new(webview: &PlatformWebview, session: u64, gen: u64, size: Size) -> Result<Self, String> {
        // SAFETY: 这里仅由 with_webview 的 UI 回调调用，controller 在回调期间有效。
        let core = unsafe { webview.controller().CoreWebView2() }.map_err(|error| error.to_string())?;
        let core2: ICoreWebView2_2 = core.cast().map_err(|error| error.to_string())?;
        // SAFETY: 当前是 WebView2 的 UI 线程，core2 来自同一个 controller。
        let env: ICoreWebView2Environment12 = unsafe { core2.Environment() }
            .and_then(|env| env.cast())
            .map_err(|error| format!("WebView2 不支持创建共享缓冲区：{error}"))?;
        let view: ICoreWebView2_17 = core
            .cast()
            .map_err(|error| format!("WebView2 不支持投递共享缓冲区：{error}"))?;
        let mut buffers = Vec::with_capacity(SLOTS);
        let mut addresses = [0; SLOTS];
        for (slot, address) in addresses.iter_mut().enumerate() {
            let json: Vec<u16> = serde_json::json!({ "stoatShare": session, "slot": slot, "gen": gen })
                .to_string()
                .encode_utf16()
                .chain(Some(0))
                .collect();
            // SAFETY: UI 线程创建并投递指定大小的只读共享缓冲区，附加数据为 NUL 结尾的 JSON。
            unsafe {
                let buffer = SharedBuffer(
                    env.CreateSharedBuffer(size.bytes() as u64)
                        .map_err(|error| error.to_string())?,
                );
                let mut pointer = ptr::null_mut();
                buffer.0.Buffer(&mut pointer).map_err(|error| error.to_string())?;
                if pointer.is_null() {
                    return Err("WebView2 返回了空的共享缓冲区地址".into());
                }
                view.PostSharedBufferToScript(
                    &buffer.0,
                    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
                    PCWSTR(json.as_ptr()),
                )
                .map_err(|error| error.to_string())?;
                *address = pointer as usize;
                buffers.push(buffer);
            }
        }
        Ok(Self {
            mapping: Arc::new(Mapping {
                size,
                addresses: Mutex::new(Some(addresses)),
            }),
            _buffers: buffers,
        })
    }
}

impl Drop for Posted {
    fn drop(&mut self) {
        // 等这一帧的内存写完，撤销地址，再让 SharedBuffer 在 UI 线程 Close。
        self.mapping
            .addresses
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take();
    }
}
