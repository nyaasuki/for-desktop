# Electron → Tauri 2 迁移预研（Windows 优先）

日期：2026-12-04 · 基于上游 stoatchat/for-desktop v1.6.0（Electron 44）

## 结论

- 在 Windows 上可以做到功能无损迁移。外壳约 1350 行，网页端只通过 `window.native` 和 `window.desktopConfig` 两个对象调用它。在 Tauri 里用初始化脚本注入**接口完全相同**的这两个对象，for-web 可以不改代码。
- 唯一需要原型验证的是**屏幕共享时带系统声音**（Electron 用的是 `desktopCapturer` + `audio: "loopback"`，WebView2 没有对应的公开 API）。
- 我们是新实例，没有存量 Electron 用户，所以不用迁移登录数据和设置，“无损”只需要做到功能对齐。
- 只做 Windows。Linux 版 Tauri 用的是 WebKitGTK，WebRTC 支持差；Linux 专用的 Wayland 虚拟麦克风（PipeWire）直接不做。

## 网页端依赖的接口（for-web/packages/client）

| 接口 | 用途 | for-web 使用处 |
|---|---|---|
| `native.versions.{desktop,electron,node,chrome}()` | 设置页显示版本 | UserSettings.tsx, Native.tsx |
| `native.minimise/maximise/close()` | 自绘标题栏 | Titlebar.tsx |
| `native.onceScreenPicker(cb)` / `screenPickerCallback(idx, audio)` | 自定义屏幕共享选择器 | rtc/state.tsx |
| `native.isWayland()` / `destroyVirtualMic()` | Linux 专用 | rtc/index.ts |
| `native.setBadgeCount(n)` / `onNavigate(cb)` | 角标、`stoat://` 链接 | （for-web 当前未调用，保留实现） |
| `desktopConfig.get()`（**同步**）/ `set()` / `getAutostart()` / `setAutostart()` | 桌面设置页、标题栏 | Native.tsx, Titlebar.tsx, Interface.tsx |

注意：`desktopConfig.get()` 是同步调用，所以注入脚本时要把当前配置直接写进脚本，之后再用事件更新。另外 `versions.electron/node` 需要返回 Tauri / WebView2 的版本号，或者改一下 for-web 的显示文案。

## 功能逐项对照

| Electron 功能 | Tauri 2 实现 | 难度 |
|---|---|---|
| 加载远程 `https://<实例>/app` | `WebviewUrl::External` + capability 的 `remote.urls` 放行命令 | 低 |
| 单实例 + 第二实例聚焦 | `tauri-plugin-single-instance` | 低 |
| `stoat://` 深链（argv、注册协议） | `tauri-plugin-deep-link`（与 single-instance 配合） | 低 |
| 托盘、显示/隐藏、退出菜单 | 核心 `tray-icon` 特性 | 低 |
| 关闭时最小化到托盘、启动时隐藏 | `on_window_event(CloseRequested)` + `--hidden` 参数 | 低 |
| 窗口位置/大小/最大化记忆 | `tauri-plugin-window-state` | 低 |
| 配置持久化（electron-store） | `tauri-plugin-store` | 低 |
| 开机自启 | `tauri-plugin-autostart` | 低 |
| 外链用系统浏览器打开、禁止跳出站点 | `on_navigation` + `tauri-plugin-opener` | 低 |
| 任务栏角标（overlay icon 1-10） | `Window::set_overlay_icon`（Tauri 2.2+） | 低 |
| 自定义标题栏 | `decorations: false` + 现有 Titlebar 组件 | 低 |
| Ctrl +/-/0 缩放、F5/Ctrl+R 刷新 | `Webview::set_zoom` + 注入键盘监听 | 低 |
| 拼写检查 | WebView2 自带拼写检查和右键建议；“加入词典 / 切换拼写检查”需要验证 | 中 |
| 关闭硬件加速 | WebView2 启动参数 `--disable-gpu`（`additional_browser_args`） | 低 |
| Windows 通知 AppUserModelId | 由 bundle identifier 决定 | 低 |
| 自动更新（update-electron-app） | `tauri-plugin-updater` + 签名，更新包放 GitHub Releases | 中 |
| Discord Rich Presence | Rust 库 `discord-rich-presence` | 低 |
| 麦克风/摄像头权限 | WebView2 `PermissionRequested` 对本站自动允许 | 中，需验证 |
| **屏幕共享 + 系统声音** | 见下 | **高，需原型** |
| Wayland 虚拟麦克风 | 不做 | — |

## 主要风险：屏幕共享

Electron 的做法是：拦截 `getDisplayMedia`，列出屏幕和窗口，再让网页端的选择器选择，并可以附带 `loopback` 系统声音。

Tauri / WebView2 的可选方案：
1. **直接用 WebView2 自带的 `getDisplayMedia` 选择器**：画面没问题；系统声音是否可选取决于 WebView2 版本，需要实测。网页端的自定义选择器在这种模式下不会触发，会走浏览器的默认路径。
2. **Rust 侧采集系统声音**：用 WASAPI loopback 采集（例如 `cpal` / `wasapi` 库），通过自定义协议或 WebSocket 把 PCM 传给页面，在页面里用 AudioWorklet 生成 `MediaStreamTrack`，再合并进 LiveKit 的屏幕共享轨道。工作量最大，但完全可控，还能排除自己进程的声音，避免回声。
3. 画面用方案 1，声音用方案 2。

原型的验证顺序：1 → 不满足再做 2。

## 架构选择：远程加载还是本地打包网页

- **远程加载**（和现在的 Electron 一样）：网页更新不用发新版客户端。远程页面调用 Tauri 命令需要在 capability 里放行域名。
- **本地打包 for-web 的构建产物**：启动更快，离线也能打开界面，IPC 权限更简单；但网页每次更新都要发新版客户端。
- 建议：先用远程加载做原型，保持和 Electron 一致；正式版本再决定。

## 原型（第一阶段）范围

1. `src-tauri/` 骨架：加载自建实例、单实例、托盘、关闭到托盘、窗口状态记忆。
2. 注入 `window.native` / `window.desktopConfig` 兼容层，让设置页和自绘标题栏正常工作。
3. 屏幕共享实测：分别测试窗口、整个屏幕，以及能否带上系统声音。
4. 麦克风权限、RNNoise 降噪在 WebView2 下正常工作。
5. 产出 NSIS 安装包，对比安装包大小和内存占用。

验收标准：用自建实例登录、发消息、语音、屏幕共享（含声音）全部可用。

## 原型状态（2026-12-04）

第一阶段原型已经写在 `src-tauri/`，编译和测试步骤见 [tauri-dev.md](tauri-dev.md)。

- 已实现：加载实例（`STOAT_WEB_URL` / `--force-server`）、单实例、`stoat://` 深链、托盘、关闭到托盘、`--hidden`、窗口状态记忆、配置（与 electron-store 同名同默认值）、开机自启、外链用系统浏览器打开、任务栏角标、缩放、关闭硬件加速、拖放上传、麦克风/摄像头/通知自动授权（仅限实例域名）、Discord RPC。
- 屏幕共享：画面用 WebView2 自带的 `getDisplayMedia`；系统声音默认先用 WebView2 给的，没有就自动改用 WASAPI 进程回环（排除本程序自己的声音，避免回声），在页面里合成音轨并入共享流。三种模式可以切换对比。
- 安全：网页是远程加载的，Tauri 默认不让远程页面调用命令；启动时按实例域名动态添加 capability，只放行 `build.rs` 里列出的命令。
- 已在 Linux 上对 Windows 目标做过 `cargo check`（通过），并用 Chromium 测过注入脚本（接口、拖动区域判断、PCM 合成音轨）。还没有在真实 Windows 上运行过。
- 未做：自动更新、正式图标、代码签名。
