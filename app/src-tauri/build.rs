fn main() {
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
