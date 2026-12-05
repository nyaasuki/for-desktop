//! 游戏内语音覆盖层：一个透明、置顶、不进任务栏、不抢焦点、鼠标穿透的小窗口，贴在游戏窗口的一个角上。
//! 不注入游戏，所以独占全屏的游戏上看不到（无边框窗口化可以）。
//!
//! 界面那边（主窗口）每秒问一次前台是哪个程序（foreground_app），认出是游戏就叫 overlay_show 把窗口摆到
//! 游戏窗口的角上，切出游戏就 overlay_hide，离开语音就 overlay_close。覆盖层里显示什么由主窗口推事件过去。
//!
//! 显示、隐藏、摆位置都直接调 Win32（SWP_NOACTIVATE / SW_SHOWNOACTIVATE），不走 Tauri 的 show()：
//! 那个会把窗口激活，游戏就失去焦点了。窗口的各种样式只在创建时设一次，之后不再改，
//! 因为 tao 每次改样式都会按它自己记的「隐藏」状态把窗口藏起来。

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "overlay";
/// 覆盖层窗口的大小（逻辑像素）。内容贴着角落排，其余部分透明、点得穿
#[cfg_attr(not(windows), allow(dead_code))]
const W: f64 = 300.0;
const H: f64 = 460.0;
/// 离游戏窗口边缘的距离（逻辑像素）
#[cfg_attr(not(windows), allow(dead_code))]
const MARGIN: f64 = 12.0;

#[derive(Serialize)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Foreground {
    /// 前台程序的完整路径（拿不到就是空字符串）
    path: String,
    /// 前台窗口的句柄，交回给 overlay_show 用
    hwnd: i64,
}

/// 前台窗口属于哪个程序。前台是自己（主窗口、覆盖层）或者桌面时返回 None
#[tauri::command]
pub fn foreground_app() -> Option<Foreground> {
    imp::foreground()
}

#[tauri::command]
pub async fn overlay_show(app: AppHandle, hwnd: i64, corner: String) -> Result<(), String> {
    let w = match app.get_webview_window(LABEL) {
        Some(w) => w,
        None => create(&app)?,
    };
    imp::place(&w, hwnd, &corner)
}

#[tauri::command]
pub fn overlay_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        imp::hide(&w);
    }
}

#[tauri::command]
pub fn overlay_close(app: AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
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
        .title("Stoat 覆盖层")
        .inner_size(W, H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false);
    // 透明窗口在网页画出来之前不闪白
    #[cfg(windows)]
    {
        b = b.no_redirection_bitmap(true);
    }
    if let Some(a) = args {
        b = b.additional_browser_args(&a);
    }
    let w = b.build().map_err(|e| e.to_string())?;
    // 鼠标穿透：点到的都是下面的游戏
    w.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
    Ok(w)
}

/// 主窗口关掉时一起关，不然剩下这个看不见的窗口程序就退不掉
pub fn close_with_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

#[cfg(windows)]
mod imp {
    use super::{Foreground, H, MARGIN, W};
    use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{ClientToScreen, GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetForegroundWindow, GetShellWindow, GetWindowThreadProcessId, IsIconic, IsWindow, SetWindowPos, ShowWindow,
        HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_HIDE,
    };

    fn raw(w: &tauri::WebviewWindow) -> Option<HWND> {
        w.hwnd().ok().map(|h| h.0 as HWND)
    }

    pub fn foreground() -> Option<Foreground> {
        unsafe {
            let h = GetForegroundWindow();
            if h.is_null() || h == GetShellWindow() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            if pid == 0 || pid == std::process::id() {
                return None;
            }
            let path = crate::procs::full_path(pid).unwrap_or_default();
            Some(Foreground { path, hwnd: h as i64 })
        }
    }

    /// 游戏画面（客户区）在屏幕上的位置，裁到它所在的显示器以内
    fn game_rect(h: HWND) -> Option<RECT> {
        unsafe {
            if IsWindow(h) == 0 || IsIconic(h) != 0 {
                return None;
            }
            let mut r: RECT = std::mem::zeroed();
            if GetClientRect(h, &mut r) == 0 {
                return None;
            }
            let mut tl = POINT { x: r.left, y: r.top };
            let mut br = POINT { x: r.right, y: r.bottom };
            ClientToScreen(h, &mut tl);
            ClientToScreen(h, &mut br);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            let mon = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
            let m = if GetMonitorInfoW(mon, &mut mi) != 0 { mi.rcMonitor } else { RECT { left: tl.x, top: tl.y, right: br.x, bottom: br.y } };
            let r = RECT { left: tl.x.max(m.left), top: tl.y.max(m.top), right: br.x.min(m.right), bottom: br.y.min(m.bottom) };
            (r.right - r.left > 200 && r.bottom - r.top > 150).then_some(r)
        }
    }

    pub fn place(w: &tauri::WebviewWindow, game: i64, corner: &str) -> Result<(), String> {
        let me = raw(w).ok_or("覆盖层窗口还没准备好")?;
        let game = game as HWND;
        let Some(r) = game_rect(game) else {
            hide(w);
            return Ok(());
        };
        unsafe {
            let dpi = GetDpiForWindow(game);
            let scale = if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 };
            let (cw, ch, m) = ((W * scale) as i32, (H * scale) as i32, (MARGIN * scale) as i32);
            let cw = cw.min(r.right - r.left - 2 * m);
            let ch = ch.min(r.bottom - r.top - 2 * m);
            let x = if corner.ends_with('r') { r.right - m - cw } else { r.left + m };
            let y = if corner.starts_with('b') { r.bottom - m - ch } else { r.top + m };
            // 每次都重新置顶：有的游戏自己也是置顶窗口
            SetWindowPos(me, HWND_TOPMOST, x, y, cw, ch, SWP_NOACTIVATE | SWP_SHOWWINDOW);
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
}

#[cfg(not(windows))]
mod imp {
    use super::Foreground;

    /// 只有 Windows 上做了；别的系统上覆盖层不出现
    pub fn foreground() -> Option<Foreground> {
        None
    }
    pub fn place(_: &tauri::WebviewWindow, _: i64, _: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn hide(w: &tauri::WebviewWindow) {
        let _ = w.hide();
    }
}
