//! 安装程序除了画窗口以外做的事：看这台电脑是哪种情况，安装或更新，卸载。
//!
//! 装好的文件夹：
//!
//! ```text
//! <文件夹>\Stoat.exe              客户端（界面、降噪模型、游戏表都在程序里面）
//! <文件夹>\uninstall.exe          这个程序去掉安装内容以后的样子
//! <文件夹>\install-manifest.json  版本和写过的每个文件，卸载照着它删
//! ```
//!
//! 用户的数据不在这个文件夹里：本机设置在 `%LOCALAPPDATA%\com.nyaasuki.stoat`，登录在凭据管理器。
//! 更新不碰它们；卸载时勾上「同时清掉登录和本机设置」才删。

use std::cmp::Ordering;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use stoat_setup::compare_versions;
use stoat_setup::container::Index;
use stoat_setup::payload::{self, is_reparse, long};

use crate::system::{self, Elevated, Msi};

pub const EXE: &str = "Stoat.exe";
const MANIFEST: &str = "install-manifest.json";
const UNINSTALLER: &str = "uninstall.exe";
/// 解压用的文件夹名的开头；每次安装用一个新建的 `.incoming-<随机>`，旧的在拿到锁以后清掉
const INCOMING: &str = ".incoming";
/// 更新时旧文件先挪到这里，新文件全部放好才删；中途失败就挪回去
const PREVIOUS: &str = ".previous";
const SHORTCUT: &str = "Stoat.lnk";
/// 客户端开机自启时带的参数（src-tauri/src/desktop.rs AUTOSTART_ARG）
const AUTOSTART_ARG: &str = "--autostart";

/// 这台电脑上各样东西在哪。每一样都能用环境变量指到别处，这样测安装程序时不碰真的安装（installer/README.md）。
#[derive(Debug, Clone)]
pub struct Places {
    /// 「已安装的应用」里记录的名字，也是开机自启项的名字（`STOAT_SETUP_KEY`，默认 Stoat）
    pub key: String,
    /// 第一次安装默认装到哪（`STOAT_SETUP_DIR`）
    pub default_dir: PathBuf,
    /// 客户端的本机数据（`STOAT_SETUP_DATA`，默认 `%LOCALAPPDATA%\com.nyaasuki.stoat`）
    pub data: PathBuf,
    /// 凭据管理器里登录用的服务名（`STOAT_SETUP_CREDENTIALS`）
    pub credentials: String,
    /// 放快捷方式的文件夹：开始菜单和桌面（`STOAT_SETUP_SHORTCUTS`：只放这一个文件夹）
    pub shortcuts: Vec<PathBuf>,
    /// 找不找旧的 MSI 版（`STOAT_SETUP_MSI=skip` 不找）
    pub msi: bool,
}

impl Places {
    pub fn from_env() -> Self {
        let var = |name: &str| std::env::var_os(name).filter(|value| !value.is_empty());
        let folder = |name: &str| var(name).map(PathBuf::from);
        let text = |name: &str| var(name).map(|value| value.to_string_lossy().into_owned());
        let local = folder("LOCALAPPDATA").unwrap_or_else(|| std::env::temp_dir());
        Self {
            key: text("STOAT_SETUP_KEY").unwrap_or_else(|| "Stoat".into()),
            default_dir: folder("STOAT_SETUP_DIR").unwrap_or_else(|| local.join("Stoat")),
            data: folder("STOAT_SETUP_DATA").unwrap_or_else(|| local.join("com.nyaasuki.stoat")),
            credentials: text("STOAT_SETUP_CREDENTIALS").unwrap_or_else(|| "com.nyaasuki.stoat".into()),
            shortcuts: folder("STOAT_SETUP_SHORTCUTS").map(|one| vec![one]).unwrap_or_else(system::shortcut_folders),
            msi: var("STOAT_SETUP_MSI").is_none_or(|value| value != "skip"),
        }
    }
}

/// 这台电脑是哪种情况
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Case {
    /// 什么都没装过
    Fresh,
    /// 没装过，但有本机数据（以前用 MSI 装过又卸了，或者从源码跑过）：保留
    KeepData,
    /// 装着用 MSI 装的旧版：先卸掉它，再装
    Msi,
    /// 同一个名字、同一个地方装着旧版客户端（Tauri 的 NSIS 安装程序装的，比如 1.6.0）：先用它自己的卸载程序卸掉，再装
    Legacy,
    /// 装着更老的版本
    Update,
    /// 装着的就是这个版本
    Same,
    /// 装着更新的版本
    Newer,
}

pub fn decide(installed: Option<&str>, ours: &str, msi: bool, legacy: bool, data: bool) -> Case {
    match installed {
        Some(version) => match compare_versions(version, ours) {
            Ordering::Less => Case::Update,
            Ordering::Equal => Case::Same,
            Ordering::Greater => Case::Newer,
        },
        None if msi => Case::Msi,
        None if legacy => Case::Legacy,
        None if data => Case::KeepData,
        None => Case::Fresh,
    }
}

/// 用户选了 `chosen` 时实际装到哪：总是里面一个叫 Stoat 的文件夹，免得文件撒在放着别的东西的文件夹里
pub fn install_folder(chosen: &Path) -> PathBuf {
    match chosen.file_name() {
        Some(name) if name.to_string_lossy().eq_ignore_ascii_case("Stoat") => chosen.to_path_buf(),
        _ => chosen.join("Stoat"),
    }
}

/// 在这台电脑上找到了什么
#[derive(Debug, Clone)]
pub struct Found {
    pub case: Case,
    /// 记录里的版本
    pub installed: Option<String>,
    /// 装在哪，或者第一次装会装到哪
    pub dir: PathBuf,
    /// 用 MSI 装的旧版（有自己的记录时也可能还在：上次没同意卸它）
    pub msi: Option<Msi>,
    /// 用 Tauri 的 NSIS 安装程序装的旧版，占着同名的记录
    pub legacy: Option<Legacy>,
}

/// 旧版客户端：Tauri 的 NSIS 安装程序装的。产品名也叫 Stoat，所以记录名（`HKCU\...\Uninstall\Stoat`）、
/// 位置（`%LOCALAPPDATA%\Stoat`）、快捷方式名都和我们的一样；记录里有 MainBinaryName，卸载命令不带 `--uninstall`
#[derive(Debug, Clone)]
pub struct Legacy {
    pub version: String,
    pub dir: PathBuf,
    /// 它自己的卸载程序
    pub uninstaller: Option<PathBuf>,
    /// 它的主程序（比如 stoat-desktop.exe）
    pub exe: Option<PathBuf>,
}

/// 记录是不是我们写的：我们的卸载命令带 `--uninstall`，安装文件夹里有清单
fn ours(record: &system::Record) -> bool {
    record.uninstall.contains("--uninstall") || record.dir.join(MANIFEST).is_file()
}

/// 一个普通的文件名（不带文件夹、盘符），在 `dir` 里面、不是链接
fn plain_file_in(dir: &Path, name: &str) -> Option<PathBuf> {
    use std::path::Component;
    let mut parts = Path::new(name).components();
    let (Some(Component::Normal(_)), None) = (parts.next(), parts.next()) else { return None };
    if name.contains([':', '/', '\\']) {
        return None;
    }
    let path = dir.join(name);
    (!is_reparse(&path)).then_some(path)
}

/// 记录里的东西谁都能改（它在 HKCU 下），所以只认旧版文件夹里的东西：卸载程序只能是那个文件夹里的
/// uninstall.exe（Tauri 的 NSIS 安装程序就叫这个名字），主程序只能是那个文件夹里的一个 .exe。文件夹本身得是
/// 绝对路径、不是链接
fn legacy_of(record: system::Record) -> Legacy {
    let dir_ok = record.dir.is_absolute() && record.dir.is_dir() && !is_reparse(&record.dir);
    // 卸载命令可能是 "路径" 加参数，也可能只有路径
    let command = record.uninstall.trim();
    let path = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or_default(),
        None => command,
    };
    let path = Path::new(path);
    let uninstaller = (dir_ok && path.parent().is_some_and(|parent| long(parent) == long(&record.dir)))
        .then(|| path.file_name().and_then(|name| name.to_str()))
        .flatten()
        .filter(|name| name.eq_ignore_ascii_case(UNINSTALLER))
        .and_then(|name| plain_file_in(&record.dir, name))
        .filter(|path| path.is_file());
    let exe = record.main.as_deref().filter(|_| dir_ok).and_then(|name| {
        let name = name.trim();
        plain_file_in(&record.dir, &if name.to_lowercase().ends_with(".exe") { name.to_string() } else { format!("{name}.exe") })
    });
    Legacy { version: record.version, dir: record.dir, uninstaller, exe }
}

/// 卸掉旧版：先跑它自己的卸载程序（会删它的程序、同名的快捷方式和记录，不删它的数据），再把漏下的主程序删掉
fn remove_legacy(old: &Legacy, dir: &Path) -> MsiStep {
    if let Some(uninstaller) = &old.uninstaller {
        // 卸载程序说失败了（或者根本没跑起来）：不再接着删它的东西
        if system::run_nsis_uninstaller(uninstaller, &old.dir) != Ok(0) {
            return MsiStep::Failed;
        }
        // 原地跑的卸载程序删不了自己。和我们装在同一个文件夹时，我们的卸载程序会盖掉它；装在别处就删掉，连同空下来的文件夹
        if long(&old.dir) != long(dir) {
            let _ = std::fs::remove_file(uninstaller);
            let _ = std::fs::remove_dir(&old.dir);
        }
    }
    if let Some(exe) = &old.exe {
        let _ = std::fs::remove_file(exe);
    }
    if old.exe.as_ref().is_some_and(|exe| exe.exists()) { MsiStep::Failed } else { MsiStep::Removed }
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    version: String,
    files: Vec<String>,
}

pub fn look(places: &Places, ours: &str) -> Found {
    // 同名的记录不是我们写的：是旧版客户端的，当成要换掉的旧版，不按它的版本号算
    let (record, legacy) = match system::read_record(&places.key) {
        Some(record) if !self::ours(&record) => (None, Some(legacy_of(record))),
        record => (record, None),
    };
    let msi = if places.msi { system::find_msi() } else { None };
    let installed = record.as_ref().map(|record| record.version.clone());
    Found {
        case: decide(installed.as_deref(), ours, msi.is_some(), legacy.is_some(), places.data.is_dir()),
        // MSI 版装在 Program Files（要管理员），新的装到默认的地方
        dir: record.map(|record| record.dir).unwrap_or_else(|| places.default_dir.clone()),
        installed,
        msi,
        legacy,
    }
}

/// 安装或卸载为什么停下
#[derive(Debug)]
pub enum Stop {
    /// Stoat 正在运行。什么都没改，用户关掉它再试
    Busy,
    /// 别的原因，给用户看的话
    Failed(String),
}

fn failed(what: &str, error: impl std::fmt::Display) -> Stop {
    Stop::Failed(format!("{what}：{error}"))
}

/// 卸旧的 MSI 版这一步怎么样了
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum MsiStep {
    /// 没有 MSI 版
    None,
    Removed,
    /// 用户在管理员确认上点了「否」：新版照样装好了，旧版留着，可以在「设置 → 应用」里自己卸
    Declined,
    Failed,
}

#[derive(Debug, Serialize)]
pub struct Done {
    pub msi: MsiStep,
    /// 卸 NSIS 装的旧版这一步（不用管理员，不会是 Declined）
    pub legacy: MsiStep,
    pub dir: PathBuf,
}

/// 程序文件是不是正在用：Windows 不让以写的方式打开正在运行的程序（共享冲突）。打不开是别的原因（比如
/// Program Files 里的 MSI 版普通用户本来就没有写权限）就问 Restart Manager 有没有进程开着它；问不出来当没在用
fn in_use(path: &Path) -> bool {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    if !path.is_file() {
        return false;
    }
    match std::fs::OpenOptions::new().write(true).open(path) {
        Ok(_) => false,
        Err(error) if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION) && cfg!(windows) => true,
        Err(_) => system::file_in_use(path).unwrap_or(false),
    }
}

fn app_running(dir: &Path) -> bool {
    in_use(&dir.join(EXE))
}

/// MSI 版的程序名：Tauri 用产品名，早先的版本用过包名
fn msi_running(msi: &Msi) -> bool {
    ["Stoat.exe", "stoat-next.exe"].iter().any(|name| in_use(&msi.dir.join(name)))
}

/// `--wait <pid>`：是客户端启动了这次更新、正在退出。等那个进程，再等安装文件夹里的程序不被占用。
/// 别的情况不等：不带 `--wait` 时客户端在运行就直接停（`Stop::Busy`），等完还在运行也一样。
pub fn wait_for_app(pid: u32, dir: &Path, report: &mut dyn FnMut(&str, f64)) {
    report("wait", 0.0);
    system::wait_for_process(pid, std::time::Duration::from_secs(60));
    for _ in 0..60 {
        if !app_running(dir) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
}

fn read_manifest(dir: &Path) -> Option<Manifest> {
    serde_json::from_slice(&std::fs::read(dir.join(MANIFEST)).ok()?).ok()
}

/// 清单里的一项换成安装文件夹里的路径。只认普通的相对路径（不能是绝对路径、不能有 `..`），
/// 路上任何一级是符号链接或目录联接也不认：清单是放在安装文件夹里的普通文件，谁都能改，不能照着它删到外面去
fn listed_path(dir: &Path, file: &str) -> Option<PathBuf> {
    use std::path::Component;
    let rel = Path::new(file);
    if file.is_empty() || file.contains(':') || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let mut at = dir.to_path_buf();
    for c in rel.components() {
        at.push(c);
        if is_reparse(&at) {
            return None;
        }
    }
    Some(at)
}

/// 删清单里列的文件，再删因此空了的文件夹。不整个文件夹删：清单没列的文件（用户自己放的）留着，它所在的文件夹也留着
fn remove_listed(dir: &Path, files: &[String]) -> Result<(), Stop> {
    let dir = long(dir);
    let mut folders: Vec<PathBuf> = Vec::new();
    for file in files {
        // 不像样的项（绝对路径、..、经过链接）跳过，不删
        let Some(path) = listed_path(&dir, &file.replace('/', std::path::MAIN_SEPARATOR_STR)) else { continue };
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            // 静默卸载时安装文件夹里那份卸载程序还在等结果，删不掉；它退出后自己删（main.rs remove_self_later）
            Err(_) if file == UNINSTALLER => {}
            Err(error) => return Err(failed(&format!("删不了 {file}"), error)),
        }
        let mut folder = path.parent();
        while let Some(at) = folder.filter(|at| *at != dir && at.starts_with(&dir)) {
            folders.push(at.to_path_buf());
            folder = at.parent();
        }
    }
    folders.sort();
    folders.dedup();
    // 从最深的开始；还有东西的文件夹删不掉，就留着
    folders.sort_by_key(|folder| std::cmp::Reverse(folder.components().count()));
    for folder in folders {
        let _ = std::fs::remove_dir(folder);
    }
    Ok(())
}

/// 更新前把旧版本清单里的文件挪进 `backup`（同一个盘里改名，很快）。返回挪了哪些；中途失败就全部挪回去
fn stash_listed(dir: &Path, files: &[String], backup: &Path) -> Result<Vec<PathBuf>, Stop> {
    let mut moved: Vec<PathBuf> = Vec::new();
    for file in files {
        let rel = file.replace('/', std::path::MAIN_SEPARATOR_STR);
        let Some(from) = listed_path(dir, &rel) else { continue };
        if !from.is_file() {
            continue;
        }
        let to = backup.join(&rel);
        let r = to.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::rename(&from, &to));
        if let Err(error) = r {
            restore(dir, backup, &moved);
            return Err(failed(&format!("挪不开旧文件 {file}"), error));
        }
        moved.push(PathBuf::from(rel));
    }
    Ok(moved)
}

/// 把挪走的旧文件放回原处（盖掉同名的新文件），然后删掉备份文件夹
fn restore(dir: &Path, backup: &Path, moved: &[PathBuf]) {
    for rel in moved {
        let to = dir.join(rel);
        if let Some(parent) = to.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::remove_file(&to);
        let _ = std::fs::rename(backup.join(rel), &to);
    }
    let _ = std::fs::remove_dir_all(backup);
}

/// 把 `from` 挪到 `to`；两边都是文件夹就合并
fn merge(from: &Path, to: &Path) -> std::io::Result<()> {
    if !to.exists() {
        return std::fs::rename(from, to);
    }
    if from.is_dir() && to.is_dir() {
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            merge(&entry.path(), &to.join(entry.file_name()))?;
        }
        return std::fs::remove_dir(from);
    }
    std::fs::remove_file(to)?;
    std::fs::rename(from, to)
}

/// 开机自启项是客户端自己写的，指着它当时的位置。从 MSI 版换过来、或者装到了别的文件夹，就改成指向新装的
fn point_autostart(key: &str, exe: &Path) {
    let Some(current) = system::run_value(key) else { return };
    let wanted = format!("\"{}\" {AUTOSTART_ARG}", exe.display());
    if !current.eq_ignore_ascii_case(&wanted) {
        let _ = system::set_run_value(key, &wanted);
    }
}

/// 拿安装程序的锁：同一时间只有一个安装程序在改文件
fn lock() -> Result<system::SetupLock, Stop> {
    system::lock_setup().ok_or_else(|| Stop::Failed("另一个 Stoat 安装程序正在运行，等它结束再试。".into()))
}

/// 删掉以前没装完留下的解压文件夹（拿着锁的时候才做，别的安装程序不会正在用它们）
fn clear_incoming(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(long(dir)) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with(INCOMING) {
            let path = entry.path();
            let _ = if is_reparse(&path) || !path.is_dir() { std::fs::remove_file(&path).or_else(|_| std::fs::remove_dir(&path)) } else { std::fs::remove_dir_all(&path) };
        }
    }
}

/// 新建一个只给这次安装用的解压文件夹：名字随机，已经有了就换一个（create_dir 是原子的）
fn new_incoming(dir: &Path) -> Result<PathBuf, Stop> {
    let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_nanos() as u64) ^ ((std::process::id() as u64) << 32);
    for attempt in 0..16u64 {
        let name = format!("{INCOMING}-{:016x}", seed.wrapping_mul(0x9e37_79b9_7f4a_7c15).wrapping_add(attempt));
        let path = long(&dir.join(name));
        match std::fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(failed("建不了解压文件夹", error)),
        }
    }
    Err(Stop::Failed("建不了解压文件夹。".into()))
}

/// 安装或更新。
/// * `exe` - 这个程序自己的文件（带着安装内容）
/// * `dir` - 安装文件夹（绝对路径）
/// * `only_newer` - 自动更新：拿到锁以后再看一次装着的版本，只有这个包严格更新才装
/// * `report` - 每一步的名字和进度，0 到 100
pub fn install(exe: &File, index: &Index, places: &Places, found: &Found, dir: &Path, only_newer: bool, report: &mut dyn FnMut(&str, f64)) -> Result<Done, Stop> {
    report("check", 0.0);
    let _lock = lock()?;
    if only_newer {
        // 按文件夹里的清单和记录里的版本，取大的那个
        let actual = [installed_version(dir), system::read_record(&places.key).filter(ours).map(|record| record.version)]
            .into_iter()
            .flatten()
            .max_by(|a, b| compare_versions(a, b));
        if let Some(actual) = actual.filter(|actual| compare_versions(actual, &index.version) != Ordering::Less) {
            return Err(Stop::Failed(format!("已经装着 {actual}，不比这次的 {} 旧，不用更新。", index.version)));
        }
    }
    if app_running(dir) || found.msi.as_ref().is_some_and(msi_running) || found.legacy.as_ref().and_then(|old| old.exe.as_deref()).is_some_and(in_use) {
        return Err(Stop::Busy);
    }
    // 新文件先写在旧文件旁边，旧的再删
    if system::free_space(dir).is_some_and(|free| free < index.bytes + (64 << 20)) {
        return Err(Stop::Failed(format!("磁盘空间不够：需要大约 {} MB。", (index.bytes >> 20) + 64)));
    }
    std::fs::create_dir_all(dir).map_err(|error| failed("建不了安装文件夹", error))?;

    if is_reparse(dir) {
        return Err(Stop::Failed(format!("{} 是个链接，不往里装。", dir.display())));
    }

    // 先解到安装文件夹里一个新建的子文件夹
    clear_incoming(dir);
    let incoming = new_incoming(dir)?;
    let section = index.open(exe, "app").map_err(|error| failed("读不了安装内容", error))?.ok_or_else(|| Stop::Failed("这个安装程序里没有安装内容。".into()))?;
    let total = index.bytes.max(1) as f64;
    let mut shown = -1.0;
    payload::extract(section, &incoming, |written| {
        let percent = (5.0 + 75.0 * written as f64 / total).floor();
        if percent > shown {
            shown = percent;
            report("extract", percent);
        }
    })
    .map_err(|error| {
        let _ = std::fs::remove_dir_all(long(&incoming));
        failed("解压失败（安装程序可能没下载完整）", error)
    })?;

    // 旧的 MSI 版：在建快捷方式之前卸掉（它的快捷方式和我们的同名，后卸会把我们的也删了）
    let mut msi = MsiStep::None;
    if let Some(old) = &found.msi {
        report("msi", 82.0);
        msi = match system::remove_msi(old) {
            // 3010：卸好了，Windows 想找时间重启
            Elevated::Exited(0) | Elevated::Exited(3010) => MsiStep::Removed,
            // 1602：在 MSI 自己的界面上取消了
            Elevated::Declined | Elevated::Exited(1602) => MsiStep::Declined,
            Elevated::Exited(_) | Elevated::Failed(_) => MsiStep::Failed,
        };
    }
    // NSIS 装的旧版：同样在建快捷方式、写记录之前卸（它会删同名的快捷方式和记录）
    let mut legacy = MsiStep::None;
    if let Some(old) = &found.legacy {
        report("legacy", 86.0);
        legacy = remove_legacy(old, dir);
    }

    // 再换文件：旧版本清单里的文件（连同旧清单）先挪到备份文件夹，新的全部放好、清单写好才删备份。
    // 中间任何一步失败，就把新放进去的删掉、旧的挪回来，旧版本照样能用
    report("replace", 90.0);
    if app_running(dir) {
        let _ = std::fs::remove_dir_all(long(&incoming));
        return Err(Stop::Busy);
    }
    let backup = long(&dir.join(PREVIOUS));
    let _ = std::fs::remove_dir_all(&backup);
    let mut old_files = read_manifest(dir).map(|old| old.files).unwrap_or_default();
    old_files.push(MANIFEST.into());
    let moved = stash_listed(&long(dir), &old_files, &backup).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(long(&incoming));
    })?;
    let put = (|| -> Result<(), Stop> {
        for entry in std::fs::read_dir(long(&incoming)).map_err(|error| failed("安装失败", error))? {
            let entry = entry.map_err(|error| failed("安装失败", error))?;
            merge(&entry.path(), &long(&dir.join(entry.file_name()))).map_err(|error| failed("写不进安装文件夹", error))?;
        }
        // 卸载程序就是这个程序去掉安装内容
        let mut stub = vec![0u8; index.stub as usize];
        let mut own = exe.try_clone().map_err(|error| failed("安装失败", error))?;
        std::io::Seek::seek(&mut own, std::io::SeekFrom::Start(0)).and_then(|_| own.read_exact(&mut stub)).map_err(|error| failed("安装失败", error))?;
        // 旧的已经挪进备份了；新建，独占创建
        let uninstaller = long(&dir.join(UNINSTALLER));
        // 备份里没有的同名文件（比如装在旧版文件夹里时旧版的卸载程序）直接删掉
        match std::fs::remove_file(&uninstaller) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(failed("换不了卸载程序", error)),
        }
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&uninstaller)
            .and_then(|mut file| std::io::Write::write_all(&mut file, &stub))
            .map_err(|error| failed("写不了卸载程序", error))?;
        let mut files = index.files.clone();
        files.push(UNINSTALLER.into());
        let manifest = Manifest { version: index.version.clone(), files };
        std::fs::write(dir.join(MANIFEST), serde_json::to_vec(&manifest).unwrap()).map_err(|error| failed("写不了安装清单", error))?;
        system::write_record(&places.key, &index.version, dir, EXE, index.bytes).map_err(Stop::Failed)
    })();
    if let Err(stop) = put {
        // 新版本放进去的删掉（只删新清单里列的），旧的挪回来，记录也还原成旧的
        let mut new_files = index.files.clone();
        new_files.push(UNINSTALLER.into());
        new_files.push(MANIFEST.into());
        let _ = remove_listed(dir, &new_files);
        restore(&long(dir), &backup, &moved);
        if let Some(version) = &found.installed {
            let _ = system::write_record(&places.key, version, dir, EXE, index.bytes);
        }
        let _ = std::fs::remove_dir_all(long(&incoming));
        return Err(stop);
    }
    let _ = std::fs::remove_dir_all(long(&incoming));
    let _ = std::fs::remove_dir_all(&backup);

    report("finish", 95.0);

    let app = dir.join(EXE);
    for folder in &places.shortcuts {
        // 快捷方式建不了不值得让整个安装失败
        let _ = std::fs::create_dir_all(folder);
        let _ = system::write_shortcut(&folder.join(SHORTCUT), &app, "Stoat");
    }
    point_autostart(&places.key, &app);
    report("done", 100.0);
    Ok(Done { msi, legacy, dir: dir.to_path_buf() })
}

/// 安装文件夹里是哪个版本（按清单）
pub fn installed_version(dir: &Path) -> Option<String> {
    read_manifest(dir).map(|manifest| manifest.version)
}

/// 卸载：按清单删文件，删快捷方式、开机自启项和记录。`purge` 时还清掉本机设置和登录。
pub fn uninstall(places: &Places, dir: &Path, purge: bool, report: &mut dyn FnMut(&str, f64)) -> Result<(), Stop> {
    report("check", 0.0);
    let _lock = lock()?;
    let manifest = read_manifest(dir).ok_or_else(|| Stop::Failed(format!("{} 里没有安装清单，不知道该删哪些文件。", dir.display())))?;
    if app_running(dir) {
        return Err(Stop::Busy);
    }
    report("remove", 10.0);
    remove_listed(dir, &manifest.files)?;
    let _ = std::fs::remove_file(dir.join(MANIFEST));
    clear_incoming(dir);
    if !is_reparse(&dir.join(PREVIOUS)) {
        let _ = std::fs::remove_dir_all(long(&dir.join(PREVIOUS)));
    }
    // 里面没别的东西才删得掉
    let _ = std::fs::remove_dir(dir);
    report("finish", 70.0);
    for folder in &places.shortcuts {
        let _ = std::fs::remove_file(folder.join(SHORTCUT));
    }
    system::remove_run_value(&places.key);
    system::remove_record(&places.key);
    if purge {
        report("purge", 85.0);
        let _ = std::fs::remove_dir_all(long(&places.data));
        system::delete_credentials(&places.credentials).map_err(|message| Stop::Failed(format!("程序已经卸掉了，但{message}。可以在 Windows 的凭据管理器里手动删掉。")))?;
    }
    report("done", 100.0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_cases() {
        assert_eq!(decide(None, "0.2.0", false, false, false), Case::Fresh);
        assert_eq!(decide(None, "0.2.0", false, false, true), Case::KeepData);
        assert_eq!(decide(None, "0.2.0", true, false, true), Case::Msi);
        assert_eq!(decide(None, "0.2.0", false, true, true), Case::Legacy);
        assert_eq!(decide(Some("0.1.9"), "0.2.0", false, false, true), Case::Update);
        assert_eq!(decide(Some("0.2.0-rc.1"), "0.2.0", true, false, true), Case::Update, "自己的记录在就按它算，MSI 版另外处理");
        assert_eq!(decide(Some("0.2.0"), "0.2.0", false, false, true), Case::Same);
        assert_eq!(decide(Some("0.3.0"), "0.2.0", false, false, true), Case::Newer);
        assert_eq!(decide(Some("0.2.0"), "0.2.0-rc.2", false, false, true), Case::Newer);
    }

    #[test]
    fn a_record_left_by_the_old_nsis_client_is_not_ours() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-legacy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("uninstall.exe"), "x").unwrap();
        let nsis = system::Record { version: "1.6.0".into(), dir: dir.clone(), uninstall: format!("\"{}\"", dir.join("uninstall.exe").display()), main: Some("stoat-desktop.exe".into()) };
        assert!(!ours(&nsis));
        let old = legacy_of(nsis);
        assert_eq!(old.uninstaller, Some(dir.join("uninstall.exe")));
        assert_eq!(old.exe, Some(dir.join("stoat-desktop.exe")));
        // 记录指到文件夹外面的程序，或者主程序名带着路径：都不认
        let outside = dir.parent().unwrap().join(format!("stoat-setup-legacy-outside-{}.exe", std::process::id()));
        std::fs::write(&outside, "x").unwrap();
        let bad = system::Record { version: "1.6.0".into(), dir: dir.clone(), uninstall: format!("\"{}\"", outside.display()), main: Some(format!("..{}{}", std::path::MAIN_SEPARATOR, outside.file_name().unwrap().to_string_lossy())) };
        let old = legacy_of(bad);
        assert_eq!(old.uninstaller, None);
        assert_eq!(old.exe, None);
        std::fs::remove_file(outside).unwrap();
        let mine = system::Record { version: "0.2.0".into(), dir: dir.clone(), uninstall: format!("\"{}\" --uninstall", dir.join("uninstall.exe").display()), main: None };
        assert!(ours(&mine));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_install_always_goes_to_a_folder_named_stoat() {
        assert_eq!(install_folder(Path::new("/apps")), PathBuf::from("/apps/Stoat"));
        assert_eq!(install_folder(Path::new("/apps/stoat")), PathBuf::from("/apps/stoat"));
    }

    #[test]
    fn removing_goes_by_the_list_and_leaves_what_it_does_not_name() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-remove-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("a/b")).unwrap();
        std::fs::create_dir_all(dir.join("x")).unwrap();
        for file in ["Stoat.exe", "a/b/one.js", "a/two.js", "x/index.js", "x/mine.txt"] {
            std::fs::write(dir.join(file), "x").unwrap();
        }
        remove_listed(&dir, &["Stoat.exe".into(), "a/b/one.js".into(), "a/two.js".into(), "x/index.js".into(), "gone/already.js".into()]).unwrap();
        assert!(!dir.join("Stoat.exe").exists());
        assert!(!dir.join("a").exists(), "空了的文件夹删掉");
        assert!(dir.join("x/mine.txt").is_file(), "清单没列的文件留着");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_list_cannot_point_outside_the_folder() {
        let base = std::env::temp_dir().join(format!("stoat-setup-escape-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("app")).unwrap();
        std::fs::write(base.join("outside.txt"), "keep").unwrap();
        let abs = base.join("outside.txt").to_string_lossy().into_owned();
        remove_listed(&base.join("app"), &["../outside.txt".into(), abs, "".into()]).unwrap();
        assert!(base.join("outside.txt").is_file(), "清单不能删到安装文件夹外面");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&base, base.join("app/link")).unwrap();
            remove_listed(&base.join("app"), &["link/outside.txt".into()]).unwrap();
            assert!(base.join("outside.txt").is_file(), "不跟着链接走");
        }
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn stashed_files_come_back() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-stash-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("a")).unwrap();
        std::fs::write(dir.join("Stoat.exe"), "old").unwrap();
        std::fs::write(dir.join("a/x.js"), "old").unwrap();
        let backup = dir.join(PREVIOUS);
        let moved = stash_listed(&dir, &["Stoat.exe".into(), "a/x.js".into(), "missing".into()], &backup).unwrap();
        assert_eq!(moved.len(), 2);
        assert!(!dir.join("Stoat.exe").exists());
        std::fs::write(dir.join("Stoat.exe"), "new").unwrap();
        restore(&dir, &backup, &moved);
        assert_eq!(std::fs::read_to_string(dir.join("Stoat.exe")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(dir.join("a/x.js")).unwrap(), "old");
        assert!(!backup.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn moving_in_merges_with_what_is_there() {
        let base = std::env::temp_dir().join(format!("stoat-setup-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("new/x")).unwrap();
        std::fs::create_dir_all(base.join("old/x")).unwrap();
        std::fs::write(base.join("new/x/index.js"), "new").unwrap();
        std::fs::write(base.join("old/x/index.js"), "old").unwrap();
        std::fs::write(base.join("old/x/mine.txt"), "mine").unwrap();
        merge(&base.join("new/x"), &base.join("old/x")).unwrap();
        assert_eq!(std::fs::read_to_string(base.join("old/x/index.js")).unwrap(), "new");
        assert_eq!(std::fs::read_to_string(base.join("old/x/mine.txt")).unwrap(), "mine");
        std::fs::remove_dir_all(base).unwrap();
    }
}
