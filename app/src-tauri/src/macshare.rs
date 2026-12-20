//! Mac：打开 WebKit 自己的屏幕共享（getDisplayMedia）。
//!
//! WKWebView 默认把 getDisplayMedia 关着（Safari 是开的），网页一调就被拒。WebKit 有个没公开的开关
//! `_screenCaptureEnabled`（macOS 10.13.4 起就有），打开以后网页调 getDisplayMedia，WebKit 弹系统自己的
//! 共享选择窗（macOS 14 起是 ScreenCaptureKit 的选择窗，选了什么就只给什么，不用开「录屏」权限）。
//! UI 代理没实现 `_webView:requestDisplayCapturePermissionForOrigin:...` 时 WebKit 直接弹这个选择窗，
//! 所以这里只开开关，别的不用管。

#[cfg(target_os = "macos")]
pub fn enable(window: &tauri::WebviewWindow) {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};

    let done = window.with_webview(|wv| {
        let webview = wv.inner() as *mut AnyObject;
        if webview.is_null() {
            return;
        }
        // SAFETY: inner() 是这个窗口的 WKWebView，with_webview 的回调在主线程上跑；
        // configuration 返回的是拷贝，但里面的 preferences 和网页用的是同一个对象，改了立刻生效
        unsafe {
            let config: *mut AnyObject = msg_send![webview, configuration];
            if config.is_null() {
                return;
            }
            let prefs: *mut AnyObject = msg_send![config, preferences];
            if prefs.is_null() {
                return;
            }
            let can: bool = msg_send![prefs, respondsToSelector: sel!(_setScreenCaptureEnabled:)];
            if !can {
                eprintln!("[share] 这个版本的 WebKit 没有 _setScreenCaptureEnabled，屏幕共享用不了");
                return;
            }
            let _: () = msg_send![prefs, _setScreenCaptureEnabled: true];
        }
    });
    if let Err(e) = done {
        eprintln!("[share] 打开 WebKit 屏幕共享失败：{e}");
    }
}
