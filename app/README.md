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

- 设置（Ctrl + ,）：头像、昵称、在线状态、状态文字、个人简介；登录设备（可踢下线）；通知；界面缩放（Ctrl + 加减号）和紧凑模式；关于
- 系统通知：私信、@ 我；正在看的频道和静音频道不弹
- 附件下载在客户端里完成：直接存进「下载」文件夹，有进度，下完可以打开或在文件夹中显示；图片点开是内置大图
- 从网页复制带代码块的内容，粘贴时自动保留成 ``` 代码块
- 登录信息存在 Windows 凭据管理器（「Windows 凭据」里的 com.nyaasuki.stoat），不在 localStorage

阶段 2 加上了语音：
- 语音频道：加入、离开、静音、关闭声音、断线重连；频道列表里自己所在的频道是浮起的卡片，说话的人头像有玫红光环
- 语音画面：成员卡片平铺，有人共享屏幕时放大显示，可以全屏；右键某个人单独调音量或本机静音
- 降噪：DeepFilterNet3（模型和 wasm 打包在客户端里，不走网络），也可以选系统自带或关闭
- 设置 → 语音和视频：麦克风、扬声器、输入输出音量、麦克风测试、回声消除、自动增益、按键说话、屏幕共享清晰度
- 按键说话：Rust 轮询按键状态，窗口在后台、在游戏里也能用，键不会被吞掉；支持鼠标侧键
- 共享屏幕的系统声音：Windows 10 20348 / Windows 11 上用 WASAPI 进程回环抓，排除 Stoat 自己，别人不会听到回声

阶段 2B 加上了「正在玩」和徽章（需要 nyaasuki/stoatchat 的 custom 后端，接口见那边的 FORK.md；官方后端上这两样不显示，也不报错）：
- 正在玩：每 15 秒看一眼正在运行的程序（只看程序路径），和 Discord 公开的游戏表比对（`src/lib/games/`），认出来就写进自己的状态，游戏关了、关窗口、退出登录时清掉；隐身时不发
- 常见游戏显示中文名，补了国服客户端的程序名（yuanshen.exe 等）；表里没有的可以在 设置 → 游戏 里从正在运行的程序里挑一个加上，也可以让某个游戏不显示
- 成员栏、私信标题、自己的用户卡显示「正在玩 XXX」，用户卡弹窗里有商店小图和玩了多久
- 自定义徽章：启动时拉一次 `/custom/badges`，名字后面显示像素徽章（消息、成员栏、私信标题、用户卡）；已知 id 用内置像素图，其他用服务器给的图片，都没有就画一个菱形

阶段 3 加上了好友和资料卡：
- 私信主页的「好友」：在线 / 全部 / 待处理 / 已屏蔽 / 添加好友（用户名#编号），接受、拒绝、取消请求、删除好友、屏蔽和解除屏蔽，直接发消息
- 好友页右栏「正在进行」：好友在玩什么、各个服务器里有人的语音频道，可以直接加入
- 资料卡：点消息里的头像或名字、成员栏、好友列表、私信标题的头像弹出；有背景图、徽章、在线状态、正在玩、简介、身份组、加入时间，可以发消息、加好友
- 私信列表上面的搜索框可以按名字筛选

服务器管理在后面的阶段接上。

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
│  │  ├─ session.ts   服务器地址（localStorage）和登录会话（系统钥匙串）
│  │  ├─ messages.ts  一个频道的消息列表（分页、实时、重连补拉）
│  │  ├─ markdown.tsx 消息渲染（不用 innerHTML）
│  │  ├─ notify.ts    系统通知
│  │  ├─ downloads.ts 附件下载（Rust 端下载，进度和状态）
│  │  ├─ paste.ts     粘贴时把网页里的代码块转回 Markdown
│  │  ├─ games/       正在玩：游戏表（detectable.json）、匹配、上报（detect.ts）、显示组件
│  │  ├─ badges.tsx   自定义徽章：像素图标和 /custom/badges
│  │  ├─ voice/       语音：voice.ts（LiveKit 连接和状态）、processor.ts（降噪链）、deepfilter/、ptt.ts（按键说话）、sysaudio.ts（系统声音）
│  │  ├─ settings.ts  本机设置（缩放、紧凑、通知开关）
│  │  ├─ solid.ts     useSnapshot：把 stoat.js 的 Solid 响应式数据接到 React
│  │  └─ native.ts    和 Tauri 打交道的地方（窗口控制、外部链接），浏览器里是空操作
│  ├─ screens/        Login（登录、两步验证、起用户名）、Shell（三栏主界面）、Settings、VoiceSettings、GameSettings、Profile（资料卡）
│  │  ├─ home/        私信主页：好友、正在进行
│  │  ├─ voice/       语音频道列表项、通话卡、语音画面、右键调音量
│  │  └─ chat/        聊天区：消息、输入框、表情面板、右键菜单、成员栏
│  ├─ components/     TitleBar
│  └─ ui.tsx          原型里沉淀下来的小组件：头像、提示、按键、点阵动画
└─ src-tauri/         Rust 外壳（窗口、单实例、外链、系统通知、钥匙串、下载、按键说话、系统声音、进程列表）
```

## stoat.js 和 React

stoat.js 内部用 Solid 的响应式存数据。React 这边用 `useSnapshot(() => client.servers.toList(), [client])` 这样的写法：在 Solid 的 `createComputed` 里跑这个函数，数据一变就 `setState` 一份新的快照。函数里只取要显示的字段，返回普通对象，别把 Solid 对象直接存进 React 状态。

## 已知问题和待办

- 主包约 1.4 MB（加了 LiveKit），后面按页面拆分；游戏表 726 KB 单独一个包，第一次识别时才加载
- 私信和群聊的语音通话还没做（现在点开私信只显示文字聊天）
- 点系统通知还不能直接跳到那条消息（Tauri 的 Windows 通知没有点击回调），现在会闪任务栏提醒
- 窗口位置记忆、托盘、开机自启、任务栏角标：从旧外壳（`claude/project-thread-wxyoq8` 分支的 `src-tauri/`）搬过来
