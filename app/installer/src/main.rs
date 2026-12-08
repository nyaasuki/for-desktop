//! Stoat 安装程序（做法照搬 MDSHGA 的安装程序）。
//!
//! 一个程序：后面接着安装内容时负责安装和更新；没接（装好后留在安装文件夹里的 `uninstall.exe`）或者带
//! `--uninstall` 启动时负责卸载。窗口用系统的 WebView2 画（ui/index.html）；`--silent` 不开窗口做同样的事。
//!
//! 客户端的「重启更新」这样启动它：`--update --wait <pid> --launch`。等客户端退出，开着窗口显示进度直接更新，
//! 不用按；做完再启动客户端（失败了也启动，原来的版本还在）。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod install;
mod system;

use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};

use install::{Found, Places, Stop};
use serde_json::{json, Value};
use stoat_setup::container::Index;

/// 这次要做什么
enum Job {
    Install { exe: File, index: Index, found: Found },
    Uninstall { dir: PathBuf, version: Option<String> },
}

fn log(line: &str) {
    let path = std::env::temp_dir().join("stoat-setup.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{} {line}", system::timestamp());
    }
}

/// 命令行里 `--name` 后面的值
fn argument(name: &str) -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == name {
            return args.next();
        }
    }
    None
}

fn flag(name: &str) -> bool {
    std::env::args().skip(1).any(|arg| arg == name)
}

/// 卸载程序删不了自己所在的文件夹，所以先把自己复制到临时文件夹里一个新建的、名字随机的文件夹，让那份去卸。
/// 复制出来的文件在启动之前一直锁着（只许读），别的进程换不掉它
fn restart_from_temp(own: &Path, dir: &Path) -> std::io::Result<std::process::Child> {
    let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_nanos() as u64) ^ ((std::process::id() as u64) << 32);
    let mut folder = None;
    for attempt in 0..16u64 {
        let path = std::env::temp_dir().join(format!("stoat-uninstall-{:016x}", seed.wrapping_mul(0x9e37_79b9_7f4a_7c15).wrapping_add(attempt)));
        match std::fs::create_dir(&path) {
            Ok(()) => {
                folder = Some(path);
                break;
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    let folder = folder.ok_or_else(|| std::io::Error::other("建不了临时文件夹"))?;
    // 后面哪一步失败都把这个临时文件夹删掉；启动成功以后由那份自己删
    let started = copy_and_start(&folder, own, dir);
    if started.is_err() {
        let _ = std::fs::remove_dir_all(&folder);
    }
    started
}

fn copy_and_start(folder: &Path, own: &Path, dir: &Path) -> std::io::Result<std::process::Child> {
    let copy = folder.join("uninstall.exe");
    {
        let mut out = std::fs::OpenOptions::new().write(true).create_new(true).open(&copy)?;
        std::io::copy(&mut File::open(own)?, &mut out)?;
        out.sync_all()?;
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0x1); // FILE_SHARE_READ：启动之前不许写、不许删、不许改名
    }
    let lock = options.open(&copy)?;
    let mut command = std::process::Command::new(&copy);
    command.arg("--uninstall").arg("--dir").arg(dir).arg("--remove-self");
    for pass in ["--silent", "--purge"] {
        if flag(pass) {
            command.arg(pass);
        }
    }
    let child = command.spawn();
    drop(lock);
    child
}

/// 退出后过一会儿删掉自己（正在运行的程序删不了自己），再删掉自己所在的文件夹（里面空了才删得掉）。
/// 只给临时文件夹里那份卸载程序用；安装文件夹里那份由卸载过程在锁里改名后再删（install.rs remove_listed）
fn remove_self_later() {
    if let Ok(own) = std::env::current_exe() {
        let _ = system::delete_later(&own, own.parent());
    }
}

/// `--wait <pid>`：开始前先等这个进程（启动这次更新的客户端）结束
fn wait_pid() -> Option<u32> {
    argument("--wait").and_then(|pid| pid.trim().parse().ok())
}

/// 启动装好的客户端，和窗口上的「打开 Stoat」一样
fn launch(dir: &Path) -> bool {
    let app = dir.join(install::EXE);
    match std::process::Command::new(&app).current_dir(dir).spawn() {
        Ok(_) => {
            log(&format!("launched {}", app.display()));
            true
        }
        Err(error) => {
            log(&format!("cannot start {}: {error}", app.display()));
            false
        }
    }
}

/// 带 `--launch` 时，做完再启动客户端；失败了也启动（换文件失败会挪回旧版本），只有因为客户端还在运行而停下时不启动。
/// 返回真的启动起来了没有，界面照这个说话
fn launch_after(job: &Job, event: &Value, dir: &Path) -> bool {
    flag("--launch") && matches!(job, Job::Install { .. }) && event["type"] != "busy" && launch(dir)
}

fn state_event(job: &Job, dir: &Path) -> Value {
    match job {
        Job::Install { index, found, .. } => json!({
            "type": "state", "mode": found.case, "version": index.version, "installed": found.installed, "dir": dir,
            "msi": found.msi.as_ref().map(|msi| msi.version.clone()), "legacy": found.legacy.as_ref().map(|old| old.version.clone()), "update": flag("--update"),
        }),
        Job::Uninstall { version, .. } => json!({ "type": "state", "mode": "uninstall", "version": version, "installed": version, "dir": dir }),
    }
}

/// 做这件事，每一步都报告。返回最后要告诉页面的
fn work(job: &Job, places: &Places, dir: &Path, purge: bool, mut report: impl FnMut(&str, f64)) -> Value {
    let result = match job {
        Job::Install { exe, index, found } => {
            if let Some(pid) = wait_pid() {
                install::wait_for_app(pid, dir, &mut report);
            }
            install::install(exe, index, places, found, dir, flag("--update"), &mut report).map(|done| {
                let mut event = serde_json::to_value(done).unwrap();
                event["type"] = "done".into();
                event
            })
        }
        Job::Uninstall { dir, .. } => install::uninstall(places, dir, purge, &mut report).map(|()| json!({ "type": "done", "purged": purge })),
    };
    match result {
        Ok(event) => event,
        Err(Stop::Busy) => json!({ "type": "busy" }),
        Err(Stop::Failed(message)) => json!({ "type": "error", "message": message }),
    }
}

fn main() {
    let places = Places::from_env();
    let own = std::env::current_exe().expect("这个程序自己的路径");
    let mut exe = File::open(&own).expect("这个程序自己的文件");
    let index = match Index::read(&mut exe) {
        Ok(index) => index,
        Err(error) => {
            fail_early(&format!("安装程序不完整，请重新下载。\n{error}"));
            std::process::exit(2);
        }
    };

    let job = match (index, flag("--uninstall")) {
        (Some(index), false) => {
            let found = install::look(&places, &index.version);
            Job::Install { exe, index, found }
        }
        _ => {
            // 卸载：指定了文件夹就卸那个，没指定就是这个程序所在的文件夹
            let dir = argument("--dir").map(PathBuf::from).or_else(|| own.parent().map(Path::to_path_buf)).expect("一个文件夹");
            if !flag("--remove-self") && own.starts_with(&dir) {
                match restart_from_temp(&own, &dir) {
                    Err(error) => {
                        fail_early(&format!("启动不了卸载程序：{error}"));
                        std::process::exit(2);
                    }
                    // 静默卸载（「已安装的应用」或者脚本调的）：等那份卸完，把它的退出码交回去。
                    // 这份卸载程序那边卸的时候在锁里改了名、安排好了删除（不按原名删，免得紧接着重装的新卸载程序被删掉）；
                    // 没卸成（Stoat 还开着、找不到清单……）就原样留着，「已安装的应用」里的记录还能再卸
                    Ok(mut child) if flag("--silent") => {
                        let code = child.wait().ok().and_then(|status| status.code()).unwrap_or(1);
                        std::process::exit(code);
                    }
                    Ok(_) => return,
                }
            }
            let version = install::installed_version(&dir);
            Job::Uninstall { dir, version }
        }
    };
    let dir = match &job {
        Job::Install { found, .. } => match (argument("--dir"), found.installed.is_some()) {
            // 第一次安装可以指定位置；更新留在原来的地方
            (Some(chosen), false) => install::install_folder(Path::new(&chosen)),
            _ => found.dir.clone(),
        },
        Job::Uninstall { dir, .. } => dir.clone(),
    };
    let dir = std::path::absolute(&dir).unwrap_or(dir);
    log(&format!("start: {} in {}", state_event(&job, &dir), dir.display()));

    let code = if flag("--silent") || cfg!(not(windows)) { silent(&job, &places, &dir) } else { run_window(job, places, dir) };
    if flag("--remove-self") {
        remove_self_later();
    }
    std::process::exit(code);
}

fn fail_early(text: &str) {
    #[cfg(windows)]
    if !flag("--silent") {
        system::message(text, true);
        return;
    }
    eprintln!("{text}");
}

/// 不开窗口：每一步写进日志和标准输出，退出码说明结果（0 完成，1 失败，3 Stoat 正在运行）
fn silent(job: &Job, places: &Places, dir: &Path) -> i32 {
    println!("{}", state_event(job, dir));
    let mut last = String::new();
    let event = work(job, places, dir, flag("--purge"), |step, percent| {
        if step != last {
            last = step.to_string();
            log(&format!("{step} {percent:.0}%"));
            println!("{step} {percent:.0}%");
        }
    });
    log(&format!("end: {event}"));
    println!("{event}");
    launch_after(job, &event, dir);
    match event["type"].as_str() {
        Some("done") => 0,
        Some("busy") => 3,
        _ => 1,
    }
}

#[cfg(not(windows))]
fn run_window(job: Job, places: Places, dir: PathBuf) -> i32 {
    silent(&job, &places, &dir)
}

#[cfg(windows)]
fn run_window(job: Job, places: Places, dir: PathBuf) -> i32 {
    window::run(job, places, dir)
}

#[cfg(windows)]
mod window {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};

    use serde_json::{json, Value};
    use tao::dpi::LogicalSize;
    use tao::event::{Event, WindowEvent};
    use tao::event_loop::{ControlFlow, EventLoopBuilder};
    use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
    use tao::window::WindowBuilder;
    use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows};

    use super::{flag, install, launch, launch_after, log, remove_self_later, state_event, system, work, Job, Places};

    const PAGE: &str = include_str!("../ui/index.html");
    const LOGO: &[u8] = include_bytes!("../../src-tauri/icons/128x128@2x.png");
    const WEBVIEW2_DOWNLOAD: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

    /// 微软的 WebView2 常青引导程序（MicrosoftEdgeWebview2Setup.exe，约 2 MB）。scripts/build.mjs 构建前下载好、
    /// 验过签名，通过 STOAT_WEBVIEW2_BOOTSTRAPPER 交给 build.rs 编进来；没有它（开发时直接 cargo build）就打开下载链接
    #[cfg(webview2_bootstrapper)]
    const BOOTSTRAPPER: Option<&[u8]> = Some(include_bytes!(env!("STOAT_WEBVIEW2_BOOTSTRAPPER")));
    #[cfg(not(webview2_bootstrapper))]
    const BOOTSTRAPPER: Option<&[u8]> = None;

    /// WebView2 太旧时问要不要更新；要就用引导程序更新（它自己会弹管理员授权和进度窗口），等它装完再往下装 Stoat
    fn offer_webview2_update(version: &str) {
        log(&format!("WebView2 {version} 太旧"));
        let ask = format!(
            "这台电脑上的 Microsoft Edge WebView2 是 {version}，比较旧了（低于 {}）：缺了不少安全更新，Stoat 的个别界面细节也可能显示不对。\n\n\
             现在更新吗？只要一两分钟，会弹出管理员授权。\n选「否」照样继续安装，以后可以在 Stoat 的「设置 → 关于」里更新。",
            stoat_setup::WEBVIEW2_MIN_MAJOR
        );
        if !system::ask(&ask) {
            log("WebView2：用户选了以后再说");
            return;
        }
        let Some(bytes) = BOOTSTRAPPER else {
            // 浏览器会直接下载引导程序；装 Stoat 不用等它
            system::open_url(WEBVIEW2_DOWNLOAD);
            system::message("已经在浏览器里下载 WebView2 的安装程序，下载好后运行它就能更新。\n\n现在继续安装 Stoat。", false);
            return;
        };
        let folder = std::env::temp_dir().join("stoat-setup-webview2");
        let file = folder.join("MicrosoftEdgeWebview2Setup.exe");
        if let Err(error) = std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&file, bytes)) {
            log(&format!("WebView2：写不了引导程序：{error}"));
            system::open_url(WEBVIEW2_DOWNLOAD);
            return;
        }
        let result = system::run_elevated(&file.to_string_lossy(), "/install", true);
        let _ = std::fs::remove_file(&file);
        let after = wry::webview_version().unwrap_or_default();
        let why = match result {
            system::Elevated::Exited(0) if !stoat_setup::webview2_too_old(&after) => return log(&format!("WebView2 更新到了 {after}")),
            system::Elevated::Declined => return log("WebView2：没有同意管理员授权"),
            system::Elevated::Exited(code) => format!("返回 0x{code:08X}，版本 {after}"),
            system::Elevated::Failed(error) => error,
        };
        log(&format!("WebView2 没更新成：{why}"));
        system::message(
            "WebView2 没能更新（可能是这台电脑关掉了 Edge 的更新服务）。\n\n现在继续安装 Stoat，装好后照样能用。以后可以在 Stoat 的「设置 → 关于」里再试，或者从微软官网下载 WebView2 安装。",
            false,
        );
    }

    /// 后台的活儿要告诉窗口的
    enum Tell {
        Page(Value),
        Quit,
    }

    fn base64(bytes: &[u8]) -> String {
        const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
        for chunk in bytes.chunks(3) {
            let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
            for at in 0..4 {
                if at <= chunk.len() {
                    out.push(TABLE[(n >> (18 - 6 * at) & 63) as usize] as char);
                } else {
                    out.push('=');
                }
            }
        }
        out
    }

    pub fn run(job: Job, places: Places, dir: PathBuf) -> i32 {
        // 没有 WebView2 什么都画不出来，安装程序和 Stoat 都一样。Windows 11 自带，Windows 10 基本都有
        let version = match wry::webview_version() {
            Ok(version) => version,
            Err(_) => {
                if system::ask("这台电脑缺少 Microsoft Edge WebView2，安装程序和 Stoat 都要用它显示界面。\n\n现在打开微软的下载页面吗？装好以后请重新运行安装程序。") {
                    system::open_url(WEBVIEW2_DOWNLOAD);
                }
                return 2;
            }
        };
        // 装着但太旧（118 以前）：问一句要不要更新，不更新照样装。客户端要求的更新（--update）和测试的自动模式不问：
        // 客户端自己启动时也会提醒
        let auto = std::env::var("STOAT_SETUP_AUTO").unwrap_or_default();
        if matches!(job, Job::Install { .. }) && !flag("--update") && auto.is_empty() && stoat_setup::webview2_too_old(&version) {
            offer_webview2_update(&version);
        }

        let event_loop = EventLoopBuilder::<Tell>::with_user_event().build();
        let proxy = event_loop.create_proxy();
        let window = WindowBuilder::new()
            .with_title("Stoat 安装程序")
            .with_inner_size(LogicalSize::new(560.0, 360.0))
            .with_resizable(false)
            .with_decorations(false)
            .with_undecorated_shadow(true)
            .with_visible(false)
            .build(&event_loop)
            .expect("窗口");
        system::round_corners(window.hwnd() as isize);
        if let Some(monitor) = window.current_monitor() {
            let (screen, size) = (monitor.size(), window.outer_size());
            let origin = monitor.position();
            window.set_outer_position(tao::dpi::PhysicalPosition::new(origin.x + (screen.width as i32 - size.width as i32) / 2, origin.y + (screen.height as i32 - size.height as i32) / 2));
        }

        // WebView2 要一个数据文件夹；默认在程序旁边，下载文件夹里不合适
        let data = std::env::temp_dir().join("stoat-setup-webview");
        let mut context = WebContext::new(Some(data));
        let job = Arc::new(job);
        let dir = Arc::new(Mutex::new(dir));
        // `STOAT_SETUP_AUTO` 自己按按钮：`start` 页面一出来就开始，`exit` 做完还自己关窗口（测试用）
        let (auto_start, auto_exit) = (auto == "start" || auto == "exit", auto == "exit");
        // `--update`：客户端要求的，直接开始
        let update = flag("--update") && matches!(&*job, Job::Install { .. });
        let exit_code = Arc::new(Mutex::new(0));
        let working = Arc::new(AtomicBool::new(false));
        let purge = Arc::new(AtomicBool::new(false));

        let handler = {
            let (job, dir, proxy, exit_code, purge) = (job.clone(), dir.clone(), proxy.clone(), exit_code.clone(), purge.clone());
            let start = {
                let (job, dir, proxy, places, exit_code, working, purge) = (job.clone(), dir.clone(), proxy.clone(), places.clone(), exit_code.clone(), working.clone(), purge.clone());
                move || {
                    let (job, proxy, places, exit_code) = (job.clone(), proxy.clone(), places.clone(), exit_code.clone());
                    let dir = dir.lock().unwrap().clone();
                    // 一次只做一件事，做完之前窗口不关
                    if working.swap(true, Ordering::SeqCst) {
                        return;
                    }
                    let working = working.clone();
                    let purge = purge.load(Ordering::SeqCst);
                    std::thread::spawn(move || {
                        let steps = proxy.clone();
                        let event = work(&job, &places, &dir, purge, |step, percent| {
                            let _ = steps.send_event(Tell::Page(json!({ "type": "progress", "step": step, "percent": percent })));
                        });
                        log(&format!("end: {event}"));
                        let done = event["type"] == "done";
                        *exit_code.lock().unwrap() = if done { 0 } else { 1 };
                        working.store(false, Ordering::SeqCst);
                        let launched = launch_after(&job, &event, &dir);
                        let mut event = event;
                        event["launched"] = launched.into();
                        let _ = proxy.send_event(Tell::Page(event));
                        // 更新完又启动了：没什么要看的了。失败时窗口留着说明出了什么事
                        if auto_exit || (launched && done) {
                            if launched && done && !auto_exit {
                                std::thread::sleep(std::time::Duration::from_millis(900));
                            }
                            let _ = proxy.send_event(Tell::Quit);
                        }
                    });
                }
            };
            move |request: wry::http::Request<String>| {
                let message = serde_json::from_str::<Value>(request.body()).unwrap_or_default();
                let command = message["cmd"].as_str().unwrap_or_default().to_string();
                match command.as_str() {
                    "ready" => {
                        let _ = proxy.send_event(Tell::Page(state_event(&job, &dir.lock().unwrap())));
                        if auto_start || update {
                            start();
                        }
                    }
                    "install" => start(),
                    "uninstall" => {
                        purge.store(message["purge"].as_bool().unwrap_or(false), Ordering::SeqCst);
                        start();
                    }
                    "choose" => {
                        // 只有第一次安装能选位置；装进选的文件夹里一个叫 Stoat 的文件夹
                        if matches!(&*job, Job::Install { found, .. } if found.installed.is_none()) {
                            if let Some(chosen) = rfd::FileDialog::new().set_title("选择安装位置").pick_folder() {
                                *dir.lock().unwrap() = install::install_folder(&chosen);
                                let _ = proxy.send_event(Tell::Page(state_event(&job, &dir.lock().unwrap())));
                            }
                        }
                    }
                    "launch" => {
                        launch(&dir.lock().unwrap());
                        let _ = proxy.send_event(Tell::Quit);
                    }
                    "close" => {
                        let _ = proxy.send_event(Tell::Quit);
                    }
                    "minimize" | "drag" => {
                        let _ = proxy.send_event(Tell::Page(json!({ "window": command })));
                    }
                    _ => {}
                }
            }
        };

        let page = PAGE.replace("/*LOGO*/", &format!("data:image/png;base64,{}", base64(LOGO)));
        // 和客户端一样关掉「最小字号」：旧版 WebView2 在中文系统上会把 12px 以下的字放大。
        // 设了额外参数就不带 wry 默认的那几个了，照抄回来
        let webview = WebViewBuilder::new_with_web_context(&mut context)
            .with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --blink-settings=minimumFontSize=0")
            .with_html(page)
            .with_background_color((0xe9, 0xe7, 0xe3, 0xff))
            .with_ipc_handler(handler)
            .build(&window)
            .expect("页面");
        window.set_visible(true);

        let exit_code = exit_code.clone();
        event_loop.run(move |event, _, control_flow| {
            *control_flow = ControlFlow::Wait;
            match event {
                Event::UserEvent(Tell::Page(value)) => match value["window"].as_str() {
                    Some("minimize") => window.set_minimized(true),
                    Some("drag") => {
                        let _ = window.drag_window();
                    }
                    _ => {
                        let _ = webview.evaluate_script(&format!("window.setup({value})"));
                    }
                },
                // 做到一半按 Alt+F4 会留下装了一半的东西
                Event::WindowEvent { event: WindowEvent::CloseRequested, .. } if working.load(Ordering::SeqCst) => {}
                Event::UserEvent(Tell::Quit) | Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                    if flag("--remove-self") {
                        remove_self_later();
                    }
                    std::process::exit(*exit_code.lock().unwrap());
                }
                _ => {}
            }
        })
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn base64_matches_the_standard() {
            assert_eq!(super::base64(b""), "");
            assert_eq!(super::base64(b"f"), "Zg==");
            assert_eq!(super::base64(b"fo"), "Zm8=");
            assert_eq!(super::base64(b"foo"), "Zm9v");
            assert_eq!(super::base64(b"foobar"), "Zm9vYmFy");
        }
    }
}
