//! 共享屏幕时屏幕顶部居中的小条（「正在共享 · 时长 · 停止」）。
//! 代替 WebView2 自己弹的那个带任务栏图标的「正在共享你的屏幕」窗口。
//!
//! 一个透明、置顶、不进任务栏和 Alt+Tab、点了也不抢焦点的小窗口，摆在被共享的那块屏幕（共享窗口时是那个窗口所在的屏幕）顶部正中。
//! 不会被录进共享出去的画面（WDA_EXCLUDEFROMCAPTURE）。大小跟着内容走：小条页面量好自己多大，调 sharebar_resize。
//!
//! 主窗口开始共享时 sharebar_open，停的时候 sharebar_close；小条里点「停止」只是告诉主窗口（sharebar-action 事件），由主窗口去停。
//! 小条页面只能调 sharebar_ready / sharebar_resize / sharebar_action（见 capabilities/sharebar.json）。

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "sharebar";
/// 刚建好时的大小（逻辑像素），页面量好后会改
const W: f64 = 300.0;
const H: f64 = 56.0;
/// 离屏幕（工作区）顶边的距离（逻辑像素）
#[cfg_attr(not(windows), allow(dead_code))]
const TOP: f64 = 6.0;

/// 小条摆在哪块屏幕：共享窗口时给窗口句柄，共享屏幕时给屏幕上的一个点（物理像素）
#[derive(Default, Clone, Copy)]
struct Anchor {
    hwnd: Option<i64>,
    point: Option<(i32, i32)>,
}

#[derive(Default)]
pub struct ShareBar {
    anchor: Mutex<Anchor>,
    /// 页面要的大小（逻辑像素）
    size: Mutex<(f64, f64)>,
    lock: tokio::sync::Mutex<()>,
}

#[tauri::command]
pub async fn sharebar_open(app: AppHandle, state: State<'_, ShareBar>, hwnd: Option<i64>, x: Option<i32>, y: Option<i32>) -> Result<(), String> {
    let _g = state.lock.lock().await;
    *state.anchor.lock().unwrap() = Anchor { hwnd, point: x.zip(y) };
    let w = match app.get_webview_window(LABEL) {
        Some(w) => w,
        None => {
            *state.size.lock().unwrap() = (W, H);
            create(&app)?
        }
    };
    place(&state, &w)
}

#[tauri::command]
pub async fn sharebar_close(app: AppHandle, state: State<'_, ShareBar>) -> Result<(), String> {
    let _g = state.lock.lock().await;
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
    Ok(())
}

/// 小条页面订阅好了，让主窗口把现在的状态推一次
#[tauri::command]
pub fn sharebar_ready(app: AppHandle) {
    let _ = app.emit_to(crate::desktop::MAIN, "sharebar-ready", ());
}

/// 小条页面量好的大小（逻辑像素，含阴影的留白）
#[tauri::command]
pub async fn sharebar_resize(app: AppHandle, state: State<'_, ShareBar>, width: f64, height: f64) -> Result<(), String> {
    if !(width.is_finite() && height.is_finite()) {
        return Err("大小不对".into());
    }
    let _g = state.lock.lock().await;
    *state.size.lock().unwrap() = (width.clamp(40.0, 600.0), height.clamp(20.0, 120.0));
    match app.get_webview_window(LABEL) {
        Some(w) => place(&state, &w),
        None => Ok(()),
    }
}

/// 小条上点了按钮（现在只有 stop），转给主窗口
#[tauri::command]
pub fn sharebar_action(app: AppHandle, action: String) -> Result<(), String> {
    if action != "stop" {
        return Err("不认识的操作".into());
    }
    app.emit_to(crate::desktop::MAIN, "sharebar-action", action).map_err(|e| e.to_string())
}

fn place(state: &ShareBar, w: &tauri::WebviewWindow) -> Result<(), String> {
    let anchor = *state.anchor.lock().unwrap();
    let size = *state.size.lock().unwrap();
    imp::place(w, anchor.hwnd, anchor.point, size)
}

fn create(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    // 浏览器参数必须和主窗口一模一样，不然 WebView2 不让两个窗口共用同一份数据目录
    let args = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == crate::desktop::MAIN)
        .and_then(|w| w.additional_browser_args.clone());
    let mut b = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Stoat 正在共享")
        .inner_size(W, H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        // 点「停止」不会把焦点从正在用的程序抢过来
        .focusable(false)
        .visible(false);
    #[cfg(windows)]
    {
        b = b.no_redirection_bitmap(true);
    }
    if let Some(a) = args {
        b = b.additional_browser_args(&a);
    }
    let w = b.build().map_err(|e| e.to_string())?;
    imp::exclude_from_capture(&w);
    imp::tool_window(&w);
    Ok(w)
}

/// 主窗口关掉时一起关
pub fn close_with_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

#[cfg(windows)]
mod imp {
    use super::TOP;
    use windows_sys::Win32::Foundation::{HWND, POINT};
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTOPRIMARY};
    use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, IsWindow, SetWindowDisplayAffinity, SetWindowLongW, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW,
        WDA_EXCLUDEFROMCAPTURE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    fn raw(w: &tauri::WebviewWindow) -> Option<HWND> {
        w.hwnd().ok().map(|h| h.0 as HWND)
    }

    fn monitor(hwnd: Option<i64>, point: Option<(i32, i32)>) -> HMONITOR {
        unsafe {
            if let Some(h) = hwnd.map(|h| h as HWND).filter(|h| IsWindow(*h) != 0) {
                return MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
            }
            match point {
                Some((x, y)) => MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST),
                None => MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY),
            }
        }
    }

    pub fn place(w: &tauri::WebviewWindow, hwnd: Option<i64>, point: Option<(i32, i32)>, (lw, lh): (f64, f64)) -> Result<(), String> {
        let me = raw(w).ok_or("小条窗口还没准备好")?;
        unsafe {
            let mon = monitor(hwnd, point);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(mon, &mut mi) == 0 {
                return Err("找不到屏幕".into());
            }
            // 工作区：任务栏在顶上时不压住它
            let r = mi.rcWork;
            let (mut dx, mut dy) = (96u32, 96u32);
            let scale = if GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) == 0 && dx > 0 { dx as f64 / 96.0 } else { 1.0 };
            let cw = ((lw * scale).ceil() as i32).min(r.right - r.left);
            let ch = (lh * scale).ceil() as i32;
            let x = r.left + (r.right - r.left - cw) / 2;
            let y = r.top + (TOP * scale).round() as i32;
            if SetWindowPos(me, HWND_TOPMOST, x, y, cw, ch, SWP_NOACTIVATE | SWP_SHOWWINDOW) == 0 {
                return Err("摆放小条失败".into());
            }
        }
        Ok(())
    }

    /// 自己不出现在共享出去的画面里（Windows 10 2004 以后才有，老系统上没效果）
    pub fn exclude_from_capture(w: &tauri::WebviewWindow) {
        if let Some(h) = raw(w) {
            unsafe {
                SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE);
            }
        }
    }

    /// 不进任务栏和 Alt+Tab，点了也不激活（不抢正在用的程序的焦点）
    pub fn tool_window(w: &tauri::WebviewWindow) {
        if let Some(h) = raw(w) {
            unsafe {
                let ex = GetWindowLongW(h, GWL_EXSTYLE) as u32;
                SetWindowLongW(h, GWL_EXSTYLE, ((ex & !WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as i32);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn place(w: &tauri::WebviewWindow, _: Option<i64>, _: Option<(i32, i32)>, size: (f64, f64)) -> Result<(), String> {
        let _ = w.set_size(tauri::LogicalSize::new(size.0, size.1));
        w.show().map_err(|e| e.to_string())
    }
    pub fn exclude_from_capture(_: &tauri::WebviewWindow) {}
    pub fn tool_window(_: &tauri::WebviewWindow) {}
}
