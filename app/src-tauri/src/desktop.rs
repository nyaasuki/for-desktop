//! 桌面相关：托盘、显示和隐藏主窗口、记住窗口位置、开机自启、任务栏未读角标、退出。
//!
//! 关窗口时是退出还是缩到托盘由界面决定（设置存在界面那边），界面拦下关闭后调用 `window.hide()`。
//! 托盘的「退出」先通知界面清掉「正在玩」，界面再调用 `quit_app`；界面 2 秒内没反应就直接退出。

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewWindow,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_window_state::{StateFlags, WindowExt as _};

pub const MAIN: &str = "main";
/// 开机自启时带上这个参数，界面按设置决定要不要只待在托盘里
pub const AUTOSTART_ARG: &str = "--autostart";
const TRAY: &str = "main";

#[derive(Default)]
pub struct Desktop {
    /// 隐藏启动时没恢复最大化（Windows 上最大化会把窗口直接显示出来），第一次显示时补上
    pending_maximize: AtomicBool,
    autostarted: AtomicBool,
    pub quitting: AtomicBool,
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

/// 窗口建好以后调用：恢复上次的位置和大小，不是开机自启就显示出来
pub fn restore(app: &AppHandle, window: &WebviewWindow, autostarted: bool) {
    let state = app.state::<Desktop>();
    state.autostarted.store(autostarted, Ordering::SeqCst);
    let _ = window.restore_state(StateFlags::SIZE | StateFlags::POSITION);
    if autostarted {
        state.pending_maximize.store(true, Ordering::SeqCst);
    } else {
        let _ = window.restore_state(StateFlags::MAXIMIZED);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn show_main(app: &AppHandle) {
    let Some(w) = main_window(app) else { return };
    if app.state::<Desktop>().pending_maximize.swap(false, Ordering::SeqCst) {
        let _ = w.restore_state(StateFlags::MAXIMIZED);
    }
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
}

/// 托盘的「退出」：先让界面收尾，界面没反应也在 2 秒后退出
fn request_quit(app: &AppHandle) {
    let state = app.state::<Desktop>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    if app.emit_to(MAIN, "quit-requested", ()).is_err() {
        app.exit(0);
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        app.exit(0);
    });
}

pub fn init_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "打开 Stoat", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])?;
    let mut builder = TrayIconBuilder::with_id(TRAY)
        .tooltip("Stoat")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "quit" => request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/* ---------- 给界面用的命令 ---------- */

/// 这次是不是开机自启起来的（窗口还没显示）
#[tauri::command]
pub fn launched_by_autostart(app: AppHandle) -> bool {
    app.state::<Desktop>().autostarted.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn show_window(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.state::<Desktop>().quitting.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[tauri::command]
pub fn autostart_get(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn autostart_set(app: AppHandle, on: bool) -> Result<bool, String> {
    let l = app.autolaunch();
    if on { l.enable() } else { l.disable() }.map_err(|e| e.to_string())?;
    l.is_enabled().map_err(|e| e.to_string())
}

/// 开机自启记下的是程序的完整路径；程序换了地方（从旧的 MSI 版换成安装程序装的）就重写一次。
/// 开发时不动，免得开机自启指向开发版
pub fn refresh_autostart(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let l = app.autolaunch();
    if l.is_enabled().unwrap_or(false) {
        let _ = l.enable();
    }
}

const BADGES: [&[u8]; 10] = [
    include_bytes!("../icons/badges/1.png"),
    include_bytes!("../icons/badges/2.png"),
    include_bytes!("../icons/badges/3.png"),
    include_bytes!("../icons/badges/4.png"),
    include_bytes!("../icons/badges/5.png"),
    include_bytes!("../icons/badges/6.png"),
    include_bytes!("../icons/badges/7.png"),
    include_bytes!("../icons/badges/8.png"),
    include_bytes!("../icons/badges/9.png"),
    include_bytes!("../icons/badges/10.png"),
];
const BADGE_DOT: &[u8] = include_bytes!("../icons/badges/dot.png");
const BADGE_VOICE: &[u8] = include_bytes!("../icons/badges/voice.png");

fn badge_png(count: i32) -> Option<&'static [u8]> {
    match count {
        0 => None,
        -2 => Some(BADGE_VOICE),
        n if n < 0 => Some(BADGE_DOT),
        n => Some(BADGES[(n.min(10) - 1) as usize]),
    }
}

/// 任务栏图标右下角的角标：0 去掉，-1 小红点（有未读），-2 小绿点（在语音里），10 以上显示 9+。托盘提示也跟着变。
#[tauri::command]
pub fn set_badge(app: AppHandle, count: i32, tooltip: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_tooltip(Some(if tooltip.is_empty() { "Stoat".to_string() } else { tooltip }));
    }
    #[cfg(windows)]
    if let Some(w) = main_window(&app) {
        let icon = badge_png(count).map(Image::from_bytes).transpose().map_err(|e| e.to_string())?;
        w.set_overlay_icon(icon).map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    if let Some(w) = main_window(&app) {
        let _ = w.set_badge_count(if count > 0 { Some(count as i64) } else { None });
        let _ = badge_png(count).map(Image::from_bytes);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn badges() {
        assert!(badge_png(0).is_none());
        assert_eq!(badge_png(-1), Some(BADGE_DOT));
        assert_eq!(badge_png(-2), Some(BADGE_VOICE));
        assert_eq!(badge_png(1), Some(BADGES[0]));
        assert_eq!(badge_png(99), Some(BADGES[9]));
        for b in BADGES.iter().chain([&BADGE_DOT, &BADGE_VOICE]) {
            assert!(Image::from_bytes(b).is_ok());
        }
    }
}
