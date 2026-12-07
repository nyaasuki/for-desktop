//! 屏幕共享：界面自己选窗口或屏幕，Rust 抓取后用 WebView2 共享内存送回 BGRA。

use serde::{Deserialize, Serialize};
use tauri::{ipc::Channel, AppHandle};

#[cfg(any(windows, test))]
mod chain;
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
    /// 程序完整路径（小写）和窗口类名：多窗口顺序切换认「同一个窗口」用（窗口才有）
    exe: Option<String>,
    cls: Option<String>,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    primary: bool,
}

/// 多窗口顺序切换里的一项（页面传来的，排在前面的优先）
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChainItem {
    /// 现在开着的窗口（window:句柄）；没有 = 开始时没开着，开了会自动接上
    id: Option<String>,
    /// 程序完整路径（小写），拿不到是空的
    exe: Option<String>,
    cls: String,
    title: String,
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
    // 多窗口顺序切换：排好的窗口（2–6 个），id 是开始时共享的那一项；只共享一个窗口时也传 1 个（关了等它回来）
    chain: Option<Vec<ChainItem>>,
    // 服务器允许的宽高比范围（宽 / 高），换窗口时查；None = 不限
    min_ratio: Option<f64>,
    max_ratio: Option<f64>,
    on_frame: Channel<Frame>,
) -> Result<u64, String> {
    #[cfg(windows)]
    {
        if fps == 0 || max_w < 2 || max_h < 2 {
            return Err("需要正帧率，且最大宽高至少为 2".into());
        }
        let target = sources::resolve(&id).ok_or("找不到共享源")?;
        let chain = match chain {
            None => None,
            Some(items) => Some(chain_spec(items, target, min_ratio, max_ratio)?),
        };
        transport::start(
            app,
            target,
            transport::Settings {
                fps,
                max_w,
                max_h,
                max_pixels: max_pixels.unwrap_or(0),
                cursor,
                chain,
            },
            on_frame,
        )
        .await
    }
    #[cfg(not(windows))]
    {
        let _ = (app, id, fps, max_w, max_h, max_pixels, cursor, chain, min_ratio, max_ratio, on_frame);
        Err("只支持 Windows".into())
    }
}

#[cfg(windows)]
fn chain_spec(
    items: Vec<ChainItem>,
    target: sources::Target,
    min_ratio: Option<f64>,
    max_ratio: Option<f64>,
) -> Result<transport::ChainSpec, String> {
    // 1 个 = 只共享一个窗口：关了不马上停，等它（同程序、同类名、同标题）回来，和多窗口全关了一样
    if !(1..=chain::CHAIN_MAX).contains(&items.len()) {
        return Err(format!("多窗口最多 {} 个", chain::CHAIN_MAX));
    }
    let single = items.len() == 1;
    let sources::Target::Window { handle: start, .. } = target else {
        return Err("多窗口只能排窗口".into());
    };
    let mut bound = Vec::new();
    let mut current = None;
    let mut list = Vec::with_capacity(items.len());
    for (i, item) in items.into_iter().enumerate() {
        // 开始时开着的直接绑定（算「开始时就开着」）；已经关了的当成没开着，之后按程序和类名去认
        if let Some(sources::Target::Window { handle, pid }) = item.id.as_deref().and_then(sources::resolve) {
            if !bound.iter().any(|&(_, h, _)| h == handle) {
                bound.push((i, handle, pid));
                if handle == start && current.is_none() {
                    current = Some(i);
                }
            }
        }
        list.push(chain::Item {
            exe: item.exe.filter(|exe| !exe.is_empty()).map(|exe| exe.to_lowercase()),
            cls: item.cls,
            title: item.title,
            exact_title: single,
        });
    }
    Ok(transport::ChainSpec {
        items: list,
        bound,
        current: current.ok_or("开始共享的窗口不在排好的顺序里")?,
        ratio: (
            min_ratio.filter(|r| r.is_finite()).unwrap_or(0.0),
            max_ratio.filter(|r| r.is_finite()).unwrap_or(f64::INFINITY),
        ),
    })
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
