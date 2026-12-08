//! 安装程序和打包工具共用的部分：安装内容的格式，以及它怎么接在程序后面（做法照搬 MDSHGA 的安装程序）。

pub mod container;
pub mod payload;

/// 比较版本号，和 semver 的排法一样：先比数字（0.10.0 在 0.9.1 后面）；数字相同时候选版在正式版前面
/// （0.2.0-rc.1 < 0.2.0），两个候选版逐段比，数字按数值（rc.10 在 rc.9 后面）。「+」后面的不看。
/// 客户端的更新模块（src-tauri/src/update.rs）也这样比。
pub fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    fn split(version: &str) -> (&str, Option<&str>) {
        let version = version.split('+').next().unwrap_or("");
        match version.split_once('-') { Some((core, pre)) => (core, Some(pre)), None => (version, None) }
    }
    fn prerelease(a: &str, b: &str) -> Ordering {
        let (mut a, mut b) = (a.split('.'), b.split('.'));
        loop {
            let order = match (a.next(), b.next()) {
                (None, None) => return Ordering::Equal,
                (None, Some(_)) => return Ordering::Less,
                (Some(_), None) => return Ordering::Greater,
                (Some(x), Some(y)) => match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(x), Ok(y)) => x.cmp(&y),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => x.cmp(y),
                },
            };
            if order.is_ne() {
                return order;
            }
        }
    }
    let numbers = |core: &str| core.split('.').map(|part| part.trim().parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let ((core_a, pre_a), (core_b, pre_b)) = (split(a), split(b));
    let (a, b) = (numbers(core_a), numbers(core_b));
    let core = (0..a.len().max(b.len())).map(|at| a.get(at).copied().unwrap_or(0).cmp(&b.get(at).copied().unwrap_or(0))).find(|order| order.is_ne()).unwrap_or(Ordering::Equal);
    match (pre_a, pre_b) {
        _ if core.is_ne() => core,
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(a), Some(b)) => prerelease(a, b),
    }
}

/// WebView2 运行库低于这个大版本就提醒更新：118 以前在中文系统上默认「最小字号 12px」，小字会被放大；
/// 客户端里同样的数在 app/src/lib/webview2.ts（WEBVIEW2_MIN）
pub const WEBVIEW2_MIN_MAJOR: u32 = 118;

/// WebView2 的版本号（例如 117.0.2045.47）太旧了吗。认不出的版本号不算旧，不打扰
pub fn webview2_too_old(version: &str) -> bool {
    version.trim().split('.').next().and_then(|major| major.parse::<u32>().ok()).is_some_and(|major| major < WEBVIEW2_MIN_MAJOR)
}

#[cfg(test)]
mod tests {
    use super::{compare_versions, webview2_too_old};

    #[test]
    fn webview2_age() {
        assert!(webview2_too_old("117.0.2045.47"));
        assert!(webview2_too_old("109.0.1518.140"));
        assert!(!webview2_too_old("118.0.2088.46"));
        assert!(!webview2_too_old("131.0.2903.112"));
        assert!(!webview2_too_old(""));
        assert!(!webview2_too_old("unknown"));
    }
    use std::cmp::Ordering;

    #[test]
    fn versions_compare_like_semver() {
        let order = ["0.1.0", "0.1.9", "0.2.0-alpha", "0.2.0-rc.1", "0.2.0-rc.2", "0.2.0-rc.10", "0.2.0", "0.10.0", "1.0.0"];
        for (at, a) in order.iter().enumerate() {
            for (other, b) in order.iter().enumerate() {
                assert_eq!(compare_versions(a, b), at.cmp(&other), "{a} against {b}");
            }
        }
        assert_eq!(compare_versions("0.1", "0.1.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.2.0+7", "0.2.0"), Ordering::Equal);
    }
}
