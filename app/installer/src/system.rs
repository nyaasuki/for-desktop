//! 安装程序要碰的 Windows 部分：「已安装的应用」里的记录、快捷方式、开机自启项、管理员确认（卸旧的 MSI 版）、
//! 凭据管理器、磁盘空间、几个消息框。
//!
//! 不是 Windows 的时候（在云端跑测试）换成 `fake`：记录、快捷方式、自启项写成临时文件夹里的小文件，
//! 这样安装、更新、卸载的逻辑在哪儿都能测。

pub use imp::*;

/// 「已安装的应用」里关于之前那次安装的记录
#[derive(Debug, Clone, PartialEq)]
pub struct Record {
    pub version: String,
    pub dir: std::path::PathBuf,
    /// 卸载命令：我们写的带 `--uninstall`；Tauri 的 NSIS 安装程序写的只是卸载程序的路径
    pub uninstall: String,
    /// 主程序名：Tauri 的 NSIS 安装程序会记（MainBinaryName），我们不写
    pub main: Option<String>,
}

/// 用 Tauri 打的 MSI 装的旧版
#[derive(Debug, Clone, PartialEq)]
pub struct Msi {
    /// 产品代码 `{GUID}`，卸载用
    pub product: String,
    pub version: String,
    /// 装在哪（MSI 没记的话按 Program Files\Stoat 猜）
    pub dir: std::path::PathBuf,
    /// 装给所有用户的（要管理员确认才能卸载）
    pub machine: bool,
}

/// 以管理员身份运行一个程序的结果
#[derive(Debug, PartialEq)]
pub enum Elevated {
    /// 跑完了，这是退出码
    Exited(u32),
    /// 用户在管理员确认上点了「否」
    Declined,
    #[cfg_attr(not(windows), allow(dead_code))]
    Failed(String),
}

#[cfg(windows)]
mod imp {
    use std::path::{Path, PathBuf};

    use windows::core::{w, Interface, GUID, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{CloseHandle, ERROR_CANCELLED, ERROR_MORE_DATA, ERROR_NOT_FOUND, ERROR_SUCCESS, HANDLE, HWND, WAIT_ABANDONED, WAIT_OBJECT_0};
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    use windows::Win32::Security::Credentials::{CredDeleteW, CredEnumerateW, CredFree, CREDENTIALW, CRED_ENUMERATE_ALL_CREDENTIALS, CRED_TYPE_GENERIC};
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::SystemInformation::GetLocalTime;
    use windows::Win32::System::RestartManager::{RmEndSession, RmGetList, RmRegisterResources, RmStartSession, CCH_RM_SESSION_KEY};
    use windows::Win32::System::Threading::{CreateMutexW, GetExitCodeProcess, OpenProcess, ReleaseMutex, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE};
    use windows::Win32::UI::Shell::{FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, SHGetKnownFolderPath, ShellExecuteExW, ShellLink, KF_FLAG_DEFAULT, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONERROR, MB_ICONINFORMATION, MB_OK, MB_YESNO, SW_HIDE, SW_SHOWNORMAL};
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
    use winreg::RegKey;

    use super::{Elevated, Msi, Record};

    const UNINSTALL: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const RUN_APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    /// 读当前用户下的安装记录（写它不用管理员）
    pub fn read_record(key: &str) -> Option<Record> {
        let entry = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(format!(r"{UNINSTALL}\{key}"), KEY_READ).ok()?;
        let version: String = entry.get_value("DisplayVersion").ok()?;
        let dir: String = entry.get_value("InstallLocation").ok()?;
        // Tauri 的 NSIS 安装程序写的位置带引号
        let dir = dir.trim().trim_matches('"').trim().to_string();
        let uninstall = entry.get_value::<String, _>("UninstallString").unwrap_or_default();
        let main = entry.get_value::<String, _>("MainBinaryName").ok().filter(|name| !name.trim().is_empty());
        (!dir.is_empty()).then(|| Record { version, dir: PathBuf::from(dir), uninstall, main })
    }

    /// 跑旧版（Tauri 的 NSIS 安装程序装的）自己的卸载程序：不出界面，等它卸完，返回退出码。
    /// `_?=<文件夹>` 让它原地跑：不带的话它先把自己复制到临时文件夹、启动那份，自己马上退出，等不到它卸完。
    /// `_?=` 后面的路径不能加引号，所以用 raw_arg
    pub fn run_nsis_uninstaller(uninstaller: &Path, dir: &Path) -> Result<u32, String> {
        use std::os::windows::process::CommandExt;
        std::process::Command::new(uninstaller)
            .raw_arg(format!("/S _?={}", dir.display()))
            .status()
            .map(|status| status.code().unwrap_or(1) as u32)
            .map_err(|error| error.to_string())
    }

    /// 写记录：Windows「设置 → 应用」里显示什么、怎么卸载
    pub fn write_record(key: &str, version: &str, dir: &Path, exe: &str, bytes: u64) -> Result<(), String> {
        let failed = |error: std::io::Error| format!("写不了安装记录：{error}");
        let (entry, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(format!(r"{UNINSTALL}\{key}")).map_err(failed)?;
        let uninstall = dir.join("uninstall.exe");
        for (name, value) in [
            ("DisplayName", "Stoat".to_string()),
            ("DisplayVersion", version.to_string()),
            ("Publisher", "nyaasuki".to_string()),
            ("InstallLocation", dir.to_string_lossy().into_owned()),
            ("DisplayIcon", dir.join(exe).to_string_lossy().into_owned()),
            ("UninstallString", format!("\"{}\" --uninstall", uninstall.display())),
            ("QuietUninstallString", format!("\"{}\" --uninstall --silent", uninstall.display())),
        ] {
            entry.set_value(name, &value).map_err(failed)?;
        }
        for (name, value) in [("NoModify", 1u32), ("NoRepair", 1), ("EstimatedSize", (bytes / 1024).min(u32::MAX as u64) as u32)] {
            entry.set_value(name, &value).map_err(failed)?;
        }
        Ok(())
    }

    pub fn remove_record(key: &str) {
        let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey_all(format!(r"{UNINSTALL}\{key}"));
    }

    /// 找 Tauri 打的 MSI 装的 Stoat：「已安装的应用」里名字是 Stoat、发布者 nyaasuki、用 msiexec 卸载的那条
    /// （Tauri 自己的 NSIS 安装程序从 WiX 迁移时也是这样找的）。
    pub fn find_msi() -> Option<Msi> {
        let places = [
            (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY, true),
            (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY, true),
            (HKEY_CURRENT_USER, KEY_WOW64_64KEY, false),
        ];
        for (root, view, machine) in places {
            let Ok(list) = RegKey::predef(root).open_subkey_with_flags(UNINSTALL, KEY_READ | view) else { continue };
            for name in list.enum_keys().flatten() {
                let Ok(entry) = list.open_subkey_with_flags(&name, KEY_READ | view) else { continue };
                let text = |value: &str| entry.get_value::<String, _>(value).unwrap_or_default();
                if text("DisplayName") != "Stoat" || text("Publisher") != "nyaasuki" || !text("UninstallString").to_lowercase().contains("msiexec") {
                    continue;
                }
                if !(name.starts_with('{') && name.ends_with('}')) {
                    continue;
                }
                let location = text("InstallLocation");
                let dir = if location.trim().is_empty() {
                    std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files")).join("Stoat")
                } else {
                    PathBuf::from(location.trim())
                };
                return Some(Msi { product: name, version: text("DisplayVersion"), dir, machine });
            }
        }
        None
    }

    /// 卸掉 MSI 版：装给所有用户的要过管理员确认，只装给自己的直接卸
    pub fn remove_msi(msi: &Msi) -> Elevated {
        let arguments = format!("/x {} /qn /norestart", msi.product);
        if msi.machine {
            return run_elevated("msiexec.exe", &arguments, false);
        }
        match std::process::Command::new("msiexec.exe").args(arguments.split(' ')).status() {
            Ok(status) => Elevated::Exited(status.code().unwrap_or(1) as u32),
            Err(error) => Elevated::Failed(error.to_string()),
        }
    }

    /// 开机自启项（客户端用 tauri-plugin-autostart 写的 HKCU\...\Run）现在的命令行
    pub fn run_value(name: &str) -> Option<String> {
        RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN, KEY_READ).ok()?.get_value(name).ok()
    }

    pub fn set_run_value(name: &str, command: &str) -> Result<(), String> {
        let run = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN, KEY_SET_VALUE).map_err(|error| error.to_string())?;
        run.set_value(name, &command.to_string()).map_err(|error| error.to_string())
    }

    pub fn remove_run_value(name: &str) {
        for key in [RUN, RUN_APPROVED] {
            if let Ok(run) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(key, KEY_SET_VALUE) {
                let _ = run.delete_value(name);
            }
        }
    }

    /// 删掉凭据管理器里客户端存的登录（keyring 的名字是「账号.服务名」）。枚举当前用户的全部凭据再在本地按服务名
    /// 挑（CredEnumerateW 的过滤只认前缀），删不掉的说出来
    pub fn delete_credentials(service: &str) -> Result<usize, String> {
        let mut count = 0u32;
        let mut list: *mut *mut CREDENTIALW = std::ptr::null_mut();
        let mut targets = Vec::new();
        // SAFETY: 系统分配的列表只在这里读，读完用 CredFree 释放
        unsafe {
            if let Err(error) = CredEnumerateW(PCWSTR::null(), Some(CRED_ENUMERATE_ALL_CREDENTIALS), &mut count, &mut list) {
                return if error.code() == ERROR_NOT_FOUND.to_hresult() { Ok(0) } else { Err(format!("读不了凭据管理器：{error}")) };
            }
            for at in 0..count as usize {
                let credential = &**list.add(at);
                if credential.Type == CRED_TYPE_GENERIC {
                    if let Ok(name) = credential.TargetName.to_string() {
                        targets.push(name);
                    }
                }
            }
            CredFree(list as *const _);
        }
        let suffix = format!(".{service}");
        targets.retain(|target| target.ends_with(&suffix) || target == service);
        let mut deleted = 0;
        for target in targets {
            // SAFETY: 字符串活过这次调用
            match unsafe { CredDeleteW(&HSTRING::from(target.as_str()), CRED_TYPE_GENERIC, None) } {
                Ok(()) => deleted += 1,
                Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => {}
                Err(error) => return Err(format!("删不了登录 {target}：{error}")),
            }
        }
        Ok(deleted)
    }

    /// 同一时间只让一个安装程序（安装、更新或卸载）干活。拿到了就一直拿着，直到这个值被丢掉
    pub struct SetupLock(HANDLE);

    impl Drop for SetupLock {
        fn drop(&mut self) {
            // SAFETY: 句柄是 lock_setup 开的，只在这里关
            unsafe {
                let _ = ReleaseMutex(self.0);
                let _ = CloseHandle(self.0);
            }
        }
    }

    /// 等一会儿（另一个安装程序可能正在退出），还拿不到就是 `None`
    pub fn lock_setup() -> Option<SetupLock> {
        // SAFETY: 普通的内核对象调用；拿不到时关掉句柄
        unsafe {
            let handle = CreateMutexW(None, false, w!("Local\\com.nyaasuki.stoat.setup")).ok()?;
            let waited = WaitForSingleObject(handle, 5000);
            if waited == WAIT_OBJECT_0 || waited == WAIT_ABANDONED {
                Some(SetupLock(handle))
            } else {
                let _ = CloseHandle(handle);
                None
            }
        }
    }

    /// 有没有进程正开着这个文件（问 Restart Manager，不用写权限：装在 Program Files 里的 MSI 版也能问）。问不出来是 `None`
    pub fn file_in_use(path: &Path) -> Option<bool> {
        let mut session = 0u32;
        let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
        let name = HSTRING::from(path.as_os_str());
        // SAFETY: 缓冲区和字符串都活过调用；会话在返回前结束
        unsafe {
            if RmStartSession(&mut session, None, windows::core::PWSTR(key.as_mut_ptr())) != ERROR_SUCCESS {
                return None;
            }
            let answer = (|| {
                if RmRegisterResources(session, Some(&[PCWSTR(name.as_ptr())]), None, None) != ERROR_SUCCESS {
                    return None;
                }
                let (mut needed, mut count, mut reasons) = (0u32, 0u32, 0u32);
                match RmGetList(session, &mut needed, &mut count, None, &mut reasons) {
                    error if error == ERROR_SUCCESS => Some(needed > 0),
                    error if error == ERROR_MORE_DATA => Some(true),
                    _ => None,
                }
            })();
            let _ = RmEndSession(session);
            answer
        }
    }

    /// 等一个进程结束，最多 `timeout`。结束了（或者本来就没在跑）返回 true
    pub fn wait_for_process(pid: u32, timeout: std::time::Duration) -> bool {
        // SAFETY: 句柄是自己开的，返回前关掉
        unsafe {
            let Ok(handle) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else { return true };
            let ended = WaitForSingleObject(handle, timeout.as_millis().min(u32::MAX as u128 - 1) as u32) == WAIT_OBJECT_0;
            let _ = CloseHandle(handle);
            ended
        }
    }

    fn known_folder(id: &GUID) -> Option<PathBuf> {
        // SAFETY: 返回的字符串归我们释放，释放前读出来
        unsafe {
            let raw = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
            let path = raw.to_string().ok().map(PathBuf::from);
            CoTaskMemFree(Some(raw.0 as *const _));
            path
        }
    }

    /// 开始菜单的「程序」文件夹和桌面（被 OneDrive 挪走的桌面也能找到）
    pub fn shortcut_folders() -> Vec<PathBuf> {
        [known_folder(&FOLDERID_Programs), known_folder(&FOLDERID_Desktop)].into_iter().flatten().collect()
    }

    /// 建或者替换一个快捷方式
    pub fn write_shortcut(link: &Path, target: &Path, description: &str) -> Result<(), String> {
        let failed = |error: windows::core::Error| format!("建不了 {}：{error}", link.display());
        // SAFETY: 普通的 COM 调用，字符串都活过调用
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(failed)?;
            shell.SetPath(&HSTRING::from(target.as_os_str())).map_err(failed)?;
            if let Some(folder) = target.parent() {
                shell.SetWorkingDirectory(&HSTRING::from(folder.as_os_str())).map_err(failed)?;
            }
            shell.SetDescription(&HSTRING::from(description)).map_err(failed)?;
            shell.SetIconLocation(&HSTRING::from(target.as_os_str()), 0).map_err(failed)?;
            let file: IPersistFile = shell.cast().map_err(failed)?;
            file.Save(&HSTRING::from(link.as_os_str()), true).map_err(failed)
        }
    }

    /// 通过管理员确认启动一个程序并等它结束。只有那个程序是管理员，安装程序自己还是原来的用户。
    /// `show`：让它的窗口显示出来（自己有进度窗口的程序，比如 WebView2 的安装程序）
    pub fn run_elevated(program: &str, arguments: &str, show: bool) -> Elevated {
        let (program, arguments) = (HSTRING::from(program), HSTRING::from(arguments));
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS,
            lpVerb: w!("runas"),
            lpFile: PCWSTR(program.as_ptr()),
            lpParameters: PCWSTR(arguments.as_ptr()),
            nShow: if show { SW_SHOWNORMAL.0 } else { SW_HIDE.0 },
            ..Default::default()
        };
        // SAFETY: info 和它指向的字符串活到调用结束；进程句柄在这里关
        unsafe {
            if let Err(error) = ShellExecuteExW(&mut info) {
                return if error.code() == ERROR_CANCELLED.to_hresult() { Elevated::Declined } else { Elevated::Failed(error.to_string()) };
            }
            if info.hProcess.is_invalid() {
                return Elevated::Failed("没有启动".into());
            }
            WaitForSingleObject(info.hProcess, INFINITE);
            let mut code = 0u32;
            let read = GetExitCodeProcess(info.hProcess, &mut code);
            let _ = CloseHandle(info.hProcess);
            match read {
                Ok(()) => Elevated::Exited(code),
                Err(error) => Elevated::Failed(error.to_string()),
            }
        }
    }

    /// 过一会儿删掉一个文件（正在运行的程序删不了自己，等它退出），再试着删掉 `folder`（空了才删得掉）。
    /// 路径不拼进命令行：放在环境变量里，用 cmd 的延迟展开（`!变量!`）取，展开结果不会再被当成命令解析，
    /// 路径里有 `&`、`%`、`^` 之类也只是文件名。返回能不能启动
    pub fn delete_later(file: &Path, folder: Option<&Path>) -> bool {
        use std::os::windows::process::CommandExt;
        // 每秒试删一次，删掉了就不再等（剩下的轮次只是一次 if exist），最多等 3 分钟：
        // 卸载前的恢复可能要动几千个文件，卸载程序要过好一会儿才退出。整个循环加括号，后面接的 rmdir 只跑一次
        let mut line = String::from("/d /v:on /c (for /l %i in (1,1,180) do if exist \"!STOAT_DEL_FILE!\" (ping -n 2 127.0.0.1 >nul & del /f /q \"!STOAT_DEL_FILE!\" 2>nul))");
        if folder.is_some() {
            line.push_str(" & rmdir /q \"!STOAT_DEL_DIR!\"");
        }
        let mut command = std::process::Command::new("cmd");
        command.raw_arg(line).env("STOAT_DEL_FILE", file);
        if let Some(folder) = folder {
            command.env("STOAT_DEL_DIR", folder);
        }
        command
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .spawn()
            .is_ok()
    }

    /// 用浏览器打开一个地址
    pub fn open_url(url: &str) {
        let url = HSTRING::from(url);
        let mut info = SHELLEXECUTEINFOW { cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32, lpVerb: w!("open"), lpFile: PCWSTR(url.as_ptr()), nShow: SW_SHOWNORMAL.0, ..Default::default() };
        // SAFETY: 同上
        unsafe {
            let _ = ShellExecuteExW(&mut info);
        }
    }

    /// `path` 所在的盘（或者它最近的已有上级）还剩多少字节
    pub fn free_space(path: &Path) -> Option<u64> {
        let existing = path.ancestors().find(|folder| folder.is_dir())?;
        let mut free = 0u64;
        // SAFETY: free 活过调用
        unsafe { GetDiskFreeSpaceExW(&HSTRING::from(existing.as_os_str()), Some(&mut free), None, None).ok()? };
        Some(free)
    }

    /// 本地时间，写日志用
    pub fn timestamp() -> String {
        // SAFETY: 没有参数
        let now = unsafe { GetLocalTime() };
        format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond)
    }

    /// 窗口圆角，和 Windows 11 自己的窗口一样（更早的系统还是直角）
    pub fn round_corners(hwnd: isize) {
        let preference = DWMWCP_ROUND;
        // SAFETY: 指针和大小描述的就是 preference
        unsafe {
            let _ = DwmSetWindowAttribute(HWND(hwnd as *mut _), DWMWA_WINDOW_CORNER_PREFERENCE, &preference as *const _ as *const _, std::mem::size_of_val(&preference) as u32);
        }
    }

    /// 画不出窗口时用的消息框
    pub fn message(text: &str, error: bool) {
        // SAFETY: 字符串活过调用
        unsafe {
            MessageBoxW(None, &HSTRING::from(text), w!("Stoat"), MB_OK | if error { MB_ICONERROR } else { MB_ICONINFORMATION });
        }
    }

    pub fn ask(text: &str) -> bool {
        // SAFETY: 同上
        unsafe { MessageBoxW(None, &HSTRING::from(text), w!("Stoat"), MB_YESNO | MB_ICONINFORMATION) == IDYES }
    }
}

/// 不是 Windows：在云端测安装逻辑用。记录、自启项写在 `STOAT_SETUP_FAKE`（默认临时文件夹下）里。
#[cfg(not(windows))]
mod imp {
    use std::path::{Path, PathBuf};

    use super::{Elevated, Msi, Record};

    fn root() -> PathBuf {
        std::env::var_os("STOAT_SETUP_FAKE").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("stoat-setup-fake"))
    }

    fn read(kind: &str, key: &str) -> Option<String> {
        std::fs::read_to_string(root().join(kind).join(key)).ok()
    }

    fn write(kind: &str, key: &str, text: &str) -> Result<(), String> {
        let folder = root().join(kind);
        std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(folder.join(key), text)).map_err(|error| error.to_string())
    }

    fn remove(kind: &str, key: &str) {
        let _ = std::fs::remove_file(root().join(kind).join(key));
    }

    pub fn read_record(key: &str) -> Option<Record> {
        // 一行一项：版本、位置、卸载命令、主程序名（后两行可以没有）
        let text = read("records", key)?;
        let mut lines = text.split('\n');
        let version = lines.next()?.to_string();
        let dir = lines.next()?.trim().trim_matches('"').to_string();
        let uninstall = lines.next().unwrap_or_default().to_string();
        let main = lines.next().filter(|name| !name.is_empty()).map(String::from);
        Some(Record { version, dir: PathBuf::from(dir), uninstall, main })
    }

    pub fn write_record(key: &str, version: &str, dir: &Path, _exe: &str, _bytes: u64) -> Result<(), String> {
        write("records", key, &format!("{version}\n{}\n\"{}\" --uninstall", dir.display(), dir.join("uninstall.exe").display()))
    }

    /// 假的 NSIS 卸载程序：像真的那样删掉文件夹里除了它自己以外的文件
    pub fn run_nsis_uninstaller(uninstaller: &Path, dir: &Path) -> Result<u32, String> {
        for entry in std::fs::read_dir(dir).map_err(|error| error.to_string())?.flatten() {
            if entry.path() != uninstaller && entry.path().is_file() {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        Ok(0)
    }

    pub fn remove_record(key: &str) {
        remove("records", key)
    }

    /// 假的 MSI 版：`msi/Stoat` 文件里写着版本和文件夹
    pub fn find_msi() -> Option<Msi> {
        let text = read("msi", "Stoat")?;
        let (version, dir) = text.split_once('\n')?;
        Some(Msi { product: "{00000000-0000-0000-0000-000000000000}".into(), version: version.into(), dir: PathBuf::from(dir), machine: true })
    }

    pub fn remove_msi(msi: &Msi) -> Elevated {
        match read("msi-answer", "Stoat").as_deref() {
            Some("no") => Elevated::Declined,
            _ => {
                remove("msi", "Stoat");
                let _ = std::fs::remove_dir_all(&msi.dir);
                Elevated::Exited(0)
            }
        }
    }

    pub fn run_value(name: &str) -> Option<String> {
        read("run", name)
    }

    pub fn set_run_value(name: &str, command: &str) -> Result<(), String> {
        write("run", name, command)
    }

    pub fn remove_run_value(name: &str) {
        remove("run", name)
    }

    pub fn delete_credentials(service: &str) -> Result<usize, String> {
        if read("credentials-answer", service).as_deref() == Some("fail") {
            return Err("删不了登录".into());
        }
        let had = read("credentials", service).is_some();
        remove("credentials", service);
        Ok(had as usize)
    }

    pub struct SetupLock(#[allow(dead_code)] std::fs::File);

    /// 假的锁：一个独占创建的文件，丢掉时删掉
    pub fn lock_setup() -> Option<SetupLock> {
        let path = root().join("setup.lock");
        let _ = std::fs::create_dir_all(root());
        std::fs::OpenOptions::new().write(true).create_new(true).open(&path).ok().map(SetupLock)
    }

    impl Drop for SetupLock {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(root().join("setup.lock"));
        }
    }

    pub fn file_in_use(_path: &Path) -> Option<bool> {
        None
    }

    pub fn wait_for_process(_pid: u32, _timeout: std::time::Duration) -> bool {
        true
    }

    pub fn shortcut_folders() -> Vec<PathBuf> {
        vec![root().join("links")]
    }

    pub fn write_shortcut(link: &Path, target: &Path, _description: &str) -> Result<(), String> {
        std::fs::write(link, target.to_string_lossy().as_bytes()).map_err(|error| error.to_string())
    }

    pub fn free_space(_path: &Path) -> Option<u64> {
        None
    }

    /// 测试用：Linux 上正在运行的程序也删得掉，直接删
    pub fn delete_later(file: &Path, folder: Option<&Path>) -> bool {
        let _ = std::fs::remove_file(file);
        if let Some(folder) = folder {
            let _ = std::fs::remove_dir(folder);
        }
        true
    }

    pub fn timestamp() -> String {
        format!("{:?}", std::time::SystemTime::now())
    }
}
