//! Stoat for Desktop, Tauri shell.
//!
//! A port of the Electron shell in `../src`. It loads the Stoat web app from
//! the instance and gives it the same `window.native` / `window.desktopConfig`
//! bridge (see `shim.js`), so for-web runs unchanged.

mod config;
mod discord;
mod sysaudio;

use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Mutex,
};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{
    image::Image,
    ipc::{CapabilityBuilder, Channel, InvokeResponseBody},
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{NewWindowResponse, PermissionKind, PermissionResponse},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_opener::OpenerExt as _;
use url::Url;

use config::{ConfigStore, DesktopConfig};
use discord::DiscordRpc;
use sysaudio::SysAudio;

const MAIN: &str = "main";
const PROTOCOL: &str = "stoat";
const DEFAULT_SERVER: &str = match option_env!("STOAT_WEB_URL") {
    Some(url) => url,
    None => "https://chat2.nyaasuki.com/",
};

/* ---------------------------------------------------------------------- */
/* State                                                                   */
/* ---------------------------------------------------------------------- */

struct Shell {
    server: Url,
    config: ConfigStore,
    /// when the config last changed (ms since epoch), see `shim.js`
    config_stamp: AtomicU64,
    quitting: AtomicBool,
    navigation: Mutex<Option<PendingNavigation>>,
    next_navigation: AtomicU64,
    tray_toggle: Mutex<Option<MenuItem<Wry>>>,
    discord: DiscordRpc,
    sysaudio: SysAudio,
}

#[derive(Clone, Serialize)]
struct PendingNavigation {
    id: u64,
    target: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn shell(app: &AppHandle) -> tauri::State<'_, Shell> {
    app.state::<Shell>()
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

/* ---------------------------------------------------------------------- */
/* Command line                                                            */
/* ---------------------------------------------------------------------- */

/// `--name=value` or `--name value`
fn arg_value(args: &[String], name: &str) -> Option<String> {
    let flag = format!("--{name}");
    let prefix = format!("--{name}=");
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if let Some(v) = arg.strip_prefix(&prefix) {
            return Some(v.to_string());
        }
        if *arg == flag {
            return iter.next().cloned();
        }
    }
    None
}

fn server_url(args: &[String]) -> Url {
    arg_value(args, "force-server")
        .or_else(|| std::env::var("STOAT_WEB_URL").ok())
        .and_then(|s| Url::parse(&s).ok())
        .unwrap_or_else(|| Url::parse(DEFAULT_SERVER).expect("invalid default server URL"))
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.origin() == b.origin()
}

/* ---------------------------------------------------------------------- */
/* Config                                                                  */
/* ---------------------------------------------------------------------- */

#[derive(Serialize)]
struct ConfigSnapshot {
    config: DesktopConfig,
    stamp: u64,
}

/// Send the current config to the page (Electron: `config.sync()`)
fn push_config(app: &AppHandle) {
    let state = shell(app);
    let json = serde_json::to_string(&state.config.get()).unwrap_or_default();
    let stamp = state.config_stamp.load(Ordering::SeqCst);
    if let Some(w) = main_window(app) {
        let _ = w.eval(format!(
            "window.__STOAT_DESKTOP__ && window.__STOAT_DESKTOP__.onConfig({json}, {stamp})"
        ));
    }
}

fn change_config(app: &AppHandle, f: impl FnOnce(&mut DesktopConfig)) {
    let state = shell(app);
    let (old, new) = state.config.update(f);
    if old == new {
        return;
    }
    state.config_stamp.store(now_ms(), Ordering::SeqCst);
    if old.discord_rpc != new.discord_rpc {
        state.discord.set_enabled(new.discord_rpc);
    }
    // hardwareAcceleration and customFrame apply on next start, as in Electron
    push_config(app);
}

#[tauri::command]
fn config_get(app: AppHandle) -> ConfigSnapshot {
    let state = shell(&app);
    ConfigSnapshot {
        config: state.config.get(),
        stamp: state.config_stamp.load(Ordering::SeqCst),
    }
}

#[tauri::command]
fn config_set(app: AppHandle, patch: serde_json::Value) {
    println!("Received new configuration {patch}");
    change_config(&app, |c| config::merge(c, patch));
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_autostart(app: AppHandle, value: bool) -> Result<bool, String> {
    let launcher = app.autolaunch();
    if value {
        launcher.enable().map_err(|e| e.to_string())?;
    } else {
        launcher.disable().map_err(|e| e.to_string())?;
    }
    launcher.is_enabled().map_err(|e| e.to_string())
}

/* ---------------------------------------------------------------------- */
/* Window controls                                                         */
/* ---------------------------------------------------------------------- */

#[tauri::command]
fn minimise(window: WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn maximise(window: WebviewWindow) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
fn close(window: WebviewWindow) {
    // goes through CloseRequested, which may hide to tray instead
    let _ = window.close();
}

#[tauri::command]
fn start_drag(window: WebviewWindow) {
    let _ = window.start_dragging();
}

fn show_main(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    update_tray(app);
}

fn hide_main(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.hide();
    }
    shell(app).config.save();
    update_tray(app);
}

fn toggle_main(app: &AppHandle) {
    let visible = main_window(app).and_then(|w| w.is_visible().ok()).unwrap_or(false);
    if visible {
        hide_main(app)
    } else {
        show_main(app)
    }
}

fn quit(app: &AppHandle) {
    shell(app).quitting.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// Remember position, size and maximised state (Electron: `generateState`)
fn record_window_state(window: &tauri::Window) {
    let app = window.app_handle();
    let maximised = window.is_maximized().unwrap_or(false);
    let minimised = window.is_minimized().unwrap_or(false);
    if minimised {
        return;
    }
    let pos = window.outer_position().ok();
    let size = window.inner_size().ok();
    let state = shell(app);
    let was_maximised = state.config.get().window_state.is_maximised;
    state.config.update_in_memory(|c| {
        c.window_state.is_maximised = maximised;
        if !maximised {
            if let (Some(p), Some(s)) = (pos, size) {
                c.window_state.x = p.x;
                c.window_state.y = p.y;
                c.window_state.width = s.width;
                c.window_state.height = s.height;
            }
        }
    });
    if was_maximised != maximised {
        state.config_stamp.store(now_ms(), Ordering::SeqCst);
        state.config.save();
        push_config(app);
    }
}

/* ---------------------------------------------------------------------- */
/* Taskbar badge                                                           */
/* ---------------------------------------------------------------------- */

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

/// 0 clears, -1 means unread without a count, 10+ shows "9+"
#[tauri::command]
fn set_badge_count(window: WebviewWindow, count: i32) -> Result<(), String> {
    let bytes = match count {
        0 => return window.set_overlay_icon(None).map_err(|e| e.to_string()),
        n if n < 0 => BADGE_DOT,
        n => BADGES[(n.min(10) - 1) as usize],
    };
    let icon = Image::from_bytes(bytes).map_err(|e| e.to_string())?;
    window.set_overlay_icon(Some(icon)).map_err(|e| e.to_string())
}

/* ---------------------------------------------------------------------- */
/* stoat:// links                                                          */
/* ---------------------------------------------------------------------- */

/// In-app path for a `stoat://` link; `stoat://a/b?c` opens `/a/b?c`.
///
/// Any website can open these links, so they only ever navigate and never
/// take an action on the user's behalf.
fn deep_link_path(link: &str) -> Option<String> {
    if link.len() > 2048 {
        return None;
    }
    let url = Url::parse(link).ok()?;
    if url.scheme() != PROTOCOL {
        return None;
    }
    let host = url.host_str().unwrap_or("");
    let path = match url.path() {
        "" | "/" => "",
        p => p,
    };
    let query = url.query().map(|q| format!("?{q}")).unwrap_or_default();
    let target = format!("/{host}{path}{query}");
    // no other sites
    (!target.starts_with("//") && !target.contains('\\')).then_some(target)
}

fn find_deep_link(args: &[String]) -> Option<String> {
    let prefix = format!("{PROTOCOL}://");
    args.iter().find(|a| a.starts_with(&prefix)).cloned()
}

fn open_deep_link(app: &AppHandle, link: &str) {
    show_main(app);
    let Some(target) = deep_link_path(link) else { return };
    let state = shell(app);
    let id = state.next_navigation.fetch_add(1, Ordering::SeqCst) + 1;
    *state.navigation.lock().unwrap() = Some(PendingNavigation { id, target });
    if let Some(w) = main_window(app) {
        let _ = w.eval("window.__STOAT_DESKTOP__ && window.__STOAT_DESKTOP__.navigate()");
    }
}

#[tauri::command]
fn take_navigation(app: AppHandle) -> Option<PendingNavigation> {
    shell(&app).navigation.lock().unwrap().clone()
}

#[tauri::command]
fn navigation_done(app: AppHandle, id: u64) {
    let state = shell(&app);
    let mut pending = state.navigation.lock().unwrap();
    if pending.as_ref().is_some_and(|p| p.id == id) {
        *pending = None;
    }
}

/* ---------------------------------------------------------------------- */
/* Links                                                                   */
/* ---------------------------------------------------------------------- */

fn open_externally(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
            eprintln!("could not open {url}: {e}");
        }
    }
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let url = Url::parse(&url).map_err(|e| e.to_string())?;
    open_externally(&app, &url);
    Ok(())
}

/* ---------------------------------------------------------------------- */
/* Screen share system audio                                               */
/* ---------------------------------------------------------------------- */

#[tauri::command]
fn sysaudio_supported() -> bool {
    sysaudio::supported()
}

// async, and the wait moved off the runtime: a plain command runs on the
// main thread, and starting the capture waits up to 5 s for the audio device
#[tauri::command]
async fn sysaudio_start(app: AppHandle, on_chunk: Channel<InvokeResponseBody>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || shell(&app).sysaudio.start(on_chunk))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn sysaudio_stop(app: AppHandle) {
    shell(&app).sysaudio.stop();
}

/* ---------------------------------------------------------------------- */
/* Tray                                                                    */
/* ---------------------------------------------------------------------- */

fn update_tray(app: &AppHandle) {
    let visible = main_window(app).and_then(|w| w.is_visible().ok()).unwrap_or(false);
    if let Some(item) = shell(app).tray_toggle.lock().unwrap().as_ref() {
        let _ = item.set_text(if visible { "Hide App" } else { "Show App" });
    }
}

fn init_tray(app: &AppHandle) -> tauri::Result<()> {
    let version = app.package_info().version.to_string();
    let title = MenuItem::with_id(app, "title", "Stoat for Desktop", false, None::<&str>)?;
    let version_item = MenuItem::with_id(app, "version", &version, false, None::<&str>)?;
    let version_menu = Submenu::with_items(app, "Version", true, &[&version_item])?;
    let toggle = MenuItem::with_id(app, "toggle", "Hide App", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit App", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&title, &version_menu, &PredefinedMenuItem::separator(app)?, &toggle, &quit_item],
    )?;
    *shell(app).tray_toggle.lock().unwrap() = Some(toggle);

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("Stoat for Desktop")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_main(app),
            "quit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    update_tray(app);
    Ok(())
}

/* ---------------------------------------------------------------------- */
/* Main window                                                             */
/* ---------------------------------------------------------------------- */

fn init_script(app: &AppHandle) -> String {
    let state = shell(app);
    let init = serde_json::json!({
        "origin": state.server.origin().ascii_serialization(),
        "config": state.config.get(),
        "configStamp": state.config_stamp.load(Ordering::SeqCst),
        "versions": {
            "desktop": app.package_info().version.to_string(),
            "tauri": tauri::VERSION,
            "webview": tauri::webview_version().unwrap_or_else(|_| "unknown".into()),
        },
        "sysAudio": {
            "supported": sysaudio::supported(),
            "mode": std::env::var("STOAT_SYSAUDIO").ok(),
        },
    });
    format!("const __STOAT_INIT__ = {init};\n{}", include_str!("shim.js"))
}

fn create_main_window(app: &AppHandle, start_hidden: bool) -> tauri::Result<WebviewWindow> {
    let state = shell(app);
    let cfg = state.config.get();
    let server = state.server.clone();

    // WebView2 flags. Setting any replaces wry's defaults, so repeat them.
    let mut browser_args = vec![
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection",
        // notification and call sounds play without a click first, as in Electron
        "--autoplay-policy=no-user-gesture-required",
    ];
    if !cfg.hardware_acceleration {
        browser_args.push("--disable-gpu");
    }

    let nav_server = server.clone();
    let nav_app = app.clone();
    let popup_app = app.clone();
    let perm_server = server.clone();

    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(server.clone()))
        .title("Stoat")
        .inner_size(1280.0, 720.0)
        .min_inner_size(300.0, 300.0)
        .background_color(tauri::window::Color(0x19, 0x19, 0x19, 0xff))
        .decorations(!cfg.custom_frame)
        .visible(false)
        .initialization_script(init_script(app))
        .zoom_hotkeys_enabled(true)
        // let the page receive HTML5 drag and drop (file uploads)
        .disable_drag_drop_handler()
        .additional_browser_args(&browser_args.join(" "))
        // stay on the instance; other http(s) links go to the browser
        .on_navigation(move |url| {
            if same_origin(url, &nav_server) {
                return true;
            }
            open_externally(&nav_app, url);
            false
        })
        // window.open / target=_blank
        .on_new_window(move |url, _features| {
            open_externally(&popup_app, &url);
            NewWindowResponse::Deny
        })
        // microphone, camera and notifications for the instance only
        .on_permission_request(move |webview, kind| {
            let ours = webview.url().map(|u| same_origin(&u, &perm_server)).unwrap_or(false);
            match kind {
                PermissionKind::Microphone
                | PermissionKind::Camera
                | PermissionKind::Notifications
                | PermissionKind::ClipboardRead
                | PermissionKind::Autoplay
                    if ours =>
                {
                    PermissionResponse::Allow
                }
                _ => PermissionResponse::Default,
            }
        })
        .build()?;

    // restore the last size and position, if it's still on a screen
    let ws = &cfg.window_state;
    if ws.width > 0 && ws.height > 0 {
        let _ = window.set_size(PhysicalSize::new(ws.width, ws.height));
        let on_screen = window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .any(|m| {
                let (p, s) = (m.position(), m.size());
                ws.x + 50 >= p.x
                    && ws.y >= p.y
                    && ws.x + 50 < p.x + s.width as i32
                    && ws.y + 30 < p.y + s.height as i32
            });
        if on_screen {
            let _ = window.set_position(PhysicalPosition::new(ws.x, ws.y));
        }
    }
    if !start_hidden {
        if ws.is_maximised {
            let _ = window.maximize();
        }
        let _ = window.show();
    }

    Ok(window)
}

/* ---------------------------------------------------------------------- */
/* Entry                                                                   */
/* ---------------------------------------------------------------------- */

const COMMANDS: &[&str] = &[
    "config_get",
    "config_set",
    "get_autostart",
    "set_autostart",
    "minimise",
    "maximise",
    "close",
    "start_drag",
    "set_badge_count",
    "take_navigation",
    "navigation_done",
    "open_external",
    "sysaudio_supported",
    "sysaudio_start",
    "sysaudio_stop",
];

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let server = server_url(&args);
    let startup_link = find_deep_link(&args);
    let hidden_flag = args.iter().any(|a| a == "--hidden");

    let app = tauri::Builder::default()
        // must be first: a second launch focuses this one, following any stoat:// link
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            match find_deep_link(&argv) {
                Some(link) => open_deep_link(app, &link),
                None => show_main(app),
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            config_get,
            config_set,
            get_autostart,
            set_autostart,
            minimise,
            maximise,
            close,
            start_drag,
            set_badge_count,
            take_navigation,
            navigation_done,
            open_external,
            sysaudio_supported,
            sysaudio_start,
            sysaudio_stop,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            let config_dir = app.path().app_config_dir()?;
            let config = ConfigStore::load(config_dir);
            let discord_on = config.get().discord_rpc;

            app.manage(Shell {
                server: server.clone(),
                config,
                config_stamp: AtomicU64::new(now_ms()),
                quitting: AtomicBool::new(false),
                navigation: Mutex::new(None),
                next_navigation: AtomicU64::new(0),
                tray_toggle: Mutex::new(None),
                discord: DiscordRpc::default(),
                sysaudio: SysAudio::default(),
            });

            // The page is remote, so it may only call our commands when a
            // capability names its origin. The origin is only known now.
            let origin = server.origin().ascii_serialization();
            let mut capability = CapabilityBuilder::new("instance")
                .remote(format!("{origin}/*"))
                .window(MAIN);
            for command in COMMANDS {
                capability = capability.permission(format!("allow-{}", command.replace('_', "-")));
            }
            app.add_capability(capability)?;

            // make this app the handler for stoat:// links (the installer
            // also registers it; this covers portable and dev builds)
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(e) = app.deep_link().register_all() {
                    eprintln!("could not register {PROTOCOL}:// links: {e}");
                }
            }

            {
                let state = shell(&handle);
                if state.config.get().first_launch {
                    state.config.update(|c| c.first_launch = false);
                }
            }

            let start_hidden = hidden_flag || shell(&handle).config.get().start_minimised_to_tray;
            create_main_window(&handle, start_hidden)?;
            init_tray(&handle)?;
            shell(&handle).discord.set_enabled(discord_on);

            if let Some(link) = &startup_link {
                open_deep_link(&handle, link);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != MAIN {
                return;
            }
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let state = shell(app);
                    if !state.quitting.load(Ordering::SeqCst) && state.config.get().minimise_to_tray {
                        api.prevent_close();
                        hide_main(app);
                    }
                }
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => record_window_state(window),
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Stoat");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            let state = shell(app);
            state.sysaudio.stop();
            state.config.save();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deep_links() {
        assert_eq!(deep_link_path("stoat://a/b?c").as_deref(), Some("/a/b?c"));
        assert_eq!(deep_link_path("stoat://invite/abc").as_deref(), Some("/invite/abc"));
        assert_eq!(deep_link_path("stoat://server").as_deref(), Some("/server"));
        assert_eq!(deep_link_path("stoat://server/").as_deref(), Some("/server"));
        assert_eq!(deep_link_path("https://evil.com/x"), None);
        assert_eq!(deep_link_path("stoat:///evil.com"), None);
        assert_eq!(deep_link_path("stoat://a\\b"), None);
    }

    #[test]
    fn args() {
        let a: Vec<String> = ["x", "--force-server=https://chat.example.com/app"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(server_url(&a).as_str(), "https://chat.example.com/app");
        let b: Vec<String> = ["x", "--force-server", "https://a.b/app", "stoat://x"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(server_url(&b).as_str(), "https://a.b/app");
        assert_eq!(find_deep_link(&b).as_deref(), Some("stoat://x"));
    }

    #[test]
    fn config_merge() {
        let mut c = DesktopConfig::default();
        config::merge(&mut c, serde_json::json!({ "minimiseToTray": false, "bogus": 1 }));
        assert!(!c.minimise_to_tray);
        assert!(c.custom_frame);
    }
}
