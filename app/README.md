# Stoat 新客户端（阶段 0）

Tauri 2 + React 写的原生界面客户端，用来替代「外壳加载网页端」的做法。界面按 `prototype/ui/` 里定稿的原型来做：浅暖灰、玫红强调色、扁平按键、点阵和 JetBrains Mono。

仓库根目录的 Electron 项目暂时不动，这个客户端独立放在 `app/` 里。

## 现在能做什么

- 登录：邮箱密码登录，支持两步验证（验证器 App 或恢复码）；新注册的账号会先让你起用户名
- 服务器地址：默认 `chat2.nyaasuki.com`，登录页可以换，会显示在线状态、延迟和服务器版本
- 连上以后：服务器栏、私信列表、频道列表（分类、语音频道人数、未读和 @ 角标）、当前用户卡片、退出登录
- 记住登录：重开不用再登录，会话失效会自动回到登录页；断线会自动重连，标题栏显示「重连中」
- 自绘标题栏：最小化、最大化（双击标题栏也行）、关闭、拖动

阶段 1 加上了：
- 消息：历史和实时消息、Markdown、附件、网页预览、回应、回复、未读分隔线、成员栏
- 输入框：回复、编辑（↑ 编辑上一条）、删除、上传附件（按钮、粘贴、拖拽）、@ 成员 / # 频道 / : 表情 补全、表情面板（中文搜索）、右键菜单

语音、设置这些在后面的阶段接上。

## 开发

需要 Node 22 以上和 Rust（stable）。Windows 上还要装 WebView2（Win10/11 自带）和 Visual Studio 的 C++ 生成工具。

```powershell
cd app
npm install
npm run tauri dev      # 开桌面窗口，改代码自动刷新
npm run dev            # 只在浏览器里调界面，http://localhost:1420
npm run tauri build    # 出安装包，在 src-tauri/target/release/bundle/msi/
```

安装包只出 MSI：之前 NSIS 的插件 dll 被 McAfee 误报过。

## 目录

```
app/
├─ src/
│  ├─ stoat/          stoat.js（从 for-web 拷过来的 SDK，来源和更新方法见里面的 README）
│  ├─ lib/
│  │  ├─ client.tsx   登录状态机和 Client 实例（boot → login / onboard → connecting → ready）
│  │  ├─ session.ts   服务器地址和登录会话的本地保存
│  │  ├─ solid.ts     useSnapshot：把 stoat.js 的 Solid 响应式数据接到 React
│  │  └─ native.ts    和 Tauri 打交道的地方（窗口控制、外部链接），浏览器里是空操作
│  ├─ screens/        Login（登录、两步验证、起用户名）、Shell（三栏主界面）
│  ├─ components/     TitleBar
│  └─ ui.tsx          原型里沉淀下来的小组件：头像、提示、按键、点阵动画
└─ src-tauri/         Rust 外壳（窗口、单实例、用系统浏览器开外链）
```

## stoat.js 和 React

stoat.js 内部用 Solid 的响应式存数据。React 这边用 `useSnapshot(() => client.servers.toList(), [client])` 这样的写法：在 Solid 的 `createComputed` 里跑这个函数，数据一变就 `setState` 一份新的快照。函数里只取要显示的字段，返回普通对象，别把 Solid 对象直接存进 React 状态。

## 已知问题和待办

- 登录会话现在存在 localStorage，之后换成系统钥匙串（Windows 凭据管理器）
- 主包约 650 kB，后面按页面拆分
- 窗口位置记忆、托盘、开机自启、通知、任务栏角标：从旧外壳（`claude/project-thread-wxyoq8` 分支的 `src-tauri/`）搬过来
- Windows 上还没实机跑过，目前只在 Linux 上 `cargo check` 过，界面是在浏览器里对着模拟服务器测的
