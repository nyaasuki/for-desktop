use tauri::Manager;

mod download;

/// 登录会话存在系统钥匙串里（Windows 是「凭据管理器」），不放 localStorage。
/// account 用实例地址区分，同一台电脑可以登录不同服务器。
mod secret {
    const SERVICE: &str = "com.nyaasuki.stoat";

    fn entry(account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, account).map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn secret_get(account: String) -> Result<Option<String>, String> {
        match entry(&account)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    #[tauri::command]
    pub fn secret_set(account: String, value: String) -> Result<(), String> {
        entry(&account)?.set_password(&value).map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub fn secret_delete(account: String) -> Result<(), String> {
        match entry(&account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// 界面全在 React 里，这里只放必须由系统做的事：窗口、单实例、外链、通知、钥匙串、下载附件。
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
        .plugin(tauri_plugin_notification::init())
        .manage(download::Downloads::default())
        .invoke_handler(tauri::generate_handler![
            secret::secret_get,
            secret::secret_set,
            secret::secret_delete,
            download::download_start,
            download::download_cancel,
            download::download_open,
            download::download_reveal
        ])
        .run(tauri::generate_context!())
        .expect("启动 Stoat 失败");
}
