//! 自己画的消息通知：屏幕右下角（任务栏上方）一个透明、置顶、不进任务栏、不抢焦点的小窗口，里面是通知卡片。
//! 代替 Windows 系统通知，样子和客户端一致，带「已读」「打开」按钮。
//!
//! 主窗口（lib/toast.ts）决定显示哪些卡片，用 toast-state 事件推过来；通知窗口（screens/toast/）只管画、计时，
//! 量好自己内容的高度后调 toast_layout，这里按高度把窗口摆到主显示器工作区的右下角（高度 0 就藏起来）。
//! 卡片上点了按钮、或者到时间了，通知窗口调 toast_action，这里转给主窗口（通知窗口别的都调不了，见 capabilities/toast.json）。
//!
//! 显示、摆位置都直接调 Win32（SWP_NOACTIVATE），不走 Tauri 的 show()：那个会把窗口激活，抢走正在打字的输入框。
//! 录屏、共享屏幕时不把通知（别人的消息）录进去。全屏游戏、演示模式下不弹（toast_can_show）。

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "toast";
/// 窗口宽度（逻辑像素）：卡片 360 + 两边各 12 的阴影位置
const W: f64 = 384.0;
/// 离工作区右边、下边的距离（逻辑像素）
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
const MARGIN: f64 = 4.0;

#[derive(Default)]
pub struct Toast {
    creating: tokio::sync::Mutex<()>,
    shown: AtomicBool,
}

/// 现在适不适合弹通知：全屏游戏、演示模式、系统说「忙」的时候不弹
#[tauri::command]
pub fn toast_can_show() -> bool {
    imp::can_show()
}

/// 主窗口要弹通知前调：窗口还没有就建一个（建好、页面准备好后会发 toast-ready 给主窗口）
#[tauri::command]
pub async fn toast_open(app: AppHandle, state: tauri::State<'_, Toast>) -> Result<(), String> {
    let _g = state.creating.lock().await;
    if app.get_webview_window(LABEL).is_none() {
        create(&app)?;
    }
    Ok(())
}

/// 通知窗口页面订阅好了，让主窗口把现在的卡片推过来
#[tauri::command]
pub fn toast_ready(app: AppHandle) {
    let _ = app.emit_to(crate::desktop::MAIN, "toast-ready", ());
}

/// 通知窗口量好了内容高度（逻辑像素）：按高度摆到右下角；0 就藏起来
#[tauri::command]
pub fn toast_layout(app: AppHandle, state: tauri::State<'_, Toast>, height: f64) -> Result<(), String> {
    let Some(w) = app.get_webview_window(LABEL) else { return Ok(()) };
    if height <= 0.0 || !height.is_finite() {
        state.shown.store(false, Ordering::SeqCst);
        imp::hide(&w);
        return Ok(());
    }
    state.shown.store(true, Ordering::SeqCst);
    imp::place(&w, height.min(900.0))
}

/// 卡片上的操作（open / read / close），转给主窗口
#[tauri::command]
pub fn toast_action(app: AppHandle, id: String, action: String) {
    if !matches!(action.as_str(), "open" | "read" | "close") || id.len() > 64 {
        return;
    }
    let _ = app.emit_to(crate::desktop::MAIN, "toast-action", serde_json::json!({ "id": id, "action": action }));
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
        .title("Stoat 通知")
        .inner_size(W, 120.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false);
    #[cfg(windows)]
    {
        b = b.no_redirection_bitmap(true);
    }
    // Mac：切到别的桌面（空间）也能看到
    #[cfg(target_os = "macos")]
    {
        b = b.visible_on_all_workspaces(true);
    }
    if let Some(a) = args {
        b = b.additional_browser_args(&a);
    }
    let w = b.build().map_err(|e| e.to_string())?;
    imp::exclude_from_capture(&w);
    imp::tool_window(&w);
    Ok(w)
}

/// 主窗口关掉时一起关，不然程序退不掉
pub fn close_with_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

#[cfg(windows)]
mod imp {
    use super::{MARGIN, W};
    use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTOPRIMARY};
    use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows_sys::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_ACCEPTS_NOTIFICATIONS, QUNS_APP, QUNS_NOT_PRESENT, QUNS_QUIET_TIME};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetWindowDisplayAffinity, SetWindowLongW, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW,
        SW_HIDE, WDA_EXCLUDEFROMCAPTURE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    fn raw(w: &tauri::WebviewWindow) -> Option<HWND> {
        w.hwnd().ok().map(|h| h.0 as HWND)
    }

    pub fn can_show() -> bool {
        let mut s = 0;
        // 拿不到就当可以弹。QUIET_TIME 是新装系统头一个小时，不管它
        if unsafe { SHQueryUserNotificationState(&mut s) } != 0 {
            return true;
        }
        matches!(s, QUNS_ACCEPTS_NOTIFICATIONS | QUNS_QUIET_TIME | QUNS_APP | QUNS_NOT_PRESENT)
    }

    pub fn place(w: &tauri::WebviewWindow, height: f64) -> Result<(), String> {
        let me = raw(w).ok_or("通知窗口还没准备好")?;
        unsafe {
            // 主显示器的工作区（不含任务栏），按它的缩放算窗口大小
            let mon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(mon, &mut mi) == 0 {
                return Err("拿不到显示器信息".into());
            }
            let r: RECT = mi.rcWork;
            let (mut dx, mut dy) = (96u32, 96u32);
            let scale = if GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) == 0 && dx > 0 { dx as f64 / 96.0 } else { 1.0 };
            let m = (MARGIN * scale).round() as i32;
            let cw = ((W * scale).round() as i32).min(r.right - r.left - 2 * m);
            let ch = ((height * scale).ceil() as i32).min(r.bottom - r.top - 2 * m);
            let x = r.right - m - cw;
            let y = r.bottom - m - ch;
            if SetWindowPos(me, HWND_TOPMOST, x, y, cw, ch, SWP_NOACTIVATE | SWP_SHOWWINDOW) == 0 {
                return Err("摆放通知窗口失败".into());
            }
        }
        Ok(())
    }

    pub fn hide(w: &tauri::WebviewWindow) {
        if let Some(h) = raw(w) {
            unsafe {
                ShowWindow(h, SW_HIDE);
            }
        }
    }

    pub fn exclude_from_capture(w: &tauri::WebviewWindow) {
        if let Some(h) = raw(w) {
            unsafe {
                SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE);
            }
        }
    }

    /// 不进 Alt+Tab（同 overlay.rs）
    pub fn tool_window(w: &tauri::WebviewWindow) {
        if let Some(h) = raw(w) {
            unsafe {
                let ex = GetWindowLongW(h, GWL_EXSTYLE) as u32;
                SetWindowLongW(h, GWL_EXSTYLE, ((ex & !WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW) as i32);
            }
        }
    }
}

/// Mac：按苹果的习惯放在主显示器（有菜单栏的那块）右上角、菜单栏下面。窗口建的时候就不能获得焦点（focusable(false)），
/// 显示出来不会抢走正在打字的输入框
#[cfg(target_os = "macos")]
mod imp {
    use tauri::{LogicalPosition, LogicalSize};

    pub fn can_show() -> bool {
        true
    }
    pub fn place(w: &tauri::WebviewWindow, height: f64) -> Result<(), String> {
        let monitor = w
            .primary_monitor()
            .ok()
            .flatten()
            .or_else(|| w.current_monitor().ok().flatten())
            .ok_or("找不到显示器")?;
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let x = (area.position.x as f64 + area.size.width as f64) / scale - super::W - super::MARGIN;
        let y = area.position.y as f64 / scale + super::MARGIN;
        w.set_size(LogicalSize::new(super::W, height)).map_err(|e| e.to_string())?;
        w.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        w.show().map_err(|e| e.to_string())
    }
    pub fn hide(w: &tauri::WebviewWindow) {
        let _ = w.hide();
    }
    pub fn exclude_from_capture(w: &tauri::WebviewWindow) {
        // 别把别人的消息录进录屏里（macOS 15.4 起别的录屏软件不一定理会，我们自己的共享会另外排除）
        let _ = w.set_content_protected(true);
    }
    pub fn tool_window(_: &tauri::WebviewWindow) {}
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    pub fn can_show() -> bool {
        true
    }
    pub fn place(w: &tauri::WebviewWindow, height: f64) -> Result<(), String> {
        let _ = w.set_size(tauri::LogicalSize::new(super::W, height));
        w.show().map_err(|e| e.to_string())
    }
    pub fn hide(w: &tauri::WebviewWindow) {
        let _ = w.hide();
    }
    pub fn exclude_from_capture(_: &tauri::WebviewWindow) {}
    pub fn tool_window(_: &tauri::WebviewWindow) {}
}
