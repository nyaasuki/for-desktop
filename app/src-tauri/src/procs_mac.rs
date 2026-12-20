//! Mac 上的「正在玩」：列出正在运行的程序、查游戏什么时候开的、认出是游戏的程序。
//!
//! Mac 的程序大多是 .app 包，可执行文件在 `X.app/Contents/MacOS/x` 里，用文件名认不出是什么。
//! 所以列表里报 .app 包的路径（最外层那个：浏览器的 Helper.app 算在浏览器头上），文件名就是 `factorio.app`，
//! 自己加游戏时挑的也是它。认游戏（`games`）看两样：
//! - .app 的 Info.plist 里 LSApplicationCategoryType 是游戏类（public.app-category.games 和它的子类，
//!   App Store 上的游戏、大部分 Steam 的 Mac 版都写了）
//! - 装在 Steam 的 steamapps/common 下：读 appmanifest 拿到游戏名和 AppID（没写分类的也认得出）

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::c_void;
use std::path::Path;

use objc2::rc::{autoreleasepool, Retained};
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use objc2_foundation::NSString;

/// 自己写了游戏分类、但不是游戏的（串流、启动器）
const NOT_GAMES: &[&str] = &["/Steam Link.app", "/Steam.app", "/Moonlight.app", "/GeForceNOW.app", "/Battle.net.app", "/Epic Games Launcher.app"];

/// 一个认出是游戏的程序
#[derive(serde::Serialize)]
pub struct GameApp {
    /// .app 包（或可执行文件）的完整路径，和 list 里的一样
    pub path: String,
    /// 程序自己写的名字（Info.plist 的 CFBundleDisplayName / CFBundleName），Steam 的用商店名
    pub name: String,
    pub steam: Option<String>,
}

/// 系统的后台程序不列（/System/Applications 里的程序照列：国际象棋也是游戏，自己加游戏时也可能要选）
const SYSTEM: &[&str] = &["/System/Library/", "/System/Cryptexes/", "/System/iOSSupport/", "/usr/", "/bin/", "/sbin/", "/Library/Apple/", "/private/", "/Library/Developer/", "/opt/homebrew/"];

fn all_pids() -> Vec<i32> {
    // SAFETY: 先传空指针问要多大，再按大小分配；系统返回实际写入的个数
    unsafe {
        let n = libc::proc_listallpids(std::ptr::null_mut(), 0);
        if n <= 0 {
            return Vec::new();
        }
        // 两次调用之间可能多出进程，多留一些
        let mut pids = vec![0i32; n as usize + 64];
        let got = libc::proc_listallpids(pids.as_mut_ptr().cast::<c_void>(), (pids.len() * std::mem::size_of::<i32>()) as i32);
        if got <= 0 {
            return Vec::new();
        }
        pids.truncate(got as usize);
        pids.retain(|&p| p > 0);
        pids
    }
}

/// 进程的可执行文件路径
pub fn exe_path(pid: i32) -> Option<String> {
    let mut buf = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: 缓冲区按系统要求的最大长度分配
    let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast::<c_void>(), buf.len() as u32) };
    if n <= 0 {
        return None;
    }
    buf.truncate(n as usize);
    String::from_utf8(buf).ok()
}

/// 可执行文件所在的最外层 .app 包；不在 .app 里就是它自己
pub fn bundle_of(exe: &str) -> &str {
    match exe.find(".app/") {
        Some(i) => &exe[..i + 4],
        None => exe,
    }
}

/// 进程的启动时间，1970 年以来的毫秒
fn started_ms(pid: i32) -> Option<u64> {
    // SAFETY: 结构体按系统要求的大小传；返回值等于大小才算拿到
    unsafe {
        let mut info: libc::proc_bsdinfo = std::mem::zeroed();
        let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
        let n = libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, (&mut info as *mut libc::proc_bsdinfo).cast::<c_void>(), size);
        (n == size).then(|| info.pbi_start_tvsec * 1000 + info.pbi_start_tvusec / 1000)
    }
}

fn is_system(path: &str) -> bool {
    SYSTEM.iter().any(|p| path.starts_with(p)) || path.starts_with("/Applications/Utilities/")
}

/// (进程号, .app 包或可执行文件路径)，不含 Stoat 自己和系统程序
fn running() -> Vec<(i32, String)> {
    let me = std::process::id() as i32;
    all_pids()
        .into_iter()
        .filter(|&p| p != me)
        .filter_map(|p| exe_path(p).map(|e| (p, e)))
        .filter(|(_, e)| !is_system(e))
        .map(|(p, e)| (p, bundle_of(&e).to_string()))
        .filter(|(_, b)| !b.starts_with(&own_bundle()))
        .collect()
}

/// Stoat 自己的 .app（开发时是可执行文件），它的 Helper 之类也不列
fn own_bundle() -> String {
    std::env::current_exe().ok().map(|p| bundle_of(&p.to_string_lossy()).to_string()).unwrap_or_default()
}

pub fn list() -> Vec<String> {
    running().into_iter().map(|(_, b)| b).collect::<BTreeSet<_>>().into_iter().collect()
}

/// 程序名（.app 包名，比如 factorio.app，不分大小写）的进程里最早的那个是什么时候启动的。给了 path 就只看这个包
pub fn started(exe: &str, path: Option<&str>) -> Option<u64> {
    let exe = exe.to_lowercase();
    running()
        .into_iter()
        .filter(|(_, b)| match path {
            Some(want) => b == want,
            None => Path::new(b).file_name().is_some_and(|n| n.to_string_lossy().to_lowercase() == exe),
        })
        .filter_map(|(p, _)| started_ms(p))
        .min()
}

/// 读 .app 的 Info.plist（文本和二进制格式都行），取几个字符串字段
fn info_plist(bundle: &str, keys: &[&str]) -> Vec<Option<String>> {
    autoreleasepool(|_| {
        let file = NSString::from_str(&format!("{bundle}/Contents/Info.plist"));
        // SAFETY: NSDictionary 的标准方法；读不到返回 nil
        let dict: Option<Retained<AnyObject>> = unsafe { msg_send![class!(NSDictionary), dictionaryWithContentsOfFile: &*file] };
        let Some(dict) = dict else { return vec![None; keys.len()] };
        keys.iter()
            .map(|k| {
                let key = NSString::from_str(k);
                // SAFETY: 同上；值不一定是字符串，先问类型
                unsafe {
                    let v: Option<Retained<AnyObject>> = msg_send![&*dict, objectForKey: &*key];
                    let v = v?;
                    let is_str: bool = msg_send![&*v, isKindOfClass: class!(NSString)];
                    if !is_str {
                        return None;
                    }
                    let s: &NSString = &*(Retained::as_ptr(&v) as *const NSString);
                    Some(s.to_string()).filter(|s| !s.trim().is_empty())
                }
            })
            .collect()
    })
}

/// 游戏判断要的几个字段，按 .app 路径记住（每 15 秒扫一次，不用每次把所有程序的 Info.plist 重读一遍）。
/// 程序更新后分类、名字一般不变；真变了重开 Stoat 就好
fn cached_plist(bundle: &str) -> Vec<Option<String>> {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static CACHE: OnceLock<Mutex<HashMap<String, Vec<Option<String>>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(v) = cache.lock().ok().and_then(|m| m.get(bundle).cloned()) {
        return v;
    }
    let v = info_plist(bundle, &["LSApplicationCategoryType", "CFBundleDisplayName", "CFBundleName"]);
    if let Ok(mut m) = cache.lock() {
        if m.len() > 512 {
            m.clear();
        }
        m.insert(bundle.to_string(), v.clone());
    }
    v
}

/// Steam 库里 appmanifest 的一个字段（"key"		"value" 这种格式）
fn vdf_field(text: &str, key: &str) -> Option<String> {
    let want = format!("\"{}\"", key.to_lowercase());
    text.lines().find_map(|l| {
        let l = l.trim();
        let rest = l.to_lowercase().starts_with(&want).then(|| &l[want.len()..])?;
        let v = rest.trim().strip_prefix('"')?.strip_suffix('"')?;
        Some(v.to_string())
    })
}

/// 路径在某个 Steam 库的 steamapps/common/<目录>/ 下：那个库里 installdir 等于这个目录的游戏（名字, AppID）
fn steam_game(path: &str, cache: &mut BTreeMap<String, Vec<(String, String, String)>>) -> Option<(String, String)> {
    let i = path.find("/steamapps/common/")?;
    let lib = &path[..i + "/steamapps".len()];
    let dir = path[i + "/steamapps/common/".len()..].split('/').next()?.to_lowercase();
    let games = cache.entry(lib.to_string()).or_insert_with(|| {
        std::fs::read_dir(lib)
            .map(|d| {
                d.flatten()
                    .filter(|e| e.file_name().to_string_lossy().starts_with("appmanifest_"))
                    .filter_map(|e| std::fs::read_to_string(e.path()).ok())
                    .filter_map(|t| Some((vdf_field(&t, "installdir")?.to_lowercase(), vdf_field(&t, "name")?, vdf_field(&t, "appid")?)))
                    .collect()
            })
            .unwrap_or_default()
    });
    games.iter().find(|(d, _, _)| *d == dir).map(|(_, n, id)| (n.clone(), id.clone()))
}

/// 正在运行、认得出是游戏的程序
pub fn games() -> Vec<GameApp> {
    let mut steam_cache = BTreeMap::new();
    let mut out = Vec::new();
    for path in list() {
        if let Some((name, id)) = steam_game(&path, &mut steam_cache) {
            out.push(GameApp { path, name, steam: Some(id) });
            continue;
        }
        if !path.ends_with(".app") {
            continue;
        }
        let v = cached_plist(&path);
        let is_game = v[0].as_deref().is_some_and(|c| c.contains("games")) && !NOT_GAMES.iter().any(|n| path.ends_with(n));
        if !is_game {
            continue;
        }
        let name = v[1].clone().or_else(|| v[2].clone()).unwrap_or_else(|| {
            Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
        });
        out.push(GameApp { path, name, steam: None });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_is_outermost_app() {
        assert_eq!(bundle_of("/Applications/Google Chrome.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper"), "/Applications/Google Chrome.app");
        assert_eq!(bundle_of("/Users/a/steamapps/common/X/x_osx"), "/Users/a/steamapps/common/X/x_osx");
    }

    #[test]
    fn vdf() {
        let t = "\"AppState\"\n{\n\t\"appid\"\t\t\"427520\"\n\t\"name\"\t\t\"Factorio\"\n\t\"installdir\"\t\t\"Factorio\"\n}";
        assert_eq!(vdf_field(t, "appid").as_deref(), Some("427520"));
        assert_eq!(vdf_field(t, "installdir").as_deref(), Some("Factorio"));
        assert_eq!(vdf_field(t, "nope"), None);
    }

    #[test]
    fn lists_something() {
        // 至少能列出自己以外的程序，路径都是绝对路径
        let l = list();
        assert!(l.iter().all(|p| p.starts_with('/')));
        assert!(started("launchd", None).is_none());
    }
}
