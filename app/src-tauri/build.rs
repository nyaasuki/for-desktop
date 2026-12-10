/// 更新地址不写在仓库里：从环境变量 STOAT_UPDATE_URL 或 ../stoat.config.json 的 updateUrl 读（见 stoat.config.example.json），
/// 编进程序（update.rs 的 UPDATE_BASE）。都没有就是空的：这个版本不检查更新。配了但不对（读不了、格式错、地址不合规矩）就构建失败，
/// 不悄悄打出一个没有更新的版本
fn update_url() -> String {
    let url = config_value("updateUrl", "STOAT_UPDATE_URL");
    if url.is_empty() {
        return url;
    }
    if let Err(problem) = check_url(&url) {
        panic!("更新地址 {url} 不行：{problem}");
    }
    url
}

/// 先看环境变量，再看 ../stoat.config.json 里的键；都没有是空的。去掉首尾空白和结尾的 /
fn config_value(key: &str, env: &str) -> String {
    println!("cargo:rerun-if-env-changed={env}");
    println!("cargo:rerun-if-changed=../stoat.config.json");
    let raw = if let Ok(value) = std::env::var(env) {
        value
    } else {
        let text = match std::fs::read_to_string("../stoat.config.json") {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return String::new(),
            Err(error) => panic!("读不了 stoat.config.json：{error}"),
        };
        let config: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|error| panic!("stoat.config.json 不是合法的 JSON：{error}"));
        let config = config.as_object().unwrap_or_else(|| panic!("stoat.config.json 最外层要是一个对象 {{ … }}"));
        match config.get(key) {
            None | Some(serde_json::Value::Null) => return String::new(),
            Some(serde_json::Value::String(value)) => value.clone(),
            Some(_) => panic!("stoat.config.json 里的 {key} 要是字符串"),
        }
    };
    raw.trim().trim_end_matches('/').to_owned()
}

/// `https://host[:port]/path` 拆成（小写的 `https://host[:port]`，`/path`）；没写协议的当 https（和 vite.config.ts 读 defaultServer 一样）
fn split_origin(url: &str) -> (String, String) {
    let url = if url.contains("://") { url.to_owned() } else { format!("https://{url}") };
    let (scheme, rest) = url.split_once("://").unwrap_or(("https", &url));
    let (host, path) = match rest.find('/') { Some(at) => (&rest[..at], &rest[at..]), None => (rest, "") };
    (format!("{}://{}", scheme.to_ascii_lowercase(), host.to_ascii_lowercase()), path.to_owned())
}

/// 国内中转上的更新地址：更新清单放在默认服务器上（updateUrl 和 defaultServer 同一个站点）、又配了 relayServer 时，
/// 把更新地址的站点换成中转入口（中转原样转发 /update/）。直连取不到清单时用它再取一次（update.rs UPDATE_RELAY）。
/// 别的情况是空的（清单在别处，中转转发不到）
fn update_relay(update: &str) -> String {
    let relay = config_value("relayServer", "STOAT_RELAY_SERVER");
    let server = config_value("defaultServer", "STOAT_DEFAULT_SERVER");
    if update.is_empty() || relay.is_empty() || server.is_empty() {
        return String::new();
    }
    let (update_origin, path) = split_origin(update);
    let (relay_origin, relay_path) = split_origin(&relay);
    let (server_origin, _) = split_origin(&server);
    if update_origin != server_origin || relay_origin == server_origin {
        return String::new();
    }
    if !relay_path.is_empty() {
        panic!("relayServer {relay} 只能是站点地址（https://域名），不能带路径");
    }
    let url = format!("{relay_origin}{path}");
    if let Err(problem) = check_url(&url) {
        panic!("中转上的更新地址 {url} 不行：{problem}");
    }
    url
}

/// 和 update.rs base_url、release-lib.mjs updateUrl 同样的规矩：HTTPS（测试可以是本机的 HTTP），不带用户名、查询参数、#
fn check_url(url: &str) -> Result<(), &'static str> {
    if !url.chars().all(|c| c.is_ascii_graphic()) {
        return Err("只能有可见的 ASCII 字符");
    }
    let (scheme, rest) = url.split_once("://").ok_or("要以 https:// 开头")?;
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() {
        return Err("没有主机名");
    }
    if host.contains('@') || url.contains('?') || url.contains('#') {
        return Err("不能带用户名、查询参数或者 #");
    }
    let name = if host.starts_with('[') { host.split(']').next().map(|h| format!("{h}]")).unwrap_or_default() } else { host.split(':').next().unwrap_or("").to_owned() };
    match scheme {
        "https" => Ok(()),
        "http" if matches!(name.as_str(), "127.0.0.1" | "localhost" | "[::1]") => Ok(()),
        _ => Err("要是 HTTPS（只有本机测试可以用 HTTP）"),
    }
}

fn main() {
    // 换了图标要重新嵌进 exe：tauri-build 不会替 icons/ 打这个标记，没有它 cargo 一直用旧的资源（exe 还是旧图标）
    println!("cargo:rerun-if-changed=icons");
    let url = update_url();
    println!("cargo:rustc-env=STOAT_UPDATE_BASE={url}");
    println!("cargo:rustc-env=STOAT_UPDATE_RELAY={}", update_relay(&url));
    // 构建标记里用十六进制，什么字符都不会和分隔符撞上
    let hex: String = url.bytes().map(|b| format!("{b:02x}")).collect();
    println!("cargo:rustc-env=STOAT_UPDATE_HEX={hex}");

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
        "toast_can_show",
        "toast_open",
        "toast_ready",
        "toast_layout",
        "toast_action",
        "sharebar_open",
        "sharebar_close",
        "sharebar_ready",
        "sharebar_hit",
        "sharebar_action",
        "ptt_watch",
        "ptt_stop",
        "mic_privacy",
        "sysaudio_supported",
        "sysaudio_start",
        "sysaudio_stop",
        "sysaudio_drops",
        "bgm_sources",
        "bgm_start",
        "bgm_stop",
        "share_sources",
        "share_thumbs",
        "share_start",
        "share_stop",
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
        "update_unavailable",
        "webview2_version",
        "webview2_update",
    ])))
    .expect("tauri build 失败");
}
