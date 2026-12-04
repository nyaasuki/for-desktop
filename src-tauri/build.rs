fn main() {
    // Every command the remote page may call. Listing them makes tauri-build
    // generate an `allow-<command>` permission for each, which the runtime
    // capability in `lib.rs` grants to the instance origin only.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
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
        ])),
    )
    .expect("failed to run tauri-build");
}
