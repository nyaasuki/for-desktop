//! WebView2 对象归 UI 线程，抓取线程只持有可写映射。每代三个槽位按帧号轮换。
//! 每帧在显卡上转成 NV12（亮度 + 交错色度，1.5 字节每像素）写进共享内存，页面直接当 NV12 的 VideoFrame 用，
//! 浏览器不用再在 CPU 上转色。读回延迟一帧（见 gpu::Nv12）。
//!
//! 多窗口顺序切换（Settings::chain）：外面每 500 ms 扫一次窗口，按 chain.rs 的规则决定共享哪一项；
//! 换窗口就在这个线程里关掉旧的 WGC、开新的，同一个会话、同一个帧通道，页面只看到画面尺寸变了（换一代共享内存），
//! LiveKit 那边的视频轨道不用重新发布。定格 / 等待时不发帧（页面会把最后一帧或等待画面每秒补一张）。

use super::{
    chain::{Binder, Chain, Item, Step},
    gpu::{Graphics, Mapped, Nv12, Size},
    sources::{self, Status, Target},
    wgc::{Capture, Next, Rate},
    Frame,
};
use serde::Serialize;
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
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
/// 多窗口顺序切换：正在抓的时候多久扫一次窗口；定格、等待时扫得勤一点（换得及时）
const SCAN: Duration = Duration::from_millis(500);
const SCAN_IDLE: Duration = Duration::from_millis(250);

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
    /// 多窗口顺序切换；None = 只共享一个窗口或屏幕，和以前完全一样
    pub(super) chain: Option<ChainSpec>,
}

pub(super) struct ChainSpec {
    pub(super) items: Vec<Item>,
    /// 开始时页面直接给了窗口的项：(下标, 句柄, 进程)
    pub(super) bound: Vec<(usize, isize, u32)>,
    /// 开始时共享的是第几项（就是 start 的 target）
    pub(super) current: usize,
    /// 服务器允许的宽高比范围：换到的窗口超出范围就跳过（开始时页面已经查过第一个）
    pub(super) ratio: (f64, f64),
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
    /// 多窗口顺序切换：排着的窗口都关了，等了 WAIT_STOP 还没开
    Timeout,
}

/// 多窗口顺序切换换了窗口 / 开始等待时发给主窗口（share-chain）
#[derive(Clone, Serialize)]
struct ChainEvent<'a> {
    session: u64,
    /// 现在共享的是第几项（从 0 数）；等待时 None
    index: Option<usize>,
    total: usize,
    /// live = 换好了；hold = 正在共享的没了，定格等着换（观众那边显示点阵「正在切换窗口」）；
    /// wait = 没有能换过去的，在等（why：closed 都关了 / minimized 开着的都最小化了 / unusable 开着的换不过去）；
    /// skip = 该换到 index 了但打不开（reason），10 秒后再试
    state: &'static str,
    reason: Option<&'static str>,
    why: Option<&'static str>,
    hwnd: Option<isize>,
    pid: Option<u32>,
    title: &'a str,
}

/// 多窗口顺序切换：认窗口 + 决定共享哪一项（规则都在 chain.rs）
struct Follow {
    binder: Binder,
    chain: Chain,
    exes: HashMap<u32, Option<String>>,
    /// 正在抓的窗口
    capturing: Option<(isize, u32)>,
    ratio: (f64, f64),
    /// 等待时最近告诉页面的原因（变了要再告诉一次）
    why: Option<&'static str>,
}

impl Follow {
    fn new(spec: ChainSpec, target: Target) -> Self {
        let mut exes = HashMap::new();
        let (all, _) = sources::scan(&mut exes);
        let now = Instant::now();
        Self {
            binder: Binder::new(now, spec.items, &spec.bound, &all),
            chain: Chain::new(spec.current),
            exes,
            capturing: match target {
                Target::Window { handle, pid } => Some((handle, pid)),
                Target::Screen { .. } => None,
            },
            ratio: spec.ratio,
            why: None,
        }
    }

    /// 在等的原因：有开着、没最小化、却换不过去的（宽高比超范围、打不开）= unusable；
    /// 开着的都最小化了 = minimized；否则 = closed
    fn why(&self, now: Instant) -> &'static str {
        let slots = self.binder.slots(now);
        if slots.iter().any(|s| s.live && !s.minimized && !s.usable) {
            "unusable"
        } else if slots.iter().any(|s| s.live && s.minimized) {
            "minimized"
        } else {
            "closed"
        }
    }

    /// 扫一次窗口，决定下一步。正在共享的那个藏起来了、或者那一项已经换了别的窗口，也算抓不到了
    fn tick(&mut self, now: Instant) -> Step {
        let (all, wins) = sources::scan(&mut self.exes);
        self.binder.update(now, &all, &wins, sources::alive);
        let slots = self.binder.slots(now);
        if self.chain.capturing() {
            let cur = self.chain.current();
            if !slots.get(cur).is_some_and(|s| s.live) || self.binder.window(cur) != self.capturing {
                self.chain.lost(now);
            }
        }
        self.chain.step(now, &slots)
    }

    fn ratio_ok(&self, size: Size) -> bool {
        let ratio = f64::from(size.width) / f64::from(size.height.max(1));
        ratio >= self.ratio.0 && ratio <= self.ratio.1
    }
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
    fn run(&mut self, target: Target, mut settings: Settings) -> Result<Option<EndReason>, String> {
        if self.stopped.load(Ordering::Acquire) {
            return Ok(None);
        }
        let spec = settings.chain.take();
        let graphics = Graphics::new().map_err(|error| format!("初始化 D3D11 失败：{error}"))?;
        let capture = match Capture::open(&graphics, target, Some(settings.cursor), Some(settings.fps)) {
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
        let mut nv12: Option<Nv12> = None;
        let mut follow = spec.map(|spec| Follow::new(spec, target));
        // 多窗口顺序切换时定格 / 等待期间没有 capture
        let mut capture = Some(capture);
        let mut scan_at = Instant::now() + SCAN;
        while !self.stopped.load(Ordering::Acquire) {
            if let Some(follow) = follow.as_mut().filter(|_| Instant::now() >= scan_at) {
                let now = Instant::now();
                let was_waiting = follow.chain.waiting();
                let step = follow.tick(now);
                if !follow.chain.capturing() && capture.is_some() {
                    // 正在共享的藏起来了 / 换了窗口：把还没读的那帧发出去，然后定格
                    if let Some(nv12) = nv12.as_mut() {
                        self.send_all(&graphics, nv12, &ring, gen, &mut seq)?;
                    }
                    capture = None;
                    follow.capturing = None;
                    self.chain_event(follow, None, "hold", None, None);
                }
                match step {
                    Step::Keep | Step::Hold => {}
                    Step::Wait => {
                        let why = follow.why(now);
                        if !was_waiting || follow.why != Some(why) {
                            follow.why = Some(why);
                            self.chain_event(follow, None, "wait", None, Some(why));
                        }
                    }
                    Step::Stop => return Ok(Some(EndReason::Timeout)),
                    Step::Switch(i) => {
                        match self.open(&graphics, follow, i, &settings) {
                            Ok(opened) => {
                                // 换成功了：旧窗口还没读的帧先按旧的共享内存发完（比新窗口的早），再关旧的
                                if capture.is_some() {
                                    if let Some(nv12) = nv12.as_mut() {
                                        self.send_all(&graphics, nv12, &ring, gen, &mut seq)?;
                                    }
                                }
                                rate = Rate::for_capture(settings.fps, opened.paced);
                                capture = Some(opened);
                                follow.chain.switched(i);
                                follow.capturing = follow.binder.window(i);
                                follow.why = None;
                                self.chain_event(follow, Some(i), "live", None, None);
                            }
                            Err(reason) => {
                                follow.binder.failed(i, now);
                                // 正式版看不到 eprintln：告诉页面，在控制台记一行 [share]
                                self.chain_event(follow, Some(i), "skip", Some(reason), None);
                            }
                        }
                    }
                }
                scan_at = now + if capture.is_some() { SCAN } else { SCAN_IDLE };
            }
            let Some(current) = capture.as_mut() else {
                // 定格 / 等待：没有窗口可抓，等下一次扫描
                thread::sleep(Duration::from_millis(50));
                continue;
            };
            let next = match current.next(&graphics) {
                Ok(Next::Closed) => Err(None),
                Ok(next) => Ok(next),
                Err(_) if current.is_closed() => Err(None),
                Err(error) => Err(Some(format!("抓取画面失败：{error}"))),
            };
            let sample = match next {
                Ok(Next::Frame(sample)) => sample,
                Ok(_) => {
                    // 一阵没新帧（画面不动、窗口最小化、帧池刚重建）：把还没读的那帧发出去，不让最后一帧卡在显卡里
                    if let Some(nv12) = nv12.as_mut() {
                        self.send_all(&graphics, nv12, &ring, gen, &mut seq)?;
                    }
                    continue;
                }
                Err(error) => {
                    let Some(follow) = follow.as_mut() else {
                        return match error {
                            None => Ok(Some(EndReason::Closed)),
                            Some(error) => Err(error),
                        };
                    };
                    // 多窗口顺序切换：不结束共享，定格，马上扫一次决定换哪个
                    if let Some(error) = error {
                        eprintln!("[screencap] {error}");
                    }
                    if let Some(nv12) = nv12.as_mut() {
                        self.send_all(&graphics, nv12, &ring, gen, &mut seq)?;
                    }
                    capture = None;
                    follow.capturing = None;
                    follow.chain.lost(Instant::now());
                    self.chain_event(follow, None, "hold", None, None);
                    scan_at = Instant::now();
                    continue;
                }
            };
            if !rate.accepts(sample.ts_us) {
                continue;
            }
            let output = fit(sample.size);
            if nv12.as_ref().map_or(true, |nv12| (nv12.input, nv12.size) != (sample.size, output)) {
                // 尺寸变了（含换了窗口）：先把旧尺寸还没读的帧按旧的共享内存发完，再换
                if let Some(old) = nv12.as_mut() {
                    self.send_all(&graphics, old, &ring, gen, &mut seq)?;
                }
                if output != size {
                    size = output;
                    gen += 1;
                    let Some(new_ring) = self.buffers(gen, size)? else {
                        return Ok(None);
                    };
                    ring = new_ring;
                }
                nv12 = Some(Nv12::new(&graphics, sample.size, output).map_err(|error| format!("创建 NV12 纹理失败：{error}"))?);
            }
            let Some(current) = nv12.as_mut() else { continue };
            if current.unread() >= 2 {
                self.send_oldest(&graphics, current, &ring, gen, &mut seq)?;
            }
            let texture = sample.texture().map_err(|error| format!("取捕获纹理失败：{error}"))?;
            current
                .stage(&graphics, &texture, sample.ts_us)
                .map_err(|error| format!("转换捕获画面失败：{error}"))?;
            // stage 已把用到这帧纹理的命令提交给显卡，可以归还了
            drop(texture);
            drop(sample);
            // 两套都有了：发上一帧（显卡早就做完了，不用等）
            if current.unread() >= 2 {
                self.send_oldest(&graphics, current, &ring, gen, &mut seq)?;
            }
        }
        Ok(None)
    }

    /// 多窗口顺序切换：打开第 i 项现在的窗口。打不开（受保护的窗口等）、宽高比超出服务器范围的返回 None，
    /// 由调用方标记这一项 RETRY 以后再试，不让整个共享失败
    fn open(&self, graphics: &Graphics, follow: &Follow, i: usize, settings: &Settings) -> Result<Capture, &'static str> {
        let (handle, pid) = follow.binder.window(i).ok_or("窗口没开着")?;
        match Capture::open(graphics, Target::Window { handle, pid }, Some(settings.cursor), Some(settings.fps)) {
            Ok(capture) if follow.ratio_ok(capture.size) => Ok(capture),
            Ok(capture) => {
                eprintln!("[screencap] 第 {} 项窗口的宽高比 {:?} 超出服务器范围，跳过", i + 1, capture.size);
                Err("窗口的宽高比超出服务器允许的范围")
            }
            Err(error) => {
                eprintln!("[screencap] 打不开第 {} 项窗口：{error}", i + 1);
                Err("系统不让抓这个窗口的画面")
            }
        }
    }

    fn chain_event(
        &self,
        follow: &Follow,
        index: Option<usize>,
        state: &'static str,
        reason: Option<&'static str>,
        why: Option<&'static str>,
    ) {
        let window = index.and_then(|i| follow.binder.window(i));
        let _ = self.window.emit_to(
            crate::desktop::MAIN,
            "share-chain",
            ChainEvent {
                session: self.session,
                index,
                total: follow.binder.len(),
                state,
                reason,
                why,
                hwnd: window.map(|w| w.0),
                pid: window.map(|w| w.1),
                title: index.map_or("", |i| follow.binder.title(i)),
            },
        );
    }

    fn send_all(&self, graphics: &Graphics, nv12: &mut Nv12, ring: &Mapping, gen: u64, seq: &mut u64) -> Result<(), String> {
        while nv12.unread() > 0 {
            self.send_oldest(graphics, nv12, ring, gen, seq)?;
        }
        Ok(())
    }

    fn send_oldest(&self, graphics: &Graphics, nv12: &mut Nv12, ring: &Mapping, gen: u64, seq: &mut u64) -> Result<(), String> {
        let size = nv12.size;
        let Some((luma, chroma, ts_us)) = nv12
            .read_oldest(graphics)
            .map_err(|error| format!("读回捕获纹理失败：{error}"))?
        else {
            return Ok(());
        };
        let slot = (*seq % SLOTS as u64) as usize;
        if !self.stopped.load(Ordering::Acquire) && ring.write(slot, &luma, &chroma) {
            self.frames
                .send(Frame {
                    slot,
                    gen,
                    seq: *seq,
                    width: size.width,
                    height: size.height,
                    stride: size.width as usize,
                    ts_us,
                })
                .map_err(|error| error.to_string())?;
            *seq += 1;
        }
        Ok(())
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
    /// NV12：亮度 width×height，紧跟交错色度（每行 width 字节，height/2 行）
    fn write(&self, slot: usize, luma: &Mapped<'_>, chroma: &Mapped<'_>) -> bool {
        if luma.size != self.size || luma.row != self.size.width as usize || chroma.row != luma.row {
            return false;
        }
        let guard = self.addresses.lock().unwrap_or_else(|error| error.into_inner());
        let Some(&address) = guard.as_ref().and_then(|addresses| addresses.get(slot)) else {
            return false;
        };
        let pointer = address as *mut u8;
        let row = luma.row;
        let rows = luma.rows().chain(chroma.rows()).enumerate();
        for (y, line) in rows {
            // SAFETY: 映射按 nv12_bytes = width×height×3/2 创建：亮度 height 行 + 色度 height/2 行，每行 width 字节，
            // 两个平面的行宽已核对等于 width；锁保证 UI 线程在整帧写完前不能关闭映射。
            unsafe { ptr::copy_nonoverlapping(line.as_ptr(), pointer.add(y * row), row) };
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
                    env.CreateSharedBuffer(size.nv12_bytes() as u64)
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
