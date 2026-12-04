use tauri::Manager;

/// 阶段 0：只有窗口本身。界面全在 React 里，通过 @tauri-apps/api 调窗口控制。
/// 之后的原生能力（系统钥匙串、托盘、通知、正在玩检测、系统音频）都加在这里。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 已经开着就把旧窗口拉到前面，不开第二个
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("启动 Stoat 失败");
}
