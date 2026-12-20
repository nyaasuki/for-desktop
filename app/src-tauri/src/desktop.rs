//! 桌面相关：托盘、显示和隐藏主窗口、记住窗口位置、开机自启、任务栏未读角标、退出。
//!
//! 关窗口时是退出还是缩到托盘由界面决定（设置存在界面那边），界面拦下关闭后调用 `window.hide()`。
//! 托盘的「退出」先通知界面清掉「正在玩」，界面再调用 `quit_app`；界面 2 秒内没反应就直接退出。

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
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
    /// 当前的任务栏角标（set_badge 的 count）。窗口藏到托盘再拿出来时任务栏按钮是新建的，角标要重新贴上
    badge: AtomicI32,
    /// Windows 的任务栏和托盘是浅色主题：托盘换成深色猫
    light_tray: AtomicBool,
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
    #[cfg(windows)]
    taskbar_hook::install(app, window);
}

pub fn show_main(app: &AppHandle) {
    let Some(w) = main_window(app) else { return };
    if app.state::<Desktop>().pending_maximize.swap(false, Ordering::SeqCst) {
        let _ = w.restore_state(StateFlags::MAXIMIZED);
    }
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    apply_overlay(app, app.state::<Desktop>().badge.load(Ordering::SeqCst));
}

/// 托盘的「退出」（Mac 上还有菜单栏的「退出 Stoat」和 ⌘Q）：先让界面收尾，界面没反应也在 2 秒后退出
pub fn request_quit(app: &AppHandle) {
    let state = app.state::<Desktop>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    if app.emit_to(MAIN, "quit-requested", ()).is_err() {
        exit_now(app);
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        exit_now(&app);
    });
}

/// 收尾完了，退出。Mac 上系统可能正等着回复（程序坞退出、关机），见 macquit.rs
fn exit_now(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    crate::macquit::finish(app);
    #[cfg(not(target_os = "macos"))]
    app.exit(0);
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
    #[cfg(windows)]
    app.state::<Desktop>().light_tray.store(tray_theme::light().unwrap_or(false), Ordering::SeqCst);
    let icon = Image::from_bytes(tray_png(0, app.state::<Desktop>().light_tray.load(Ordering::SeqCst)))?;
    // Mac 菜单栏图标用模板图：只看形状，颜色由系统按菜单栏深浅色上
    #[cfg(target_os = "macos")]
    {
        builder = builder.icon_templated(icon);
    }
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    #[cfg(windows)]
    tray_theme::watch(app.clone());
    Ok(())
}

/// 托盘按当前的角标和系统深浅色换图标
fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY) else { return };
    let state = app.state::<Desktop>();
    let png = tray_png(state.badge.load(Ordering::SeqCst), state.light_tray.load(Ordering::SeqCst));
    #[cfg(target_os = "macos")]
    let _ = Image::from_bytes(png).map(|i| tray.set_icon_templated(Some(i)));
    #[cfg(not(target_os = "macos"))]
    let _ = Image::from_bytes(png).map(|i| tray.set_icon(Some(i)));
}

/// 任务栏和托盘用的是「Windows 模式」深浅色（设置 → 个性化 → 颜色），和应用的深浅色分开存在
/// HKCU\...\Themes\Personalize 的 SystemUsesLightTheme 里。开一个线程等这个键变化，变了就换托盘图标
#[cfg(windows)]
mod tray_theme {
    use std::sync::atomic::Ordering;

    use tauri::{AppHandle, Manager};
    use windows_sys::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject, INFINITE};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegGetValueW, RegNotifyChangeKeyValue, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_NOTIFY,
        KEY_QUERY_VALUE, REG_NOTIFY_CHANGE_LAST_SET, RRF_RT_REG_DWORD,
    };

    use super::Desktop;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";

    /// 系统（任务栏、托盘）是不是浅色；读不到（老系统没有这个值）算深色
    pub fn light() -> Option<bool> {
        let (key, value) = (wide(KEY), wide("SystemUsesLightTheme"));
        let mut data = 0u32;
        let mut size = 4u32;
        let ok = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), (&mut data as *mut u32).cast(), &mut size)
        };
        (ok == ERROR_SUCCESS).then_some(data != 0)
    }

    pub fn watch(app: AppHandle) {
        std::thread::spawn(move || {
            let key = wide(KEY);
            let mut hkey: HKEY = std::ptr::null_mut();
            if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, key.as_ptr(), 0, KEY_NOTIFY | KEY_QUERY_VALUE, &mut hkey) } != ERROR_SUCCESS {
                return;
            }
            let event = unsafe { CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()) };
            if event.is_null() {
                unsafe { RegCloseKey(hkey) };
                return;
            }
            loop {
                // 先登记通知再读当前值：启动时读过以后、或者读完到下一次登记之间改了主题，都不会漏
                if unsafe { RegNotifyChangeKeyValue(hkey, 0, REG_NOTIFY_CHANGE_LAST_SET, event, 1) } != ERROR_SUCCESS {
                    break;
                }
                let light = light().unwrap_or(false);
                let state = app.state::<Desktop>();
                if state.light_tray.swap(light, Ordering::SeqCst) != light {
                    let app2 = app.clone();
                    let _ = app.run_on_main_thread(move || super::refresh_tray(&app2));
                }
                // 这个键下的值被改了才返回
                if unsafe { WaitForSingleObject(event, INFINITE) } != WAIT_OBJECT_0 {
                    break;
                }
            }
            unsafe {
                CloseHandle(event);
                RegCloseKey(hkey);
            }
        });
    }
}

/// 任务栏按钮新建时（窗口从托盘拿出来、Explorer 重启以后）Windows 会发 TaskbarButtonCreated，
/// 之前贴的角标跟着旧按钮没了。接住这个消息，用记下的 badge 重贴一次
#[cfg(windows)]
mod taskbar_hook {
    use std::sync::atomic::Ordering;
    use std::sync::OnceLock;

    use tauri::{AppHandle, Manager, WebviewWindow};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::RegisterWindowMessageW;

    use super::Desktop;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static MSG: OnceLock<u32> = OnceLock::new();

    pub fn install(app: &AppHandle, window: &WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else { return };
        let name: Vec<u16> = "TaskbarButtonCreated".encode_utf16().chain(Some(0)).collect();
        let msg = unsafe { RegisterWindowMessageW(name.as_ptr()) };
        if msg == 0 || MSG.set(msg).is_err() {
            return;
        }
        let _ = APP.set(app.clone());
        unsafe { SetWindowSubclass(hwnd.0 as HWND, Some(on_message), 0x5354_4f41, 0) };
    }

    unsafe extern "system" fn on_message(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _data: usize) -> LRESULT {
        if MSG.get() == Some(&msg) {
            if let Some(app) = APP.get() {
                // 在窗口过程里不直接动窗口，排到主线程的下一轮
                let app2 = app.clone();
                let _ = app.run_on_main_thread(move || super::apply_overlay(&app2, app2.state::<Desktop>().badge.load(Ordering::SeqCst)));
            }
        }
        unsafe { DefSubclassProc(hwnd, msg, wp, lp) }
    }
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
    exit_now(&app);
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

// 任务栏叠加角标和托盘图标只有 Windows（和别的非 Mac 系统）用；Mac 是程序坞的系统角标 + 菜单栏模板图
#[cfg_attr(target_os = "macos", allow(dead_code))]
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
#[cfg_attr(target_os = "macos", allow(dead_code))]
const BADGE_DOT: &[u8] = include_bytes!("../icons/badges/dot.png");
#[cfg_attr(target_os = "macos", allow(dead_code))]
const BADGE_VOICE: &[u8] = include_bytes!("../icons/badges/voice.png");

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn badge_png(count: i32) -> Option<&'static [u8]> {
    match count {
        0 => None,
        -2 => Some(BADGE_VOICE),
        n if n < 0 => Some(BADGE_DOT),
        n => Some(BADGES[(n.min(10) - 1) as usize]),
    }
}

/// 托盘图标：[深色托盘用的白猫, 浅色托盘用的深色猫]
#[cfg_attr(target_os = "macos", allow(dead_code))]
const TRAY_NORMAL: [&[u8]; 2] = [include_bytes!("../icons/tray/normal.png"), include_bytes!("../icons/tray/normal-light.png")];
#[cfg_attr(target_os = "macos", allow(dead_code))]
const TRAY_UNREAD: [&[u8]; 2] = [include_bytes!("../icons/tray/unread.png"), include_bytes!("../icons/tray/unread-light.png")];
#[cfg_attr(target_os = "macos", allow(dead_code))]
const TRAY_VOICE: [&[u8]; 2] = [include_bytes!("../icons/tray/voice.png"), include_bytes!("../icons/tray/voice-light.png")];

/// Mac 菜单栏的模板图（44×44，icons/mac/render.cjs 生成）：模板图只有形状没有颜色，有提醒就在右下角加一个点，在语音里不另外标
#[cfg(target_os = "macos")]
const MAC_TRAY: &[u8] = include_bytes!("../icons/mac/tray.png");
#[cfg(target_os = "macos")]
const MAC_TRAY_DOT: &[u8] = include_bytes!("../icons/mac/tray-dot.png");

/// 托盘图标和 Discord 一样：有提醒（@ 我、私信、群聊）右下角一个红点，只在语音里是绿点；系统是浅色主题时换成深色猫
#[cfg(target_os = "macos")]
fn tray_png(count: i32, _light: bool) -> &'static [u8] {
    if count > 0 || count == -1 { MAC_TRAY_DOT } else { MAC_TRAY }
}

/// 托盘图标和 Discord 一样：有提醒（@ 我、私信、群聊）右下角一个红点，只在语音里是绿点；系统是浅色主题时换成深色猫
#[cfg(not(target_os = "macos"))]
fn tray_png(count: i32, light: bool) -> &'static [u8] {
    let set = match count {
        0 => TRAY_NORMAL,
        -2 => TRAY_VOICE,
        _ => TRAY_UNREAD,
    };
    set[light as usize]
}

/// 任务栏图标右下角的角标：0 去掉，-1 小红点（没在用），-2 小绿点（在语音里），10 以上显示 9+。
/// 托盘图标和提示也跟着变。
#[tauri::command]
pub fn set_badge(app: AppHandle, count: i32, tooltip: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_tooltip(Some(if tooltip.is_empty() { "Stoat".to_string() } else { tooltip }));
    }
    app.state::<Desktop>().badge.store(count, Ordering::SeqCst);
    refresh_tray(&app);
    apply_overlay(&app, count);
    Ok(())
}

fn apply_overlay(app: &AppHandle, count: i32) {
    let Some(w) = main_window(app) else { return };
    #[cfg(windows)]
    {
        // 窗口藏在托盘里时没有任务栏按钮，贴不上；等 show_main 把窗口拿出来时再贴
        if !w.is_visible().unwrap_or(false) {
            return;
        }
        let icon = badge_png(count).and_then(|b| Image::from_bytes(b).ok());
        let _ = w.set_overlay_icon(icon);
    }
    // Mac 是程序坞图标上的红色角标：有数字显示数字，只有提醒没有数字（-1）显示一个点，在语音里（-2）不显示
    #[cfg(target_os = "macos")]
    let _ = match count {
        n if n > 0 => w.set_badge_count(Some(n as i64)),
        -1 => w.set_badge_label(Some("•".into())),
        _ => w.set_badge_count(None),
    };
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = w.set_badge_count(if count > 0 { Some(count as i64) } else { None });
}

/// Mac 菜单栏「退出 Stoat」（⌘Q）的 id：和托盘的「退出」一样先让界面收尾
#[cfg(target_os = "macos")]
pub const MAC_QUIT: &str = "mac-quit";

/// Mac 顶部菜单栏：应用、编辑、窗口三个菜单，全是中文。「编辑」必须有，输入框里的 ⌘C / ⌘V / ⌘Z 靠它
#[cfg(target_os = "macos")]
pub fn mac_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use tauri::menu::Submenu;
    let sep = || PredefinedMenuItem::separator(app);
    let stoat = Submenu::with_items(
        app,
        "Stoat",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("关于 Stoat"), None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, Some("隐藏 Stoat"))?,
            &PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?,
            &PredefinedMenuItem::show_all(app, Some("全部显示"))?,
            &sep()?,
            &MenuItem::with_id(app, MAC_QUIT, "退出 Stoat", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("撤销"))?,
            &PredefinedMenuItem::redo(app, Some("重做"))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, Some("剪切"))?,
            &PredefinedMenuItem::copy(app, Some("拷贝"))?,
            &PredefinedMenuItem::paste(app, Some("粘贴"))?,
            &PredefinedMenuItem::select_all(app, Some("全选"))?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("最小化"))?,
            &PredefinedMenuItem::maximize(app, Some("缩放"))?,
            &PredefinedMenuItem::fullscreen(app, Some("进入全屏幕"))?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, Some("关闭窗口"))?,
        ],
    )?;
    Menu::with_items(app, &[&stoat, &edit, &window])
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
        #[cfg(target_os = "macos")]
        {
            assert_eq!(tray_png(0, false), MAC_TRAY);
            assert_eq!(tray_png(3, false), MAC_TRAY_DOT);
            assert_eq!(tray_png(-2, false), MAC_TRAY);
            assert!(Image::from_bytes(MAC_TRAY).is_ok() && Image::from_bytes(MAC_TRAY_DOT).is_ok());
        }
        #[cfg(not(target_os = "macos"))]
        assert_eq!(tray_png(0, false), TRAY_NORMAL[0]);
        #[cfg(not(target_os = "macos"))]
        {
            assert_eq!(tray_png(5, false), TRAY_UNREAD[0]);
            assert_eq!(tray_png(-1, true), TRAY_UNREAD[1]);
            assert_eq!(tray_png(-2, true), TRAY_VOICE[1]);
        }
        let trays = [TRAY_NORMAL, TRAY_UNREAD, TRAY_VOICE].concat();
        for b in BADGES.iter().chain([&BADGE_DOT, &BADGE_VOICE]).chain(trays.iter()) {
            assert!(Image::from_bytes(b).is_ok());
        }
    }
}
