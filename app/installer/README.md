# Stoat 安装程序

一个文件的安装程序：`Stoat-Setup-<版本>.exe`。自己写的 Rust 程序，后面接着压缩好的客户端，用系统的 WebView2 画窗口；
装好后留一份不带内容的副本当卸载程序。做法照搬 MDSHGA 的安装程序，不用 Tauri 自带的 MSI / NSIS。

装好以后：

| 位置 | 放什么 |
|---|---|
| `%LOCALAPPDATA%\Stoat\Stoat.exe` | 客户端（界面、降噪模型、游戏表都在程序里） |
| `%LOCALAPPDATA%\Stoat\uninstall.exe` | 卸载程序 |
| `%LOCALAPPDATA%\Stoat\install-manifest.json` | 版本和写过的每个文件，卸载按它删 |
| `HKCU\...\Uninstall\Stoat` | 「设置 → 应用」里的记录 |
| 开始菜单、桌面 | `Stoat.lnk` |

数据不在安装文件夹里：本机设置在 `%LOCALAPPDATA%\com.nyaasuki.stoat\`，登录在 Windows 凭据管理器。更新不碰它们；
卸载时勾上「同时清掉登录和本机设置」才删。

WebView2：没装就提示去下载（装不了）；装着但低于 118（旧版在中文系统上会把 12px 以下的字放大）就问要不要更新，
要的话运行编在安装程序里的微软常青引导程序（`scripts/build.mjs` 在 Windows 上下载并验过微软签名才编进去，没有就打开下载链接；
Windows 上下载或验签失败时构建直接停下报错，确定不带它出包要加 `--no-webview2`），
不更新照样装。客户端要求的更新（`--update`）不问，客户端启动时自己会提醒。

识别的情况：第一次安装、有旧数据（保留）、装着 Tauri 打的 MSI 旧版（先卸掉它，要管理员确认；不同意也照样装新版）、
从旧版本更新、重新安装同一版本、覆盖更新的版本、Stoat 正在运行（请先退出）。开机自启项指着旧位置时改成新位置。

## 构建

在 `app/` 里：

```bash
node installer/scripts/build.mjs
```

产物在 `installer/build/`（不进 git）：`Stoat-Setup-<版本>.exe` 和同名的 `.json`（大小、SHA-256）。
`--skip-app` 用 `src-tauri/target/release/stoat-next.exe` 现有的，`--level` 改压缩档位（默认 19）。

## 发布新版本

见 `installer/scripts/publish.mjs` 开头的说明，和 `app/README.md` 的「发布」。

## 测试

```bash
node installer/scripts/try.mjs
```

把安装程序要写的地方都指到系统临时文件夹，用一个假的客户端真的装、更新、卸载一遍，不碰真的安装。
Windows 上还会开真窗口、试「重启更新」那样的启动和「正在运行」；别的系统上（云端）记录和 MSI 版用文件模拟。

单元测试：在 `installer/` 里 `cargo test --features pack`。

## Mac 版

Mac 上没有安装程序：第一次装用 dmg（打开后把 Stoat 拖进「应用程序」），以后客户端自己换掉整个 Stoat.app（`src-tauri/src/update.rs` 的 `mac`）。
清单是另外两个文件 `latest-mac.json`、`latest-mac-dev.json`，升级包是 `Stoat-<版本>-mac.zip`；和 Windows 的互不影响。
更新说明也分开写：Mac 版读 `CHANGELOG-mac.md`（格式和 `CHANGELOG.md` 一样，版本号两边共用），Windows 用户看不到 Mac 才有的改动。
同一个版本两边都发时，`releases/<版本>/` 里最后要有四个文件：`Stoat-Setup-<版本>.exe`、`CHANGELOG.md`、`Stoat-<版本>-mac.zip`、`Stoat-<版本>-mac.dmg`。

```bash
node installer/scripts/build-mac.mjs      # 在 Mac 上：出 installer/build/mac/Stoat-<版本>-mac.{dmg,zip,json}
node installer/scripts/publish-mac.mjs    # 在放着发布密钥的电脑上：出 installer/build/publish-mac/，打印上传顺序
```

签名用自签名证书「Stoat Self-Signed」（不用被信任，也不用 Apple 开发者账号），证书和私钥在 Mac 的 `~/.stoat-mac-signing/`
（`stoat-signing.p12` 和它的密码 `p12-password`），**要备份**：系统按「程序标识 + 证书指纹」认程序，换了证书，每个用户都要重新给
麦克风、摄像头权限（指纹固定在 `release-lib.mjs` 的 `MAC_SIGNING_CERT`，构建和发布都核对，签错证书会停下）。
只出 Apple 芯片（arm64）的包，不支持 Intel 的 Mac：构建只编 `aarch64-apple-darwin`，构建和发布都核对架构，不是 arm64 会停下。
`latest-mac.json` 只有这一个包，Intel 的 Mac 装不上也收不到更新。

登录信息在 Mac 上不放钥匙串：自签名的程序没有苹果的团队号，钥匙串按每个版本自己的指纹认程序，每次更新后都会弹「允许访问」。
所以存在 `~/Library/Application Support/com.nyaasuki.stoat/secrets.json`（文件夹 700、文件 600，不进时间机器备份）。

换一台 Mac 构建时把 p12 导入登录钥匙串：

```bash
security import ~/.stoat-mac-signing/stoat-signing.p12 -k ~/Library/Keychains/login.keychain-db -P "$(cat ~/.stoat-mac-signing/p12-password)" -T /usr/bin/codesign
```

没有经过苹果公证，用户第一次打开 Stoat 会被系统拦下：「系统设置 → 隐私与安全性」最下面点「仍要打开」（macOS 15 起右键「打开」不再管用）。
dmg 本身不签名：签了的话打开 dmg 时就会先被拦一次，用户要点两次「仍要打开」。
自动更新下载的包不带「来自网络」的标记，不会再被拦。

## 手动试

```powershell
$t = "$env:TEMP\stoat-setup-manual"
$env:STOAT_SETUP_KEY = "Stoat-manual"; $env:STOAT_SETUP_DIR = "$t\app\Stoat"; $env:STOAT_SETUP_DATA = "$t\data"; $env:STOAT_SETUP_SHORTCUTS = "$t\links"; $env:STOAT_SETUP_MSI = "skip"
.\installer\build\Stoat-Setup-0.2.0.exe
```

| 环境变量 | 指的是 | 不设时 |
|---|---|---|
| `STOAT_SETUP_KEY` | 安装记录和开机自启项的名字 | `Stoat` |
| `STOAT_SETUP_DIR` | 第一次安装的默认文件夹 | `%LOCALAPPDATA%\Stoat` |
| `STOAT_SETUP_DATA` | 本机数据文件夹 | `%LOCALAPPDATA%\com.nyaasuki.stoat` |
| `STOAT_SETUP_CREDENTIALS` | 凭据管理器里登录的服务名 | `com.nyaasuki.stoat` |
| `STOAT_SETUP_SHORTCUTS` | 放快捷方式的文件夹（只这一个） | 开始菜单和桌面 |
| `STOAT_SETUP_MSI` | `skip`：不找旧的 MSI 版 | 找 |
| `STOAT_SETUP_AUTO` | `start`：窗口出来就开始；`exit`：做完自己关 | 等人点 |

只看窗口的样子：用浏览器打开 `installer/ui/index.html`，下面的按钮切换各种情况。

## 命令行

| 参数 | 作用 |
|---|---|
| `--silent` | 不开窗口。退出码 0 成功，1 失败，3 Stoat 正在运行 |
| `--dir <文件夹>` | 第一次安装的位置（总是装进其中叫 `Stoat` 的文件夹）；更新时不起作用 |
| `--uninstall` | 卸载；加 `--purge` 同时清掉登录和本机设置 |
| `--wait <pid>` | 先等这个进程结束（最多 60 秒），再等安装文件夹里的程序不被占用（最多 30 秒） |
| `--update` | 窗口一出来就开始，不用按（客户端的「重启更新」这样启动它） |
| `--launch` | 做完后启动 Stoat；失败时也启动（原来的版本还在）。只有等完 Stoat 还在运行时不启动 |

每次运行都往 `%TEMP%\stoat-setup.log` 追加一段记录。
