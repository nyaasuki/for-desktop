//! 自动升级（照搬 MDSHGA 的 update.rs）：在更新服务器上找更新的版本，后台下载安装程序，用户按「重启更新」时
//! 启动它。这里不管 Tauri，`lib.rs` 里的 `commands` 把它包成命令。
//!
//! 服务器上只有两个文件会被改写：正式版的 `latest.json` 和测试版（候选版）的 `latest-dev.json`。每个都是一个
//! 信封：清单字符串加一个 ed25519 签名（installer/scripts/publish.mjs 签的）。别的地址都从签名对得上的清单里来。
//! 清单写着自己是哪个渠道的，一个文件的内容冒充另一个会被拒绝。
//!
//! 本机，在 `%LOCALAPPDATA%\com.nyaasuki.stoat\`：
//!
//! Mac 版读另外两个文件 `latest-mac.json`、`latest-mac-dev.json`，升级包是整个 Stoat.app 压成的 zip
//! （`Stoat-<ver>-mac.zip`，installer/scripts/build-mac.mjs 打的）；Windows 的清单和 Mac 的互相不收（看升级包的后缀）。
//! Mac 上本机文件在 `~/Library/Application Support/com.nyaasuki.stoat/`，样子和下面一样，只是名字换成 zip。
//!
//! ```text
//! update.json                        { "auto": true, "channel": "stable" }：设置 → 关于里的开关
//! updates/latest.json                下面那个安装程序的信封，收到时的原样
//! updates/Stoat-Setup-<ver>.exe      安装程序，大小和 SHA-256 都对了才留
//! updates/Stoat-Setup-<ver>.exe.part 下载中；断了用 Range 续传
//! ```

use std::cmp::Ordering;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

/// 更新从哪来：构建时从 stoat.config.json 的 updateUrl 或 STOAT_UPDATE_URL 编进来（build.rs），仓库里不写死。
/// 空的就是这个版本不检查更新。运行时设 `STOAT_UPDATE_URL` 可以临时指到别处（测试用）
pub const UPDATE_BASE: &str = env!("STOAT_UPDATE_BASE");
/// 发布密钥的公钥（installer/scripts/release-key.mjs 生成），64 位十六进制；还没生成时是空的，那就不检查更新
pub const RELEASE_KEY: &str = include_str!("../update-key.pub");
/// 构建标记：发布脚本在安装包里的 Stoat.exe 中找这一串，核对它编译时的版本、公钥和更新地址（地址按 UTF-8 字节写成十六进制；installer/scripts/publish.mjs）
pub static BUILD_STAMP: &str = concat!("STOAT-BUILD[", env!("CARGO_PKG_VERSION"), "|", include_str!("../update-key.pub"), "|", env!("STOAT_UPDATE_HEX"), "]");
/// 运行中多久再看一次
pub const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const MANIFEST_LIMIT: usize = 1 << 20;
/// 下载断了，一次最多接着续传这么多回，再不行就等下一次检查
const RESUMES: u32 = 4;
/// 这么久一个字节都没收到就算这次下载断了
const STALL: Duration = Duration::from_secs(45);

// ---- 版本、密钥、清单 ----------------------------------------------------------------------------------------

/// 比较版本号，和 semver 一样排（installer/src/lib.rs 的 compare_versions 一模一样）
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    fn split(version: &str) -> (&str, Option<&str>) {
        let version = version.split('+').next().unwrap_or("");
        match version.split_once('-') { Some((core, pre)) => (core, Some(pre)), None => (version, None) }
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
        (Some(a), Some(b)) => compare_prerelease(a, b),
    }
}

fn compare_prerelease(a: &str, b: &str) -> Ordering {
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

/// 清单里的版本是哪种：`x.y.z`（正式版）或 `x.y.z-<几段>`（候选版）。`None`：不是版本号
fn version_kind(version: &str) -> Option<Channel> {
    let (core, pre) = match version.split_once('-') { Some((core, pre)) => (core, Some(pre)), None => (version, None) };
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    if core.split('.').count() != 3 || !core.split('.').all(digits) {
        return None;
    }
    match pre {
        None => Some(Channel::Stable),
        Some(pre) if pre.split('.').all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')) => Some(Channel::Dev),
        Some(_) => None,
    }
}

/// 收哪些版本（设置 → 关于 → 更新渠道）。正式版：只读 `latest.json`。测试版：还读 `latest-dev.json`，哪个新用哪个
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Channel {
    #[default]
    Stable,
    Dev,
}

impl Channel {
    fn name(self) -> &'static str {
        match self { Channel::Stable => "stable", Channel::Dev => "dev" }
    }

    pub fn file(self) -> &'static str {
        if cfg!(target_os = "macos") {
            match self { Channel::Stable => "latest-mac.json", Channel::Dev => "latest-mac-dev.json" }
        } else {
            match self { Channel::Stable => "latest.json", Channel::Dev => "latest-dev.json" }
        }
    }

    /// 这个渠道的客户端收不收 `other` 渠道的清单
    fn takes(self, other: Channel) -> bool {
        self == Channel::Dev || other == Channel::Stable
    }
}

fn hex_bytes<const N: usize>(text: &str) -> Option<[u8; N]> {
    let text = text.trim();
    if text.len() != N * 2 || !text.is_ascii() {
        return None;
    }
    let mut out = [0u8; N];
    for (at, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[at * 2..at * 2 + 2], 16).ok()?;
    }
    Some(out)
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// 64 位十六进制写的公钥
pub fn parse_key(text: &str) -> Result<VerifyingKey, String> {
    let bytes = hex_bytes::<32>(text).ok_or("更新公钥不是 64 位十六进制")?;
    VerifyingKey::from_bytes(&bytes).map_err(|_| "更新公钥不是 ed25519 公钥".to_string())
}

/// 升级包的后缀：Windows 是安装程序，Mac 是压成 zip 的 Stoat.app。清单里的升级包不是这个后缀就不收，
/// 所以 Windows 的清单放错到 Mac 的位置（或者反过来）只会被忽略
pub const PACKAGE_EXT: &str = if cfg!(target_os = "macos") { ".zip" } else { ".exe" };
/// 提示里怎么叫升级包：Mac 上没有安装程序
const PKG: &str = if cfg!(target_os = "macos") { "新版本" } else { "安装程序" };

/// 清单里的一个文件
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileEntry {
    /// 相对更新服务器的地址：`releases/<ver>/Stoat-Setup-<ver>.exe`。没有 `url` 时从这里下载（0.2.8 及以前只认它）
    pub path: String,
    /// 安装程序的完整地址（发布脚本总是写）。有就从这里下载；老版本不认这一项，照旧用 `path`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub product: String,
    /// 正式版 `"stable"`，候选版 `"dev"`
    pub channel: String,
    pub version: String,
    pub date: String,
    pub notes: String,
    pub package: FileEntry,
}

#[derive(Deserialize)]
struct Envelope {
    manifest: String,
    signature: String,
}

/// 只能是更新服务器下面的路径：普通名字用 "/" 连起来，没有 ".."、没有协议、没有查询参数
fn safe_path(path: &str) -> bool {
    !path.is_empty() && path.split('/').all(|part| !part.is_empty() && part != "." && part != ".." && part.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte)))
}

/// 清单里安装程序的完整地址：HTTPS（测试可以是本机的 HTTP），不带用户名、查询参数、#，指向一个 .exe（Mac 是 .zip）
fn package_url(text: &str) -> Option<reqwest::Url> {
    if !text.bytes().all(|byte| byte.is_ascii_graphic()) {
        return None;
    }
    let url = reqwest::Url::parse(text).ok()?;
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() || !url.path().ends_with(PACKAGE_EXT) {
        return None;
    }
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    match url.scheme() {
        "https" => Some(url),
        "http" if loopback => Some(url),
        _ => None,
    }
}

/// 先核对签名，再读清单、检查内容。只收 `channels` 里的渠道：按 `latest.json` 取来的必须说 stable，按
/// `latest-dev.json` 取来的必须说 dev，之前存下的必须是现在的渠道收的。stable 配正式版的版本号，dev 配候选版的
pub fn open_envelope(bytes: &[u8], key: &VerifyingKey, channels: &[Channel]) -> Result<Manifest, String> {
    let envelope: Envelope = serde_json::from_slice(bytes).map_err(|_| "更新信息的格式不对")?;
    let signature = hex_bytes::<64>(&envelope.signature).ok_or("更新信息没有有效的签名")?;
    key.verify_strict(envelope.manifest.as_bytes(), &Signature::from_bytes(&signature)).map_err(|_| "更新信息的签名不对，已忽略")?;
    let manifest: Manifest = serde_json::from_str(&envelope.manifest).map_err(|_| "更新信息的内容不对")?;
    let channel = [Channel::Stable, Channel::Dev].into_iter().find(|channel| channel.name() == manifest.channel);
    if manifest.product != "stoat" || channel.is_none() {
        return Err("更新信息不是给 Stoat 的".into());
    }
    if version_kind(&manifest.version) != channel {
        return Err("更新信息里的版本号不对".into());
    }
    if !channels.iter().any(|&wanted| Some(wanted) == channel) {
        return Err("更新信息不是给这个更新渠道的".into());
    }
    if !safe_path(&manifest.package.path) || manifest.package.size == 0 || hex_bytes::<32>(&manifest.package.sha256).is_none() || !manifest.package.path.ends_with(PACKAGE_EXT) {
        return Err(format!("更新信息里的{PKG}不对"));
    }
    if manifest.package.url.as_deref().is_some_and(|url| package_url(url).is_none()) {
        return Err(format!("更新信息里的{PKG}地址不对"));
    }
    Ok(manifest)
}

/// 更新服务器的地址：要 HTTPS，或者本机的 HTTP（测试）
pub fn base_url(text: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(text.trim_end_matches('/')).map_err(|_| format!("更新地址不对：{text}"))?;
    // 拼请求地址时会丢掉查询参数、片段；用户名密码不该写在地址里
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err(format!("更新地址不能带用户名、查询参数或者 #：{text}"));
    }
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    match url.scheme() {
        "https" => Ok(url),
        "http" if loopback => Ok(url),
        _ => Err(format!("更新地址要是 HTTPS：{text}")),
    }
}

/// `<base>/<path>`
pub fn join_url(base: &reqwest::Url, path: &str) -> reqwest::Url {
    let mut url = base.clone();
    url.set_query(None);
    let joined = format!("{}/{}", url.path().trim_end_matches('/'), path);
    url.set_path(&joined);
    url
}

/// 取清单用的地址：在 `<base>/<path>` 后面加一个每次都不一样的 `?t=`，让 CDN 节点当成新地址去源站拿，
/// 不会给出节点上缓存着的旧清单。只用在清单上，安装包的地址不加（安装包按版本号分目录，不会变）
pub fn fresh_url(base: &reqwest::Url, path: &str) -> reqwest::Url {
    use std::sync::atomic::{AtomicU64, Ordering as Atomic};
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let mut url = join_url(base, path);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_nanos());
    let count = COUNT.fetch_add(1, Atomic::Relaxed);
    url.set_query(Some(&format!("t={nanos:x}-{count:x}")));
    url
}

/// 文件的 SHA-256，十六进制
pub fn file_sha256(path: &Path) -> std::io::Result<String> {
    reader_sha256(&mut std::fs::File::open(path)?)
}

/// 打开要运行的安装程序：不是链接，别的进程在这个句柄关掉之前改不了、删不了、换不了它（Windows 上只允许别人读）
pub fn open_locked(path: &Path) -> std::io::Result<std::fs::File> {
    if std::fs::symlink_metadata(path)?.file_type().is_symlink() {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "安装程序是个链接"));
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_SHARE_READ：不给写和删除（改名也算删除）；FILE_FLAG_OPEN_REPARSE_POINT：不跟着重解析点走
        options.share_mode(0x1).custom_flags(0x0020_0000);
    }
    let file = options.open(path)?;
    if !file.metadata()?.is_file() {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "安装程序不是普通文件"));
    }
    Ok(file)
}

/// 读本机的清单，超过上限就不读
fn read_limited(path: &Path) -> std::io::Result<Vec<u8>> {
    let file = std::fs::File::open(path)?;
    let mut bytes = Vec::new();
    file.take(MANIFEST_LIMIT as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > MANIFEST_LIMIT {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "清单太大"));
    }
    Ok(bytes)
}

fn reader_sha256(file: &mut impl Read) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    Ok(hex(&hash.finalize()))
}

/// 启动安装程序的参数：等这个客户端退出，开着窗口更新，再启动客户端（installer/src/main.rs）
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub fn apply_args(pid: u32) -> Vec<String> {
    vec!["--update".into(), "--wait".into(), pid.to_string(), "--launch".into()]
}

// ---- 给界面看的 ------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Phase {
    /// 还没看过，或者看了但悄悄失败了
    Idle,
    UpToDate,
    /// 有新版本还没下（自动下载关着，或者下载失败了）
    Available,
    Downloading,
    /// 下好了、核对过：可以「重启更新」
    Ready,
}

/// 新版本，界面上显示的样子
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Offer {
    pub version: String,
    pub date: String,
    pub notes: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    pub current: String,
    pub auto: bool,
    pub channel: Channel,
    /// 是用安装程序装的，能换上新版本（开发版、旧的 MSI 版只能看）
    pub can_apply: bool,
    /// `can_apply` 为假的具体原因（Mac 上分「不在应用程序文件夹」和「没有写权限」）
    pub cannot_apply: Option<String>,
    pub checking: bool,
    /// 上次连上更新服务器的时间，1970 年以来的毫秒
    pub checked_at: Option<u64>,
    pub phase: Phase,
    pub offer: Option<Offer>,
    pub received: u64,
    pub total: u64,
    /// 上次检查为什么没成。只在设置 → 关于里用小字显示
    pub check_error: Option<String>,
    /// 下载或者核对为什么失败
    pub download_error: Option<String>,
}

/// `update.json`：开关、渠道，以及安装程序核对失败的那份清单的签名（免得服务器上一个坏文件每次启动都重下）
#[derive(Default, Serialize, Deserialize)]
struct Settings {
    auto: bool,
    #[serde(default)]
    channel: Channel,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rejected: Option<String>,
}

/// 请求失败，用几个字说：最里面那层原因（证书、连接被拒）才说明问题
fn reach_error(error: &reqwest::Error) -> String {
    let mut cause: &dyn std::error::Error = error;
    while let Some(next) = cause.source() {
        cause = next;
    }
    let short: String = cause.to_string().chars().take(200).collect();
    if error.is_timeout() { "连不上更新服务器（超时）".into() } else { format!("连不上更新服务器（{short}）") }
}

pub struct Config {
    pub base: reqwest::Url,
    /// 没有就不检查（这个版本没带发布公钥）
    pub key: Option<VerifyingKey>,
    pub current: String,
    /// `%LOCALAPPDATA%\com.nyaasuki.stoat`
    pub data: PathBuf,
    pub can_apply: bool,
    /// 不能自动更新的原因，界面上显示；没有就用通用的说法（Windows：不是用安装程序装的）
    pub cannot_apply: Option<String>,
}

struct Inner {
    state: UpdateState,
    envelope: Option<Vec<u8>>,
    manifest: Option<Manifest>,
    /// 安装程序核对失败的那份清单的签名：自动检查不再下它，直到清单变了或者用户按「检查更新」
    rejected: Option<String>,
}

pub type Notify = Box<dyn Fn(&UpdateState) + Send + Sync>;

pub struct Updater {
    config: Config,
    http: reqwest::Client,
    inner: Mutex<Inner>,
    /// 一次只做一件事：检查或者下载
    work: tokio::sync::Mutex<()>,
    notify: Notify,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as u64)
}

fn package_name(version: &str) -> String {
    if cfg!(target_os = "macos") { format!("Stoat-{version}-mac.zip") } else { format!("Stoat-Setup-{version}.exe") }
}

impl Updater {
    pub fn new(config: Config, notify: Notify) -> Result<Arc<Self>, String> {
        let http = reqwest::Client::builder()
            .user_agent("Stoat")
            .connect_timeout(Duration::from_secs(15))
            .https_only(config.base.scheme() == "https")
            .build()
            .map_err(|error| error.to_string())?;
        let settings: Option<Settings> = std::fs::read(config.data.join("update.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
        let state = UpdateState {
            current: config.current.clone(),
            auto: settings.as_ref().is_none_or(|settings| settings.auto),
            channel: settings.as_ref().map_or_else(Channel::default, |settings| settings.channel),
            can_apply: config.can_apply,
            cannot_apply: config.cannot_apply.clone(),
            checking: false,
            checked_at: None,
            phase: Phase::Idle,
            offer: None,
            received: 0,
            total: 0,
            check_error: None,
            download_error: None,
        };
        let rejected = settings.and_then(|settings| settings.rejected);
        Ok(Arc::new(Self { config, http, inner: Mutex::new(Inner { state, envelope: None, manifest: None, rejected }), work: tokio::sync::Mutex::new(()), notify }))
    }

    pub fn dir(&self) -> PathBuf {
        self.config.data.join("updates")
    }

    pub fn state(&self) -> UpdateState {
        self.inner.lock().unwrap().state.clone()
    }

    fn change(&self, edit: impl FnOnce(&mut UpdateState)) {
        let state = {
            let mut inner = self.inner.lock().unwrap();
            edit(&mut inner.state);
            inner.state.clone()
        };
        (self.notify)(&state);
    }

    fn offer_of(manifest: &Manifest) -> Offer {
        Offer { version: manifest.version.clone(), date: manifest.date.clone(), notes: manifest.notes.clone(), size: manifest.package.size }
    }

    /// 开关自动下载。返回现在要不要开始下载（有新版本等着）
    pub fn set_auto(&self, auto: bool) -> Result<bool, String> {
        self.change(|state| state.auto = auto);
        self.save()?;
        let state = self.state();
        Ok(auto && state.phase == Phase::Available && state.download_error.is_none())
    }

    /// 换渠道。正在检查或下载时不让换。换回正式版时，已经找到或下好的候选版丢掉。返回渠道变了没有（变了就再检查一次）
    pub fn set_channel(&self, channel: Channel) -> Result<bool, String> {
        let Ok(_work) = self.work.try_lock() else { return Err("正在检查或下载更新，等它结束再换渠道".into()) };
        if self.state().channel == channel {
            return Ok(false);
        }
        self.change(|state| state.channel = channel);
        self.save()?;
        let drop = {
            let mut inner = self.inner.lock().unwrap();
            let held = inner.manifest.as_ref().and_then(|manifest| version_kind(&manifest.version));
            let drop = held.is_some_and(|held| !channel.takes(held));
            if drop {
                inner.manifest = None;
                inner.envelope = None;
            }
            drop
        };
        if drop {
            self.clean(&[]);
            self.change(|state| {
                state.phase = Phase::Idle;
                state.offer = None;
                state.received = 0;
                state.total = 0;
                state.download_error = None;
            });
        }
        Ok(true)
    }

    fn channels(&self) -> &'static [Channel] {
        match self.state().channel {
            Channel::Stable => &[Channel::Stable],
            Channel::Dev => &[Channel::Stable, Channel::Dev],
        }
    }

    fn save(&self) -> Result<(), String> {
        let settings = {
            let inner = self.inner.lock().unwrap();
            Settings { auto: inner.state.auto, channel: inner.state.channel, rejected: inner.rejected.clone() }
        };
        let file = self.config.data.join("update.json");
        std::fs::create_dir_all(&self.config.data).and_then(|()| std::fs::write(&file, serde_json::to_vec(&settings).unwrap())).map_err(|error| error.to_string())
    }

    /// 删掉 updates 文件夹里除了 `keep` 以外的东西
    fn clean(&self, keep: &[&str]) {
        let Ok(entries) = std::fs::read_dir(self.dir()) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !keep.contains(&name.as_str()) {
                let _ = if entry.path().is_dir() { std::fs::remove_dir_all(entry.path()) } else { std::fs::remove_file(entry.path()) };
            }
        }
    }

    /// 启动时：之前下好的安装程序，如果信封还对、比现在的版本新、渠道收它、字节也还对，就直接是「可以重启更新」；
    /// 别的都删掉（已经装上的、跳过的版本、换回正式版以后的候选版）。没下完的留着下次续传
    pub async fn restore(self: &Arc<Self>) {
        let _work = self.work.lock().await;
        let Some(key) = self.config.key else { return };
        let me = self.clone();
        let channels = self.channels();
        let found = tokio::task::spawn_blocking(move || -> Option<(Vec<u8>, Manifest)> {
            let bytes = read_limited(&me.dir().join("latest.json")).ok()?;
            let manifest = open_envelope(&bytes, &key, channels).ok()?;
            if compare_versions(&manifest.version, &me.config.current) != Ordering::Greater {
                return None;
            }
            let package = me.dir().join(package_name(&manifest.version));
            let sized = std::fs::metadata(&package).is_ok_and(|meta| meta.len() == manifest.package.size);
            (sized && file_sha256(&package).ok()? == manifest.package.sha256.to_ascii_lowercase()).then_some((bytes, manifest))
        })
        .await
        .ok()
        .flatten();
        match found {
            Some((bytes, manifest)) => {
                let name = package_name(&manifest.version);
                self.clean(&["latest.json", &name]);
                let offer = Self::offer_of(&manifest);
                {
                    let mut inner = self.inner.lock().unwrap();
                    inner.envelope = Some(bytes);
                    inner.manifest = Some(manifest);
                }
                self.change(|state| {
                    state.phase = Phase::Ready;
                    state.received = offer.size;
                    state.total = offer.size;
                    state.offer = Some(offer);
                });
            }
            None => {
                let parts: Vec<String> = std::fs::read_dir(self.dir()).into_iter().flatten().flatten().map(|entry| entry.file_name().to_string_lossy().into_owned()).filter(|name| name.ends_with(&format!("{PACKAGE_EXT}.part"))).collect();
                self.clean(&parts.iter().map(String::as_str).collect::<Vec<_>>());
            }
        }
    }

    /// 去服务器上看。`manual`：用户按了「检查更新」，之前核对失败的安装程序也再试。开着自动下载时，有新版本就开始下
    pub async fn check(self: &Arc<Self>, manual: bool) {
        let Some(key) = self.config.key else {
            self.change(|state| state.check_error = Some("这个版本没有带发布公钥，不能检查更新".into()));
            return;
        };
        let Ok(work) = self.work.try_lock() else { return };
        self.change(|state| state.checking = true);
        let result = match self.state().channel {
            Channel::Stable => self.fetch_manifest(&key, Channel::Stable).await.map(|found| (found, None)).map_err(|failed| failed.message),
            Channel::Dev => {
                let (stable, dev) = tokio::join!(self.fetch_manifest(&key, Channel::Stable), self.fetch_manifest(&key, Channel::Dev));
                pick_newer(stable, dev)
            }
        };
        match result {
            Err(message) => {
                self.change(|state| {
                    state.checking = false;
                    state.check_error = Some(message);
                });
                return;
            }
            Ok(((bytes, manifest), note)) => {
                // 已经拿到过（或者下好了）更新的版本：服务器或镜像这次给了旧的清单（可能是重放的），不拿它换掉新的
                let known = self.inner.lock().unwrap().manifest.as_ref().map(|known| known.version.clone());
                if known.is_some_and(|known| compare_versions(&known, &manifest.version) == Ordering::Greater) {
                    self.change(|state| {
                        state.checking = false;
                        state.check_error = note;
                        state.checked_at = Some(now_ms());
                    });
                    drop(work);
                    let (auto, phase) = {
                        let state = self.state();
                        (state.auto, state.phase)
                    };
                    let rejected = self.inner.lock().unwrap().rejected.clone();
                    if phase == Phase::Available && (auto || manual) && (rejected.is_none() || rejected != self.signature()) {
                        self.download().await;
                    }
                    return;
                }
                if compare_versions(&manifest.version, &self.config.current) != Ordering::Greater {
                    self.clean(&[]);
                    {
                        let mut inner = self.inner.lock().unwrap();
                        inner.envelope = None;
                        inner.manifest = None;
                    }
                    self.change(|state| {
                        state.checking = false;
                        state.check_error = note;
                        state.checked_at = Some(now_ms());
                        state.phase = Phase::UpToDate;
                        state.offer = None;
                        state.download_error = None;
                    });
                    return;
                }
                let same = self.inner.lock().unwrap().manifest.as_ref() == Some(&manifest);
                let offer = Self::offer_of(&manifest);
                let mut cleared = false;
                {
                    let mut inner = self.inner.lock().unwrap();
                    if manual && inner.rejected.is_some() {
                        inner.rejected = None;
                        cleared = true;
                    }
                    inner.envelope = Some(bytes);
                    inner.manifest = Some(manifest);
                }
                if cleared {
                    let _ = self.save();
                }
                self.change(|state| {
                    state.checking = false;
                    state.check_error = note;
                    state.checked_at = Some(now_ms());
                    if !(same && state.phase == Phase::Ready) {
                        if state.phase != Phase::Downloading {
                            state.phase = Phase::Available;
                        }
                        state.total = offer.size;
                        if !same {
                            state.download_error = None;
                        }
                    }
                    state.offer = Some(offer);
                });
            }
        }
        drop(work);
        let (auto, phase) = {
            let state = self.state();
            (state.auto, state.phase)
        };
        let rejected = self.inner.lock().unwrap().rejected.clone();
        if phase == Phase::Available && (auto || manual) && (rejected.is_none() || rejected != self.signature()) {
            self.download().await;
        }
    }

    fn signature(&self) -> Option<String> {
        let inner = self.inner.lock().unwrap();
        inner.envelope.as_ref().and_then(|bytes| serde_json::from_slice::<Envelope>(bytes).ok()).map(|envelope| envelope.signature)
    }

    /// 从服务器取一个渠道的清单，清单必须说是这个渠道的
    async fn fetch_manifest(&self, key: &VerifyingKey, channel: Channel) -> Result<(Vec<u8>, Manifest), Unread> {
        let failed = |message: String| Unread { message, missing: false };
        // 不要缓存：请 CDN 和中间的代理回源站拿最新的清单
        let get = |url: reqwest::Url| async move {
            let request = self.http.get(url).header(reqwest::header::CACHE_CONTROL, "no-cache").header(reqwest::header::PRAGMA, "no-cache");
            tokio::time::timeout(Duration::from_secs(30), request.send())
                .await
                .map_err(|_| failed("连不上更新服务器（超时）".into()))?
                .map_err(|error| failed(reach_error(&error)))
        };
        let mut response = get(fresh_url(&self.config.base, channel.file())).await?;
        // 带 ?t= 的地址被拒（CDN 鉴权、防火墙规则不认参数之类）：用原来不带参数的地址再试一次，
        // 最坏也只是回到可能拿到旧缓存，不会把检查更新堵死
        if !response.status().is_success() {
            response = get(join_url(&self.config.base, channel.file())).await?;
        }
        let status = response.status().as_u16();
        if !response.status().is_success() {
            return Err(Unread { message: format!("更新服务器没有给出更新信息（HTTP {status}）"), missing: matches!(status, 403 | 404) });
        }
        let too_big = || failed("更新信息太大，已忽略".into());
        if response.content_length().is_some_and(|length| length > MANIFEST_LIMIT as u64) {
            return Err(too_big());
        }
        // 一块一块读，超过上限马上停，不先把整个响应放进内存
        let mut bytes: Vec<u8> = Vec::new();
        let read = async {
            while let Some(chunk) = response.chunk().await.map_err(|_| failed("读取更新信息失败".into()))? {
                if bytes.len() + chunk.len() > MANIFEST_LIMIT {
                    return Err(too_big());
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(())
        };
        tokio::time::timeout(Duration::from_secs(30), read).await.map_err(|_| failed("读取更新信息超时".into()))??;
        let manifest = open_envelope(&bytes, key, &[channel]).map_err(failed)?;
        Ok((bytes, manifest))
    }

    /// 下载新版本的安装程序（接着已有的续传），再核对大小和 SHA-256。只留核对通过的，旁边放着它的信封
    pub async fn download(self: &Arc<Self>) {
        let Ok(_work) = self.work.try_lock() else { return };
        let (manifest, envelope) = {
            let inner = self.inner.lock().unwrap();
            match (&inner.manifest, &inner.envelope, inner.state.phase) {
                (Some(manifest), Some(envelope), Phase::Available) => (manifest.clone(), envelope.clone()),
                _ => return,
            }
        };
        let dir = self.dir();
        let name = package_name(&manifest.version);
        let part = dir.join(format!("{name}.part"));
        let target = dir.join(&name);
        if let Err(error) = std::fs::create_dir_all(&dir) {
            self.change(|state| state.download_error = Some(format!("建不了下载文件夹：{error}")));
            return;
        }
        // 别的版本的文件现在删；这个版本没下完的接着下
        self.clean(&[&format!("{name}.part")]);
        let have = std::fs::metadata(&part).map_or(0, |meta| meta.len());
        self.change(|state| {
            state.phase = Phase::Downloading;
            state.received = have;
            state.total = manifest.package.size;
            state.download_error = None;
        });

        // 清单写了完整地址就用它，没写就在更新地址下面按相对路径找
        let url = manifest.package.url.as_deref().and_then(package_url).unwrap_or_else(|| join_url(&self.config.base, &manifest.package.path));
        let mut outcome: Result<(), Fetch> = Err(Fetch::Retry(String::new()));
        for attempt in 0..=RESUMES {
            if attempt > 0 {
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            outcome = self.fetch_into(&url, &part, manifest.package.size).await;
            match &outcome {
                Ok(()) => break,
                Err(Fetch::Retry(_)) => continue,
                Err(Fetch::Stop(_)) => break,
            }
        }
        if let Err(Fetch::Retry(message) | Fetch::Stop(message)) = outcome {
            self.change(|state| {
                state.phase = Phase::Available;
                state.download_error = Some(message);
            });
            return;
        }

        let check = part.clone();
        let hash = tokio::task::spawn_blocking(move || file_sha256(&check)).await.ok().and_then(Result::ok);
        if hash.as_deref() != Some(manifest.package.sha256.to_ascii_lowercase().as_str()) {
            let _ = std::fs::remove_file(&part);
            let signature = self.signature();
            self.inner.lock().unwrap().rejected = signature;
            let _ = self.save();
            self.change(|state| {
                state.phase = Phase::Available;
                state.received = 0;
                state.download_error = Some(format!("下载的{PKG}校验不对，已删除。下次检查不会再自动下它，可以按「检查更新」重试。"));
            });
            return;
        }
        let saved = std::fs::write(dir.join("latest.json"), &envelope).and_then(|()| std::fs::rename(&part, &target));
        if let Err(error) = saved {
            self.change(|state| {
                state.phase = Phase::Available;
                state.download_error = Some(format!("存不下{PKG}：{error}"));
            });
            return;
        }
        self.clean(&["latest.json", &name]);
        self.change(|state| {
            state.phase = Phase::Ready;
            state.received = manifest.package.size;
            state.download_error = None;
        });
    }

    /// 请求文件剩下的部分。对 Range 回 200 就从头来；回 416、或者 206 但不是从要的位置开始，也从头来
    async fn fetch_into(&self, url: &reqwest::Url, part: &Path, size: u64) -> Result<(), Fetch> {
        let mut have = std::fs::metadata(part).map_or(0, |meta| meta.len());
        if have > size {
            let _ = std::fs::remove_file(part);
            have = 0;
        }
        if have == size {
            return Ok(());
        }
        let mut request = self.http.get(url.clone());
        if have > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={have}-"));
        }
        let mut response = tokio::time::timeout(STALL, request.send()).await.map_err(|_| Fetch::Retry("下载超时".into()))?.map_err(|error| Fetch::Retry(reach_error(&error)))?;
        let status = response.status().as_u16();
        let append = match status {
            206 => {
                let start = response
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.strip_prefix("bytes "))
                    .and_then(|value| value.split('-').next())
                    .and_then(|value| value.parse::<u64>().ok());
                if start != Some(have) {
                    let _ = std::fs::remove_file(part);
                    return Err(Fetch::Retry("服务器返回的续传位置不对，重新下载".into()));
                }
                true
            }
            200 => false,
            416 => {
                let _ = std::fs::remove_file(part);
                return Err(Fetch::Retry("续传失败，重新下载".into()));
            }
            403 | 404 => return Err(Fetch::Stop(format!("更新服务器上没有这个{PKG}（HTTP {status}）"))),
            _ => return Err(Fetch::Retry(format!("下载失败（HTTP {status}）"))),
        };
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(append)
            .truncate(!append)
            .open(part)
            .await
            .map_err(|error| Fetch::Stop(format!("写不了下载文件：{error}")))?;
        let mut received = if append { have } else { 0 };
        let mut shown = received;
        let step = (size / 200).max(256 << 10);
        loop {
            let chunk = tokio::time::timeout(STALL, response.chunk()).await.map_err(|_| Fetch::Retry("下载中断（超时）".into()))?;
            match chunk {
                Ok(Some(bytes)) => {
                    if received + bytes.len() as u64 > size {
                        drop(file);
                        let _ = std::fs::remove_file(part);
                        return Err(Fetch::Stop(format!("下载的{PKG}比更新信息里说的大，已删除")));
                    }
                    file.write_all(&bytes).await.map_err(|error| Fetch::Stop(format!("写不了下载文件：{error}")))?;
                    received += bytes.len() as u64;
                    if received - shown >= step || received == size {
                        shown = received;
                        self.change(|state| state.received = received);
                    }
                }
                Ok(None) => break,
                Err(_) => {
                    let _ = file.flush().await;
                    self.change(|state| state.received = received);
                    return Err(Fetch::Retry("下载中断".into()));
                }
            }
        }
        file.flush().await.map_err(|error| Fetch::Stop(format!("写不了下载文件：{error}")))?;
        if received < size {
            return Err(Fetch::Retry("下载中断".into()));
        }
        Ok(())
    }

    /// 要启动的安装程序，启动前再核对一次信封和字节（它可能在文件夹里放了好几天）。返回的句柄锁着这个文件，
    /// 拿着它直到进程起来，核对过的字节就是运行的字节。`Err` 说明为什么不行；核对失败会回到「有新版本」，可以重新下
    pub async fn ready_package(self: &Arc<Self>) -> Result<(PathBuf, std::fs::File), String> {
        if !self.config.can_apply {
            return Err(self.config.cannot_apply.clone().unwrap_or_else(|| "这个副本不是用安装程序装的，不能自动更新".into()));
        }
        let key = self.config.key.ok_or("这个版本没有带发布公钥")?;
        let _work = self.work.lock().await;
        let me = self.clone();
        let channels = self.channels();
        let checked = tokio::task::spawn_blocking(move || {
            let bytes = read_limited(&me.dir().join("latest.json")).map_err(|_| "找不到下载好的更新".to_string())?;
            let manifest = open_envelope(&bytes, &key, channels)?;
            if compare_versions(&manifest.version, &me.config.current) != Ordering::Greater {
                return Err("下载好的更新不比现在的版本新".to_string());
            }
            let package = me.dir().join(package_name(&manifest.version));
            let mut file = open_locked(&package).map_err(|_| format!("找不到下载好的{PKG}"))?;
            let hash = reader_sha256(&mut file).map_err(|_| format!("读不了下载好的{PKG}"))?;
            if hash != manifest.package.sha256.to_ascii_lowercase() {
                drop(file);
                let _ = std::fs::remove_file(&package);
                return Err(format!("{PKG}校验不对，已删除；请重新检查更新"));
            }
            Ok((package, file))
        })
        .await
        .map_err(|error| error.to_string())
        .and_then(|result| result);
        if let Err(message) = &checked {
            self.failed_to_apply(message.clone());
        }
        checked
    }

    /// 安装程序用不了：界面上显示原因，并且可以重新下载
    pub fn failed_to_apply(&self, message: String) {
        self.change(|state| {
            state.phase = Phase::Available;
            state.received = 0;
            state.download_error = Some(message);
        });
    }
}

enum Fetch {
    /// 值得马上再试（连接断了）
    Retry(String),
    Stop(String),
}

/// 没取到清单。`missing`：服务器上没有这个文件（403 或 404），对 latest-dev.json 来说只是还没发过候选版
struct Unread {
    message: String,
    missing: bool,
}

type Found = (Vec<u8>, Manifest);

/// 测试版渠道从两个清单里挑：新的那个（版本一样时用正式版）。一个没取到不影响另一个；没取到的原因记成检查的
/// 提示，除了 latest-dev.json 不存在。两个都没取到：用正式版的原因
fn pick_newer(stable: Result<Found, Unread>, dev: Result<Found, Unread>) -> Result<(Found, Option<String>), String> {
    match (stable, dev) {
        (Ok(stable), Ok(dev)) => Ok((if compare_versions(&dev.1.version, &stable.1.version) == Ordering::Greater { dev } else { stable }, None)),
        (Ok(stable), Err(dev)) => Ok((stable, (!dev.missing).then(|| format!("{}（测试版）", dev.message)))),
        (Err(stable), Ok(dev)) => Ok((dev, Some(stable.message))),
        (Err(stable), Err(_)) => Err(stable.message),
    }
}

// ---- Tauri 命令 ------------------------------------------------------------------------------------------------

/// Mac 上换新版本：没有安装程序，自己把下好的 zip 解开、换掉正在运行的 Stoat.app，等这个进程退出后再打开它。
/// 只换 .app 本身，设置、登录都不在里面（登录在 secrets.json，见 lib.rs 的 secret）。新旧两个 .app 用同一张证书签名，系统给的麦克风权限才认得出是同一个程序
#[cfg(target_os = "macos")]
pub mod mac {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};

    const BUNDLE_ID: &str = "com.nyaasuki.stoat";

    /// 正在运行的 .app：`…/Stoat.app/Contents/MacOS/stoat-next` 往上三层
    pub fn bundle() -> Option<PathBuf> {
        let exe = std::env::current_exe().ok()?;
        let macos = exe.parent()?;
        let contents = macos.parent()?;
        let app = contents.parent()?;
        (macos.file_name()? == "MacOS" && contents.file_name()? == "Contents" && app.extension()? == "app").then(|| app.to_path_buf())
    }

    fn writable(path: &Path) -> bool {
        let Ok(text) = CString::new(path.as_os_str().as_bytes()) else { return false };
        // SAFETY: 传进去的是以 0 结尾的路径，access 不留着它
        unsafe { libc::access(text.as_ptr(), libc::W_OK) == 0 }
    }

    /// 能不能自己换：正式构建、在 .app 里、不是直接在下载文件夹里打开被系统挪到临时位置跑的（App Translocation）、
    /// 不在只读的 dmg 里、.app 和它所在的文件夹都能写。不能就返回给用户看的原因
    pub fn why_not() -> Option<String> {
        if cfg!(debug_assertions) {
            return Some("开发版不能自动更新。".into());
        }
        let place = "先把 Stoat 拖进「应用程序」文件夹，再从那里打开，以后就能自动更新了。直接在下载文件夹或安装盘里打开的只能看有没有新版本。";
        let Some(app) = bundle() else { return Some(place.into()) };
        let text = app.to_string_lossy();
        if text.contains("/AppTranslocation/") || text.starts_with("/Volumes/") && !app.parent().is_some_and(writable) {
            return Some(place.into());
        }
        if !writable(&app) || !app.parent().is_some_and(writable) {
            return Some(format!("你的账号没有权限替换 {}（可能是管理员装的），只能看有没有新版本。请管理员装新版本，或者把 Stoat 放到个人文件夹里的「应用程序」再打开。", app.display()));
        }
        None
    }

    /// 上次换版本时的旧 .app 和临时文件夹：脚本被打断（比如那一刻注销了）会留下，启动时删掉
    pub fn cleanup() {
        let Some(app) = bundle() else { return };
        let (Some(parent), Some(stem)) = (app.parent(), app.file_stem()) else { return };
        let stem = stem.to_string_lossy();
        for leftover in [format!(".{stem}-old"), format!(".{stem}-update")] {
            let _ = std::fs::remove_dir_all(parent.join(leftover));
        }
    }

    /// 正在运行的这个 .app 的指定要求（`identifier "…" and certificate leaf = H"…"`）。adhoc 签名的（cdhash）不算
    fn requirement(app: &Path) -> Option<String> {
        let output = Command::new("/usr/bin/codesign").args(["-d", "-r-"]).arg(app).stdin(Stdio::null()).output().ok()?;
        let text = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        let line = text.lines().find_map(|line| line.strip_prefix("designated => "))?.trim().to_string();
        line.contains("certificate leaf").then_some(line)
    }

    fn run(program: &str, args: &[&std::ffi::OsStr]) -> Result<String, String> {
        let output = Command::new(program).args(args).stdin(Stdio::null()).output().map_err(|error| format!("运行不了 {program}：{error}"))?;
        if output.status.success() {
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        } else {
            let err = String::from_utf8_lossy(&output.stderr);
            Err(format!("{program} 失败：{}", err.trim().chars().take(300).collect::<String>()))
        }
    }

    /// 解开 zip、核对、换上，再起一个等这个进程退出就打开新版本的小脚本。成功后调用方马上退出
    pub fn apply(zip: &Path, app: &Path, pid: u32) -> Result<(), String> {
        let parent = app.parent().ok_or("找不到 Stoat.app 所在的文件夹")?;
        let stem = app.file_stem().map_or_else(|| "Stoat".into(), |stem| stem.to_string_lossy().into_owned());
        let stage = parent.join(format!(".{stem}-update"));
        let old = parent.join(format!(".{stem}-old"));
        let _ = std::fs::remove_dir_all(&stage);
        let _ = std::fs::remove_dir_all(&old);
        std::fs::create_dir(&stage).map_err(|error| format!("在 {} 里建不了临时文件夹（{error}）；把 Stoat 拖进「应用程序」文件夹再试", parent.display()))?;
        let staged = (|| {
            // ditto 解 zip 会保留签名需要的扩展属性
            run("/usr/bin/ditto", &["-x".as_ref(), "-k".as_ref(), zip.as_os_str(), stage.as_os_str()])?;
            let mut apps = std::fs::read_dir(&stage).map_err(|error| error.to_string())?.flatten().map(|entry| entry.path()).filter(|path| path.extension().is_some_and(|ext| ext == "app"));
            let new = match (apps.next(), apps.next()) {
                (Some(one), None) => one,
                _ => return Err("升级包里应该正好有一个 .app".to_string()),
            };
            let plist = new.join("Contents/Info.plist");
            let id = run("/usr/bin/plutil", &["-extract".as_ref(), "CFBundleIdentifier".as_ref(), "raw".as_ref(), "-o".as_ref(), "-".as_ref(), plist.as_os_str()])?;
            if id != BUNDLE_ID {
                return Err(format!("升级包里的程序不是 Stoat（{id}）"));
            }
            run("/usr/bin/codesign", &["--verify".as_ref(), "--deep".as_ref(), "--strict".as_ref(), new.as_os_str()]).map_err(|error| format!("升级包的签名不对：{error}"))?;
            // 还要是同一张证书签的：换了证书，系统会当成另一个程序，麦克风权限都要重新给
            if let Some(requirement) = requirement(app) {
                let test = format!("={requirement}");
                run("/usr/bin/codesign", &["--verify".as_ref(), "-R".as_ref(), test.as_ref(), new.as_os_str()]).map_err(|_| "升级包不是用同一张证书签的，没有换".to_string())?;
            }
            Ok(new)
        })();
        let new = match staged {
            Ok(new) => new,
            Err(error) => {
                let _ = std::fs::remove_dir_all(&stage);
                return Err(error);
            }
        };
        // 换：旧的先挪开（正在运行的程序挪了也照样跑），新的放到原来的位置；第二步失败就挪回去
        if let Err(error) = std::fs::rename(app, &old) {
            let _ = std::fs::remove_dir_all(&stage);
            return Err(format!("挪不动现在的 Stoat.app（{error}）"));
        }
        if let Err(error) = std::fs::rename(&new, app) {
            let _ = std::fs::rename(&old, app);
            let _ = std::fs::remove_dir_all(&stage);
            return Err(format!("放不进新版本（{error}）"));
        }
        // 等这个进程退出再打开新版本，然后删掉旧的和临时文件夹。脚本自成一组，这边退出不会带走它。
        // 进程没了，LaunchServices 还要几百毫秒才记下「Stoat 退出了」；这期间 open 会当成「切到已经开着的那个」，什么都不启动
        // （实测碰到过）。所以多等一会儿、用 -n 一定新开一个，3 秒后还没起来就再开一次（单实例插件会合并多开的）
        let started = Command::new("/bin/sh")
            .arg("-c")
            .arg(r#"while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; sleep 0.5; /usr/bin/open -n "$2"; sleep 3; /usr/bin/pgrep -f "$2/Contents/MacOS/" >/dev/null || /usr/bin/open -n "$2"; shift 2; rm -rf "$@""#)
            .arg("stoat-update")
            .arg(pid.to_string())
            .arg(app)
            .arg(&old)
            .arg(&stage)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn();
        if let Err(error) = started {
            // 起不来就当没换过
            let _ = std::fs::rename(app, &new);
            let _ = std::fs::rename(&old, app);
            let _ = std::fs::remove_dir_all(&stage);
            return Err(format!("启动不了换版本的脚本：{error}"));
        }
        Ok(())
    }
}

pub mod commands {
    use std::sync::Arc;

    use tauri::{AppHandle, Emitter, Manager, State};

    use super::{base_url, parse_key, Channel, Config, UpdateState, Updater, CHECK_EVERY, RELEASE_KEY, UPDATE_BASE};

    pub struct Update(pub Arc<Updater>);

    /// 能不能换上新版本，不能的话原因（None 用界面上的通用说法）。Windows：程序旁边有安装清单（开发时跑的、旧的 MSI 版都没有）；
    /// Mac：能不能换掉 Stoat.app
    fn applicable() -> (bool, Option<String>) {
        #[cfg(target_os = "macos")]
        {
            let why = super::mac::why_not();
            if why.is_none() {
                super::mac::cleanup();
            }
            (why.is_none(), why)
        }
        #[cfg(not(target_os = "macos"))]
        (!cfg!(debug_assertions) && std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join("install-manifest.json").is_file())).unwrap_or(false), None)
    }

    /// 「重启更新」正在进行：连点两次不能起两次（Mac 上两次换 .app 会互相删掉对方的文件）
    static APPLYING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    /// 没开自动更新的原因（这个版本没配更新地址、或者启动更新出错），界面上「更新」一栏显示
    pub struct Unavailable(pub String);

    #[tauri::command]
    pub fn update_unavailable(app: AppHandle) -> Option<String> {
        app.try_state::<Unavailable>().map(|reason| reason.0.clone())
    }

    /// 启动时调用：建好 Updater，接上界面，开始定时检查。开不了就记下原因
    pub fn setup(app: &AppHandle) {
        if let Err(reason) = start(app) {
            eprintln!("自动更新没开：{reason}");
            app.manage(Unavailable(reason));
        }
    }

    fn start(app: &AppHandle) -> Result<(), String> {
        // 让构建标记一定留在程序里
        std::hint::black_box(super::BUILD_STAMP);
        let data = app.path().app_local_data_dir().map_err(|error| error.to_string())?;
        let url = std::env::var("STOAT_UPDATE_URL").unwrap_or_else(|_| UPDATE_BASE.into());
        // 没配更新地址的构建（别人从仓库自己编的）：不检查更新，界面上「更新」一栏说明这一点
        if url.trim().is_empty() {
            return Err("这个版本没有内置更新地址，不会自动更新。".into());
        }
        let base = base_url(&url)?;
        let key = parse_key(RELEASE_KEY).ok();
        let current = app.package_info().version.to_string();
        let emitter = app.clone();
        let updater = Updater::new(
            {
                let (can_apply, cannot_apply) = applicable();
                Config { base, key, current, data, can_apply, cannot_apply }
            },
            Box::new(move |state| {
                let _ = emitter.emit("update-state", state);
            }),
        )?;
        app.manage(Update(updater.clone()));
        tauri::async_runtime::spawn(async move {
            updater.restore().await;
            // 启动时先让别的事情跑一会儿
            tokio::time::sleep(std::time::Duration::from_secs(20)).await;
            loop {
                updater.check(false).await;
                tokio::time::sleep(CHECK_EVERY).await;
            }
        });
        Ok(())
    }

    #[tauri::command]
    pub fn update_state(update: State<'_, Update>) -> UpdateState {
        update.0.state()
    }

    #[tauri::command]
    pub async fn update_check(update: State<'_, Update>) -> Result<UpdateState, String> {
        let updater = update.0.clone();
        updater.check(true).await;
        Ok(updater.state())
    }

    #[tauri::command]
    pub async fn update_download(update: State<'_, Update>) -> Result<(), String> {
        let updater = update.0.clone();
        tauri::async_runtime::spawn(async move { updater.download().await });
        Ok(())
    }

    #[tauri::command]
    pub async fn update_set_auto(update: State<'_, Update>, auto: bool) -> Result<UpdateState, String> {
        let updater = update.0.clone();
        if updater.set_auto(auto)? {
            let again = updater.clone();
            tauri::async_runtime::spawn(async move { again.download().await });
        }
        Ok(updater.state())
    }

    #[tauri::command]
    pub async fn update_set_channel(update: State<'_, Update>, channel: Channel) -> Result<UpdateState, String> {
        let updater = update.0.clone();
        if updater.set_channel(channel)? {
            let again = updater.clone();
            tauri::async_runtime::spawn(async move { again.check(false).await });
        }
        Ok(updater.state())
    }

    /// 重启更新：界面先做完退出前的事（离开语音、清掉「正在玩」），再调这个。启动安装程序，然后退出
    #[tauri::command]
    pub async fn update_apply(app: AppHandle, update: State<'_, Update>) -> Result<(), String> {
        use std::sync::atomic::Ordering;
        if APPLYING.swap(true, Ordering::SeqCst) {
            return Err("正在更新，请稍等".into());
        }
        let updater = update.0.clone();
        let (package, lock) = match updater.ready_package().await {
            Ok(ready) => ready,
            Err(error) => {
                APPLYING.store(false, Ordering::SeqCst);
                return Err(error);
            }
        };
        #[cfg(target_os = "macos")]
        let started = match super::mac::bundle() {
            Some(app) => tauri::async_runtime::spawn_blocking(move || super::mac::apply(&package, &app, std::process::id())).await.map_err(|error| error.to_string()).and_then(|result| result),
            None => Err("找不到正在运行的 Stoat.app".to_string()),
        };
        #[cfg(not(target_os = "macos"))]
        let started = std::process::Command::new(&package).args(super::apply_args(std::process::id())).spawn().map_err(|error| format!("启动不了安装程序：{error}"));
        // 进程起来了（或者没起来）才放开文件
        drop(lock);
        match started {
            Ok(_) => {
                app.state::<crate::desktop::Desktop>().quitting.store(true, std::sync::atomic::Ordering::SeqCst);
                app.exit(0);
                Ok(())
            }
            Err(message) => {
                APPLYING.store(false, Ordering::SeqCst);
                updater.failed_to_apply(message.clone());
                Err(message)
            }
        }
    }
}

// 这些测试按 Windows 的升级包（.exe、latest.json）写的；Mac 的在下面 mac_tests
#[cfg(all(test, not(target_os = "macos")))]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn key() -> SigningKey {
        SigningKey::from_bytes(&[7u8; 32])
    }

    fn manifest() -> serde_json::Value {
        serde_json::json!({ "product": "stoat", "channel": "stable", "version": "0.2.1", "date": "2026-12-05", "notes": "### 新增\n\n- 自动升级",
            "package": { "path": "releases/0.2.1/Stoat-Setup-0.2.1.exe", "size": 1234, "sha256": "ab".repeat(32) } })
    }

    fn sealed(manifest: &serde_json::Value, with: &SigningKey) -> Vec<u8> {
        let text = manifest.to_string();
        let signature = with.sign(text.as_bytes());
        serde_json::to_vec(&serde_json::json!({ "manifest": text, "signature": hex(&signature.to_bytes()) })).unwrap()
    }

    const STABLE: &[Channel] = &[Channel::Stable];
    const BOTH: &[Channel] = &[Channel::Stable, Channel::Dev];

    fn dev_manifest() -> serde_json::Value {
        let mut value = manifest();
        value["channel"] = "dev".into();
        value["version"] = "0.2.2-rc.1".into();
        value["package"]["path"] = "releases/0.2.2-rc.1/Stoat-Setup-0.2.2-rc.1.exe".into();
        value
    }

    #[test]
    fn a_release_candidate_comes_before_its_release() {
        let order = ["0.1.9", "0.2.0-alpha", "0.2.0-rc.1", "0.2.0-rc.2", "0.2.0-rc.10", "0.2.0", "0.2.1-rc.1", "0.10.0"];
        for (at, a) in order.iter().enumerate() {
            for (other, b) in order.iter().enumerate() {
                assert_eq!(compare_versions(a, b), at.cmp(&other), "{a} against {b}");
            }
        }
    }

    #[test]
    fn versions_and_channels_go_together() {
        assert_eq!(version_kind("0.2.0"), Some(Channel::Stable));
        assert_eq!(version_kind("0.2.0-rc.1"), Some(Channel::Dev));
        for bad in ["0.2", "0.2.0.1", "v0.2.0", "0.2.0-", "0.2.0-rc..1", "0.2.0+1", ""] {
            assert_eq!(version_kind(bad), None, "{bad}");
        }
        assert!(!Channel::Stable.takes(Channel::Dev));
    }

    #[test]
    fn a_signed_manifest_is_read_and_a_changed_one_refused() {
        let good = sealed(&manifest(), &key());
        assert_eq!(open_envelope(&good, &key().verifying_key(), STABLE).unwrap().version, "0.2.1");
        let mut envelope: serde_json::Value = serde_json::from_slice(&good).unwrap();
        envelope["manifest"] = envelope["manifest"].as_str().unwrap().replace("1234", "1235").into();
        assert!(open_envelope(&serde_json::to_vec(&envelope).unwrap(), &key().verifying_key(), STABLE).unwrap_err().contains("签名"));
        assert!(open_envelope(&sealed(&manifest(), &SigningKey::from_bytes(&[9u8; 32])), &key().verifying_key(), STABLE).is_err(), "别人的钥匙签的");
        assert!(open_envelope(b"not json", &key().verifying_key(), STABLE).is_err());
    }

    #[test]
    fn a_dev_manifest_only_where_dev_is_wanted() {
        let dev = sealed(&dev_manifest(), &key());
        assert!(open_envelope(&dev, &key().verifying_key(), BOTH).is_ok());
        assert!(open_envelope(&dev, &key().verifying_key(), STABLE).unwrap_err().contains("渠道"));
        let mut value = manifest();
        value["version"] = "0.2.2-rc.1".into();
        assert!(open_envelope(&sealed(&value, &key()), &key().verifying_key(), BOTH).unwrap_err().contains("版本号"));
    }

    #[test]
    fn a_signed_manifest_that_says_the_wrong_things_is_refused() {
        let refuse = |edit: &dyn Fn(&mut serde_json::Value)| {
            let mut value = manifest();
            edit(&mut value);
            open_envelope(&sealed(&value, &key()), &key().verifying_key(), STABLE).is_err()
        };
        assert!(refuse(&|value| value["product"] = "mdshga".into()));
        assert!(refuse(&|value| value["package"]["path"] = "../../evil.exe".into()));
        assert!(refuse(&|value| value["package"]["path"] = "https://elsewhere.example/x.exe".into()));
        assert!(refuse(&|value| value["package"]["path"] = "releases/0.2.1/notes.txt".into()));
        assert!(refuse(&|value| value["package"]["sha256"] = "xyz".into()));
        assert!(refuse(&|value| value["package"]["size"] = 0.into()));
        // 完整地址：和更新地址一样的规矩，还要指向 .exe
        for bad in ["http://cdn.example/x.exe", "https://user:pw@cdn.example/x.exe", "https://cdn.example/x.exe?a=1", "https://cdn.example/x.exe#y", "https://cdn.example/x.txt", "ftp://cdn.example/x.exe", "releases/0.2.1/Stoat-Setup-0.2.1.exe", "https://cdn.example/a b.exe", ""] {
            assert!(refuse(&|value| value["package"]["url"] = bad.into()), "{bad}");
        }
        assert!(refuse(&|value| value["package"]["url"] = 7.into()));
        assert!(!refuse(&|value| value["package"]["url"] = "https://cdn.example/stoat/releases/0.2.1/Stoat-Setup-0.2.1.exe".into()));
        assert!(!refuse(&|value| value["package"]["url"] = "http://127.0.0.1:4000/cdn/Stoat-Setup-0.2.1.exe".into()));
        assert!(!refuse(&|value| value["package"]["url"] = serde_json::Value::Null), "写 null 等于没写");
        assert!(!refuse(&|_| {}));
    }

    /// publish.mjs（Node）签的信封这里读得了：两边签的是同样的字节
    #[test]
    fn an_envelope_signed_by_the_publish_script_is_read() {
        let fixture = include_bytes!("../tests/fixtures/update-latest.json");
        let key = parse_key(include_str!("../tests/fixtures/update-test-key.pub")).unwrap();
        let read = open_envelope(fixture, &key, STABLE).unwrap();
        assert_eq!(read.version, "0.2.1");
        assert!(read.notes.contains("自动升级"), "中文和换行都在");
        assert_eq!(read.package.url, None, "没写完整地址的老格式");
        // 发布脚本写了安装包完整地址的清单（安装包在 CDN、清单在自己的服务器上）
        let split = open_envelope(include_bytes!("../tests/fixtures/update-latest-split.json"), &parse_key(include_str!("../tests/fixtures/update-split-key.pub")).unwrap(), STABLE).unwrap();
        assert_eq!(split.package.url.as_deref(), Some("https://cdn.example/stoat/releases/0.2.9/Stoat-Setup-0.2.9.exe"));
        assert_eq!(split.package.path, "releases/0.2.9/Stoat-Setup-0.2.9.exe");
    }

    #[test]
    fn the_release_key_is_a_key_or_not_made_yet() {
        assert!(RELEASE_KEY.trim().is_empty() || parse_key(RELEASE_KEY).is_ok());
    }

    #[test]
    fn addresses() {
        assert!(UPDATE_BASE.is_empty() || base_url(UPDATE_BASE).is_ok());
        assert!(base_url("https://cdn.example/stoat").is_ok());
        assert!(base_url("http://127.0.0.1:4000/cdn").is_ok());
        assert!(base_url("http://example.com/cdn").is_err(), "HTTP 只能连本机");
        assert!(base_url("https://cdn.example/x?a=1").is_err());
        assert!(base_url("https://user:pw@cdn.example/x").is_err());
        assert!(base_url("https://cdn.example/x#y").is_err());
        let base = base_url("https://cdn.example/x/stoat/").unwrap();
        assert_eq!(join_url(&base, "latest.json").as_str(), "https://cdn.example/x/stoat/latest.json");
        let (one, two) = (fresh_url(&base, "latest.json"), fresh_url(&base, "latest.json"));
        assert!(one.as_str().starts_with("https://cdn.example/x/stoat/latest.json?t="), "{one}");
        assert_ne!(one, two, "每次都不一样");
        assert_eq!(base.query(), None, "配置里的地址不变");
    }

    #[test]
    fn the_dev_channel_takes_the_newer_of_the_two() {
        let found = |version: &str| -> Found {
            let mut value = if version.contains('-') { dev_manifest() } else { manifest() };
            value["version"] = version.into();
            (version.as_bytes().to_vec(), serde_json::from_value(value).unwrap())
        };
        let unread = |missing: bool| Unread { message: if missing { "没有".into() } else { "签名不对".into() }, missing };
        let version = |picked: Result<(Found, Option<String>), String>| picked.unwrap().0 .1.version;
        assert_eq!(version(pick_newer(Ok(found("0.2.0")), Ok(found("0.2.1-rc.1")))), "0.2.1-rc.1");
        assert_eq!(version(pick_newer(Ok(found("0.2.1")), Ok(found("0.2.1-rc.2")))), "0.2.1");
        assert_eq!(pick_newer(Ok(found("0.2.0")), Err(unread(true))).unwrap().1, None, "还没发过候选版：不提示");
        assert_eq!(pick_newer(Ok(found("0.2.0")), Err(unread(false))).unwrap().1.as_deref(), Some("签名不对（测试版）"));
    }

    /// 服务器收到的一个请求：地址（带查询参数），有没有带两个不缓存的头
    #[derive(Debug, Clone)]
    struct Seen {
        target: String,
        no_cache: bool,
        pragma: bool,
    }

    /// 一个小小的更新服务器：给文件，支持 Range；`cut` 让第一次下载只给一半就断开
    fn serve(files: Vec<(String, Vec<u8>)>, cut: bool) -> String {
        serve_logged(files, cut, false).0
    }

    /// 同上，另外记下收到的每个请求；`refuse_query` 让带查询参数的请求一律回 403（像开了鉴权的 CDN）
    fn serve_logged(files: Vec<(String, Vec<u8>)>, cut: bool, refuse_query: bool) -> (String, Arc<Mutex<Vec<Seen>>>) {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/cdn", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            let mut cut = cut;
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let target = line.split(' ').nth(1).unwrap_or("").to_string();
                let path = target.split('?').next().unwrap_or("").trim_start_matches("/cdn/").to_string();
                let mut range = None;
                let (mut no_cache, mut pragma) = (false, false);
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header).unwrap() <= 2 {
                        break;
                    }
                    let header = header.to_ascii_lowercase();
                    if let Some(value) = header.strip_prefix("range: bytes=") {
                        range = value.trim().trim_end_matches('-').parse::<usize>().ok();
                    }
                    no_cache |= header.trim() == "cache-control: no-cache";
                    pragma |= header.trim() == "pragma: no-cache";
                }
                let queried = target.contains('?');
                log.lock().unwrap().push(Seen { target, no_cache, pragma });
                let mut out = stream;
                if refuse_query && queried {
                    let _ = out.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                }
                let Some((_, body)) = files.iter().find(|(name, _)| *name == path) else {
                    let _ = out.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                };
                let start = range.unwrap_or(0);
                let head = if range.is_some() {
                    format!("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len() - 1, body.len(), body.len() - start)
                } else {
                    format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len())
                };
                let _ = out.write_all(head.as_bytes());
                if cut && path.ends_with(".exe") {
                    cut = false;
                    let _ = out.write_all(&body[start..start + (body.len() - start) / 2]);
                    continue;
                }
                let _ = out.write_all(&body[start..]);
            }
        });
        (address, seen)
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("stoat-update-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn package(version: &str, body: &[u8], with: &SigningKey) -> (String, Vec<u8>) {
        let mut value = if version.contains('-') { dev_manifest() } else { manifest() };
        value["version"] = version.into();
        value["package"] = serde_json::json!({ "path": format!("releases/{version}/Stoat-Setup-{version}.exe"), "size": body.len(), "sha256": hex(&Sha256::digest(body)) });
        (value["package"]["path"].as_str().unwrap().to_string(), sealed(&value, with))
    }

    fn updater(base: &str, data: &Path, current: &str) -> Arc<Updater> {
        let config = Config { base: base_url(base).unwrap(), key: Some(key().verifying_key()), current: current.into(), data: data.to_path_buf(), can_apply: true, cannot_apply: None };
        Updater::new(config, Box::new(|_| {})).unwrap()
    }

    #[tokio::test]
    async fn finds_downloads_resumes_and_keeps_a_newer_version() {
        let body: Vec<u8> = (0..300_000u32).map(|n| (n % 251) as u8).collect();
        let (path, envelope) = package("0.2.1", &body, &key());
        let (base, seen) = serve_logged(vec![("latest.json".into(), envelope), (path, body.clone())], true, false);
        let data = scratch("download");
        let up = updater(&base, &data, "0.2.0");
        up.check(false).await;
        let state = up.state();
        assert_eq!(state.phase, Phase::Ready, "{state:?}");
        assert_eq!(state.offer.as_ref().unwrap().version, "0.2.1");
        assert_eq!(std::fs::read(data.join("updates/Stoat-Setup-0.2.1.exe")).unwrap(), body, "断了一次，续传后完整");
        assert!(up.ready_package().await.is_ok());

        // 重新启动：下好的直接可以用
        let again = updater(&base, &data, "0.2.0");
        again.restore().await;
        assert_eq!(again.state().phase, Phase::Ready);
        // 装上以后（现在就是 0.2.1）：下好的删掉
        let installed = updater(&base, &data, "0.2.1");
        installed.restore().await;
        assert_eq!(installed.state().phase, Phase::Idle);
        assert!(!data.join("updates/Stoat-Setup-0.2.1.exe").exists());
        installed.check(false).await;
        assert_eq!(installed.state().phase, Phase::UpToDate);
        std::fs::remove_dir_all(data).unwrap();

        // 取清单：每次都带不缓存的头和一个不重样的 ?t=，绕过 CDN 节点上的旧缓存；安装包的请求原样不动
        let seen = seen.lock().unwrap().clone();
        let manifests: Vec<&Seen> = seen.iter().filter(|seen| seen.target.starts_with("/cdn/latest.json")).collect();
        assert!(manifests.len() >= 2, "{seen:?}");
        for request in &manifests {
            assert!(request.target.starts_with("/cdn/latest.json?t="), "{request:?}");
            assert!(request.no_cache && request.pragma, "{request:?}");
        }
        let targets: std::collections::HashSet<&str> = manifests.iter().map(|seen| seen.target.as_str()).collect();
        assert_eq!(targets.len(), manifests.len(), "每次的 ?t= 都不一样");
        let packages: Vec<&Seen> = seen.iter().filter(|seen| seen.target.ends_with(".exe")).collect();
        assert!(packages.len() >= 2, "断了一次再续传：{seen:?}");
        for request in &packages {
            assert_eq!(request.target, "/cdn/releases/0.2.1/Stoat-Setup-0.2.1.exe");
            assert!(!request.no_cache && !request.pragma, "{request:?}");
        }
    }

    /// 清单在自己的服务器上，安装包在别处（CDN）：按清单里的完整地址下载，不去清单服务器找安装包
    #[tokio::test]
    async fn the_package_comes_from_the_full_address_in_the_manifest() {
        let body: Vec<u8> = (0..50_000u32).map(|n| (n % 241) as u8).collect();
        let path = "releases/0.2.1/Stoat-Setup-0.2.1.exe".to_string();
        let (cdn, cdn_seen) = serve_logged(vec![(path.clone(), body.clone())], true, false);
        let mut value = manifest();
        value["package"] = serde_json::json!({ "path": path, "url": format!("{cdn}/{path}"), "size": body.len(), "sha256": hex(&Sha256::digest(&body)) });
        let (server, server_seen) = serve_logged(vec![("latest.json".into(), sealed(&value, &key()))], false, false);
        let data = scratch("full-address");
        let up = updater(&server, &data, "0.2.0");
        up.check(false).await;
        let state = up.state();
        assert_eq!(state.phase, Phase::Ready, "{state:?}");
        assert_eq!(std::fs::read(data.join("updates/Stoat-Setup-0.2.1.exe")).unwrap(), body, "断了一次，从 CDN 续传后完整");
        assert!(up.ready_package().await.is_ok());
        let server_seen = server_seen.lock().unwrap().clone();
        assert!(server_seen.iter().all(|seen| seen.target.starts_with("/cdn/latest.json?t=")), "清单服务器只被问了清单：{server_seen:?}");
        let cdn_seen = cdn_seen.lock().unwrap().clone();
        assert!(cdn_seen.len() >= 2 && cdn_seen.iter().all(|seen| seen.target == format!("/cdn/{path}") && !seen.no_cache), "{cdn_seen:?}");
        let _ = std::fs::remove_dir_all(data);

        // 0.2.8 及以前的客户端读同一份清单：它们的 FileEntry 没有 url，也没有 deny_unknown_fields，多出来的 url 被忽略，照旧用 path
        #[derive(Deserialize)]
        struct OldEntry {
            path: String,
            size: u64,
        }
        let old: OldEntry = serde_json::from_value(value["package"].clone()).unwrap();
        assert_eq!((old.path.as_str(), old.size), (path.as_str(), body.len() as u64));
    }

    /// 只会跳转的服务器：`/cdn/<路径>` 一律 302 到 `<to>/<路径>`（带着查询参数）
    fn redirect_to(to: String) -> (String, Arc<Mutex<Vec<String>>>) {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/cdn", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let target = line.split(' ').nth(1).unwrap_or("").to_string();
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header).unwrap() <= 2 {
                        break;
                    }
                }
                let rest = target.strip_prefix("/cdn").unwrap_or(&target).to_string();
                log.lock().unwrap().push(target);
                let _ = stream.write_all(format!("HTTP/1.1 302 Found\r\nLocation: {to}{rest}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
            }
        });
        (address, seen)
    }

    /// 0.2.9 到 0.2.12 编进去的更新地址是聊天服务器的 /update/，清单挪走以后那里跳转到新地方：
    /// 清单跟着跳转取到；清单没写完整地址时安装包也跟着跳转下载，断了照样续传
    #[tokio::test]
    async fn old_update_addresses_can_redirect() {
        let body: Vec<u8> = (0..200_000u32).map(|n| (n % 239) as u8).collect();
        let (path, envelope) = package("0.2.1", &body, &key());
        let (store, store_seen) = serve_logged(vec![("latest.json".into(), envelope), (path.clone(), body.clone())], true, false);
        let (old, old_seen) = redirect_to(store);
        let data = scratch("redirect");
        let up = updater(&old, &data, "0.2.0");
        up.check(false).await;
        let state = up.state();
        assert_eq!(state.phase, Phase::Ready, "{state:?}");
        assert_eq!(state.check_error, None);
        assert_eq!(std::fs::read(data.join("updates/Stoat-Setup-0.2.1.exe")).unwrap(), body, "断了一次，跟着跳转续传后完整");
        let old_seen = old_seen.lock().unwrap().clone();
        assert!(old_seen[0].starts_with("/cdn/latest.json?t="), "{old_seen:?}");
        assert!(old_seen.iter().filter(|target| **target == format!("/cdn/{path}")).count() >= 2, "{old_seen:?}");
        let store_seen = store_seen.lock().unwrap().clone();
        let manifest = &store_seen[0];
        assert!(manifest.target.starts_with("/cdn/latest.json?t=") && manifest.no_cache && manifest.pragma, "跳转后参数和不缓存的头都还在：{manifest:?}");
        let _ = std::fs::remove_dir_all(data);
    }

    #[tokio::test]
    async fn a_server_that_refuses_the_query_still_gives_the_manifest() {
        let body = vec![3u8; 4000];
        let (path, envelope) = package("0.2.1", &body, &key());
        let (base, seen) = serve_logged(vec![("latest.json".into(), envelope), (path, body)], false, true);
        let data = scratch("refuse-query");
        let up = updater(&base, &data, "0.2.0");
        up.check(false).await;
        let state = up.state();
        assert_eq!(state.offer.as_ref().map(|offer| offer.version.as_str()), Some("0.2.1"), "{state:?}");
        assert_eq!(state.check_error, None);
        let seen = seen.lock().unwrap().clone();
        let manifests: Vec<&str> = seen.iter().filter(|seen| seen.target.starts_with("/cdn/latest.json")).map(|seen| seen.target.as_str()).collect();
        assert_eq!(manifests.len(), 2, "带参数的被拒，再不带参数取一次：{seen:?}");
        assert!(manifests[0].starts_with("/cdn/latest.json?t="));
        assert_eq!(manifests[1], "/cdn/latest.json");
        assert!(seen.iter().filter(|seen| seen.target.starts_with("/cdn/latest.json")).all(|seen| seen.no_cache && seen.pragma));
        let _ = std::fs::remove_dir_all(data);
    }

    #[tokio::test]
    async fn a_package_that_does_not_match_is_dropped_and_not_fetched_again() {
        let body = vec![1u8; 5000];
        let (path, envelope) = package("0.2.1", &body, &key());
        let base = serve(vec![("latest.json".into(), envelope), (path, vec![2u8; 5000])], false);
        let data = scratch("mismatch");
        let up = updater(&base, &data, "0.2.0");
        up.check(false).await;
        let state = up.state();
        assert_eq!(state.phase, Phase::Available);
        assert!(state.download_error.unwrap().contains("校验不对"));
        assert!(!data.join("updates/Stoat-Setup-0.2.1.exe").exists());
        assert!(std::fs::read_to_string(data.join("update.json")).unwrap().contains("rejected"));
        std::fs::remove_dir_all(data).unwrap();
    }

    #[tokio::test]
    async fn a_manifest_signed_by_someone_else_is_ignored() {
        let body = vec![1u8; 100];
        let (path, envelope) = package("9.9.9", &body, &SigningKey::from_bytes(&[3u8; 32]));
        let base = serve(vec![("latest.json".into(), envelope), (path, body)], false);
        let data = scratch("forged");
        let up = updater(&base, &data, "0.2.0");
        up.check(false).await;
        let state = up.state();
        assert_eq!(state.phase, Phase::Idle);
        assert!(state.check_error.unwrap().contains("签名"));
        assert!(!data.join("updates").exists(), "什么都没下");
        let _ = std::fs::remove_dir_all(data);
    }

    #[tokio::test]
    async fn the_dev_channel_sees_release_candidates() {
        let (stable_path, stable) = package("0.2.0", b"stable", &key());
        let (dev_path, dev) = package("0.2.1-rc.1", b"candidate", &key());
        let base = serve(vec![("latest.json".into(), stable), ("latest-dev.json".into(), dev), (stable_path, b"stable".to_vec()), (dev_path, b"candidate".to_vec())], false);
        let data = scratch("channels");
        let up = updater(&base, &data, "0.2.0");
        up.check(false).await;
        assert_eq!(up.state().phase, Phase::UpToDate, "正式版渠道看不到候选版");
        assert_eq!(up.set_channel(Channel::Dev), Ok(true));
        up.check(false).await;
        assert_eq!(up.state().offer.unwrap().version, "0.2.1-rc.1");
        assert_eq!(up.state().phase, Phase::Ready);
        // 换回正式版：候选版丢掉
        assert_eq!(up.set_channel(Channel::Stable), Ok(true));
        assert_eq!(up.state().phase, Phase::Idle);
        assert!(!data.join("updates/Stoat-Setup-0.2.1-rc.1.exe").exists());
        std::fs::remove_dir_all(data).unwrap();
    }
    #[tokio::test]
    async fn an_older_manifest_replayed_later_keeps_the_newer_download() {
        let body = vec![7u8; 4000];
        let (path, envelope) = package("0.2.2", &body, &key());
        let base = serve(vec![("latest.json".into(), envelope), (path, body.clone())], false);
        let data = scratch("replay");
        let up = updater(&base, &data, "0.2.0");
        up.check(false).await;
        assert_eq!(up.state().phase, Phase::Ready);
        // 镜像这次给了旧一点的清单（签名也对）：不换掉已经下好的 0.2.2
        let (old_path, old) = package("0.2.1", &body, &key());
        let replay = serve(vec![("latest.json".into(), old), (old_path, body.clone())], false);
        let again = updater(&replay, &data, "0.2.0");
        again.restore().await;
        again.check(false).await;
        let state = again.state();
        assert_eq!(state.phase, Phase::Ready, "{state:?}");
        assert_eq!(state.offer.unwrap().version, "0.2.2");
        assert!(data.join("updates/Stoat-Setup-0.2.2.exe").exists());
        // 装上 0.2.2 以后，同样旧的清单只说已经是最新
        let installed = updater(&replay, &data, "0.2.2");
        installed.restore().await;
        installed.check(false).await;
        assert_eq!(installed.state().phase, Phase::UpToDate);
        std::fs::remove_dir_all(data).unwrap();
    }

    #[tokio::test]
    async fn a_manifest_bigger_than_the_limit_is_refused() {
        let base = serve(vec![("latest.json".into(), vec![b' '; MANIFEST_LIMIT + 10])], false);
        let data = scratch("big");
        let up = updater(&base, &data, "0.2.0");
        up.check(true).await;
        assert_eq!(up.state().check_error.as_deref(), Some("更新信息太大，已忽略"));
        let _ = std::fs::remove_dir_all(data);
    }

    #[tokio::test]
    async fn a_package_changed_after_download_is_not_started() {
        let body = vec![3u8; 3000];
        let (path, envelope) = package("0.2.1", &body, &key());
        let base = serve(vec![("latest.json".into(), envelope), (path, body)], false);
        let data = scratch("swap");
        let up = updater(&base, &data, "0.2.0");
        up.check(false).await;
        assert_eq!(up.state().phase, Phase::Ready);
        std::fs::write(data.join("updates/Stoat-Setup-0.2.1.exe"), vec![4u8; 3000]).unwrap();
        assert!(up.ready_package().await.is_err());
        assert_eq!(up.state().phase, Phase::Available, "核对失败以后可以重新下载");
        std::fs::remove_dir_all(data).unwrap();
    }
}

#[cfg(all(test, target_os = "macos"))]
mod mac_tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn sealed(path: &str) -> Vec<u8> {
        let text = serde_json::json!({ "product": "stoat", "channel": "stable", "version": "0.2.13", "date": "2026-12-17", "notes": "",
            "package": { "path": path, "size": 1234, "sha256": "ab".repeat(32) } })
        .to_string();
        let signature = SigningKey::from_bytes(&[7u8; 32]).sign(text.as_bytes());
        serde_json::to_vec(&serde_json::json!({ "manifest": text, "signature": hex(&signature.to_bytes()) })).unwrap()
    }

    #[test]
    fn mac_takes_only_its_own_zip() {
        let key = SigningKey::from_bytes(&[7u8; 32]).verifying_key();
        assert!(open_envelope(&sealed("releases/0.2.13/Stoat-0.2.13-mac.zip"), &key, &[Channel::Stable]).is_ok());
        assert!(open_envelope(&sealed("releases/0.2.13/Stoat-Setup-0.2.13.exe"), &key, &[Channel::Stable]).is_err(), "Windows 的清单 Mac 不收");
        assert_eq!(Channel::Stable.file(), "latest-mac.json");
        assert_eq!(Channel::Dev.file(), "latest-mac-dev.json");
        assert_eq!(package_name("0.2.13"), "Stoat-0.2.13-mac.zip");
        assert!(package_url("https://cdn.example/stoat/releases/0.2.13/Stoat-0.2.13-mac.zip").is_some());
        assert!(package_url("https://cdn.example/stoat/releases/0.2.13/Stoat-Setup-0.2.13.exe").is_none());
    }
}
