/// 更新地址不写在仓库里：从环境变量 STOAT_UPDATE_URL 或 ../stoat.config.json 的 updateUrl 读（见 stoat.config.example.json），
/// 编进程序（update.rs 的 UPDATE_BASE）。都没有就是空的：这个版本不检查更新
fn update_url() -> String {
    println!("cargo:rerun-if-env-changed=STOAT_UPDATE_URL");
    println!("cargo:rerun-if-changed=../stoat.config.json");
    if let Ok(url) = std::env::var("STOAT_UPDATE_URL") {
        return url.trim().to_owned();
    }
    let Ok(text) = std::fs::read_to_string("../stoat.config.json") else { return String::new() };
    let config: serde_json::Value = serde_json::from_str(&text).expect("stoat.config.json 不是合法的 JSON");
    match config.get("updateUrl") {
        None | Some(serde_json::Value::Null) => String::new(),
        Some(serde_json::Value::String(url)) => url.trim().to_owned(),
        Some(_) => panic!("stoat.config.json 里的 updateUrl 要是字符串"),
    }
}

fn main() {
    let url = update_url();
    assert!(!url.contains(['|', ']']), "更新地址里不能有 | 或 ]");
    println!("cargo:rustc-env=STOAT_UPDATE_BASE={url}");

    // 自己的命令都要在权限清单里点名授权（capabilities/default.json 只授给主窗口），
    // 不然 Tauri 默认所有窗口都能调，覆盖层窗口也能读钥匙串
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "secret_get",
        "secret_set",
        "secret_delete",
        "download_start",
        "download_cancel",
        "download_open",
        "download_reveal",
        "list_processes",
        "process_started",
        "foreground_app",
        "overlay_begin",
        "overlay_ready",
        "overlay_show",
        "overlay_hide",
        "overlay_close",
        "ptt_watch",
        "ptt_stop",
        "sysaudio_supported",
        "sysaudio_start",
        "sysaudio_stop",
        "launched_by_autostart",
        "show_window",
        "quit_app",
        "autostart_get",
        "autostart_set",
        "set_badge",
        "update_state",
        "update_check",
        "update_download",
        "update_set_auto",
        "update_set_channel",
        "update_apply",
    ])))
    .expect("tauri build 失败");
}
