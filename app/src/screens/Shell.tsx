import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { BellOff, ChevronDown, EyeOff, ChevronLeft, ChevronRight, NotebookPen, Phone, Plus, Search, Settings as Gear, Users, WifiOff } from 'lucide-react'
import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { TitleBar } from '../components/TitleBar'
import { Ping } from '../components/Ping'
import { Chat } from './chat/Chat'
import { Forum } from './forum/Forum'
import { forumMentions, resolveKnownPost, resolvePost } from '../lib/forum'
import type { Channel } from '../stoat'
import { useOnce } from '../lib/lazy'
import { bindNotifications, setActiveChannel } from '../lib/notify'
import { watchCategoryPerms } from './server/catperms'
import { apply as applySettings, bindZoomKeys, useSettings } from '../lib/settings'
import { Avatar, Key, Label, Roll, Tip, cx, soft, spring, type Presence } from '../ui'
import { VoiceChannel } from './voice/VoiceChannel'
import { ChannelGlyph } from '../components/ChannelGlyph'
import { isPrivateChannel } from '../lib/privateChannel'
import { VoiceCard } from './voice/VoiceCard'
import { VoicePeek } from './voice/VoicePeek'
import { OverlayFeed } from './overlay/OverlayFeed'
import { VoiceStage } from './voice/VoiceStage'
import { IncomingCall } from './voice/IncomingCall'
import { QuickSwitch } from './QuickSwitch'
import { Inbox } from './Inbox'
import { bindRinging, fakeIncoming } from '../lib/voice/ring'
import { bindPushToTalk } from '../lib/voice/ptt'
import { leaveVoiceForQuit, resetVoice, useVoice } from '../lib/voice/voice'
import { clearActivity, startGameDetect } from '../lib/games/detect'
import { onBeforeQuit, setBadge } from '../lib/desktop'
import { NavContext, type Nav } from '../lib/nav'
import { FriendsPage, useIncomingCount } from './home/Friends'
import { ActiveNow } from './home/ActiveNow'
import { ServerMenu } from './server/ServerMenu'
import { ServerRail } from './ServerRail'
import { bindOrdering } from '../lib/ordering'
import { bindOnboarded } from '../lib/onboarded'
import { bindPresenceExpiry } from '../lib/presence'
import { OnboardingHost } from './server/Onboarding'
import { CreateGroup, DmMenu } from './chat/Group'
import { InviteJoin } from './chat/InviteCard'
import { ReportHost } from './Report'
import { BotModalHost } from './chat/BotModal'
import { CropHost } from '../components/Crop'
import { ForwardHost } from './chat/Forward'
import { SharePickerHost } from './voice/SharePicker'
import { UpdateChip, UpdateHost } from './Update'
import { MeCard } from './MeCard'
import { ToastLayer } from './toast/ToastLayer'
import { bindShortcuts } from '../lib/shortcuts'
import { useNavHistory } from '../lib/history'
import { onMessageLink, openInvite, openMessageLink } from '../lib/invite'
import { FRIENDS, HOME, currentRoute, mobilePath, parseRoute, pathOf, type MobilePage, type MobileTab, type Place, type Route } from '../lib/route'
import { consumedPop, takeOver } from '../lib/backstack'
import { usePhone } from '../lib/layout'
import { PageHead } from '../components/PhonePage'
import { MobileInbox, MobileMe, MobileSettings, TabBar } from './mobile/MobileShell'
import { PhoneCallBar, PhoneVoiceStage } from './mobile/PhoneVoice'
import { bindWakeLock } from '../lib/voice/wakeLock'
import { isWeb, kbd } from '../lib/native'
import { allServerFlags, bindNotifyPrefs, channelMutedOnly, serverFlag, serverMuted, setServerFlag } from '../lib/notifyPrefs'
import { bindUnreadCounts, unreadCount } from '../lib/unreadCount'
import { warmSounds } from '../lib/sounds'
import { mentionCount, resolveMentionReasons } from '../lib/mentionCount'
import { CategoryMenu, ChannelMenu } from './server/ChannelMenu'
import { setAppBadge } from '../lib/pwa'
import { InstallBanner } from './mobile/Install'
import { DropLine, useChannelDrag } from './server/channelDrag'

/*
  阶段 0 的主界面：服务器栏、频道列表、用户卡都读真实数据（stoat.js 实时同步）。
  中间的消息区先放占位，阶段 1 接上消息收发。
*/

// 私信主页的服务器 id、好友页的频道 id 见 lib/route.ts
// 设置窗口第一次打开时才加载
const SettingsDialog = lazy(() => import('./Settings').then((m) => ({ default: m.SettingsDialog })))

export function Shell() {
  const { client, reconnecting, instance } = useClient()
  const c = client!
  // 网页端：地址栏里有位置就去那里（刷新、别人发来的链接），没有才回上次看的地方
  const [route] = useState(() => {
    const r = currentRoute()
    // 带着消息的链接：Chat 一打开就取走要跳的消息（要赶在 Chat 第一次渲染之前放好）
    if (r.kind === 'place' && r.place.channel && r.place.mid) openMessageLink({ sid: r.place.server === HOME ? undefined : r.place.server, cid: r.place.channel, mid: r.place.mid })
    return r
  })
  const [server, setServer] = useState<string>(() => route.kind === 'place' ? route.place.server : route.kind === 'friends' ? HOME : localStorage.getItem('stoat:last-server') ?? HOME)
  const [channel, setChannel] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = JSON.parse(localStorage.getItem('stoat:last-channel') ?? '{}')
    if (route.kind === 'place' && route.place.channel) m[route.place.server] = route.place.channel
    if (route.kind === 'friends') m[HOME] = FRIENDS
    return m
  })
  // 打开页面时地址里的频道可能是帖子（「复制帖子链接」）：服务器加载好后问一次，是帖子就换成「论坛 + 打开这个帖子」。
  // 问清楚之前频道列表不要因为「选中的频道不在列表里」自动换到第一个频道
  const [routePost, setRoutePost] = useState(() => (route.kind === 'place' && route.place.channel && route.place.server !== HOME ? { sid: route.place.server, id: route.place.channel } : undefined))
  const routeServerLoaded = useSnapshot(() => !!routePost && !!c.servers.get(routePost.sid), [routePost])
  useEffect(() => {
    if (!routePost || !routeServerLoaded) return
    const known = c.channels.get(routePost.id)
    if (known && !known.post) { setRoutePost(undefined); return }
    let dead = false
    void resolvePost(c, routePost.id).then((to) => {
      if (dead) return
      if (to !== routePost.id) setChannel((m) => ({ ...m, [routePost.sid]: to }))
      setRoutePost(undefined)
    })
    return () => { dead = true }
  }, [routePost, routeServerLoaded, c])
  // 换到别的服务器（或者这个服务器进不去被换回主页）就不用再等了
  useEffect(() => { if (routePost && server !== routePost.sid) setRoutePost(undefined) }, [server]) // eslint-disable-line react-hooks/exhaustive-deps
  // 手机布局：底部哪个标签、看的是列表页还是聊天页（地址栏跟着变，见 mobilePath）
  const phone = usePhone()
  const [mTab, setMTab] = useState<MobileTab>(() => route.kind === 'tab' ? route.tab : 'chats')
  const [mPage, setMPage] = useState<MobilePage>(() => (route.kind === 'place' && route.place.channel) || route.kind === 'friends' ? 'chat' : 'list')
  const showChat = () => { setMTab('chats'); setMPage('chat') }
  // 「我」里点开的设置页
  const [mSettings, setMSettings] = useState<string>()

  // 静音的频道不算未读；设成「不通知」的频道不算 @ 我
  const servers = useSnapshot(() => c.servers.toList().map((s) => {
    // 论坛：帖子不在服务器的频道列表里，@ 我的条数要把本地已知的帖子加上
    const at = (ch: Channel) => mentionCount(c, ch) + (ch.isForum ? forumMentions(c, ch.id, (p) => (p.muted ? 0 : mentionCount(c, p))) : 0)
    const seen = s.channels.filter((ch) => ch.havePermission('ViewChannel')).map((ch) => ({ ch, m: at(ch) }))
    // ch.muted 也包括整个服务器静音
    const loud = seen.filter(({ ch }) => !ch.muted)
    return {
      id: s.id, name: s.name, icon: s.iconURL, muted: serverMuted(s.id),
      unread: loud.some(({ ch }) => ch.unread),
      mentions: seen.reduce((n, { m }) => n + m, 0),
      // 手机聊天页返回键上的数：每个没静音的频道算 @ 我的条数，没 @ 我但有未读算 1
      badge: loud.reduce((n, { ch, m }) => n + (m || (ch.unread ? 1 : 0)), 0),
      // 任务栏和托盘红点只算没静音频道里 @ 我的条数（没 @ 我的普通未读不点亮）
      pinged: loud.reduce((n, { m }) => n + m, 0),
    }
  }))
  // 和私信列表一样只算打开着的私信（关掉的私信列表里看不到，来了新消息服务器会重新打开）
  const dmMentions = useSnapshot(() => c.channels.filter((ch) => ((ch.type === 'DirectMessage' && ch.active) || ch.type === 'Group') && ch.unread && !ch.muted).length)

  // 选中的服务器被删了 / 被踢了就回主页
  // 地址里的服务器自己不在（别人发来的链接、被踢了）也走这里；这种自动纠正只改写当前这条历史，不新记一条（不然后退会被弹回来）
  useEffect(() => { if (server !== HOME && servers.length && !servers.some((s) => s.id === server)) { address.correct(); setServer(HOME) } }, [servers, server]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { localStorage.setItem('stoat:last-server', server) }, [server])
  useEffect(() => { localStorage.setItem('stoat:last-channel', JSON.stringify(channel)) }, [channel])
  // 手机上只有聊天整页盖在最上面时才算「正在看」（列表页、提醒、我 都不算）
  const viewing = phone ? (mTab === 'chats' && mPage === 'chat' ? channel[server] : undefined) : channel[server]
  useEffect(() => { setActiveChannel(viewing ?? null) }, [viewing])
  useEffect(() => bindNotifyPrefs(c), [c])
  // 屏蔽了 @所有人 / 身份组提及的服务器：上线前就在的未读 @ 要拉消息看是为什么提到我
  const flagKey = useSnapshot(() => JSON.stringify(allServerFlags()))
  useEffect(() => {
    const run = () => { void resolveMentionReasons(c) }
    run()
    c.on('ready', run)
    return () => { c.off('ready', run) }
  }, [c, flagKey])
  useEffect(() => bindOrdering(c), [c])
  useEffect(() => bindOnboarded(c), [c])
  useEffect(() => bindPresenceExpiry(c), [c])
  useEffect(() => bindNotifications(c), [c])
  useEffect(() => watchCategoryPerms(c), [c])
  useEffect(() => bindUnreadCounts(c), [c])
  // 提示音先解码、输出先打开稳住，第一次响的时候不卡、不断续
  useEffect(() => { warmSounds() }, [])
  useEffect(() => { applySettings(); return bindZoomKeys() }, [])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsPage, setSettingsPage] = useState<string>()
  const settingsMounted = useOnce(settingsOpen)
  // 语音频道在主区域显示语音画面还是文字聊天
  const [voiceView, setVoiceView] = useState<Record<string, 'stage' | 'chat'>>({})
  useEffect(() => bindPushToTalk(), [])
  // 手机浏览器通话时屏幕常亮
  useEffect(() => bindWakeLock(), [])
  // 退出登录（Shell 卸载）时离开语音
  useEffect(() => () => resetVoice(), [])
  // 网页端测不到本机在玩什么游戏，也不用下载游戏列表
  useEffect(() => isWeb ? undefined : startGameDetect(c), [c])
  // 私信、群聊来电
  useEffect(() => bindRinging(c), [c])
  useEffect(() => { if (import.meta.env.DEV) Object.assign(window, { __fakeCall: fakeIncoming }) }, [])
  // 退出前清掉「正在玩」（服务器也会在断线时清，这里让别人马上看到）
  useEffect(() => onBeforeQuit(clearActivity), [])
  // 退出前离开语音，别人马上看到我走了（直接退出时服务器要约 20 秒才发现）
  useEffect(() => onBeforeQuit(leaveVoiceForQuit), [])
  // 任务栏角标和托盘红点只在有人 @ 我时亮：数字 = 服务器里 @ 我的条数 + 有未读的私信和群聊（每个会话算 1；私信、群聊本来就是发给我的，和 Discord 一样当 @ 算）。
  // 频道里只是有新消息、没 @ 我的，不亮（频道列表里照样显示未读）。静音的频道和服务器不算。
  // 没人 @ 我、人在语音里显示小绿点；托盘图标跟着变：被 @ 红点，只在语音里绿点
  const { taskbarBadge } = useSettings()
  const badge = servers.reduce((n, s) => n + s.badge, 0) + dmMentions
  const pinged = servers.reduce((n, s) => n + s.pinged, 0) + dmMentions
  // 真连上了才算在语音里（还在拿凭据、建立连接时不亮）；已经连上后掉线重连，绿点保留
  const vs = useVoice().status
  const inVoice = vs === 'connected' || vs === 'reconnecting'
  useEffect(() => {
    const tip = ['Stoat', pinged ? `${pinged} 个提醒` : '', inVoice ? '语音中' : ''].filter(Boolean).join(' · ')
    setBadge(!taskbarBadge ? 0 : pinged || (inVoice ? -2 : 0), tip)
    // 网页端没有任务栏角标：@ 我的数写在标签页标题上
    if (isWeb) document.title = taskbarBadge && pinged ? `(${pinged > 99 ? '99+' : pinged}) Stoat` : 'Stoat'
    // 装成 App 以后图标角上也显示
    setAppBadge(taskbarBadge ? pinged : 0)
  }, [pinged, inVoice, taskbarBadge])
  useEffect(() => () => { if (isWeb) { document.title = 'Stoat'; setAppBadge(0) } }, [])
  useEffect(() => () => setBadge(0, 'Stoat'), [])
  const open = (sid: string, id: string, view?: 'stage' | 'chat') => {
    // 帖子：切到它的论坛、论坛里打开这个帖子。本地没有的服务器频道先问服务器是不是帖子（不然频道列表会当成「选的频道没了」自动换走）
    if (sid !== HOME && !c.channels.get(id)) { void resolvePost(c, id).then((to) => go(sid, to, view)); return }
    go(sid, resolveKnownPost(c, id), view)
  }
  const go = (sid: string, id: string, view?: 'stage' | 'chat') => {
    setServer(sid)
    setChannel((m) => ({ ...m, [sid]: id }))
    if (view) setVoiceView((m) => ({ ...m, [id]: view }))
    showChat()
  }
  const current = channel[server]
  const nav = useMemo<Nav>(() => ({
    openDm: (id) => { setServer(HOME); setChannel((m) => ({ ...m, [HOME]: id })); showChat() },
    openChannel: (sid, id, view) => open(sid, id, view),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [])
  // 私信、群聊在 SDK 里也算 isVoice（可以发起通话），但默认打开文字聊天；这里只认服务器里的语音频道
  // 退出群聊、频道被删时要跟着刷新，所以这里也订阅
  const currentExists = useSnapshot(() => !!current && !!c.channels.get(current), [current])
  const currentForum = useSnapshot(() => !!current && !!c.channels.get(current)?.isForum, [current])
  const currentVoice = useSnapshot(() => { const x = current ? c.channels.get(current) : undefined; return !!x?.isVoice && x.type !== 'DirectMessage' && x.type !== 'Group' }, [current])
  const [switchOpen, setSwitchOpen] = useState(false)
  // 手机：聊天页上的频道没了（被删、没权限），回到列表页
  // （直接查 c.channels：currentExists 是订阅来的，刚点进新频道的那一轮还是旧值）
  useEffect(() => { if (phone && mPage === 'chat' && server !== HOME && !(current && c.channels.get(current))) { address.correct(); setMPage('list') } }, [phone, mPage, server, current, currentExists, c]) // eslint-disable-line react-hooks/exhaustive-deps
  // 点了消息链接：切到那个频道（Chat 打开后自己跳到那条消息）
  useEffect(() => onMessageLink((l) => { if (l.sid) open(l.sid, l.cid, 'chat'); else nav.openDm(l.cid) }), []) // eslint-disable-line react-hooks/exhaustive-deps
  // Alt ↑↓ 切频道、Alt Shift ↑↓ 跳未读、Esc 标为已读、Ctrl Shift M/D 语音（lib/shortcuts.ts）
  const where = useRef({ server, channel: current })
  where.current = { server, channel: current }
  useEffect(() => bindShortcuts(c, () => where.current, (x) => {
    if (x.sid === HOME) nav.openDm(x.id)
    else open(x.sid, x.id)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [c])
  // Alt ← →、鼠标侧键、标题栏箭头：回到刚才看的地方
  // 地址 → 要去的位置（浏览器后退前进、手机左上角返回都用它）
  type View = { server: string; channel?: string; mid?: string; tab: MobileTab; page: MobilePage }
  const viewOf = (r: Route): View | null => {
    if (r.kind === 'tab') return phone ? { server, channel: current, tab: r.tab, page: mPage } : null
    const p: Place | null = r.kind === 'place' ? r.place : r.kind === 'friends' ? { server: HOME, channel: FRIENDS } : null
    if (!p) return phone ? { server, channel: current, tab: 'chats', page: 'list' } : null
    return { server: p.server, channel: p.channel ?? channel[p.server], mid: p.channel ? p.mid : undefined, tab: 'chats', page: p.channel ? 'chat' : 'list' }
  }
  const pathFor = (v: { server: string; channel?: string; tab: MobileTab; page: MobilePage }) => phone ? mobilePath(v.tab, v.page, v.server, v.channel) : pathOf(v.server, v.channel)
  const address = useWebAddress(route, pathFor({ server, channel: current, tab: mTab, page: mPage }), !phone, (r) => {
    const v = viewOf(r)
    if (!v) return null
    return {
      path: pathFor(v),
      apply: () => {
        setServer(v.server)
        if (v.channel) setChannel((m) => ({ ...m, [v.server]: v.channel! }))
        if (v.channel && v.mid) openMessageLink({ sid: v.server === HOME ? undefined : v.server, cid: v.channel, mid: v.mid })
        setMTab(v.tab)
        setMPage(v.page)
      },
    }
  })
  const back = address.back
  const hist = useNavHistory({ server, channel: current ?? '' },
    (l) => { setServer(l.server); setChannel((m) => ({ ...m, [l.server]: l.channel })) },
    (l) => l.server === HOME ? (!l.channel || l.channel === FRIENDS || !!c.channels.get(l.channel)) : !!c.servers.get(l.server) && (!l.channel || !!c.channels.get(l.channel)))
  // Ctrl + , 打开设置；Ctrl K 快速跳转
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if (e.key === ',') { e.preventDefault(); setSettingsOpen(true) }
      else if (e.key.toLowerCase() === 'k') { e.preventDefault(); setSwitchOpen((v) => !v) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 不弹浏览器自带的右键菜单；输入框和选中的文字保留系统菜单，方便复制粘贴
  const noMenu = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement
    if (t.closest('input, textarea, [contenteditable]') || window.getSelection()?.toString()) return
    e.preventDefault()
  }
  const hosts = (
    <>
      {settingsMounted && <Suspense fallback={null}><SettingsDialog open={settingsOpen} setOpen={setSettingsOpen} page={settingsPage} onPage={setSettingsPage} /></Suspense>}
      <IncomingCall />
      <QuickSwitch open={switchOpen} setOpen={setSwitchOpen} openServer={setServer} />
      <InviteJoin />
      <ReportHost />
      <BotModalHost />
      <CropHost />
      <OnboardingHost serverId={server === HOME ? null : server} />
      <ForwardHost />
      <SharePickerHost />
      <UpdateHost />
      {isWeb && <ToastLayer />}
    </>
  )

  // 手机：列表页（服务器栏 + 频道 / 私信）、提醒、我 三个标签；点进频道是盖在上面的整页聊天
  if (phone) {
    const chatOpen = mTab === 'chats' && mPage === 'chat'
    return (
      <NavContext.Provider value={nav}>
      <div className="relative flex h-full flex-col overflow-hidden bg-body" onContextMenu={noMenu}>
        {mTab === 'chats' ? (
          <div className="flex min-h-0 flex-1 pt-[env(safe-area-inset-top)]">
            <ServerRail phone servers={servers} active={server} setActive={setServer} homeBadge={dmMentions} />
            <div className="flex min-w-0 flex-1 flex-col rounded-tl-[26px] bg-shell px-3 pt-3">
              <InstallBanner />
              {server === HOME ? <DmList phone active={channel[HOME]} setActive={(id) => open(HOME, id)} />
                : <ChannelList key={server} phone serverId={server} hold={!!routePost} active={channel[server]} setActive={(id, view) => open(server, id, view)} onSearch={() => setSwitchOpen(true)} />}
            </div>
          </div>
        ) : mTab === 'inbox' ? <MobileInbox /> : <MobileMe openPage={setMSettings} />}
        <PhoneCallBar onOpen={(id) => { const sid = c.channels.get(id)?.serverId || HOME; open(sid, id, 'stage') }} />
        <TabBar tab={mTab} setTab={(t) => {
          // 切标签只改写当前这条历史（不然来回点几次，返回键要按好几下才退得出去）；点「聊天」总是回到列表页
          const page = t === 'chats' ? 'list' : mPage
          if (t !== mTab || page !== mPage) address.correct()
          setMPage(page)
          setMTab(t)
        }} />
        <AnimatePresence initial={false}>
          {chatOpen && (
            <motion.div key="chat" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 420, damping: 42 }}
              className="absolute inset-0 z-30 flex flex-col bg-surface">
              {server === HOME && (!current || current === FRIENDS || !currentExists) ? (
                <><PageHead title="好友" onBack={back} /><FriendsPage /></>
              ) : current && currentExists ? (
                currentVoice && voiceView[current] !== 'chat'
                  ? <PhoneVoiceStage key={current} channelId={current} serverId={server === HOME ? undefined : server} onBack={back}
                      onChat={() => setVoiceView((m) => ({ ...m, [current]: 'chat' }))} openSettings={() => setMSettings('voice')} />
                  : currentForum ? <Forum key={current} channelId={current} serverId={server} onBack={back} backCount={badge} />
                  : <Chat key={current} channelId={current} serverId={server === HOME ? undefined : server} onBack={back} backCount={badge}
                      onVoice={currentVoice ? () => setVoiceView((m) => ({ ...m, [current]: 'stage' })) : undefined} />
              ) : null}
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {reconnecting && (
            <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
              className="pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+8px)] z-40 flex justify-center">
              <span className="flex items-center gap-1.5 rounded-full bg-warn-soft px-3 py-1.5 text-[12.5px] font-semibold text-warn shadow-[0_6px_20px_-8px_rgb(0_0_0/.35)]"><WifiOff size={14} />连接断开，正在重连…</span>
            </motion.div>
          )}
        </AnimatePresence>
        <MobileSettings page={mSettings} onClose={() => setMSettings(undefined)} />
        {hosts}
      </div>
      </NavContext.Provider>
    )
  }

  return (
    <NavContext.Provider value={nav}>
    <div className="flex h-full flex-col bg-body" onContextMenu={noMenu}>
      <TitleBar right={<Ping />}>
        {/* 很窄时（界面大小调大的最小窗口）搜索框先缩、文字截断、Ctrl K 收起，不压到左边的 STOAT */}
        <div className="flex min-w-0 items-center gap-3">
          {/* 网页端用浏览器自己的后退、前进 */}
          {!isWeb && <div className="flex shrink-0 items-center" onDoubleClick={(e) => e.stopPropagation()}>
            <Tip side="bottom" label={kbd('后退（Alt ←）')}><button onClick={hist.back} disabled={!hist.canBack} aria-label="后退" className="grid h-8 w-7 place-items-center rounded-[9px] text-faint hover:text-ink disabled:opacity-35 disabled:hover:text-faint"><ChevronLeft size={18} /></button></Tip>
            <Tip side="bottom" label={kbd('前进（Alt →）')}><button onClick={hist.forward} disabled={!hist.canForward} aria-label="前进" className="grid h-8 w-7 place-items-center rounded-[9px] text-faint hover:text-ink disabled:opacity-35 disabled:hover:text-faint"><ChevronRight size={18} /></button></Tip>
          </div>}
          <button onClick={() => setSwitchOpen(true)} onDoubleClick={(e) => e.stopPropagation()} className="well flex h-8 w-[min(420px,40vw)] min-w-0 shrink items-center gap-2 rounded-[11px] px-3 text-[12.5px] text-faint hover:text-sub">
            <Search size={14} className="shrink-0" /><span className="min-w-0 truncate">跳到频道、私信、服务器…</span><span className="ml-auto shrink-0 rounded-md bg-black/[0.05] px-1.5 font-mono text-[10.5px] narrow:hidden">{kbd('Ctrl K')}</span>
          </button>
          <Inbox />
          <UpdateChip />
          <AnimatePresence>
            {reconnecting && (
              <motion.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}
                className="flex items-center gap-1.5 rounded-[10px] bg-warn-soft px-2.5 py-1 text-[12px] font-semibold text-warn">
                <WifiOff size={13} />连接断开，正在重连…
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </TitleBar>
      <div className="flex min-h-0 flex-1">
        <ServerRail servers={servers} active={server} setActive={setServer} homeBadge={dmMentions} />
        <div className="flex min-w-0 flex-1 rounded-tl-[26px] bg-shell pr-3">
          <aside className="flex w-[252px] shrink-0 flex-col gap-3 px-3 pt-2 pb-3">
            {server === HOME ? <DmList active={channel[HOME]} setActive={(id) => setChannel((m) => ({ ...m, [HOME]: id }))} />
              : <ChannelList key={server} serverId={server} hold={!!routePost} active={channel[server]} setActive={(id, view, auto) => { if (auto) address.correct(); open(server, id, view) }} />}
            <OverlayFeed />
            <VoiceCard onOpen={(id) => { const sid = c.channels.get(id)?.serverId || HOME; open(sid, id, 'stage') }} openSettings={() => { setSettingsPage('voice'); setSettingsOpen(true) }} />
            <UserCard openSettings={(page) => { setSettingsPage(page); setSettingsOpen(true) }} />
          </aside>
          {server === HOME && (!current || current === FRIENDS || !currentExists) ? (
            <><FriendsPage /><ActiveNow /></>
          ) : current && currentExists ? (
            currentVoice && voiceView[current] !== 'chat'
              ? <VoiceStage key={current} channelId={current} serverId={server === HOME ? undefined : server} onChat={() => setVoiceView((m) => ({ ...m, [current]: 'chat' }))} />
              : currentForum ? <Forum key={current} channelId={current} serverId={server} />
              : <Chat key={current} channelId={current} serverId={server === HOME ? undefined : server} onVoice={currentVoice ? () => setVoiceView((m) => ({ ...m, [current]: 'stage' })) : undefined} />
          ) : <Placeholder instance={instance} />}
        </div>
      </div>
      {hosts}
    </div>
    </NavContext.Provider>
  )
}

/* ---------- 频道列表 ---------- */

/* 分类展开收起：高度动画时裁剪，动完不裁。
   一直裁着的话，分类最后一个频道的选中条投影（比底下留的 4px 长）会被切出一条硬边的浅色底板。
   用 transitionEnd 改 overflow 在重新展开时不生效（motion 15 实测停在 hidden），所以自己记状态。
   刚挂上就带动画时 opacity 从 0 开始，onAnimationStart 之前那一帧不裁也看不见 */
function Unfold({ className, children }: { className?: string; children: React.ReactNode }) {
  const [clip, setClip] = useState(false)
  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft}
      onAnimationStart={() => setClip(true)}
      onAnimationComplete={(d) => setClip(!(typeof d === 'object' && d !== null && (d as { height?: unknown }).height === 'auto'))}
      className={cx(className, clip && 'overflow-hidden')}>
      {children}
    </motion.div>
  )
}

export function ChannelList({ serverId, active, setActive, phone, onSearch, hold }: {
  /** auto：没选过或选的频道没了，自动选第一个（地址只改写，不新记历史） */
  serverId: string; active?: string; setActive: (id: string, view?: 'stage' | 'chat', auto?: boolean) => void
  /** 手机列表页：行高 44、字大一号，不能拖动排序，不自动选第一个频道（选了就会进聊天页），服务器卡片下面多一个搜索框 */
  phone?: boolean; onSearch?: () => void
  /** 打开页面时地址里的频道还在问是不是帖子：先别自动选第一个 */
  hold?: boolean
}) {
  const { client } = useClient()
  const c = client!
  const data = useSnapshot(() => {
    const s = c.servers.get(serverId)
    if (!s) return null
    return {
      name: s.name,
      banner: s.bannerURL,
      channels: s.channels.length,
      // 分类里本来有频道、但自己一个都看不到（私密分类）：整个分类不显示；本来就空的分类照常显示。
      // 有管理频道权限的照常全显示：服务端删频道不会把 ID 从分类里删掉，删光频道的分类不能被藏起来，不然改不了名、删不掉
      // （用 s.havePermission 而不是上面的 manage，手机上 manage 恒为 false）
      cats: s.orderedChannels.filter((cat) => s.havePermission('ManageChannel') || cat.channels.length > 0 || !s.categories?.find((k) => k.id === cat.id)?.channels.length).map((cat) => ({
        id: cat.id, title: cat.title,
        channels: cat.channels.filter(Boolean).map((ch) => ({
          id: ch.id, name: ch.name, icon: ch.icon ? ch.iconURL : undefined, voice: ch.isVoice, ann: ch.isAnnouncement, forum: ch.isForum, priv: isPrivateChannel(ch), unread: ch.unread && !ch.muted, muted: ch.muted, ownMute: channelMutedOnly(ch.id),
          // 论坛：@ 我的条数算在本地已有的帖子上
          mentions: ch.isForum ? forumMentions(c, ch.id, (p) => (p.muted ? 0 : mentionCount(c, p))) : mentionCount(c, ch), count: ch.unread && !ch.muted && !ch.isForum ? unreadCount(ch) : 0, inVoice: ch.voiceParticipants.size, voiceUsers: ch.isVoice ? [...ch.voiceParticipants.keys()] : [],
        })),
      })),
    }
  }, [serverId])
  // 收起的分类记在本机，重启后还是收起的
  const [closed, setClosedRaw] = useState<Record<string, boolean>>(() => JSON.parse(localStorage.getItem('stoat:closed-cats') ?? '{}')[serverId] ?? {})
  const setClosed = (fn: (m: Record<string, boolean>) => Record<string, boolean>) => setClosedRaw((m) => {
    const next = fn(m)
    const all = JSON.parse(localStorage.getItem('stoat:closed-cats') ?? '{}')
    all[serverId] = next
    localStorage.setItem('stoat:closed-cats', JSON.stringify(all))
    return next
  })
  const manage = useSnapshot(() => !!c.servers.get(serverId)?.havePermission('ManageChannel'), [serverId]) && !phone
  // 「隐藏静音的频道」：自己静音的频道不显示（正在看的那个除外）
  const hideMuted = useSnapshot(() => serverFlag(serverId, 'hideMuted'), [serverId])
  const hidden = (ch: { id: string; ownMute: boolean }) => hideMuted && ch.ownMute && ch.id !== active
  const hiddenCount = data ? data.cats.reduce((n, k) => n + k.channels.filter(hidden).length, 0) : 0
  const dnd = useChannelDrag(c, serverId, manage)
  const it = dnd.intent

  // 没选过频道就选第一个文字频道
  useEffect(() => {
    if (phone || hold || !data || (active && data.cats.some((k) => k.channels.some((ch) => ch.id === active)))) return
    const first = data.cats.flatMap((k) => k.channels).find((ch) => !ch.voice)
    if (first) setActive(first.id, undefined, true)
  }, [data, active, setActive, phone, hold])

  // 有人的语音频道（按列表顺序），给「N 人在语音中」小胶囊用
  const voiceRooms = useMemo(() => (data?.cats ?? []).flatMap((k) => k.channels.filter((ch) => ch.voice && ch.voiceUsers.length && !hidden(ch)).map((ch) => ({ id: ch.id, cat: k.id, users: ch.voiceUsers }))),
    [data, hideMuted, active]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div className="flex-1" />
  return (
    <>
      {/* 有横幅：卡片拉高，图片不再淡化，底下一层渐暗托住白字；GIF 横幅服务器直接给原图，会动 */}
      <ServerMenu serverId={serverId} tall={!!data.banner}>
        {data.banner
          ? <><img src={data.banner} alt="" className="absolute inset-0 size-full object-cover" /><span className="absolute inset-0 bg-gradient-to-t from-shade/70 via-shade/15 to-transparent" /></>
          : <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[60%] opacity-70" />}
        <span className={cx('relative flex h-full flex-col', data.banner ? 'justify-end pb-3 text-white [text-shadow:0_1px_3px_rgb(0_0_0/.45)]' : 'justify-center')}>
          <span className="flex min-w-0 items-center gap-1 text-[16px] font-bold"><span className="truncate">{data.name}</span><ChevronDown size={15} className={cx('chev shrink-0 transition-transform duration-200', data.banner ? 'text-white/80' : 'text-faint')} /></span>
          <span className={cx('mt-1 font-mono text-[11px]', data.banner ? 'text-white/80' : 'text-faint')}>{data.channels} 个频道</span>
        </span>
      </ServerMenu>
      {phone && onSearch && (
        <button onClick={onSearch} className="well -mb-1 flex h-11 shrink-0 items-center gap-2 rounded-[14px] px-3 text-[14px] text-faint">
          <Search size={16} className="shrink-0" /><span className="truncate">搜索频道、私信、服务器</span>
        </button>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <VoicePeek c={c} box={dnd.box} rooms={voiceRooms} closed={closed} open={(cat) => setClosed((m) => ({ ...m, [cat]: false }))} />
      <div ref={(el) => { dnd.box.current = el }} onClickCapture={dnd.onClickCapture} className="relative -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <LayoutGroup id={'ch-' + serverId}>
          {data.cats.map((cat) => (
            <div key={cat.id} className={cx('relative mb-2', dnd.drag?.id === cat.id && 'opacity-40')}>
              {it?.kind === 'cat' && it.before === cat.id && <DropLine className="-top-1" />}
              {it?.kind === 'channel' && it.cat === cat.id && !it.before && <DropLine className="-bottom-[3px]" />}
              {cat.id !== 'default' && (
                <CategoryMenu serverId={serverId} categoryId={cat.id} title={cat.title}>
                  <button data-cat={cat.id} ref={dnd.reg(cat.id, 'cat', cat.id)} onPointerDown={dnd.press(cat.id, 'cat', cat.title)} onClick={() => setClosed((m) => ({ ...m, [cat.id]: !m[cat.id] }))} className={cx('w-full', manage && 'touch-none', phone && 'py-1')}>
                    <Label right={<motion.span animate={{ rotate: closed[cat.id] ? -90 : 0 }} transition={spring} className="text-faint"><ChevronDown size={13} /></motion.span>}>{cat.title}</Label>
                  </button>
                </CategoryMenu>
              )}
              <AnimatePresence initial={false}>
                {!closed[cat.id] && (
                  <Unfold className="px-0.5 pb-1">
                    {cat.channels.filter((ch) => !hidden(ch)).map((ch) => {
                      const on = active === ch.id
                      const wrap = (node: React.ReactNode) => (
                        <div key={ch.id} data-ch={ch.id} ref={dnd.reg(ch.id, 'channel', cat.id)} onPointerDown={dnd.press(ch.id, 'channel', ch.name, ch.voice ? 'voice' : ch.ann ? 'ann' : ch.forum ? 'forum' : undefined, ch.priv)} className={cx('relative', manage && 'touch-none', dnd.drag?.id === ch.id && 'opacity-40')}>
                          {it?.kind === 'channel' && it.before === ch.id && <DropLine className="top-[1px]" />}
                          {node}
                        </div>
                      )
                      if (ch.voice) return wrap(<ChannelMenu channelId={ch.id}><VoiceChannel id={ch.id} name={ch.name} serverId={serverId} active={on} /></ChannelMenu>)
                      return wrap(
                        <ChannelMenu channelId={ch.id}>
                        <motion.button whileTap={{ scale: 0.98 }} onClick={() => setActive(ch.id)}
                          className={cx('relative flex w-full items-center rounded-xl px-3 transition-colors', phone ? 'mt-0.5 h-11 gap-3 text-[15px]' : 'mt-1 h-9 gap-2.5 text-[14px]',
                            on || ch.unread ? 'font-semibold text-ink' : ch.muted ? 'text-faint/80 hover:text-sub' : 'text-sub hover:text-ink')}>
                          {on && <motion.div layoutId="ch-pill" transition={spring} className="raised shallow absolute inset-0 rounded-xl" />}
                          {/* 有没看过的消息：左边一道粉色竖条，整行淡粉底 */}
                          <AnimatePresence>
                            {ch.unread && !on && <motion.i key="bar" initial={{ scaleY: 0, opacity: 0 }} animate={{ scaleY: 1, opacity: 1 }} exit={{ scaleY: 0, opacity: 0 }} transition={spring}
                              className="absolute top-1/2 -left-0.5 h-4 w-[4px] -translate-y-1/2 rounded-full bg-rose" />}
                          </AnimatePresence>
                          {ch.unread && !on && <i className="absolute inset-0 rounded-xl bg-rose/[0.07]" />}
                          {ch.icon ? <img src={ch.icon} alt="" className="relative size-[18px] shrink-0 rounded-[6px] object-cover" />
                            : <ChannelGlyph className={cx('relative', on ? 'text-rose' : 'text-faint')} kind={ch.voice ? 'voice' : ch.ann ? 'ann' : ch.forum ? 'forum' : 'text'} size={phone ? 18 : 16} locked={ch.priv} />}
                          <span className="relative min-w-0 flex-1 truncate text-left">{ch.name}</span>
                          {ch.inVoice > 0 && <span className="relative font-mono text-[11px] text-mint">{ch.inVoice} 人</span>}
                          {ch.ownMute && <BellOff size={13} className="relative text-faint" aria-label="已静音" />}
                          {ch.mentions > 0 ? <span title={`${ch.mentions} 条提到你`} className="relative flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose px-1.5 font-mono text-[11px] font-bold text-white">@<Roll value={Math.min(ch.mentions, 99)} />{ch.mentions > 99 && '+'}</span>
                            : ch.count > 0 && <span title={`${ch.count >= 100 ? '99+' : ch.count} 条未读`} className="relative flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-soft px-1.5 font-mono text-[11px] font-bold text-rose-deep"><Roll value={Math.min(ch.count, 99)} />{ch.count > 99 && '+'}</span>}
                        </motion.button>
                        </ChannelMenu>
                      )
                    })}
                  </Unfold>
                )}
              </AnimatePresence>
            </div>
          ))}
        </LayoutGroup>
        {it?.kind === 'cat' && !it.before && <div className="relative h-2"><DropLine className="top-0" /></div>}
        {hiddenCount > 0 && (
          <button onClick={() => setServerFlag(serverId, 'hideMuted', false)} className="mx-3 mb-2 flex items-center gap-1.5 text-[12px] text-faint hover:text-sub">
            <EyeOff size={12} />隐藏了 {hiddenCount} 个静音的频道 · 显示
          </button>
        )}
        {dnd.ghost}
      </div>
      </div>
    </>
  )
}

/* ---------- 私信列表 ---------- */

export function DmList({ active, setActive, phone }: { active?: string; setActive: (id: string) => void; phone?: boolean }) {
  const { client } = useClient()
  const c = client!
  const dms = useSnapshot(() => c.channels
    .filter((ch) => (ch.type === 'DirectMessage' && ch.active) || ch.type === 'Group')
    .map((ch) => {
      const u = ch.type === 'DirectMessage' ? ch.recipient : undefined
      return {
        id: ch.id, name: u ? u.displayName : ch.name, uid: u?.id ?? ch.id, avatar: u?.avatar ? u.avatarURL : ch.iconURL,
        presence: u ? (u.presence as Presence) : undefined, unread: ch.unread && !ch.muted, muted: ch.muted, last: ch.lastMessageId ?? '',
        inCall: ch.voiceParticipants.size,
      }
    })
    .sort((a, b) => (a.last < b.last ? 1 : -1)))
  const incoming = useIncomingCount()
  const [q, setQ] = useState('')
  const shown = q.trim() ? dms.filter((d) => d.name.toLowerCase().includes(q.trim().toLowerCase())) : dms
  const notesId = useSnapshot(() => c.channels.find((ch) => ch.type === 'SavedMessages')?.id)
  const notesOn = !!active && active === notesId
  const friendsOn = !notesOn && (!active || active === FRIENDS || !dms.some((d) => d.id === active))
  // 笔记频道第一次用时服务器才建：打开自己的「私信」就是笔记
  const openNotes = async () => { if (notesId) setActive(notesId); else { const ch = await c.user!.openDM(); setActive(ch.id) } }
  const [newGroup, setNewGroup] = useState(false)
  return (
    <>
      <div className={cx('flex shrink-0 items-center', phone ? 'gap-2' : 'raised h-[76px] rounded-[20px] px-3')}>
        <label className={cx('well flex h-11 min-w-0 items-center gap-2 rounded-[14px] px-3 text-[13px] text-faint focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]', phone ? 'flex-1' : 'w-full')}>
          <Search size={phone ? 16 : 15} className="shrink-0" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="找人或开始对话" aria-label="搜索私信" className={cx('h-full min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint', phone && 'text-[16px]')} />
        </label>
        {phone && <button onClick={() => setNewGroup(true)} aria-label="创建群聊" className="well grid size-11 shrink-0 place-items-center rounded-[14px] text-sub"><Plus size={20} /></button>}
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <LayoutGroup id="dms">
        <button onClick={() => setActive(FRIENDS)}
          className={cx('relative mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 transition-colors', phone ? 'h-11 text-[15px]' : 'h-10 text-[14px]', friendsOn && !phone ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
          {friendsOn && !phone && <motion.div layoutId="dm-pill" transition={spring} className="raised shallow absolute inset-0 rounded-xl" />}
          <Users size={phone ? 18 : 17} className={cx('relative', friendsOn && !phone ? 'text-rose' : 'text-faint')} />
          <span className="relative flex-1 text-left">好友</span>
          {incoming > 0 && <span className="relative rounded-md bg-rose px-1.5 font-mono text-[11px] font-bold text-white">{incoming}</span>}
        </button>
        <button onClick={() => void openNotes()}
          className={cx('relative mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 transition-colors', phone ? 'h-11 text-[15px]' : 'h-10 text-[14px]', notesOn && !phone ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
          {notesOn && !phone && <motion.div layoutId="dm-pill" transition={spring} className="raised shallow absolute inset-0 rounded-xl" />}
          <NotebookPen size={phone ? 18 : 17} className={cx('relative', notesOn && !phone ? 'text-rose' : 'text-faint')} />
          <span className="relative flex-1 text-left">笔记</span>
        </button>
        <div className="mt-3"><Label right={phone ? undefined : <Tip label="创建群聊"><button onClick={() => setNewGroup(true)} aria-label="创建群聊" className="grid size-6 place-items-center rounded-[8px] text-faint hover:bg-black/[0.05] hover:text-ink"><Plus size={14} /></button></Tip>}>私信</Label></div>
        {shown.length === 0 && <div className="px-2 py-6 text-center text-[12.5px] text-faint">{q.trim() ? '没有找到，去「好友」里找找' : '还没有私信'}</div>}
          {shown.map((d) => {
            const on = active === d.id && !phone
            return (
              <DmMenu key={d.id} channelId={d.id} name={d.name}>
              <button onClick={() => setActive(d.id)} className={cx('relative flex w-full items-center rounded-xl px-2.5 text-left transition-colors', phone ? 'mt-0.5 h-14 gap-3' : 'mt-1 h-[48px] gap-2.5', !on && 'hover:bg-paper/45', d.muted && !on && 'opacity-60')}>
                {on && <motion.div layoutId="dm-pill" transition={spring} className="raised shallow absolute inset-0 rounded-xl" />}
                <span className="relative"><Avatar id={d.uid} name={d.name} src={d.avatar} size={phone ? 40 : 32} presence={d.presence} /></span>
                <span className={cx('relative min-w-0 flex-1 truncate', phone ? 'text-[15px]' : 'text-[13.5px]', on || d.unread ? 'font-semibold text-ink' : 'text-sub')}>{d.name}</span>
                {d.inCall > 0 && <span className="relative flex items-center gap-1 rounded-md bg-mint/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-mint" title="正在通话"><Phone size={11} />{d.inCall}</span>}
                {d.muted && <BellOff size={13} className="relative text-faint" aria-label="已静音" />}
                {d.unread && <span className="relative size-2 rounded-full bg-rose" />}
              </button>
              </DmMenu>
            )
          })}
        </LayoutGroup>
      </div>
      <CreateGroup open={newGroup} setOpen={setNewGroup} />
    </>
  )
}

/* ---------- 用户卡 ---------- */

function UserCard({ openSettings }: { openSettings: (page?: string) => void }) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <MeCard openSettings={openSettings} />
      <Key label="设置" size={34} onClick={() => openSettings()}><Gear size={18} /></Key>
    </div>
  )
}

/* ---------- 没选中频道时 ---------- */

function Placeholder({ instance }: { instance: string }) {
  const host = useMemo(() => instance.replace(/^https?:\/\//, ''), [instance])
  return (
    <main className="flex min-w-0 flex-1 flex-col py-2">
      <div className="raised grid min-h-0 flex-1 place-items-center rounded-[26px] p-6">
        <div className="lcd relative grid h-[220px] w-[min(480px,100%)] place-items-center overflow-hidden rounded-[22px]">
          <div className="dots-rose absolute inset-0 opacity-20" />
          <div className="relative text-center">
            <div className="font-mono text-[11px] tracking-wider text-faint">已连接 {host}</div>
            <div className="mt-2 text-[16px] font-bold">选一个频道或私信开始聊天</div>
          </div>
        </div>
      </div>
    </main>
  )
}

/* ---------- 网页端地址栏 ---------- */

/**
  位置变了就改地址栏：自己点过去的记一条历史，浏览器后退、前进过来的只改写当前这条（不然「前进」就没了）。
  第一次（刚登录、刚刷新）也只改写：/、/invite/… 换成实际所在的地址。
  地址里是邀请链接：登录进来后弹出加入窗口。
  返回值 back()：手机聊天页左上角的返回。这次打开以后自己点进来的，退一条浏览器历史；
  直接打开的链接（前面没有我们的历史）就只回到列表页，不把人退出网站。
*/
function useWebAddress(route: Route, path: string, fill: boolean, resolve: (r: Route) => { path: string; apply: () => void } | null) {
  const replaceNext = useRef(true)
  // 自动纠正（地址里的服务器自己不在）：留到地址真的变了才用掉。纠正可能和第一次同步地址在同一轮里，
  // 那一轮地址还没变，不能被它吃掉
  const fixing = useRef(false)
  const last = useRef('')
  const now = useRef(path)
  now.current = path
  const resolveRef = useRef(resolve)
  resolveRef.current = resolve
  useEffect(() => {
    if (!isWeb) return
    if (route.kind === 'invite') openInvite(route.code)
  }, [route])
  useEffect(() => {
    if (!isWeb) return
    const prev = last.current
    last.current = path
    // 电脑布局第一次进某个服务器：先是 /server/X，紧接着自动选了第一个频道。补上频道只改写，不算一次新的跳转
    //（手机上 /server/X 是列表页，点频道是真的跳转，不算）
    const filled = fill && /^\/server\/[^/]+$/.test(prev) && path.startsWith(prev + '/channel/')
    const replace = replaceNext.current || fixing.current || filled
    replaceNext.current = false
    if (location.pathname === path) return
    fixing.current = false
    const depth = (history.state?.d as number | undefined) ?? 0
    if (replace) history.replaceState({ d: depth }, '', path)
    // 刚关掉的面板那条历史还没退（同一轮里关面板、换地址）：直接占用它，不然这次记的会被那次后退冲掉
    else if (takeOver()) history.replaceState({ d: depth + 1 }, '', path)
    else history.pushState({ d: depth + 1 }, '', path)
  }, [path, fill])
  useEffect(() => {
    if (!isWeb) return
    const onPop = () => {
      // 关面板用掉的那次返回（地址没变），不当成换页面
      if (consumedPop()) return
      const r = parseRoute(location.pathname)
      if (r.kind === 'invite') { openInvite(r.code); return }
      const t = resolveRef.current(r)
      if (!t) return
      // 退回去以后位置其实没变（比如 /server/X，而 X 里记着的就是正在看的频道）：
      // 不会有状态变化，地址栏直接改成实际的位置；不留着「下一次改写」，免得吞掉之后的一次跳转
      if (t.path === now.current) {
        if (location.pathname !== t.path) history.replaceState(history.state, '', t.path)
      } else replaceNext.current = true
      t.apply()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return {
    correct: () => { fixing.current = true },
    back: () => {
      if (((history.state?.d as number | undefined) ?? 0) > 0) { history.back(); return }
      const t = resolveRef.current({ kind: 'home' })
      if (t && t.path !== now.current) replaceNext.current = true
      t?.apply()
    },
  }
}
