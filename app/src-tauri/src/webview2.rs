//! WebView2 运行库版本检查和一键更新。
//!
//! 界面是系统的 Microsoft Edge WebView2 画的。118 版以前的 WebView2 在中文系统上默认「最小字号 12px」，
//! 界面里 12px 以下的小字会被强行放大（LIVE 标签顶到边框那次）。主窗口的启动参数已经把这个限制关掉了，
//! 这里只负责提醒：版本太旧时界面弹一次提示，点「更新」就下载微软的常青引导程序（约 2 MB）来更新。
//!
//! 引导程序从微软的固定下载链接拿（Tauri 打包自带的也是这个链接），下载后检查：
//! 最后落在 microsoft.com 的 https 地址上、大小合理、带有效的数字签名，才以管理员身份运行。

use std::time::Duration;

/// 微软常青引导程序（MicrosoftEdgeWebview2Setup.exe）的固定下载链接
const BOOTSTRAPPER_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
/// 引导程序只有 2 MB 左右，超过这个就不对劲
const MAX_BYTES: u64 = 16 * 1024 * 1024;

/// 现在能用的 WebView2 版本号（例如 117.0.2045.47）；拿不到就是 None
#[tauri::command]
pub fn webview2_version() -> Option<String> {
    // 只有 Windows 的 WebView2 要查；Mac 上拿到的是系统 WebKit 的版本号，和 118 那条线没关系
    if cfg!(windows) { tauri::webview_version().ok() } else { None }
}

/// 下载并运行常青引导程序，等它装完。返回装完以后能用的版本号（要重启 Stoat 才用得上）
#[tauri::command]
pub async fn webview2_update() -> Result<Option<String>, String> {
    let dir = std::env::temp_dir().join("stoat-webview2");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("没法建临时文件夹：{e}"))?;
    let path = dir.join("MicrosoftEdgeWebview2Setup.exe");
    download(&path).await?;
    let file = path.clone();
    let code = tauri::async_runtime::spawn_blocking(move || imp::verify_and_run(&file))
        .await
        .map_err(|e| e.to_string())??;
    let _ = tokio::fs::remove_file(&path).await;
    if code != 0 {
        return Err(format!("WebView2 安装程序没有装成（返回 0x{code:08X}）"));
    }
    Ok(tauri::webview_version().ok())
}

async fn download(path: &std::path::Path) -> Result<(), String> {
    let http = reqwest::Client::builder()
        .user_agent("Stoat")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())?;
    let response = http.get(BOOTSTRAPPER_URL).send().await.map_err(|e| format!("连不上微软的下载服务器：{e}"))?;
    // 跳转之后最后的地址也得是微软自己的
    let host = response.url().host_str().unwrap_or_default().to_ascii_lowercase();
    if !(host == "microsoft.com" || host.ends_with(".microsoft.com")) {
        return Err(format!("下载地址被转到了 {host}，不是微软的服务器，已停止"));
    }
    if !response.status().is_success() {
        return Err(format!("微软的下载服务器返回 {}", response.status()));
    }
    if response.content_length().is_some_and(|n| n > MAX_BYTES) {
        return Err("下载到的文件大小不对，已停止".into());
    }
    let bytes = response.bytes().await.map_err(|e| format!("下载中断了：{e}"))?;
    if bytes.len() as u64 > MAX_BYTES || bytes.len() < 64 * 1024 || !bytes.starts_with(b"MZ") {
        return Err("下载到的不是安装程序，已停止".into());
    }
    tokio::fs::write(path, &bytes).await.map_err(|e| format!("没法保存安装程序：{e}"))
}

#[cfg(windows)]
mod imp {
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED, WAIT_OBJECT_0};
    use windows_sys::Win32::Security::WinTrust::{
        WinVerifyTrust, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_FILE_INFO, WTD_CHOICE_FILE, WTD_REVOKE_WHOLECHAIN,
        WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY, WTD_UI_NONE,
    };
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
    use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    /// 文件带有效的 Authenticode 签名（证书链可信、没被吊销）
    fn signed(path: &Path) -> bool {
        let file = wide(path.as_os_str());
        let mut info = WINTRUST_FILE_INFO { cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32, pcwszFilePath: file.as_ptr(), ..Default::default() };
        let mut data = WINTRUST_DATA {
            cbStruct: size_of::<WINTRUST_DATA>() as u32,
            dwUIChoice: WTD_UI_NONE,
            fdwRevocationChecks: WTD_REVOKE_WHOLECHAIN,
            dwUnionChoice: WTD_CHOICE_FILE,
            dwStateAction: WTD_STATEACTION_VERIFY,
            ..Default::default()
        };
        data.Anonymous.pFile = &mut info;
        let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
        // SAFETY：data、info、file 在两次调用期间都活着；第二次调用释放第一次留下的状态
        let status = unsafe { WinVerifyTrust(std::ptr::null_mut(), &mut action, (&mut data as *mut WINTRUST_DATA).cast()) };
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        unsafe { WinVerifyTrust(std::ptr::null_mut(), &mut action, (&mut data as *mut WINTRUST_DATA).cast()) };
        status == 0
    }

    /// 签名对了才以管理员身份运行（机器上装的那份运行库要管理员才能更新），等它退出，返回退出码
    pub fn verify_and_run(path: &Path) -> Result<u32, String> {
        if !signed(path) {
            return Err("下载到的安装程序没有有效的数字签名，已停止".into());
        }
        let file = wide(path.as_os_str());
        let verb = wide("runas".as_ref());
        let args = wide("/install".as_ref());
        let mut info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
            lpVerb: verb.as_ptr(),
            lpFile: file.as_ptr(),
            lpParameters: args.as_ptr(),
            nShow: SW_SHOWNORMAL,
            ..Default::default()
        };
        // SAFETY：info 里的字符串在调用期间都活着
        if unsafe { ShellExecuteExW(&mut info) } == 0 {
            let error = unsafe { GetLastError() };
            return Err(if error == ERROR_CANCELLED { "没有同意管理员授权，没能更新".into() } else { format!("没能启动 WebView2 安装程序（错误 {error}）") });
        }
        if info.hProcess.is_null() {
            return Err("没能启动 WebView2 安装程序".into());
        }
        let mut code = 1u32;
        // SAFETY：hProcess 是 ShellExecuteExW 给的，用完关掉
        unsafe {
            if WaitForSingleObject(info.hProcess, INFINITE) == WAIT_OBJECT_0 {
                GetExitCodeProcess(info.hProcess, &mut code);
            }
            CloseHandle(info.hProcess);
        }
        Ok(code)
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn verify_and_run(_path: &std::path::Path) -> Result<u32, String> {
        Err("只有 Windows 上能更新 WebView2".into())
    }
}
