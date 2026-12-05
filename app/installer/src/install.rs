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
use std::io::Write as _;

pub const EXE: &str = "Stoat.exe";
const MANIFEST: &str = "install-manifest.json";
const UNINSTALLER: &str = "uninstall.exe";
/// 解压用的文件夹：每次安装新建一个 `.stoat-setup-<16 位十六进制>`，里面放一个 STAGE_MARK 文件表明是安装程序建的。
/// 拿到锁以后只清名字和标记都对得上的（用户自己的同名文件夹不碰）
const STAGE: &str = ".stoat-setup-";
const STAGE_MARK: &str = ".stoat-setup-stage";
/// 更新时旧文件先挪到这里，新文件全部放好才删；中途失败就挪回去。挪不回去的留着，不删
const PREVIOUS: &str = ".stoat-previous";
/// 换文件的记录，放在 PREVIOUS 里：第一行 `v <新版本>`，每放好一个新文件记一行 `+ <相对路径>`，新清单写好后记 `done`。
/// 换到一半断电、被结束：下次安装或卸载先照它把旧版本恢复回来（见 recover）
const JOURNAL: &str = ".stoat-txn";
/// 用完、正在删的备份文件夹的名字前缀
const TRASH: &str = ".stoat-setup-trash-";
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
    // cmd 的 del、rmdir 认不得 \\?\ 开头的长路径，给它们用原样的
    let plain = dir.to_path_buf();
    let dir = long(dir);
    let mut folders: Vec<PathBuf> = Vec::new();
    for file in files {
        // 不像样的项（绝对路径、..、经过链接）跳过，不删
        let Some(path) = listed_path(&dir, &file.replace('/', std::path::MAIN_SEPARATOR_STR)) else { continue };
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            // 安装文件夹里那份卸载程序还在运行（静默卸载时在等结果），删不掉：改个随机的名字（运行中的程序能改名），
            // 等它退出后按新名字删。还拿着锁，紧接着的重装写出的新 uninstall.exe 不会被误删
            Err(_) if file == UNINSTALLER => {
                let name = format!(".stoat-uninstall-{:016x}.exe", random_seed());
                // 改不了名就停下说清楚：留着原名的话，之后重装写的新 uninstall.exe 会和它撞
                std::fs::rename(&path, dir.join(&name)).map_err(|error| failed("删不了正在运行的卸载程序", error))?;
                system::delete_later(&plain.join(&name), Some(&plain));
            }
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

/// 更新前把要换掉的文件挪进 `backup`（同一个盘里改名，很快）：旧清单里列的，加上新版本要写的路径上已经有的文件
/// （没有清单的旧文件夹里的同名文件也算，免得被新文件盖掉以后回不去）。返回挪了哪些；中途失败就全部挪回去
fn stash_listed(dir: &Path, files: &[String], backup: &Path) -> Result<Vec<PathBuf>, Stop> {
    let mut moved: Vec<PathBuf> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for file in files {
        let rel = file.replace('/', std::path::MAIN_SEPARATOR_STR);
        if !seen.insert(rel.to_lowercase()) {
            continue;
        }
        let Some(from) = listed_path(dir, &rel) else { continue };
        if !from.is_file() {
            continue;
        }
        let to = backup.join(&rel);
        let r = to.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| std::fs::rename(&from, &to));
        if let Err(error) = r {
            return Err(match restore(dir, backup, &moved) {
                Ok(()) => failed(&format!("挪不开旧文件 {file}"), error),
                Err(left) => Stop::Failed(format!("挪不开旧文件 {file}（{error}），已经挪开的也没能全部放回：{left}")),
            });
        }
        moved.push(PathBuf::from(rel));
    }
    Ok(moved)
}

/// 用完的备份文件夹改名成 `.stoat-setup-trash-<16 位>` 再删：删到一半被结束，留下的是一眼就知道能删的废料，
/// 下次运行安装程序时清掉；不会变成「有备份、没记录」而被当成不知来历的备份永久留着。
/// 改不了名（里面有文件被占用）就先删别的、最后删换文件记录
fn drop_backup(backup: &Path) {
    if backup.symlink_metadata().is_err() {
        return;
    }
    let trash = backup.with_file_name(format!("{TRASH}{:016x}", random_seed()));
    if std::fs::rename(backup, &trash).is_ok() {
        let _ = std::fs::remove_dir_all(&trash);
        return;
    }
    if let Ok(entries) = std::fs::read_dir(backup) {
        for entry in entries.flatten() {
            if entry.file_name() == JOURNAL {
                continue;
            }
            let _ = match entry.file_type() {
                Ok(kind) if kind.is_dir() => std::fs::remove_dir_all(entry.path()),
                _ => std::fs::remove_file(entry.path()),
            };
        }
    }
    let _ = std::fs::remove_file(backup.join(JOURNAL));
    let _ = std::fs::remove_dir(backup);
}

/// 上次删到一半的废料文件夹（只认安装程序自己起的名字）
fn clear_trash(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(long(dir)) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours = name.strip_prefix(TRASH).is_some_and(|hex| hex.len() == 16 && hex.chars().all(|c| c.is_ascii_hexdigit()));
        if ours && entry.file_type().is_ok_and(|kind| kind.is_dir()) && !is_reparse(&entry.path()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// 在换文件记录里追加一行并落盘。没有记录（更早的步骤还没建）就什么都不做
fn note(backup: &Path, line: &str) -> std::io::Result<()> {
    let mut file = match std::fs::OpenOptions::new().append(true).open(backup.join(JOURNAL)) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    writeln!(file, "{line}")?;
    file.sync_data()
}

/// 换文件记录里的相对路径统一一下再比较（Windows 不分大小写，分隔符两种都可能）
fn same_key(rel: &Path) -> String {
    rel.to_string_lossy().replace('\\', "/").to_lowercase()
}

/// 把挪走的旧文件放回原处，全部放回去了才删备份文件夹。有放不回去的：备份文件夹留着，返回说明。
/// 每放回一个之前先在换文件记录里记一行 `- 路径`：放到一半断掉，下次恢复知道这个位置上已经是旧文件了，不能当新文件删
fn restore(dir: &Path, backup: &Path, moved: &[PathBuf]) -> Result<(), String> {
    let mut left = Vec::new();
    for rel in moved {
        // 和删文件一样只认安装文件夹里的普通路径：路上某一级被换成了链接，就不往那边写
        let Some(to) = listed_path(dir, &rel.to_string_lossy()) else {
            left.push(format!("{}（路径不对）", rel.display()));
            continue;
        };
        if let Err(error) = note(backup, &format!("- {}", rel.display())) {
            left.push(format!("{}（{error}）", rel.display()));
            continue;
        }
        if let Some(parent) = to.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Err(error) = std::fs::rename(backup.join(rel), &to) {
            left.push(format!("{}（{error}）", rel.display()));
        }
    }
    if left.is_empty() {
        drop_backup(backup);
        Ok(())
    } else {
        Err(format!("{} 没能放回去，原文件留在 {}", left.join("、"), backup.display()))
    }
}

/// 把解压好的文件一个一个挪进安装文件夹，记下放了哪些（相对路径）。目标上已经有文件就失败（该挪走的事先都挪走了）
fn place(from: &Path, to: &Path, rel: &Path, placed: &mut Vec<PathBuf>, log: &mut dyn FnMut(&Path) -> std::io::Result<()>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let rel = rel.join(entry.file_name());
        let target = to.join(&rel);
        if kind.is_dir() {
            if !target.is_dir() {
                std::fs::create_dir(&target)?;
            }
            place(&entry.path(), to, &rel, placed, log)?;
        } else {
            if target.symlink_metadata().is_ok() {
                return Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, format!("{} 已经存在", rel.display())));
            }
            // 先记再放：断在两步之间，恢复时照记录去删一个不存在的文件，没关系；反过来就会漏删
            log(&rel)?;
            std::fs::rename(entry.path(), &target)?;
            placed.push(rel);
        }
    }
    Ok(())
}

/// 删掉这次放进去的新文件，以及因此空了的文件夹
fn unplace(dir: &Path, placed: &[PathBuf]) {
    let mut folders = Vec::new();
    for rel in placed {
        let _ = std::fs::remove_file(dir.join(rel));
        let mut folder = rel.parent();
        while let Some(at) = folder.filter(|at| !at.as_os_str().is_empty()) {
            folders.push(dir.join(at));
            folder = at.parent();
        }
    }
    folders.sort_by_key(|folder| std::cmp::Reverse(folder.components().count()));
    folders.dedup();
    for folder in folders {
        let _ = std::fs::remove_dir(folder);
    }
}

/// 上一次安装中途退出留下的备份：不知道里面的旧文件是不是已经没用了，挪到一边留着（不删），这次安装照常进行
fn set_aside_backup(dir: &Path) -> Result<(), Stop> {
    let backup = long(&dir.join(PREVIOUS));
    if backup.symlink_metadata().is_err() {
        return Ok(());
    }
    if is_reparse(&backup) || !backup.is_dir() {
        return Err(Stop::Failed(format!("{} 不是安装程序建的备份文件夹，挪开它再试。", backup.display())));
    }
    let seed = random_seed();
    for attempt in 0..16u64 {
        let aside = long(&dir.join(format!("{PREVIOUS}-{:016x}", seed.wrapping_add(attempt))));
        if aside.symlink_metadata().is_ok() {
            continue;
        }
        return std::fs::rename(&backup, &aside).map_err(|error| failed("挪不开上次留下的备份", error));
    }
    Err(Stop::Failed("挪不开上次留下的备份。".into()))
}

/// 备份文件夹里的所有文件（相对路径），不含换文件记录
fn files_in(root: &Path, rel: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root.join(rel)) else { return };
    for entry in entries.flatten() {
        let rel = rel.join(entry.file_name());
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            files_in(root, &rel, out);
        } else if kind.is_file() && rel != Path::new(JOURNAL) {
            out.push(rel);
        }
    }
}

/// 删掉安装文件夹里的一个文件。删不掉的是卸载程序（就是正在运行的这个：从「已安装的应用」里卸载时）：
/// 改个随机的名字挪开，等它退出后再删，原来的名字空出来给要放回去的那份
fn remove_or_set_aside(dir: &Path, rel: &Path) {
    let path = long(dir).join(rel);
    if !path.is_file() || is_reparse(&path) || std::fs::remove_file(&path).is_ok() || rel != Path::new(UNINSTALLER) {
        return;
    }
    let name = format!(".stoat-uninstall-{:016x}.exe", random_seed());
    if std::fs::rename(&path, long(dir).join(&name)).is_ok() {
        system::delete_later(&dir.join(&name), Some(dir));
    }
}

/// 上一次换文件换到一半就断了（断电、被结束）：照换文件记录收拾。
/// * 记录里有 `done`：新版本已经放好，备份没用了，删掉
/// * 没有：删掉记着的新文件，把备份里的旧文件全部挪回去（目标上已经有的只可能是新放的，先删），旧版本又能用了
/// * 没有记录的备份（更早的安装程序留下的）：挪到一边留着，不删
/// 拿着安装锁的时候才调用
fn recover(dir: &Path) -> Result<(), Stop> {
    clear_trash(dir);
    let backup = long(&dir.join(PREVIOUS));
    let journal = backup.join(JOURNAL);
    if backup.symlink_metadata().is_err() {
        return Ok(());
    }
    if is_reparse(&backup) || !backup.is_dir() || !journal.is_file() {
        return set_aside_backup(dir);
    }
    let text = std::fs::read_to_string(&journal).unwrap_or_default();
    if text.lines().any(|line| line == "done") {
        drop_backup(&backup);
        return Ok(());
    }
    let mut old = Vec::new();
    files_in(&backup, Path::new(""), &mut old);
    // 旧文件要放回的位置不像样（路上有链接之类）：什么都不动，备份留着
    if let Some(rel) = old.iter().find(|rel| listed_path(dir, &rel.to_string_lossy()).is_none()) {
        return Err(Stop::Failed(format!("上次更新没做完，但 {} 的位置不对，没有恢复。备份留在 {}", rel.display(), backup.display())));
    }
    // 上次恢复已经放回去的旧文件（记了 `- 路径`、备份里也没有了）：那个位置上是旧文件，不能当新文件删
    let in_backup: std::collections::HashSet<String> = old.iter().map(|rel| same_key(rel)).collect();
    let restored: std::collections::HashSet<String> = text.lines().filter_map(|line| line.strip_prefix("- ")).map(|rel| same_key(Path::new(rel))).filter(|key| !in_backup.contains(key)).collect();
    let placed: Vec<PathBuf> = text
        .lines()
        .filter_map(|line| line.strip_prefix("+ "))
        .filter(|rel| !restored.contains(&same_key(Path::new(rel))))
        .filter_map(|rel| listed_path(dir, rel).map(|_| PathBuf::from(rel)))
        .collect();
    unplace(&long(dir), &placed);
    for rel in placed.iter().chain(&old) {
        remove_or_set_aside(dir, rel);
    }
    restore(&long(dir), &backup, &old).map_err(|left| Stop::Failed(format!("上次更新没做完，旧版本没能完全恢复：{left}")))
}

fn random_seed() -> u64 {
    let time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_nanos() as u64);
    (time ^ ((std::process::id() as u64) << 32)).wrapping_mul(0x9e37_79b9_7f4a_7c15)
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

/// 是不是安装程序建的解压文件夹：名字是 `.stoat-setup-<16 位十六进制>`、是普通文件夹、里面有标记文件。
/// 更早的测试版用过固定名字 `.incoming`，没有标记，分不清是不是用户自己的，不碰
fn is_stage(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else { return false };
    if is_reparse(path) || !path.is_dir() {
        return false;
    }
    name.strip_prefix(STAGE).is_some_and(|hex| hex.len() == 16 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        && path.join(STAGE_MARK).is_file()
}

/// 删掉以前没装完留下的解压文件夹（拿着锁的时候才做，别的安装程序不会正在用它们）
fn clear_incoming(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(long(dir)) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if is_stage(&path) {
            let _ = std::fs::remove_dir_all(&path);
        }
    }
}

/// 新建一个只给这次安装用的解压文件夹：名字随机，已经有了就换一个（create_dir 是原子的），里面放标记文件
fn new_incoming(dir: &Path) -> Result<PathBuf, Stop> {
    let seed = random_seed();
    for attempt in 0..16u64 {
        let path = long(&dir.join(format!("{STAGE}{:016x}", seed.wrapping_add(attempt))));
        match std::fs::create_dir(&path) {
            Ok(()) => {
                std::fs::write(path.join(STAGE_MARK), b"stoat setup staging folder").map_err(|error| {
                    let _ = std::fs::remove_dir(&path);
                    failed("建不了解压文件夹", error)
                })?;
                return Ok(path);
            }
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
    // 上次换文件断在半路：先收拾好。断在写完以后（记录里有 done），新版本其实已经装好，下面按它判断要不要更新
    if dir.is_dir() && !is_reparse(dir) {
        // 客户端开着（比如恢复出来的旧版本已经在用）就别动它的文件
        if app_running(dir) {
            return Err(Stop::Busy);
        }
        recover(dir)?;
    }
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

    // 先解到安装文件夹里一个新建的子文件夹（标记文件在它根上，内容放在它的 files 里）
    clear_incoming(dir);
    recover(dir)?;
    let incoming = new_incoming(dir)?;
    let unpacked = incoming.join("files");
    let section = index.open(exe, "app").map_err(|error| failed("读不了安装内容", error))?.ok_or_else(|| Stop::Failed("这个安装程序里没有安装内容。".into()))?;
    let total = index.bytes.max(1) as f64;
    let mut shown = -1.0;
    payload::extract(section, &unpacked, |written| {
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

    // NSIS 装的旧版和我们在同一个文件夹：它的卸载程序会按名字删文件（和我们的同名），只能先卸再放新文件。
    // 别的情况（MSI 在 Program Files、NSIS 在别的文件夹）都等新版本放好以后再卸：中途失败时旧版本还在，不会两个都用不了
    let mut legacy = MsiStep::None;
    let same_folder = found.legacy.as_ref().is_some_and(|old| long(&old.dir) == long(dir));
    if let Some(old) = found.legacy.as_ref().filter(|_| same_folder) {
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
    let mut new_files = index.files.clone();
    new_files.push(UNINSTALLER.into());
    new_files.push(MANIFEST.into());
    // 挪开：旧清单里的，加上新版本要写的路径上已经有的
    let mut old_files = read_manifest(dir).map(|old| old.files).unwrap_or_default();
    old_files.push(MANIFEST.into());
    old_files.extend(new_files.iter().cloned());
    // 先建备份文件夹，写好换文件记录（第一行是新版本），之后每放一个新文件记一行：中途断掉，下次能照着恢复
    let mut journal = std::fs::create_dir(&backup)
        .and_then(|_| std::fs::OpenOptions::new().create_new(true).append(true).open(backup.join(JOURNAL)))
        .and_then(|mut file| { writeln!(file, "v {}", index.version)?; file.sync_all()?; Ok(file) })
        .map_err(|error| {
            let _ = std::fs::remove_dir_all(&backup);
            let _ = std::fs::remove_dir_all(long(&incoming));
            failed("建不了备份文件夹", error)
        })?;
    let moved = stash_listed(&long(dir), &old_files, &backup).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(long(&incoming));
    })?;
    let mut placed: Vec<PathBuf> = Vec::new();
    let put = (|| -> Result<(), Stop> {
        // 每放一个新文件之前记一行并落盘；记不下来就停下回滚，不在没记录的情况下动文件
        let mut log = |rel: &Path| -> std::io::Result<()> {
            writeln!(journal, "+ {}", rel.display())?;
            journal.sync_data()
        };
        // 卸载程序最先放：旧的已经挪进备份了，放文件途中被结束时「已安装的应用」里的卸载命令也还能用
        // （它卸载前会先照换文件记录把旧版本恢复好）
        // 卸载程序就是这个程序去掉安装内容
        let mut stub = vec![0u8; index.stub as usize];
        let mut own = exe.try_clone().map_err(|error| failed("安装失败", error))?;
        std::io::Seek::seek(&mut own, std::io::SeekFrom::Start(0)).and_then(|_| own.read_exact(&mut stub)).map_err(|error| failed("安装失败", error))?;
        // 旧的已经挪进备份了；独占创建
        let uninstaller = long(&dir.join(UNINSTALLER));
        log(Path::new(UNINSTALLER)).map_err(|error| failed("写不了换文件记录", error))?;
        let created = std::fs::OpenOptions::new().write(true).create_new(true).open(&uninstaller).map_err(|error| failed("写不了卸载程序", error))?;
        placed.push(UNINSTALLER.into());
        std::io::Write::write_all(&mut &created, &stub).map_err(|error| failed("写不了卸载程序", error))?;
        drop(created);
        place(&unpacked, &long(dir), Path::new(""), &mut placed, &mut log).map_err(|error| failed("写不进安装文件夹", error))?;
        let mut files = index.files.clone();
        files.push(UNINSTALLER.into());
        let manifest = Manifest { version: index.version.clone(), files };
        let manifest_path = long(&dir.join(MANIFEST));
        log(Path::new(MANIFEST)).map_err(|error| failed("写不了换文件记录", error))?;
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&manifest_path).map_err(|error| failed("写不了安装清单", error))?;
        placed.push(MANIFEST.into());
        std::io::Write::write_all(&mut file, &serde_json::to_vec(&manifest).unwrap()).and_then(|_| file.sync_all()).map_err(|error| failed("写不了安装清单", error))?;
        drop(file);
        // 新版本齐了：从这里起断掉也不用恢复旧的
        writeln!(journal, "done").and_then(|_| journal.sync_all()).map_err(|error| failed("写不了换文件记录", error))?;
        system::write_record(&places.key, &index.version, dir, EXE, index.bytes).map_err(Stop::Failed)
    })();
    if let Err(stop) = put {
        // 只删这次真放进去的，再把旧的挪回来，记录也还原成旧的。挪不回去的旧文件留在备份文件夹里，告诉用户
        unplace(&long(dir), &placed);
        // 换文件记录先关掉：开着的话 Windows 上改不了备份文件夹的名字
        drop(journal);
        let restored = restore(&long(dir), &backup, &moved);
        if let Some(version) = &found.installed {
            let _ = system::write_record(&places.key, version, dir, EXE, index.bytes);
        }
        let _ = std::fs::remove_dir_all(long(&incoming));
        return Err(match (stop, restored) {
            (stop, Ok(())) => stop,
            (Stop::Failed(message), Err(left)) => Stop::Failed(format!("{message}\n{left}")),
            (stop, Err(_)) => stop,
        });
    }
    let _ = std::fs::remove_dir_all(long(&incoming));
    drop(journal);
    drop_backup(&backup);

    // 新版本放好了，再卸旧的 MSI 版和装在别处的 NSIS 旧版（在建快捷方式之前：它们的快捷方式和我们的同名，后卸会把我们的也删了）
    let mut msi = MsiStep::None;
    if let Some(old) = &found.msi {
        report("msi", 92.0);
        msi = match system::remove_msi(old) {
            // 3010：卸好了，Windows 想找时间重启
            Elevated::Exited(0) | Elevated::Exited(3010) => MsiStep::Removed,
            // 1602：在 MSI 自己的界面上取消了
            Elevated::Declined | Elevated::Exited(1602) => MsiStep::Declined,
            Elevated::Exited(_) | Elevated::Failed(_) => MsiStep::Failed,
        };
    }
    if let Some(old) = found.legacy.as_ref().filter(|_| !same_folder) {
        report("legacy", 93.0);
        legacy = remove_legacy(old, dir);
    }
    if msi != MsiStep::None || legacy != MsiStep::None {
        // 旧版的卸载程序可能把同名的「已安装的应用」记录删了：再写一遍
        let _ = system::write_record(&places.key, &index.version, dir, EXE, index.bytes);
    }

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
    // 客户端还开着就什么都不动（包括下面的恢复）
    if app_running(dir) {
        return Err(Stop::Busy);
    }
    // 上次更新换到一半断掉了：先把旧版本恢复好，清单才对得上
    recover(dir)?;
    let manifest = read_manifest(dir).ok_or_else(|| Stop::Failed(format!("{} 里没有安装清单，不知道该删哪些文件。", dir.display())))?;
    report("remove", 10.0);
    remove_listed(dir, &manifest.files)?;
    let _ = std::fs::remove_file(dir.join(MANIFEST));
    clear_incoming(dir);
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
        restore(&dir, &backup, &moved).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("Stoat.exe")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(dir.join("a/x.js")).unwrap(), "old");
        assert!(!backup.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_restore_that_cannot_put_a_file_back_keeps_the_backup() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-keep-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Stoat.exe"), "old").unwrap();
        let backup = dir.join(PREVIOUS);
        let moved = stash_listed(&dir, &["Stoat.exe".into()], &backup).unwrap();
        // 原位置被一个文件夹占着，挪不回去
        std::fs::create_dir_all(dir.join("Stoat.exe").join("x")).unwrap();
        assert!(restore(&dir, &backup, &moved).is_err());
        assert_eq!(std::fs::read_to_string(backup.join("Stoat.exe")).unwrap(), "old");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn placing_records_only_what_it_put_and_unplacing_removes_only_that() {
        let base = std::env::temp_dir().join(format!("stoat-setup-place-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("new/x")).unwrap();
        std::fs::create_dir_all(base.join("dir/x")).unwrap();
        std::fs::write(base.join("new/x/index.js"), "new").unwrap();
        std::fs::write(base.join("new/b.txt"), "new").unwrap();
        std::fs::write(base.join("dir/x/mine.txt"), "mine").unwrap();
        let mut placed = Vec::new();
        place(&base.join("new"), &base.join("dir"), Path::new(""), &mut placed, &mut |_| Ok(())).unwrap();
        assert_eq!(placed.len(), 2);
        assert_eq!(std::fs::read_to_string(base.join("dir/x/index.js")).unwrap(), "new");
        unplace(&base.join("dir"), &placed);
        assert!(!base.join("dir/x/index.js").exists() && !base.join("dir/b.txt").exists());
        assert_eq!(std::fs::read_to_string(base.join("dir/x/mine.txt")).unwrap(), "mine");
        // 目标上已经有文件：不盖
        std::fs::create_dir_all(base.join("new2")).unwrap();
        std::fs::write(base.join("new2/mine.txt"), "x").unwrap();
        std::fs::write(base.join("dir/mine.txt"), "mine").unwrap();
        assert!(place(&base.join("new2"), &base.join("dir"), Path::new(""), &mut Vec::new(), &mut |_| Ok(())).is_err());
        assert_eq!(std::fs::read_to_string(base.join("dir/mine.txt")).unwrap(), "mine");
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn only_our_staging_folders_are_cleared() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-stage-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let ours = new_incoming(&dir).unwrap();
        std::fs::create_dir_all(dir.join(".incoming-mine")).unwrap();
        std::fs::create_dir_all(dir.join(".stoat-setup-0123456789abcdef")).unwrap(); // 名字像，没有标记
        std::fs::create_dir_all(dir.join(".incoming")).unwrap(); // 更早的测试版用过的名字：没有标记，分不清，不碰
        clear_incoming(&dir);
        assert!(!ours.exists());
        assert!(dir.join(".incoming-mine").exists() && dir.join(".stoat-setup-0123456789abcdef").exists() && dir.join(".incoming").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_backup_left_by_a_crashed_install_is_set_aside_not_deleted() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-aside-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(PREVIOUS)).unwrap();
        std::fs::write(dir.join(PREVIOUS).join("Stoat.exe"), "old").unwrap();
        set_aside_backup(&dir).unwrap();
        assert!(!dir.join(PREVIOUS).exists());
        let aside: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(PREVIOUS)).collect();
        assert_eq!(aside.len(), 1);
        assert_eq!(std::fs::read_to_string(aside[0].path().join("Stoat.exe")).unwrap(), "old");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_update_cut_off_halfway_is_rolled_back_next_time() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-txn-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // 旧 Stoat.exe 已经挪进备份、新的 Stoat.exe 和一个新文件已经放好，还没写完就断了
        std::fs::create_dir_all(dir.join(PREVIOUS).join("res")).unwrap();
        std::fs::write(dir.join(PREVIOUS).join("Stoat.exe"), "old").unwrap();
        std::fs::write(dir.join(PREVIOUS).join("res/a.dat"), "old a").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(MANIFEST), "{}").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(JOURNAL), "v 9.9.9\n+ Stoat.exe\n+ new.dll\n").unwrap();
        std::fs::write(dir.join("Stoat.exe"), "new").unwrap();
        std::fs::write(dir.join("new.dll"), "new").unwrap();
        std::fs::create_dir_all(dir.join("res")).unwrap();
        std::fs::write(dir.join("res/a.dat"), "new a, not in the journal yet").unwrap();
        std::fs::write(dir.join("mine.txt"), "mine").unwrap();
        recover(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("Stoat.exe")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(dir.join("res/a.dat")).unwrap(), "old a");
        assert!(dir.join(MANIFEST).is_file() && !dir.join("new.dll").exists() && !dir.join(PREVIOUS).exists());
        assert_eq!(std::fs::read_to_string(dir.join("mine.txt")).unwrap(), "mine");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_new_uninstaller_goes_in_first_and_a_rollback_swaps_it_back() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-txn-unin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // 断在放文件途中：新卸载程序已经放好（「已安装的应用」里还能卸），大文件放了一半
        std::fs::create_dir_all(dir.join(PREVIOUS)).unwrap();
        std::fs::write(dir.join(PREVIOUS).join(UNINSTALLER), "old uninstaller").unwrap();
        std::fs::write(dir.join(PREVIOUS).join("Stoat.exe"), "old").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(MANIFEST), "{}").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(JOURNAL), "v 9.9.9\n+ uninstall.exe\n").unwrap();
        std::fs::write(dir.join(UNINSTALLER), "new uninstaller").unwrap();
        recover(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join(UNINSTALLER)).unwrap(), "old uninstaller");
        assert_eq!(std::fs::read_to_string(dir.join("Stoat.exe")).unwrap(), "old");
        assert!(dir.join(MANIFEST).is_file() && !dir.join(PREVIOUS).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_rollback_cut_off_halfway_does_not_delete_what_it_already_put_back() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-txn-again-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // 上次恢复已经把旧 Stoat.exe 放回去了（记了 `- Stoat.exe`），旧 res/a.dat 还在备份里、位置上是新的，然后又断了
        std::fs::create_dir_all(dir.join(PREVIOUS).join("res")).unwrap();
        std::fs::write(dir.join(PREVIOUS).join("res/a.dat"), "old a").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(MANIFEST), "{}").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(JOURNAL), "v 9.9.9\n+ Stoat.exe\n+ res/a.dat\n+ new.dll\n- Stoat.exe\n- res/a.dat\n").unwrap();
        std::fs::write(dir.join("Stoat.exe"), "old").unwrap();
        std::fs::create_dir_all(dir.join("res")).unwrap();
        std::fs::write(dir.join("res/a.dat"), "new a").unwrap();
        std::fs::write(dir.join("new.dll"), "new").unwrap();
        recover(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("Stoat.exe")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(dir.join("res/a.dat")).unwrap(), "old a");
        assert!(dir.join(MANIFEST).is_file() && !dir.join("new.dll").exists() && !dir.join(PREVIOUS).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restoring_logs_each_file_before_moving_it_back() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-txn-log-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let backup = dir.join(PREVIOUS);
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(backup.join("Stoat.exe"), "old").unwrap();
        std::fs::write(backup.join(JOURNAL), "v 9.9.9\n").unwrap();
        // 第二个放不回去（备份里没有）：备份和记录都留着，记录里两个都记了
        restore(&dir, &backup, &[PathBuf::from("Stoat.exe"), PathBuf::from("gone.dll")]).unwrap_err();
        assert_eq!(std::fs::read_to_string(dir.join("Stoat.exe")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(backup.join(JOURNAL)).unwrap(), "v 9.9.9\n- Stoat.exe\n- gone.dll\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_finished_backup_is_renamed_before_it_is_deleted_and_leftovers_are_cleared() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-trash-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(PREVIOUS)).unwrap();
        std::fs::write(dir.join(PREVIOUS).join("a.dll"), "old").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(JOURNAL), "v 9.9.9\ndone\n").unwrap();
        // 上次删到一半留下的废料，和一个用户自己的、名字很像的文件夹
        std::fs::create_dir_all(dir.join(format!("{TRASH}0123456789abcdef"))).unwrap();
        std::fs::write(dir.join(format!("{TRASH}0123456789abcdef")).join("b.dll"), "old").unwrap();
        std::fs::create_dir_all(dir.join(format!("{TRASH}mine"))).unwrap();
        recover(&dir).unwrap();
        let left: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(left, vec![format!("{TRASH}mine")]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_update_cut_off_after_it_finished_keeps_the_new_version() {
        let dir = std::env::temp_dir().join(format!("stoat-setup-txn-done-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(PREVIOUS)).unwrap();
        std::fs::write(dir.join(PREVIOUS).join("Stoat.exe"), "old").unwrap();
        std::fs::write(dir.join(PREVIOUS).join(JOURNAL), "v 9.9.9\n+ Stoat.exe\n+ install-manifest.json\ndone\n").unwrap();
        std::fs::write(dir.join("Stoat.exe"), "new").unwrap();
        recover(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("Stoat.exe")).unwrap(), "new");
        assert!(!dir.join(PREVIOUS).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
