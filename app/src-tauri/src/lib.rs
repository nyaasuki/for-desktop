use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

mod desktop;
mod download;
#[cfg(target_os = "macos")]
mod macshare;
mod overlay;
mod privacy;
mod sharebar;
mod procs;
mod ptt;
mod screencap;
mod sysaudio;
mod toast;
mod update;
mod webview2;

/// 登录会话不放 localStorage。Windows 存在「凭据管理器」里；account 用实例地址区分，同一台电脑可以登录不同服务器。
///
/// Mac 不用钥匙串：钥匙串只认苹果发的团队号，自签名的程序没有，它就按每个版本自己的指纹认，每次更新后第一次读都会弹
/// 「允许访问钥匙串」。所以 Mac 上存在 `~/Library/Application Support/com.nyaasuki.stoat/secrets.json`，文件夹 700、文件 600，
/// 只有这个系统用户能读（和 Discord 这些软件的做法一样），也不进时间机器备份。以后换成苹果开发者证书签名，可以再挪回钥匙串
mod secret {
    #[cfg(not(target_os = "macos"))]
    mod store {
        const SERVICE: &str = "com.nyaasuki.stoat";

        fn entry(account: &str) -> Result<keyring::Entry, String> {
            keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())
        }

        pub fn get(_app: &tauri::AppHandle, account: &str) -> Result<Option<String>, String> {
            match entry(account)?.get_password() {
                Ok(v) => Ok(Some(v)),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(e) => Err(e.to_string()),
            }
        }

        pub fn set(_app: &tauri::AppHandle, account: &str, value: &str) -> Result<(), String> {
            entry(account)?.set_password(value).map_err(|e| e.to_string())
        }

        pub fn delete(_app: &tauri::AppHandle, account: &str) -> Result<(), String> {
            match entry(account)?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(e.to_string()),
            }
        }
    }

    #[cfg(target_os = "macos")]
    mod store {
        use std::collections::BTreeMap;
        use std::io::Write;
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
        use std::path::PathBuf;
        use std::sync::Mutex;
        use tauri::Manager;

        /// 读改写一次只做一个
        static LOCK: Mutex<()> = Mutex::new(());

        fn file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
            let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
            std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir).map_err(|e| e.to_string())?;
            // 文件夹早就有了的话 mode 不起作用，再设一次
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
            Ok(dir.join("secrets.json"))
        }

        /// 没有文件、或者内容坏了（读不出来的登录本来就用不了）都当成空的；读不了（权限、磁盘出错）要报错，
        /// 不然写的时候会把别的服务器的登录一起盖掉
        fn read(path: &PathBuf) -> Result<BTreeMap<String, String>, String> {
            match std::fs::read(path) {
                Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
                Err(e) => Err(e.to_string()),
            }
        }

        /// 先写临时文件（600）再改名，写到一半不会留下半个文件
        fn write(path: &PathBuf, all: &BTreeMap<String, String>) -> Result<(), String> {
            let part = path.with_extension("json.part");
            let _ = std::fs::remove_file(&part);
            let mut out = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&part).map_err(|e| e.to_string())?;
            out.write_all(&serde_json::to_vec(all).map_err(|e| e.to_string())?).and_then(|()| out.sync_all()).map_err(|e| e.to_string())?;
            // 不进时间机器备份（明文的登录令牌）。标记跟着文件走，改名后还在；做不到也不要紧
            let _ = std::process::Command::new("/usr/bin/tmutil").arg("addexclusion").arg(&part).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
            std::fs::rename(&part, path).map_err(|e| e.to_string())
        }

        pub fn get(app: &tauri::AppHandle, account: &str) -> Result<Option<String>, String> {
            let _held = LOCK.lock().unwrap();
            Ok(read(&file(app)?)?.remove(account))
        }

        pub fn set(app: &tauri::AppHandle, account: &str, value: &str) -> Result<(), String> {
            let _held = LOCK.lock().unwrap();
            let path = file(app)?;
            let mut all = read(&path)?;
            all.insert(account.to_string(), value.to_string());
            write(&path, &all)
        }

        pub fn delete(app: &tauri::AppHandle, account: &str) -> Result<(), String> {
            let _held = LOCK.lock().unwrap();
            let path = file(app)?;
            let mut all = read(&path)?;
            if all.remove(account).is_some() {
                write(&path, &all)?;
            }
            Ok(())
        }
    }

    #[tauri::command]
    pub fn secret_get(app: tauri::AppHandle, account: String) -> Result<Option<String>, String> {
        store::get(&app, &account)
    }

    #[tauri::command]
    pub fn secret_set(app: tauri::AppHandle, account: String, value: String) -> Result<(), String> {
        store::set(&app, &account, &value)
    }

    #[tauri::command]
    pub fn secret_delete(app: tauri::AppHandle, account: String) -> Result<(), String> {
        store::delete(&app, &account)
    }
}

/// 是不是我们自己的界面，按完整的来源（协议、主机、端口）比：打包后在 Windows 上是 http://tauri.localhost
/// （没开 useHttpsScheme），别的系统是 tauri://localhost；开发时是 devUrl（http://localhost:1420）
fn own_page(url: &tauri::Url) -> bool {
    match (url.scheme(), url.host_str(), url.port()) {
        ("tauri", Some("localhost"), None) => true,
        ("http", Some("tauri.localhost"), None) => true,
        ("http", Some("localhost"), Some(1420)) => cfg!(debug_assertions),
        _ => false,
    }
}

/// 界面全在 React 里，这里只放必须由系统做的事：窗口、托盘、开机自启、单实例、外链、通知、钥匙串、下载附件、按键说话、列出进程（识别游戏）。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Mac 的菜单栏：中文的应用、编辑、窗口菜单（没有「编辑」菜单 ⌘C / ⌘V 在输入框里不好用）。Windows 上不设，设了窗口顶上会多一条菜单
    #[cfg(target_os = "macos")]
    let builder = builder.menu(desktop::mac_menu).on_menu_event(|app, event| {
        if event.id().as_ref() == desktop::MAC_QUIT {
            desktop::request_quit(app);
        }
    });
    builder
        // 已经开着就把旧窗口拉到前面，不开第二个
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| desktop::show_main(app)))
        // 记住窗口位置、大小、是否最大化；主窗口自己在 setup 里恢复（隐藏启动时不能直接最大化）
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .skip_initial_state(desktop::MAIN)
                // 覆盖层每次都贴着游戏窗口摆，不用记
                .with_denylist(&[overlay::LABEL, toast::LABEL, sharebar::LABEL])
                .build(),
        )
        .plugin(tauri_plugin_autostart::Builder::new().arg(desktop::AUTOSTART_ARG).build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(download::Downloads::default())
        .manage(sysaudio::SysAudio::default())
        .manage(sysaudio::Bgm::default())
        .manage(desktop::Desktop::default())
        .manage(overlay::Overlay::default())
        .manage(toast::Toast::default())
        .manage(sharebar::ShareBar::default())
        .setup(|app| {
            // 主窗口在这里建（tauri.conf.json 里 create: false），为了能处理权限请求：
            // 页面只有我们自己的界面，麦克风、摄像头、通知、自动播放直接允许，不弹 WebView2 的询问框。
            // 屏幕共享不在这里放行，照样弹系统的选择窗口。
            let cfg = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == desktop::MAIN)
                .cloned()
                .expect("tauri.conf.json 里缺少 main 窗口");
            // 先不显示，恢复好位置再显示；开机自启的话交给界面决定要不要只待在托盘里
            let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?
                .visible(false)
                // 只给我们自己的界面放行；万一页面跑到了别的地址，权限照样问用户，也不让主窗口离开自己的界面
                .on_permission_request(|webview, kind| match kind {
                    PermissionKind::Microphone
                    | PermissionKind::Camera
                    | PermissionKind::Notifications
                    | PermissionKind::ClipboardRead
                    | PermissionKind::Autoplay
                        if webview.url().is_ok_and(|url| own_page(&url)) =>
                    {
                        PermissionResponse::Allow
                    }
                    _ => PermissionResponse::Default,
                })
                .on_navigation(own_page);
            // Mac：用系统的红黄绿三个按钮（左上角），标题栏透明盖在界面上，界面自己画的标题栏在左边给它们让出位置（TitleBar.tsx）。
            // 系统边框带圆角和阴影；Windows 那边照旧是无边框窗口 + 自己画的三个按钮。
            // 第二个数不是按钮到顶边的距离：tao 把标题栏容器加高这么多，按钮贴着容器底部不动，
            // 所以它每加 1 按钮往下 1。26 是在 Mac 上截图量过、让按钮中心对上 48 高标题栏中线的值
            #[cfg(target_os = "macos")]
            let builder = builder
                .decorations(true)
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(18.0, 26.0));
            let window = builder.build()?;
            // Mac：打开 WebKit 自己的屏幕共享（默认关着，见 macshare.rs）
            #[cfg(target_os = "macos")]
            macshare::enable(&window);
            // 主窗口没了（不是缩到托盘）就把覆盖层也关掉，程序才能退出
            let handle = app.handle().clone();
            window.on_window_event(move |e| {
                // 只认销毁：点叉缩到托盘时也会先来 CloseRequested（页面再拦下来藏窗口），那时还在共享，不能停
                if let tauri::WindowEvent::Destroyed = e {
                    screencap::close_with_main();
                    handle.state::<sysaudio::SysAudio>().close_with_main();
                    handle.state::<sysaudio::Bgm>().0.close_with_main();
                    overlay::close_with_main(&handle);
                    toast::close_with_main(&handle);
                    sharebar::close_with_main(&handle);
                }
            });
            let autostarted = std::env::args().any(|a| a == desktop::AUTOSTART_ARG);
            desktop::restore(app.handle(), &window, autostarted);
            desktop::init_tray(app.handle())?;
            desktop::refresh_autostart(app.handle());
            update::commands::setup(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            secret::secret_get,
            secret::secret_set,
            secret::secret_delete,
            download::download_start,
            download::download_cancel,
            download::download_open,
            download::download_reveal,
            procs::list_processes,
            procs::game_apps,
            procs::process_started,
            overlay::foreground_app,
            overlay::overlay_begin,
            overlay::overlay_ready,
            overlay::overlay_show,
            overlay::overlay_hide,
            overlay::overlay_close,
            toast::toast_can_show,
            toast::toast_open,
            toast::toast_ready,
            toast::toast_layout,
            toast::toast_action,
            sharebar::sharebar_open,
            sharebar::sharebar_close,
            sharebar::sharebar_ready,
            sharebar::sharebar_hit,
            sharebar::sharebar_action,
            ptt::ptt_watch,
            ptt::ptt_stop,
            privacy::mic_privacy,
            sysaudio::sysaudio_supported,
            sysaudio::sysaudio_start,
            sysaudio::sysaudio_stop,
            sysaudio::sysaudio_drops,
            sysaudio::bgm_sources,
            sysaudio::bgm_start,
            sysaudio::bgm_stop,
            screencap::share_sources,
            screencap::share_thumbs,
            screencap::share_start,
            screencap::share_stop,
            desktop::launched_by_autostart,
            desktop::show_window,
            desktop::quit_app,
            desktop::autostart_get,
            desktop::autostart_set,
            desktop::set_badge,
            update::commands::update_state,
            update::commands::update_check,
            update::commands::update_download,
            update::commands::update_set_auto,
            update::commands::update_set_channel,
            update::commands::update_apply,
            update::commands::update_unavailable,
            webview2::webview2_version,
            webview2::webview2_update
        ])
        .build(tauri::generate_context!())
        .expect("启动 Stoat 失败")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                screencap::close_with_main();
                app.state::<sysaudio::SysAudio>().close_with_main();
                app.state::<sysaudio::Bgm>().0.close_with_main();
            }
            // Mac：程序坞右键「退出」、系统关机时的退出（不走菜单的 ⌘Q）：先拦下来让界面收尾（离开语音、清「正在玩」），
            // 再由 request_quit 退出（那时 quitting 已经是 true，不再拦）
            #[cfg(target_os = "macos")]
            tauri::RunEvent::ExitRequested { code: None, api, .. }
                if !app.state::<desktop::Desktop>().quitting.load(std::sync::atomic::Ordering::SeqCst) =>
            {
                api.prevent_exit();
                desktop::request_quit(app);
            }
            // Mac：窗口关掉（藏起来）以后点程序坞里的图标，把窗口拿出来
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => desktop::show_main(app),
            _ => {}
        });
}
