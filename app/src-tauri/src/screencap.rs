//! 屏幕共享：界面自己选窗口或屏幕，Rust 抓取后用 WebView2 共享内存送回 BGRA。

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle};

#[cfg(windows)]
mod gpu;
#[cfg(windows)]
pub(crate) mod sources;
#[cfg(all(test, windows))]
#[path = "../tests/screencap/probe.rs"]
mod tests;
#[cfg(windows)]
mod transport;
#[cfg(windows)]
mod wgc;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    id: String,
    kind: &'static str,
    title: String,
    app: Option<String>,
    pid: Option<u32>,
    icon: Option<String>,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    primary: bool,
}

#[derive(Serialize)]
pub struct Thumb {
    id: String,
    data: String,
}

#[derive(Serialize)]
pub struct Frame {
    slot: usize,
    gen: u64,
    seq: u64,
    width: u32,
    height: u32,
    stride: usize,
    ts_us: u64,
}

#[tauri::command]
pub fn share_sources() -> Vec<Source> {
    #[cfg(windows)]
    {
        sources::list()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

#[tauri::command]
pub async fn share_thumbs(ids: Vec<String>, max_w: u32, on_thumb: Channel<Thumb>) -> Result<(), String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            if ids.is_empty() || max_w == 0 {
                return;
            }
            let Ok(graphics) = gpu::Graphics::new() else { return };
            for id in ids {
                if let Ok(data) = thumbnail(&graphics, &id, max_w) {
                    if on_thumb.send(Thumb { id, data }).is_err() {
                        break;
                    }
                }
            }
        })
        .await
        .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (ids, max_w, on_thumb);
        Err("只支持 Windows".into())
    }
}

#[cfg(windows)]
fn thumbnail(graphics: &gpu::Graphics, id: &str, max_w: u32) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use image::{codecs::jpeg::JpegEncoder, ExtendedColorType};
    use std::time::{Duration, Instant};

    let target = sources::resolve(id).ok_or("找不到缩略图源")?;
    if target.status() != sources::Status::Ready {
        return Err("缩略图源不可用".into());
    }
    let mut capture = wgc::Capture::open(graphics, target, None, None).map_err(|e| format!("启动缩略图抓取失败：{e}"))?;
    let until = Instant::now() + Duration::from_millis(750);
    while Instant::now() < until {
        match capture.next(graphics).map_err(|e| format!("获取缩略图失败：{e}"))? {
            wgc::Next::Idle => {}
            wgc::Next::Closed => return Err("缩略图源已关闭".into()),
            wgc::Next::Frame(sample) => {
                let size = sample.size.fit(max_w, sample.size.height, false);
                let mapped = capture
                    .read(graphics, &sample, size)
                    .map_err(|e| format!("读回缩略图失败：{e}"))?;
                let mut rgb = Vec::with_capacity(size.width as usize * size.height as usize * 3);
                for px in mapped.rows().flat_map(|row| row.chunks_exact(4)) {
                    rgb.extend_from_slice(&[px[2], px[1], px[0]]);
                }
                drop(mapped);
                drop(sample);
                drop(capture);
                let mut jpeg = Vec::new();
                JpegEncoder::new_with_quality(&mut jpeg, 80)
                    .encode(&rgb, size.width, size.height, ExtendedColorType::Rgb8)
                    .map_err(|e| e.to_string())?;
                return Ok(format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg)));
            }
        }
    }
    Err("等待缩略图超时".into())
}

#[tauri::command]
pub async fn share_start(
    app: AppHandle,
    id: String,
    fps: u32,
    max_w: u32,
    max_h: u32,
    // 像素总量上限（服务器的视频画面限制，超了会被移出语音）；None / 0 = 不限
    max_pixels: Option<u64>,
    cursor: bool,
    on_frame: Channel<Frame>,
) -> Result<u64, String> {
    #[cfg(windows)]
    {
        if fps == 0 || max_w < 2 || max_h < 2 {
            return Err("需要正帧率，且最大宽高至少为 2".into());
        }
        let target = sources::resolve(&id).ok_or("找不到共享源")?;
        transport::start(
            app,
            target,
            transport::Settings {
                fps,
                max_w,
                max_h,
                max_pixels: max_pixels.unwrap_or(0),
                cursor,
            },
            on_frame,
        )
        .await
    }
    #[cfg(not(windows))]
    {
        let _ = (app, id, fps, max_w, max_h, max_pixels, cursor, on_frame);
        Err("只支持 Windows".into())
    }
}

#[tauri::command]
pub async fn share_stop(app: AppHandle, session: u64) -> Result<(), String> {
    #[cfg(windows)]
    {
        transport::stop(app, session).await
    }
    #[cfg(not(windows))]
    {
        let _ = (app, session);
        Err("只支持 Windows".into())
    }
}

/// 由主窗口事件在 UI 线程上调用，销毁窗口时也能关掉已经投递过的共享内存。
pub fn close_with_main() {
    #[cfg(windows)]
    transport::close();
}
