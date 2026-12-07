//! 共享屏幕时屏幕顶部居中的小条（「正在共享 · 时长 · 停止」）。
//! 代替 WebView2 自己弹的那个带任务栏图标的「正在共享你的屏幕」窗口。
//!
//! 一个透明、置顶、不进任务栏和 Alt+Tab、点了也不抢焦点的小窗口，摆在被共享的那块屏幕（共享窗口时是那个窗口所在的屏幕）顶部正中。
//! 不会被录进共享出去的画面（WDA_EXCLUDEFROMCAPTURE）。
//!
//! 窗口大小固定（按展开时最宽的样子留够），小条在窗口里做「灵动岛」那样的伸缩动画，动画时窗口本身不动不改大小，
//! 所以不会因为改窗口大小闪一下、抖一下。窗口里小条以外的透明地方不能挡住后面的程序：页面把小条现在占的区域
//! （含阴影）报给 sharebar_hit，这里用窗口区域（SetWindowRgn）把窗口裁成那一块，鼠标点到外面就直接落到后面的窗口上。
//! 页面变大前先报大区域再开始动画，变小时等动画做完再报小区域，所以区域总是盖得住小条。
//!
//! 主窗口开始共享时 sharebar_open，停的时候 sharebar_close；小条里点「停止」只是告诉主窗口（sharebar-action 事件），由主窗口去停。
//! 小条页面只能调 sharebar_ready / sharebar_hit / sharebar_action（见 capabilities/sharebar.json）。

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "sharebar";
/// 窗口大小（逻辑像素）：展开最宽 412（多窗口顺序切换时多一个「2/3」序号；只共享一个时 380）+ 两边各 18 留给阴影和弹一下的余量；高 = 上 4 + 展开 36 + 下 16 阴影。
/// 宽取 8 的倍数，100%/125%/150%/175%/200% 缩放下物理宽度都是偶数，小条居中时正好落在整像素上
const W: f64 = 448.0;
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

/// 窗口里能点的区域（逻辑像素，相对窗口左上角）
type Rect = (f64, f64, f64, f64);

#[derive(Default)]
pub struct ShareBar {
    anchor: Mutex<Anchor>,
    /// 页面最近报的能点区域；没报过就是整个窗口
    hit: Mutex<Option<Rect>>,
    /// 窗口所在屏幕的缩放（摆窗口时算出来的），换算区域用
    scale: Mutex<f64>,
    lock: tokio::sync::Mutex<()>,
}

#[tauri::command]
pub async fn sharebar_open(app: AppHandle, state: State<'_, ShareBar>, hwnd: Option<i64>, x: Option<i32>, y: Option<i32>) -> Result<(), String> {
    let _g = state.lock.lock().await;
    *state.anchor.lock().unwrap() = Anchor { hwnd, point: x.zip(y) };
    let w = match app.get_webview_window(LABEL) {
        Some(w) => w,
        None => {
            *state.hit.lock().unwrap() = None;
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

/// 小条现在占的区域（逻辑像素，相对窗口左上角，含阴影）。窗口外面这块以外的地方鼠标直接穿过去
#[tauri::command]
pub async fn sharebar_hit(app: AppHandle, state: State<'_, ShareBar>, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    if ![x, y, width, height].iter().all(|v| v.is_finite()) || width <= 0.0 || height <= 0.0 {
        return Err("区域不对".into());
    }
    let _g = state.lock.lock().await;
    let x = x.clamp(0.0, W);
    let y = y.clamp(0.0, H);
    let r = (x, y, width.min(W - x), height.min(H - y));
    *state.hit.lock().unwrap() = Some(r);
    match app.get_webview_window(LABEL) {
        // 还没摆过窗口（不知道缩放）就先记着，摆窗口时会裁
        Some(w) if *state.scale.lock().unwrap() > 0.0 => imp::set_hit(&w, Some(r), *state.scale.lock().unwrap()),
        _ => Ok(()),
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
    let scale = imp::place(w, anchor.hwnd, anchor.point, (W, H))?;
    *state.scale.lock().unwrap() = scale;
    // 换了屏幕缩放可能变了，按新缩放重新裁一次
    imp::set_hit(w, *state.hit.lock().unwrap(), scale)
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
    use super::Rect;
    use windows_sys::Win32::Foundation::{HWND, POINT};
    use windows_sys::Win32::Graphics::Gdi::{
        CreateRectRgn, DeleteObject, GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, SetWindowRgn, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        MONITOR_DEFAULTTOPRIMARY,
    };
    use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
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

    /// 摆好窗口，返回那块屏幕的缩放
    pub fn place(w: &tauri::WebviewWindow, hwnd: Option<i64>, point: Option<(i32, i32)>, (lw, lh): (f64, f64)) -> Result<f64, String> {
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
            // 物理宽度取偶数：页面里小条居中，宽度一半落在整像素上，边缘不发虚
            let cw = (lw * scale).ceil() as i32;
            let cw = (cw + (cw & 1)).min(r.right - r.left);
            let ch = (lh * scale).ceil() as i32;
            let x = r.left + (r.right - r.left - cw) / 2;
            let y = r.top + (TOP * scale).round() as i32;
            if SetWindowPos(me, HWND_TOPMOST, x, y, cw, ch, SWP_NOACTIVATE | SWP_SHOWWINDOW) == 0 {
                return Err("摆放小条失败".into());
            }
            Ok(scale)
        }
    }

    /// 把窗口裁成能点的那一块（None = 整个窗口）。区域以外鼠标直接落到后面的窗口上。
    /// 裁失败就退回整个窗口：宁可多挡一点鼠标，也不能把小条裁得残缺、点不到「停止」
    pub fn set_hit(w: &tauri::WebviewWindow, hit: Option<Rect>, scale: f64) -> Result<(), String> {
        let me = raw(w).ok_or("小条窗口还没准备好")?;
        unsafe {
            let Some((x, y, cw, ch)) = hit else {
                SetWindowRgn(me, std::ptr::null_mut(), 1);
                return Ok(());
            };
            // 缩放现取：共享途中改了系统缩放也按新的算；取不到再用摆窗口时记下的
            let dpi = GetDpiForWindow(me);
            let scale = if dpi > 0 { dpi as f64 / 96.0 } else { scale };
            // 往外取整：区域宁大一点，不能把小条边缘裁掉
            let rgn = CreateRectRgn(
                (x * scale).floor() as i32,
                (y * scale).floor() as i32,
                ((x + cw) * scale).ceil() as i32,
                ((y + ch) * scale).ceil() as i32,
            );
            if rgn.is_null() {
                SetWindowRgn(me, std::ptr::null_mut(), 1);
                return Err("裁窗口区域失败".into());
            }
            // 成功后区域归系统管，失败才自己删
            if SetWindowRgn(me, rgn, 1) == 0 {
                DeleteObject(rgn);
                SetWindowRgn(me, std::ptr::null_mut(), 1);
                return Err("裁窗口区域失败".into());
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
    use super::Rect;
    pub fn place(w: &tauri::WebviewWindow, _: Option<i64>, _: Option<(i32, i32)>, size: (f64, f64)) -> Result<f64, String> {
        let _ = w.set_size(tauri::LogicalSize::new(size.0, size.1));
        w.show().map_err(|e| e.to_string())?;
        Ok(w.scale_factor().unwrap_or(1.0))
    }
    pub fn set_hit(_: &tauri::WebviewWindow, _: Option<Rect>, _: f64) -> Result<(), String> {
        Ok(())
    }
    pub fn exclude_from_capture(_: &tauri::WebviewWindow) {}
    pub fn tool_window(_: &tauri::WebviewWindow) {}
}
