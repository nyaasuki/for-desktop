# Tauri 版桌面端：在 Windows 上编译和测试

代码在 `src-tauri/`。原来的 Electron 代码（`src/`、`forge.config.ts`、`package.json`）没有改，两个版本可以并存，等 Tauri 版功能对齐后再删 Electron。

## 1. 准备环境（只需一次）

1. **Visual Studio 2022 生成工具**：安装时勾选“使用 C++ 的桌面开发”（包含 MSVC 和 Windows SDK）。
   下载：https://visualstudio.microsoft.com/visual-cpp-build-tools/
2. **Rust**：从 https://rustup.rs 安装，默认工具链选 `stable-x86_64-pc-windows-msvc`。
3. **Node.js 20 或更高**：只用来运行 Tauri 命令行（`npx`），不需要 `pnpm install`。
4. **WebView2 运行时**：Windows 11 自带；Windows 10 一般也已经随 Edge 装好。

装完后在新的 PowerShell 里检查：

```powershell
rustc -V
cargo -V
node -v
```

## 2. 拉代码

```powershell
cd E:\Code\stoat\stoat-for-desktop
git fetch origin
git checkout claude/project-thread-wxyoq8
```

## 3. 开发模式运行

客户端默认加载 `https://chat2.nyaasuki.com/`（自建实例的网页端在根路径）。要临时连别的实例有两种方法，任选一种：

```powershell
# 方法一：环境变量（推荐，编译安装包时也会写进去当默认值）
$env:STOAT_WEB_URL = "https://你的域名/app"
npx @tauri-apps/cli@2 dev

# 方法二：命令行参数（和 Electron 版的 --force-server 一样）
npx @tauri-apps/cli@2 dev -- -- --force-server=https://你的域名/app
```

第一次编译要下载和编译依赖，大约 3 到 10 分钟，之后增量编译很快。
开发模式下在页面里按 `Ctrl+Shift+I` 或右键“检查”可以打开开发者工具。

## 4. 打安装包

```powershell
$env:STOAT_WEB_URL = "https://你的域名/app"
npx @tauri-apps/cli@2 build
```

安装包在 `src-tauri\target\release\bundle\nsis\Stoat_1.6.0_x64-setup.exe`。安装时会注册 `stoat://` 链接。

## 5. 测试清单

先登录自己的实例，然后逐项检查：

| 项目 | 怎么测 |
|---|---|
| 自绘标题栏 | 默认无系统边框；拖动标题栏移动窗口，双击最大化，三个按钮能用；拖窗口边缘能改大小 |
| 关闭到托盘 | 点关闭后窗口隐藏，托盘图标还在；左键托盘图标切换显示；右键菜单“Hide/Show App”“Quit App” |
| 窗口记忆 | 移动、改大小或最大化后退出，再打开位置大小不变 |
| 单实例 | 已经打开时再启动一次，只会把原窗口调到前面 |
| 设置页 | 用户设置里的“桌面”页能打开；切换各开关后重启仍然保留；“开机自启”开关有效 |
| 版本信息 | 设置页底部显示 `Tauri x.y.z, WebView2 x.y.z, <Chromium 版本>` |
| 外部链接 | 消息里的网址用系统浏览器打开，客户端本身不跳走 |
| 拖放上传 | 把文件拖进聊天框能上传 |
| 缩放 | `Ctrl` + `+` / `-` / `0` |
| 通知和角标 | 收到消息有系统通知；任务栏图标上有红色数字角标（如果网页端会调用的话） |
| 麦克风 / 摄像头 | 进语音频道不弹权限框，能说话；降噪开关正常 |
| `stoat://` 链接 | 在浏览器地址栏打开 `stoat://` 开头的链接会唤起客户端 |
| 启动参数 | `--hidden` 启动时只在托盘；设置里“启动时最小化到托盘”同样效果 |

### 屏幕共享带系统声音（重点）

找第二个人（或用另一台设备 / 浏览器登录另一个账号）进同一个语音频道，在本机用别的播放器放一段有声音的视频，然后共享屏幕。

系统声音有三种模式，用开发者工具的控制台切换，切换后按 `F5` 刷新：

```js
localStorage.setItem("stoat-desktop:sysaudio", "webview2") // 只用 WebView2 自己的
localStorage.setItem("stoat-desktop:sysaudio", "native")   // 总是用原生采集
localStorage.removeItem("stoat-desktop:sysaudio")          // 恢复默认 auto
```

- **auto（默认）**：WebView2 给了声音就用它的，没给就自动改用原生采集。
- **webview2**：看 WebView2 自带的选择框里有没有“共享系统音频”，对方能不能听到。
- **native**：用 Windows 的进程回环接口（WASAPI process loopback）采集“除本程序以外的所有声音”，所以通话里别人的说话声不会被再传回去。需要 Windows 10 build 20348 以上（Windows 11 都可以）。

每次开始共享时，控制台都会打印一行：

```
[stoat-desktop] getDisplayMedia: audio requested=true, WebView2 audio tracks=N, mode=auto
```

请把下面几点结果告诉我：

1. `webview2` 模式下，选择框里有没有声音选项；共享整个屏幕和共享单个窗口时，`WebView2 audio tracks` 分别是几。
2. `native` 模式下对方能不能听到视频的声音，有没有回声或明显延迟、断续。
3. 共享时 CPU 占用大概多少（任务管理器里 Stoat 和 msedgewebview2 加起来）。

## 6. 和 Electron 版的差别（目前）

- 屏幕选择用的是 WebView2 自带的选择框，不是网页端那个自定义选择框（WebView2 不允许外壳替换选择框）。画质选项仍会在共享后由网页端弹出。
- 拼写检查用 WebView2 自带的右键菜单（有拼写建议）；“切换拼写检查”在桌面设置页里。
- 自动更新还没做（需要签名密钥和发布地址，等正式版再加）。
- 图标是临时占位图（`src-tauri/scripts/make_icons.py` 生成），正式版换成你自己的品牌图标。
- Discord 状态沿用上游的应用 ID，显示 “stoat.chat”。
- 只做 Windows；Linux 的 Wayland 虚拟麦克风不移植。

## 7. 代码结构

| 文件 | 内容 |
|---|---|
| `src-tauri/src/lib.rs` | 窗口、托盘、单实例、深链、角标、配置读写、命令 |
| `src-tauri/src/shim.js` | 注入网页的 `window.native` / `window.desktopConfig`，标题栏拖动兜底，系统声音合并进共享流 |
| `src-tauri/src/sysaudio.rs` | WASAPI 进程回环采集，通过 Tauri channel 把 PCM 发给网页 |
| `src-tauri/src/config.rs` | 和 electron-store 同名同默认值的配置，存在 `%APPDATA%\chat.stoat.desktop\config.json` |
| `src-tauri/src/discord.rs` | Discord Rich Presence |
| `src-tauri/build.rs` | 列出网页可以调用的命令；运行时只把这些命令授权给实例的域名 |
