//! 游戏内语音覆盖层：一个透明、置顶、不进任务栏、不抢焦点、鼠标穿透的小窗口，贴在游戏窗口的一个角上。
//! 不注入游戏，所以独占全屏的游戏上看不到（无边框窗口化可以）。
//!
//! 界面那边（主窗口）进语音时先 overlay_begin 拿一个会话号，之后每秒问一次前台是哪个程序（foreground_app），
//! 认出是游戏就叫 overlay_show 把窗口摆到游戏窗口的角上，切出游戏就 overlay_hide，离开语音就 overlay_close。
//! 覆盖层里显示什么由主窗口推事件过去；覆盖层自己只能收事件、调 overlay_ready（见 capabilities/overlay.json）。
//!
//! 创建、摆放、关闭都排成一队（Overlay.lock），关闭时会话号作废：还在路上的 overlay_show 发现自己过期了，
//! 就不再显示，刚建好的窗口也销毁，不会离开语音以后又冒出来。
//!
//! 显示、隐藏、摆位置都直接调 Win32（SWP_NOACTIVATE），不走 Tauri 的 show()：那个会把窗口激活，游戏就失去焦点了。
//! 窗口的各种样式只在创建时设一次，之后不再改，因为 tao 每次改样式都会按它自己记的「隐藏」状态把窗口藏起来。

use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "overlay";
/// 覆盖层窗口的大小（逻辑像素）。内容贴着角落排，其余部分透明、点得穿
const W: f64 = 300.0;
const H: f64 = 460.0;
/// 离游戏窗口边缘的距离（逻辑像素）
#[cfg_attr(not(windows), allow(dead_code))]
const MARGIN: f64 = 12.0;

#[derive(Default)]
pub struct Overlay {
    /// 现在有效的会话号；离开语音、主窗口关掉时加一，之前的请求都作废
    session: AtomicU64,
    lock: tokio::sync::Mutex<()>,
}

#[derive(Serialize)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Foreground {
    /// 前台程序的完整路径（拿不到就是空字符串）
    path: String,
    /// 前台窗口的句柄和进程号，交回给 overlay_show 用（摆放前会再核对一次它还在前台）
    hwnd: i64,
    pid: u32,
}

/// 前台窗口属于哪个程序。前台是自己（主窗口、覆盖层）或者桌面时返回 None
#[tauri::command]
pub fn foreground_app() -> Option<Foreground> {
    imp::foreground()
}

/// 开始一段新的覆盖层会话（进语音时），返回会话号
#[tauri::command]
pub fn overlay_begin(state: State<'_, Overlay>) -> u64 {
    state.session.fetch_add(1, Ordering::SeqCst) + 1
}

#[tauri::command]
pub async fn overlay_show(app: AppHandle, state: State<'_, Overlay>, session: u64, hwnd: i64, pid: u32, corner: String) -> Result<(), String> {
    let _g = state.lock.lock().await;
    let live = || state.session.load(Ordering::SeqCst) == session;
    if !live() {
        return Ok(());
    }
    let w = match app.get_webview_window(LABEL) {
        Some(w) => w,
        None => {
            let w = create(&app)?;
            // 建窗口的时候离开了语音：这个窗口不要了
            if !live() {
                let _ = w.destroy();
                return Ok(());
            }
            w
        }
    };
    imp::place(&w, hwnd, pid, &corner)
}

#[tauri::command]
pub async fn overlay_hide(app: AppHandle, state: State<'_, Overlay>) -> Result<(), String> {
    let _g = state.lock.lock().await;
    if let Some(w) = app.get_webview_window(LABEL) {
        imp::hide(&w);
    }
    Ok(())
}

/// 结束这段会话（离开语音）。已经开始了更新的会话（比如马上进了别的频道）就什么都不做，窗口归新会话
#[tauri::command]
pub async fn overlay_close(app: AppHandle, state: State<'_, Overlay>, session: u64) -> Result<(), String> {
    // 先作废，排在后面的 overlay_show 就不会再建窗口
    if state.session.compare_exchange(session, session + 1, Ordering::SeqCst, Ordering::SeqCst).is_err() {
        return Ok(());
    }
    let _g = state.lock.lock().await;
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
    Ok(())
}

/// 覆盖层页面准备好了（订阅上了），让主窗口把现在的名单再推一次。覆盖层只能调这个命令
#[tauri::command]
pub fn overlay_ready(app: AppHandle) {
    let _ = app.emit_to(crate::desktop::MAIN, "overlay-ready", ());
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
    // 鼠标穿透：点到的都是下面的游戏。设不上就不要这个窗口（不然会挡住游戏的鼠标），下次重新建
    if let Err(e) = w.set_ignore_cursor_events(true) {
        let _ = w.destroy();
        return Err(e.to_string());
    }
    imp::exclude_from_capture(&w);
    imp::tool_window(&w);
    Ok(w)
}

/// 主窗口关掉时一起关，不然剩下这个看不见的窗口程序就退不掉
pub fn close_with_main(app: &AppHandle) {
    app.state::<Overlay>().session.fetch_add(1, Ordering::SeqCst);
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

#[cfg(windows)]
mod imp {
    use super::{Foreground, H, MARGIN, W};
    use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{ClientToScreen, GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetForegroundWindow, GetShellWindow, GetWindowLongW, GetWindowThreadProcessId, IsIconic, IsWindow, SetWindowDisplayAffinity,
        SetWindowLongW, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_HIDE, WDA_EXCLUDEFROMCAPTURE,
        WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    fn raw(w: &tauri::WebviewWindow) -> Option<HWND> {
        w.hwnd().ok().map(|h| h.0 as HWND)
    }

    fn pid_of(h: HWND) -> u32 {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(h, &mut pid) };
        pid
    }

    pub fn foreground() -> Option<Foreground> {
        unsafe {
            let h = GetForegroundWindow();
            if h.is_null() || h == GetShellWindow() {
                return None;
            }
            let pid = pid_of(h);
            if pid == 0 || pid == std::process::id() {
                return None;
            }
            let path = crate::procs::full_path(pid).unwrap_or_default();
            Some(Foreground { path, hwnd: h as i64, pid })
        }
    }

    /// 游戏画面（客户区）在屏幕上的位置（物理像素）
    fn client_rect(h: HWND) -> Option<RECT> {
        unsafe {
            let mut r: RECT = std::mem::zeroed();
            if GetClientRect(h, &mut r) == 0 {
                return None;
            }
            let mut tl = POINT { x: r.left, y: r.top };
            let mut br = POINT { x: r.right, y: r.bottom };
            if ClientToScreen(h, &mut tl) == 0 || ClientToScreen(h, &mut br) == 0 {
                return None;
            }
            Some(RECT { left: tl.x, top: tl.y, right: br.x, bottom: br.y })
        }
    }

    /// 覆盖层要摆的位置和大小（物理像素）：先看选的那个角落在哪块显示器上，
    /// 按那块显示器的缩放算大小（游戏自己不认高 DPI 也没关系），再裁到那块显示器里
    fn layout(game: RECT, corner: &str) -> Option<(i32, i32, i32, i32)> {
        let right = corner.ends_with('r');
        let bottom = corner.starts_with('b');
        let middle = corner.starts_with('m'); // 左中 / 右中
        let py = if middle { game.top + (game.bottom - game.top) / 2 } else if bottom { game.bottom - 1 } else { game.top };
        let pt = POINT { x: if right { game.right - 1 } else { game.left }, y: py };
        unsafe {
            let mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(mon, &mut mi) == 0 {
                return None;
            }
            let m = mi.rcMonitor;
            let r = RECT { left: game.left.max(m.left), top: game.top.max(m.top), right: game.right.min(m.right), bottom: game.bottom.min(m.bottom) };
            if r.right - r.left < 200 || r.bottom - r.top < 150 {
                return None;
            }
            let (mut dx, mut dy) = (96u32, 96u32);
            let scale = if GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) == 0 && dx > 0 { dx as f64 / 96.0 } else { 1.0 };
            let m = (MARGIN * scale) as i32;
            let cw = ((W * scale) as i32).min(r.right - r.left - 2 * m);
            let ch = ((H * scale) as i32).min(r.bottom - r.top - 2 * m);
            // 扣掉边距后连一个头像（30）加上下内边距都放不下（高缩放下的小窗口）：不显示，免得只露半个头像
            if (cw as f64) < 40.0 * scale || (ch as f64) < 40.0 * scale {
                return None;
            }
            let x = if right { r.right - m - cw } else { r.left + m };
            let y = if middle { r.top + (r.bottom - r.top - ch) / 2 } else if bottom { r.bottom - m - ch } else { r.top + m };
            Some((x, y, cw, ch))
        }
    }

    pub fn place(w: &tauri::WebviewWindow, game: i64, pid: u32, corner: &str) -> Result<(), String> {
        let me = raw(w).ok_or("覆盖层窗口还没准备好")?;
        let game = game as HWND;
        unsafe {
            // 紧挨着摆放前再核对一次：还是那个窗口、还在前台、没最小化；不是就藏起来
            let still = IsWindow(game) != 0 && IsIconic(game) == 0 && GetForegroundWindow() == game && pid_of(game) == pid;
            let Some((x, y, cw, ch)) = still.then(|| client_rect(game)).flatten().and_then(|r| layout(r, corner)) else {
                ShowWindow(me, SW_HIDE);
                return Ok(());
            };
            // 每次都重新置顶：有的游戏自己也是置顶窗口
            if SetWindowPos(me, HWND_TOPMOST, x, y, cw, ch, SWP_NOACTIVATE | SWP_SHOWWINDOW) == 0 {
                ShowWindow(me, SW_HIDE);
                return Err("摆放覆盖层失败".into());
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

    /// 录屏、直播、截图时不把覆盖层（语音里的人）一起录进去（Windows 10 2004 以后才有，老系统上没效果）
    pub fn exclude_from_capture(w: &tauri::WebviewWindow) {
        if let Some(h) = raw(w) {
            unsafe {
                SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE);
            }
        }
    }

    /// 不进 Alt+Tab：tao 给窗口带了 WS_EX_APPWINDOW，skip_taskbar 只管任务栏，系统的 Alt+Tab 里还会有它。
    /// 换成工具窗口就都不出现了。要在 tao 最后一次改样式（set_ignore_cursor_events）之后、窗口还没显示时做
    pub fn tool_window(w: &tauri::WebviewWindow) {
        if let Some(h) = raw(w) {
            unsafe {
                let ex = GetWindowLongW(h, GWL_EXSTYLE) as u32;
                SetWindowLongW(h, GWL_EXSTYLE, ((ex & !WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW) as i32);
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
    pub fn place(_: &tauri::WebviewWindow, _: i64, _: u32, _: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn hide(w: &tauri::WebviewWindow) {
        let _ = w.hide();
    }
    pub fn exclude_from_capture(_: &tauri::WebviewWindow) {}
    pub fn tool_window(_: &tauri::WebviewWindow) {}
}
