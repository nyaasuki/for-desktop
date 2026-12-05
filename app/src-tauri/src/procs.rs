//! 正在运行的程序列表，给「正在玩」识别游戏用。只返回可执行文件的完整路径（去重），
//! 不读别的东西。匹配哪个是游戏在界面那边做（src/lib/games）。

#[tauri::command]
pub async fn list_processes() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(imp::list).await.unwrap_or_default()
}

#[cfg(windows)]
mod imp {
    use std::collections::BTreeSet;
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    fn wide(s: &[u16]) -> String {
        let end = s.iter().position(|&c| c == 0).unwrap_or(s.len());
        String::from_utf16_lossy(&s[..end])
    }

    fn full_path(pid: u32) -> Option<String> {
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

    pub fn list() -> Vec<String> {
        let mut out = BTreeSet::new();
        let me = std::process::id();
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
                    // 拿不到完整路径（权限不够）就退回只有文件名
                    let p = full_path(e.th32ProcessID).unwrap_or_else(|| wide(&e.szExeFile));
                    let lower = p.to_lowercase();
                    if !lower.starts_with("c:\\windows\\") {
                        out.insert(p);
                    }
                }
                more = Process32NextW(snap, &mut e) != 0;
            }
            CloseHandle(snap);
        }
        out.into_iter().collect()
    }
}

#[cfg(not(windows))]
mod imp {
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
