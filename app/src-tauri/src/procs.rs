//! 正在运行的程序列表，给「正在玩」识别游戏用。只返回可执行文件的完整路径（去重），
//! 不读别的东西。匹配哪个是游戏在界面那边做（src/lib/games）。

#[tauri::command]
pub async fn list_processes() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(imp::list).await.unwrap_or_default()
}

/// 程序名（比如 `game.exe`，不分大小写）对应的进程里最早的那个是什么时候启动的，1970 年以来的毫秒。
/// 给了 `path`（识别游戏时匹配到的完整路径）就只看这个路径的进程，别处同名的程序不算。
/// 「正在玩」的开始时间用它：客户端中途重开、晚开都不会把时间算成刚刚
#[tauri::command]
pub async fn process_started(exe: String, path: Option<String>) -> Option<u64> {
    tauri::async_runtime::spawn_blocking(move || imp::started(&exe, path.as_deref())).await.ok().flatten()
}

/// Mac：正在运行、认得出是游戏的程序（.app 写了游戏分类，或者装在 Steam 库里）。别的系统是空的，
/// 那边只靠 list_processes 的程序名比对游戏表
#[tauri::command]
pub async fn game_apps() -> serde_json::Value {
    #[cfg(target_os = "macos")]
    {
        let games = tauri::async_runtime::spawn_blocking(imp::games).await.unwrap_or_default();
        serde_json::to_value(games).unwrap_or_default()
    }
    #[cfg(not(target_os = "macos"))]
    serde_json::Value::Array(Vec::new())
}

/// Mac：进程的可执行文件路径、它所在的 .app（背景音乐的来源列表用）
#[cfg(target_os = "macos")]
pub(crate) use imp::{bundle_of, exe_path};
/// 一个进程的可执行文件完整路径（覆盖层看前台程序用）
#[cfg(windows)]
pub(crate) use imp::full_path;
/// 盯着一个进程退没退出（背景音乐跟着程序走用）
#[cfg(windows)]
pub(crate) use imp::Watch;

#[cfg(windows)]
mod imp {
    use std::collections::BTreeSet;
    use std::path::{Path, PathBuf};
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    };
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_INVALID_PARAMETER, HANDLE, WAIT_OBJECT_0};

    /// 一个进程的句柄，只用来问它退出了没有。拿着句柄，进程号被系统回收给别的程序也不会认错
    pub struct Watch(HANDLE);
    // SAFETY: 进程句柄是内核对象的编号，可以在线程之间传递和使用
    unsafe impl Send for Watch {}

    impl Watch {
        /// 打不开（进程已经没了、或者权限不够）就是 None
        pub fn open(pid: u32) -> Option<Self> {
            // SAFETY: 只要 SYNCHRONIZE 权限，失败返回空句柄
            let h = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
            (!h.is_null()).then_some(Self(h))
        }

        /// 这个进程号现在没有进程（不是权限不够打不开）
        pub fn missing(pid: u32) -> bool {
            // SAFETY: 同 open；失败时马上取错误码
            let h = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
            if !h.is_null() {
                // SAFETY: 刚打开的有效句柄
                unsafe { CloseHandle(h) };
                return false;
            }
            // 没有这个进程时 OpenProcess 报 ERROR_INVALID_PARAMETER（87）
            unsafe { GetLastError() == ERROR_INVALID_PARAMETER }
        }

        pub fn exited(&self) -> bool {
            // SAFETY: self.0 是 open 里拿到的有效句柄，Drop 之前不会关；等 0 毫秒只是查一下
            unsafe { WaitForSingleObject(self.0, 0) == WAIT_OBJECT_0 }
        }
    }

    impl Drop for Watch {
        fn drop(&mut self) {
            // SAFETY: 句柄只在这里关一次
            unsafe { CloseHandle(self.0) };
        }
    }

    fn wide(s: &[u16]) -> String {
        let end = s.iter().position(|&c| c == 0).unwrap_or(s.len());
        String::from_utf16_lossy(&s[..end])
    }

    pub fn full_path(pid: u32) -> Option<String> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len);
            CloseHandle(h);
            (ok != 0).then(|| String::from_utf16_lossy(&buf[..len as usize]))
        }
    }

    /// Windows 目录（一般是 C:\Windows，也可能装在别的盘）
    fn windows_dir() -> PathBuf {
        std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\Windows"))
    }

    /// 只拿到文件名时，看它是不是 Windows 自带的程序（csrss.exe、dwm.exe 这种受保护的进程拿不到完整路径）
    fn is_system_name(root: &Path, name: &str) -> bool {
        ["System32", "SysWOW64", ""].iter().any(|d| root.join(d).join(name).is_file())
    }

    /// 进程的创建时间，1970 年以来的毫秒
    fn created_at(pid: u32) -> Option<u64> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
            let (mut created, mut exited, mut kernel, mut user) = (zero, zero, zero, zero);
            let ok = GetProcessTimes(h, &mut created, &mut exited, &mut kernel, &mut user);
            CloseHandle(h);
            if ok == 0 {
                return None;
            }
            // FILETIME 是 1601 年以来的 100 纳秒
            let ticks = ((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64;
            (ticks / 10_000).checked_sub(11_644_473_600_000)
        }
    }

    pub fn started(exe: &str, path: Option<&str>) -> Option<u64> {
        let exe = exe.to_lowercase();
        let path = path.map(str::to_lowercase);
        let mut first: Option<u64> = None;
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return None;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snap, &mut e) != 0;
            while more {
                let same_path = || path.as_ref().is_none_or(|want| full_path(e.th32ProcessID).is_some_and(|p| p.to_lowercase() == *want));
                if wide(&e.szExeFile).to_lowercase() == exe && same_path() {
                    if let Some(t) = created_at(e.th32ProcessID) {
                        first = Some(first.map_or(t, |f| f.min(t)));
                    }
                }
                more = Process32NextW(snap, &mut e) != 0;
            }
            CloseHandle(snap);
        }
        first
    }

    pub fn list() -> Vec<String> {
        let mut out = BTreeSet::new();
        let me = std::process::id();
        let root = windows_dir();
        let prefix = format!("{}\\", root.to_string_lossy().to_lowercase().trim_end_matches('\\'));
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return vec![];
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snap, &mut e) != 0;
            while more {
                if e.th32ProcessID != me && e.th32ProcessID > 4 {
                    // 拿不到完整路径（权限不够，比如以管理员身份运行的游戏）就退回只有文件名，
                    // 这时 Windows 自带的程序按名字排除
                    match full_path(e.th32ProcessID) {
                        Some(p) => {
                            if !p.to_lowercase().starts_with(&prefix) {
                                out.insert(p);
                            }
                        }
                        None => {
                            let name = wide(&e.szExeFile);
                            // 「Registry」「Memory Compression」这类系统伪进程没有 .exe
                            if name.to_lowercase().ends_with(".exe") && !is_system_name(&root, &name) {
                                out.insert(name);
                            }
                        }
                    }
                }
                more = Process32NextW(snap, &mut e) != 0;
            }
            CloseHandle(snap);
        }
        out.into_iter().collect()
    }
}

#[cfg(target_os = "macos")]
#[path = "procs_mac.rs"]
mod imp;

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    /// 开发用：Linux 上不查，按发现的时间算
    pub fn started(_exe: &str, _path: Option<&str>) -> Option<u64> {
        None
    }

    /// 开发用：Linux 上读 /proc/*/exe
    pub fn list() -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir("/proc")
            .map(|d| {
                d.flatten()
                    .filter_map(|e| std::fs::read_link(e.path().join("exe")).ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out.dedup();
        out
    }
}
