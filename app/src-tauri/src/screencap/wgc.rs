//! WGC 的回调只唤醒抓取线程。帧池、纹理和设备由抓取线程创建、读取和关闭。

use super::{
    gpu::{Graphics, Mapped, Readback, Size},
    sources::{Status, Target},
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    time::Duration,
};
use windows::{
    core::{factory, Error, Interface, Result},
    Foundation::{TimeSpan, TypedEventHandler},
    Graphics::{
        Capture::{Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
        DirectX::DirectXPixelFormat,
        SizeInt32,
    },
    Win32::{
        Foundation::{E_FAIL, HWND},
        Graphics::Gdi::HMONITOR,
        System::WinRT::{Direct3D11::IDirect3DDxgiInterfaceAccess, Graphics::Capture::IGraphicsCaptureItemInterop},
    },
};

const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
const POOL_SIZE: i32 = 2;
const WAIT: Duration = Duration::from_millis(50);

fn size_of(size: SizeInt32) -> Option<Size> {
    (size.Width > 0 && size.Height > 0).then_some(Size {
        width: size.Width as u32,
        height: size.Height as u32,
    })
}

pub(super) struct Sample {
    frame: Direct3D11CaptureFrame,
    pub(super) size: Size,
    pub(super) ts_us: u64,
}

impl Drop for Sample {
    fn drop(&mut self) {
        let _ = self.frame.Close();
    }
}

pub(super) enum Next {
    Frame(Sample),
    Idle,
    Closed,
}

pub(super) struct Capture {
    target: Target,
    item: GraphicsCaptureItem,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    closed: Arc<AtomicBool>,
    wake: mpsc::Receiver<()>,
    close_token: Option<i64>,
    frame_token: Option<i64>,
    pub(super) size: Size,
    readback: Option<(Size, Size, Readback)>,
}

impl Capture {
    /// cursor 为 None 时是缩略图，只在系统允许时隐藏光标。
    /// fps：让系统最多按这个帧率给帧（None = 不限，缩略图用）。
    pub(super) fn open(graphics: &Graphics, target: Target, cursor: Option<bool>, fps: Option<u32>) -> Result<Self> {
        if !GraphicsCaptureSession::IsSupported()? {
            return Err(Error::new(E_FAIL, "当前桌面不支持 Windows Graphics Capture"));
        }
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        // SAFETY: 使用 WGC 的工厂接口，HWND/HMONITOR 只作为句柄交给系统校验。
        let item: GraphicsCaptureItem = unsafe {
            match target {
                Target::Window { handle, .. } => interop.CreateForWindow(HWND(handle as *mut _))?,
                Target::Screen { handle, .. } => interop.CreateForMonitor(HMONITOR(handle as *mut _))?,
            }
        };
        let initial = item.Size()?;
        let size = size_of(initial).ok_or_else(|| Error::new(E_FAIL, "捕获源没有有效尺寸"))?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&graphics.winrt, FORMAT, POOL_SIZE, initial)?;
        let session = pool.CreateCaptureSession(&item).inspect_err(|_| {
            let _ = pool.Close();
        })?;
        let (tx, wake) = mpsc::sync_channel(1);
        let mut capture = Self {
            target,
            item,
            pool,
            session,
            closed: Arc::new(AtomicBool::new(false)),
            wake,
            close_token: None,
            frame_token: None,
            size,
            readback: None,
        };
        let closed = Arc::clone(&capture.closed);
        let closed_tx = tx.clone();
        capture.close_token = Some(capture.item.Closed(&TypedEventHandler::new(move |_, _| {
            closed.store(true, Ordering::Release);
            let _ = closed_tx.try_send(());
            Ok(())
        }))?);
        capture.frame_token = Some(capture.pool.FrameArrived(&TypedEventHandler::new(move |_, _| {
            let _ = tx.try_send(());
            Ok(())
        }))?);
        // 老系统或没有关闭边框的授权时，接受系统默认的边框。
        let _ = capture.session.SetIsBorderRequired(false);
        let cursor_result = capture.session.SetIsCursorCaptureEnabled(cursor.unwrap_or(false));
        if cursor == Some(false) {
            cursor_result?;
        }
        if let Some(fps) = fps.filter(|&fps| fps > 0) {
            // 在源头限速：不设的话被共享窗口每出一帧（120/144 Hz 的游戏就是每秒一百多帧），系统都要把整幅画面
            // 拷进帧池，再由 Rate 丢掉多余的，白占显卡。Windows 11 24H2 起才有这个属性，老系统上失败就忽略。
            // 只设到帧间隔的 3/4：系统只在刷新点出帧，正好设 1/fps 的话 75 Hz 屏上最近的刷新点是 40 ms，
            // 30 帧会掉成 25 帧；留点余量让系统多给一点，再由 Rate 精确限到 fps。单位 100 ns。
            let _ = capture.session.SetMinUpdateInterval(TimeSpan {
                Duration: 10_000_000 * 3 / 4 / i64::from(fps),
            });
        }
        capture.session.StartCapture()?;
        Ok(capture)
    }

    pub(super) fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Acquire) || self.target.status() == Status::Closed
    }

    pub(super) fn next(&mut self, graphics: &Graphics) -> Result<Next> {
        let signaled = self.wake.recv_timeout(WAIT).is_ok();
        let status = self.target.status();
        if self.closed.load(Ordering::Acquire) || status == Status::Closed {
            return Ok(Next::Closed);
        }
        if !signaled {
            return Ok(Next::Idle);
        }
        let mut latest = None;
        for _ in 0..POOL_SIZE {
            match self.pool.TryGetNextFrame() {
                Ok(frame) => {
                    if let Some(old) = latest.replace(frame) {
                        let _ = old.Close();
                    }
                }
                // windows-rs 把 WinRT 返回的空帧转换为 Error::empty()。
                Err(error) if error.code() == Error::empty().code() => break,
                Err(error) => {
                    if let Some(old) = latest {
                        let _ = old.Close();
                    }
                    return Err(error);
                }
            }
        }
        let Some(frame) = latest else { return Ok(Next::Idle) };
        let mut sample = Sample {
            frame,
            size: self.size,
            ts_us: 0,
        };
        if status == Status::Minimized {
            return Ok(Next::Idle);
        }
        let content = sample.frame.ContentSize()?;
        let Some(size) = size_of(content) else {
            return Ok(Next::Idle);
        };
        if size != self.size {
            // 改大小那一帧可能被旧纹理裁掉，先归还，再用新尺寸建池。
            drop(sample);
            self.pool.Recreate(&graphics.winrt, FORMAT, POOL_SIZE, content)?;
            self.size = size;
            self.readback = None;
            return Ok(Next::Idle);
        }
        sample.ts_us = (sample.frame.SystemRelativeTime()?.Duration.max(0) / 10) as u64;
        Ok(Next::Frame(sample))
    }

    pub(super) fn read<'a>(&'a mut self, graphics: &'a Graphics, sample: &Sample, output: Size) -> Result<Mapped<'a>> {
        let access: IDirect3DDxgiInterfaceAccess = sample.frame.Surface()?.cast()?;
        // SAFETY: 帧与 D3D11 设备来自同一个帧池，获取其仍保有的纹理接口。
        let texture = unsafe { access.GetInterface()? };
        if self
            .readback
            .as_ref()
            .map_or(true, |(src, out, _)| (*src, *out) != (sample.size, output))
        {
            self.readback = Some((sample.size, output, Readback::new(graphics, sample.size, output)?));
        }
        let (_, _, readback) = self
            .readback
            .as_mut()
            .ok_or_else(|| Error::new(E_FAIL, "没有可用的读回纹理"))?;
        readback.map(graphics, &texture)
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        if let Some(token) = self.close_token {
            let _ = self.item.RemoveClosed(token);
        }
        if let Some(token) = self.frame_token {
            let _ = self.pool.RemoveFrameArrived(token);
        }
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

pub(super) struct Rate {
    step: u64,
    next: u64,
}

impl Rate {
    pub(super) fn new(fps: u32) -> Self {
        Self {
            step: (1_000_000 / u64::from(fps)).max(1),
            next: 0,
        }
    }

    pub(super) fn accepts(&mut self, ts_us: u64) -> bool {
        // 留一点合成时钟抖动余量，维持累计节拍，避免在 60 Hz 上把 30 fps 损成 20 fps。
        let margin = (self.step / 10).min(1_000);
        if ts_us.saturating_add(margin) < self.next {
            return false;
        }
        self.next = self
            .next
            .saturating_add(self.step)
            .max(ts_us.saturating_add(self.step - margin));
        true
    }
}
