//! Mac：程序坞右键「退出」、别的程序发来的退出（AppleEvent quit）、注销和关机，先让界面收尾再退。
//!
//! 这些退法不走菜单的 ⌘Q，直接到 NSApplication 的 terminate:。tao 的 app 代理没实现
//! `applicationShouldTerminate:`，系统就立刻退出，只来得及发 RunEvent::Exit：界面没机会离开语音，
//! 别人要等服务器发现断线（约 20 秒）才看到我走了。
//!
//! 这里给 tao 的代理类补上这个方法：第一次被问时回 NSTerminateLater（系统先等着，关机也不会被打断），
//! 交给 `desktop::request_quit` 让界面收尾；收尾完（或 2 秒超时）由 `finish` 回复系统可以退了。
//! 已经在退出（quitting）时回 NSTerminateNow。

use std::ffi::{c_char, c_void, CStr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use tauri::{AppHandle, Manager};

use crate::desktop::Desktop;

#[link(name = "objc")]
extern "C" {
    fn sel_registerName(name: *const c_char) -> *const c_void;
    fn object_getClass(obj: *const c_void) -> *const c_void;
    fn class_addMethod(cls: *const c_void, name: *const c_void, imp: *const c_void, types: *const c_char) -> bool;
    fn objc_getClass(name: *const c_char) -> *const c_void;
    fn objc_msgSend();
}

const NS_TERMINATE_NOW: usize = 1;
const NS_TERMINATE_LATER: usize = 2;

static APP: OnceLock<AppHandle> = OnceLock::new();
/// 回过 NSTerminateLater、系统还在等我们回复
static PENDING: AtomicBool = AtomicBool::new(false);

extern "C" fn should_terminate(_this: *const c_void, _sel: *const c_void, _sender: *const c_void) -> usize {
    let Some(app) = APP.get() else { return NS_TERMINATE_NOW };
    if app.state::<Desktop>().quitting.load(Ordering::SeqCst) {
        return NS_TERMINATE_NOW;
    }
    PENDING.store(true, Ordering::SeqCst);
    crate::desktop::request_quit(app);
    NS_TERMINATE_LATER
}

fn sel(name: &CStr) -> *const c_void {
    // SAFETY: name 以 0 结尾
    unsafe { sel_registerName(name.as_ptr()) }
}

/// 启动后（tao 已经设好 app 代理）调一次
pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
    // SAFETY: 都是 Objective-C 运行时的标准函数；在主线程上跑（setup 里）。
    // msgSend 按真实签名转换后调用：[NSApplication sharedApplication]、[app delegate] 都是无参、返回对象
    unsafe {
        let send0: extern "C" fn(*const c_void, *const c_void) -> *const c_void = std::mem::transmute(objc_msgSend as *const c_void);
        let ns_app = send0(objc_getClass(c"NSApplication".as_ptr()), sel(c"sharedApplication"));
        if ns_app.is_null() {
            return;
        }
        let delegate = send0(ns_app, sel(c"delegate"));
        if delegate.is_null() {
            eprintln!("[quit] 没有 app 代理，程序坞退出不会先收尾");
            return;
        }
        let imp = should_terminate as extern "C" fn(*const c_void, *const c_void, *const c_void) -> usize;
        // 类型编码：返回 NSUInteger（Q），参数 self（@）、_cmd（:）、sender（@）
        if !class_addMethod(object_getClass(delegate), sel(c"applicationShouldTerminate:"), imp as *const c_void, c"Q@:@".as_ptr()) {
            eprintln!("[quit] app 代理已经有 applicationShouldTerminate:，没换");
        }
    }
}

/// 收尾完了。系统在等回复（程序坞退出、关机）就回复「可以退了」，否则照常退出
pub fn finish(app: &AppHandle) {
    if !PENDING.swap(false, Ordering::SeqCst) {
        app.exit(0);
        return;
    }
    let done = app.run_on_main_thread(|| {
        // SAFETY: [NSApp replyToApplicationShouldTerminate:YES]，在主线程上调
        unsafe {
            let send0: extern "C" fn(*const c_void, *const c_void) -> *const c_void = std::mem::transmute(objc_msgSend as *const c_void);
            let send_bool: extern "C" fn(*const c_void, *const c_void, bool) = std::mem::transmute(objc_msgSend as *const c_void);
            let ns_app = send0(objc_getClass(c"NSApplication".as_ptr()), sel(c"sharedApplication"));
            send_bool(ns_app, sel(c"replyToApplicationShouldTerminate:"), true);
        }
    });
    if done.is_err() {
        app.exit(0);
    }
}
