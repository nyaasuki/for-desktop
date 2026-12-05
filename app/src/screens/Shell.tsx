import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Popover } from '@base-ui/react/popover'
import { BellOff, ChevronDown, ChevronLeft, ChevronRight, NotebookPen, Hash, LogOut, Phone, Plus, Search, Settings as Gear, Users, Volume2, WifiOff } from 'lucide-react'
import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { TitleBar } from '../components/TitleBar'
import { Chat } from './chat/Chat'
import { useOnce } from '../lib/lazy'
import { bindNotifications, setActiveChannel } from '../lib/notify'
import { apply as applySettings, bindZoomKeys, useSettings } from '../lib/settings'
import { Avatar, Key, Label, Roll, Tip, cx, presenceText, soft, spring, type Presence } from '../ui'
import { VoiceChannel } from './voice/VoiceChannel'
import { VoiceCard } from './voice/VoiceCard'
import { VoiceStage } from './voice/VoiceStage'
import { IncomingCall } from './voice/IncomingCall'
import { QuickSwitch } from './QuickSwitch'
import { Inbox } from './Inbox'
import { bindRinging, fakeIncoming } from '../lib/voice/ring'
import { bindPushToTalk } from '../lib/voice/ptt'
import { resetVoice } from '../lib/voice/voice'
import { clearActivity, startGameDetect } from '../lib/games/detect'
import { onBeforeQuit, setBadge } from '../lib/desktop'
import { activityOf } from '../lib/games'
import { ActivityCard, ActivityLine } from '../lib/games/ui'
import { UserBadges } from '../lib/badges'
import { NavContext, type Nav } from '../lib/nav'
import { FriendsPage, useIncomingCount } from './home/Friends'
import { ActiveNow } from './home/ActiveNow'
import { ServerMenu } from './server/ServerMenu'
import { ServerRail } from './ServerRail'
import { bindOrdering } from '../lib/ordering'
import { CreateGroup, DmMenu } from './chat/Group'
import { InviteJoin } from './chat/InviteCard'
import { ReportHost } from './Report'
import { ForwardHost } from './chat/Forward'
import { UpdateChip, UpdateHost } from './Update'
import { bindShortcuts } from '../lib/shortcuts'
import { useNavHistory } from '../lib/history'
import { onMessageLink } from '../lib/invite'
import { bindNotifyPrefs, channelMutedOnly, levelFor, serverMuted } from '../lib/notifyPrefs'
import { CategoryMenu, ChannelMenu } from './server/ChannelMenu'
import { DropLine, useChannelDrag } from './server/channelDrag'

/*
  阶段 0 的主界面：服务器栏、频道列表、用户卡都读真实数据（stoat.js 实时同步）。
  中间的消息区先放占位，阶段 1 接上消息收发。
*/

const HOME = '@home'
/** 私信主页里「好友」这一页（不是频道 id） */
const FRIENDS = 'friends'
// 设置窗口第一次打开时才加载
const SettingsDialog = lazy(() => import('./Settings').then((m) => ({ default: m.SettingsDialog })))

export function Shell() {
  const { client, reconnecting, instance } = useClient()
  const c = client!
  const [server, setServer] = useState<string>(() => localStorage.getItem('stoat:last-server') ?? HOME)
  const [channel, setChannel] = useState<Record<string, string>>(() => JSON.parse(localStorage.getItem('stoat:last-channel') ?? '{}'))

  // 静音的频道不算未读；设成「不通知」的频道不算 @ 我
  const servers = useSnapshot(() => c.servers.toList().map((s) => {
    const seen = s.channels.filter((ch) => ch.havePermission('ViewChannel'))
    return {
      id: s.id, name: s.name, icon: s.iconURL, muted: serverMuted(s.id),
      unread: seen.some((ch) => ch.unread && !ch.muted),
      mentions: seen.reduce((n, ch) => n + (levelFor(ch) === 'none' ? 0 : ch.mentions?.size ?? 0), 0),
    }
  }))
  const dmMentions = useSnapshot(() => c.channels.filter((ch) => (ch.type === 'DirectMessage' || ch.type === 'Group') && ch.unread && !ch.muted).length)

  // 选中的服务器被删了 / 被踢了就回主页
  useEffect(() => { if (server !== HOME && servers.length && !servers.some((s) => s.id === server)) setServer(HOME) }, [servers, server])
  useEffect(() => { localStorage.setItem('stoat:last-server', server) }, [server])
  useEffect(() => { localStorage.setItem('stoat:last-channel', JSON.stringify(channel)) }, [channel])
  useEffect(() => { setActiveChannel(channel[server] ?? null) }, [channel, server])
  useEffect(() => bindNotifyPrefs(c), [c])
  useEffect(() => bindOrdering(c), [c])
  useEffect(() => bindNotifications(c), [c])
  useEffect(() => { applySettings(); return bindZoomKeys() }, [])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsMounted = useOnce(settingsOpen)
  // 语音频道在主区域显示语音画面还是文字聊天
  const [voiceView, setVoiceView] = useState<Record<string, 'stage' | 'chat'>>({})
  useEffect(() => bindPushToTalk(), [])
  // 退出登录（Shell 卸载）时离开语音
  useEffect(() => () => resetVoice(), [])
  useEffect(() => startGameDetect(c), [c])
  // 私信、群聊来电
  useEffect(() => bindRinging(c), [c])
  useEffect(() => { if (import.meta.env.DEV) Object.assign(window, { __fakeCall: fakeIncoming }) }, [])
  // 退出前清掉「正在玩」（服务器也会在断线时清，这里让别人马上看到）
  useEffect(() => onBeforeQuit(clearActivity), [])
  // 任务栏角标：服务器里 @ 我的数量 + 有未读的私信
  const { taskbarBadge } = useSettings()
  const badge = servers.reduce((n, s) => n + s.mentions, 0) + dmMentions
  useEffect(() => { setBadge(taskbarBadge ? badge : 0, badge ? `Stoat · ${badge} 条新消息` : 'Stoat') }, [badge, taskbarBadge])
  useEffect(() => () => setBadge(0, 'Stoat'), [])
  const open = (sid: string, id: string, view?: 'stage' | 'chat') => {
    setServer(sid)
    setChannel((m) => ({ ...m, [sid]: id }))
    if (view) setVoiceView((m) => ({ ...m, [id]: view }))
  }
  const current = channel[server]
  const nav = useMemo<Nav>(() => ({
    openDm: (id) => { setServer(HOME); setChannel((m) => ({ ...m, [HOME]: id })) },
    openChannel: (sid, id, view) => open(sid, id, view),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [])
  // 私信、群聊在 SDK 里也算 isVoice（可以发起通话），但默认打开文字聊天；这里只认服务器里的语音频道
  // 退出群聊、频道被删时要跟着刷新，所以这里也订阅
  const currentExists = useSnapshot(() => !!current && !!c.channels.get(current), [current])
  const currentVoice = useSnapshot(() => { const x = current ? c.channels.get(current) : undefined; return !!x?.isVoice && x.type !== 'DirectMessage' && x.type !== 'Group' }, [current])
  const [switchOpen, setSwitchOpen] = useState(false)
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

  return (
    <NavContext.Provider value={nav}>
    <div className="flex h-full flex-col bg-body" onContextMenu={(e) => {
      // 不弹浏览器自带的右键菜单；输入框和选中的文字保留系统菜单，方便复制粘贴
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable]') || window.getSelection()?.toString()) return
      e.preventDefault()
    }}>
      <TitleBar>
        <div className="flex items-center gap-3">
          <div className="flex items-center" onDoubleClick={(e) => e.stopPropagation()}>
            <Tip side="bottom" label="后退（Alt ←）"><button onClick={hist.back} disabled={!hist.canBack} aria-label="后退" className="grid h-8 w-7 place-items-center rounded-[9px] text-faint hover:text-ink disabled:opacity-35 disabled:hover:text-faint"><ChevronLeft size={17} /></button></Tip>
            <Tip side="bottom" label="前进（Alt →）"><button onClick={hist.forward} disabled={!hist.canForward} aria-label="前进" className="grid h-8 w-7 place-items-center rounded-[9px] text-faint hover:text-ink disabled:opacity-35 disabled:hover:text-faint"><ChevronRight size={17} /></button></Tip>
          </div>
          <button onClick={() => setSwitchOpen(true)} onDoubleClick={(e) => e.stopPropagation()} className="well flex h-8 w-[min(420px,40vw)] items-center gap-2 rounded-[11px] px-3 text-[12.5px] text-faint hover:text-sub">
            <Search size={14} />跳到频道、私信、服务器…<span className="ml-auto rounded-md bg-black/[0.05] px-1.5 font-mono text-[10.5px]">Ctrl K</span>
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
              : <ChannelList key={server} serverId={server} active={channel[server]} setActive={(id, view) => open(server, id, view)} />}
            <VoiceCard onOpen={(id) => { const sid = c.channels.get(id)?.serverId || HOME; open(sid, id, 'stage') }} />
            <UserCard openSettings={() => setSettingsOpen(true)} />
          </aside>
          {server === HOME && (!current || current === FRIENDS || !currentExists) ? (
            <><FriendsPage /><ActiveNow /></>
          ) : current && currentExists ? (
            currentVoice && voiceView[current] !== 'chat'
              ? <VoiceStage key={current} channelId={current} serverId={server === HOME ? undefined : server} onChat={() => setVoiceView((m) => ({ ...m, [current]: 'chat' }))} />
              : <Chat key={current} channelId={current} serverId={server === HOME ? undefined : server} onVoice={currentVoice ? () => setVoiceView((m) => ({ ...m, [current]: 'stage' })) : undefined} />
          ) : <Placeholder instance={instance} />}
        </div>
      </div>
      {settingsMounted && <Suspense fallback={null}><SettingsDialog open={settingsOpen} setOpen={setSettingsOpen} /></Suspense>}
      <IncomingCall />
      <QuickSwitch open={switchOpen} setOpen={setSwitchOpen} openServer={setServer} />
      <InviteJoin />
      <ReportHost />
      <ForwardHost />
      <UpdateHost />
    </div>
    </NavContext.Provider>
  )
}

/* ---------- 频道列表 ---------- */

function ChannelList({ serverId, active, setActive }: { serverId: string; active?: string; setActive: (id: string, view?: 'stage' | 'chat') => void }) {
  const { client } = useClient()
  const c = client!
  const data = useSnapshot(() => {
    const s = c.servers.get(serverId)
    if (!s) return null
    return {
      name: s.name,
      banner: s.bannerURL,
      channels: s.channels.length,
      cats: s.orderedChannels.map((cat) => ({
        id: cat.id, title: cat.title,
        channels: cat.channels.filter(Boolean).map((ch) => ({
          id: ch.id, name: ch.name, icon: ch.icon ? ch.iconURL : undefined, voice: ch.isVoice, unread: ch.unread && !ch.muted, muted: ch.muted, ownMute: channelMutedOnly(ch.id), mentions: levelFor(ch) === 'none' ? 0 : ch.mentions?.size ?? 0, inVoice: ch.voiceParticipants.size,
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
  const manage = useSnapshot(() => !!c.servers.get(serverId)?.havePermission('ManageChannel'), [serverId])
  const dnd = useChannelDrag(c, serverId, manage)
  const it = dnd.intent

  // 没选过频道就选第一个文字频道
  useEffect(() => {
    if (!data || (active && data.cats.some((k) => k.channels.some((ch) => ch.id === active)))) return
    const first = data.cats.flatMap((k) => k.channels).find((ch) => !ch.voice)
    if (first) setActive(first.id)
  }, [data, active, setActive])

  if (!data) return <div className="flex-1" />
  return (
    <>
      <ServerMenu serverId={serverId}>
        {data.banner ? <img src={data.banner} alt="" className="absolute inset-0 size-full object-cover opacity-30" /> : <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[60%] opacity-70" />}
        <span className="relative flex h-full flex-col justify-center">
          <span className="flex min-w-0 items-center gap-1 text-[16px] font-bold"><span className="truncate">{data.name}</span><ChevronDown size={15} className="chev shrink-0 text-faint transition-transform duration-200" /></span>
          <span className="mt-1 font-mono text-[11px] text-faint">{data.channels} 个频道</span>
        </span>
      </ServerMenu>
      <div ref={(el) => { dnd.box.current = el }} onClickCapture={dnd.onClickCapture} className="relative -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <LayoutGroup id={'ch-' + serverId}>
          {data.cats.map((cat) => (
            <div key={cat.id} className={cx('relative mb-2', dnd.drag?.id === cat.id && 'opacity-40')}>
              {it?.kind === 'cat' && it.before === cat.id && <DropLine className="-top-1" />}
              {it?.kind === 'channel' && it.cat === cat.id && !it.before && <DropLine className="-bottom-[3px]" />}
              {cat.id !== 'default' && (
                <CategoryMenu serverId={serverId} categoryId={cat.id} title={cat.title}>
                  <button ref={dnd.reg(cat.id, 'cat', cat.id)} onPointerDown={dnd.press(cat.id, 'cat', cat.title)} onClick={() => setClosed((m) => ({ ...m, [cat.id]: !m[cat.id] }))} className="w-full touch-none">
                    <Label right={<motion.span animate={{ rotate: closed[cat.id] ? -90 : 0 }} transition={spring} className="text-faint"><ChevronDown size={13} /></motion.span>}>{cat.title}</Label>
                  </button>
                </CategoryMenu>
              )}
              <AnimatePresence initial={false}>
                {!closed[cat.id] && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden px-0.5 pb-1">
                    {cat.channels.map((ch) => {
                      const on = active === ch.id
                      const wrap = (node: React.ReactNode) => (
                        <div key={ch.id} ref={dnd.reg(ch.id, 'channel', cat.id)} onPointerDown={dnd.press(ch.id, 'channel', ch.name, ch.voice)} className={cx('relative', manage && 'touch-none', dnd.drag?.id === ch.id && 'opacity-40')}>
                          {it?.kind === 'channel' && it.before === ch.id && <DropLine className="top-[1px]" />}
                          {node}
                        </div>
                      )
                      if (ch.voice) return wrap(<ChannelMenu channelId={ch.id}><VoiceChannel id={ch.id} name={ch.name} serverId={serverId} active={on} onOpen={(view) => setActive(ch.id, view)} /></ChannelMenu>)
                      return wrap(
                        <ChannelMenu channelId={ch.id}>
                        <motion.button whileTap={{ scale: 0.98 }} onClick={() => setActive(ch.id)}
                          className={cx('relative mt-1 flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
                            on || ch.unread ? 'font-semibold text-ink' : ch.muted ? 'text-faint/80 hover:text-sub' : 'text-sub hover:text-ink')}>
                          {on && <motion.div layoutId="ch-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                          {ch.icon ? <img src={ch.icon} alt="" className="relative size-[18px] shrink-0 rounded-[6px] object-cover" />
                            : <span className={cx('relative', on ? 'text-rose' : 'text-faint')}>{ch.voice ? <Volume2 size={16} /> : <Hash size={16} />}</span>}
                          <span className="relative min-w-0 flex-1 truncate text-left">{ch.name}</span>
                          {ch.inVoice > 0 && <span className="relative font-mono text-[11px] text-mint">{ch.inVoice} 人</span>}
                          {ch.ownMute && <BellOff size={13} className="relative text-faint" aria-label="已静音" />}
                          {ch.mentions > 0 && <span className="relative rounded-md bg-rose-soft px-1.5 font-mono text-[11px] font-bold text-rose-deep"><Roll value={ch.mentions} /></span>}
                        </motion.button>
                        </ChannelMenu>
                      )
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </LayoutGroup>
        {it?.kind === 'cat' && !it.before && <div className="relative h-2"><DropLine className="top-0" /></div>}
        {dnd.ghost}
      </div>
    </>
  )
}

/* ---------- 私信列表 ---------- */

function DmList({ active, setActive }: { active?: string; setActive: (id: string) => void }) {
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
      <div className="raised flex h-[76px] shrink-0 items-center rounded-[20px] px-3">
        <label className="well flex h-11 w-full items-center gap-2 rounded-[14px] px-3 text-[13px] text-faint focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]">
          <Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="找人或开始对话" aria-label="搜索私信" className="h-full min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
        </label>
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <LayoutGroup id="dms">
        <button onClick={() => setActive(FRIENDS)}
          className={cx('relative mt-1 flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors', friendsOn ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
          {friendsOn && <motion.div layoutId="dm-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
          <Users size={17} className={cx('relative', friendsOn ? 'text-rose' : 'text-faint')} />
          <span className="relative flex-1 text-left">好友</span>
          {incoming > 0 && <span className="relative rounded-md bg-rose px-1.5 font-mono text-[11px] font-bold text-white">{incoming}</span>}
        </button>
        <button onClick={() => void openNotes()}
          className={cx('relative mt-1 flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors', notesOn ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
          {notesOn && <motion.div layoutId="dm-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
          <NotebookPen size={17} className={cx('relative', notesOn ? 'text-rose' : 'text-faint')} />
          <span className="relative flex-1 text-left">笔记</span>
        </button>
        <div className="mt-3"><Label right={<Tip label="创建群聊"><button onClick={() => setNewGroup(true)} aria-label="创建群聊" className="grid size-6 place-items-center rounded-[8px] text-faint hover:bg-black/[0.05] hover:text-ink"><Plus size={14} /></button></Tip>}>私信</Label></div>
        {shown.length === 0 && <div className="px-2 py-6 text-center text-[12.5px] text-faint">{q.trim() ? '没有找到，去「好友」里找找' : '还没有私信'}</div>}
          {shown.map((d) => {
            const on = active === d.id
            return (
              <DmMenu key={d.id} channelId={d.id} name={d.name}>
              <button onClick={() => setActive(d.id)} className={cx('relative mt-1 flex h-[48px] w-full items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors', !on && 'hover:bg-paper/45', d.muted && !on && 'opacity-60')}>
                {on && <motion.div layoutId="dm-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                <span className="relative"><Avatar id={d.uid} name={d.name} src={d.avatar} size={32} presence={d.presence} /></span>
                <span className={cx('relative min-w-0 flex-1 truncate text-[13.5px]', on || d.unread ? 'font-semibold text-ink' : 'text-sub')}>{d.name}</span>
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

function UserCard({ openSettings }: { openSettings: () => void }) {
  const { client, logout } = useClient()
  const c = client!
  const me = useSnapshot(() => {
    const u = c.user
    return u ? { id: u.id, name: u.displayName, username: u.username, disc: u.discriminator, avatar: u.avatar ? u.avatarURL : undefined, presence: u.presence as Presence, status: u.statusMessage(), activity: activityOf(u), badges: u.customBadges } : null
  })
  if (!me) return null
  return (
    <div className="flex shrink-0 items-center gap-1">
    <Popover.Root>
      <Popover.Trigger className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[14px] px-1 py-1 text-left outline-none hover:bg-paper/45 data-[popup-open]:bg-paper/60">
        <Avatar id={me.id} name={me.name} src={me.avatar} size={34} presence={me.presence} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13.5px] font-semibold">{me.name}</div>
          {me.activity ? <ActivityLine a={me.activity} className="font-mono text-[10.5px] text-sub" />
            : <div className="truncate font-mono text-[10.5px] text-faint">{me.status ?? `#${me.disc} · ${presenceText[me.presence]}`}</div>}
        </div>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8}>
          <Popover.Popup className="raised w-[236px] origin-[var(--transform-origin)] rounded-[18px] p-1.5 outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="px-2.5 pt-2 pb-2.5">
              <div className="flex items-center gap-1.5"><span className="min-w-0 truncate text-[14px] font-bold">{me.name}</span><UserBadges ids={me.badges} /></div>
              <div className="font-mono text-[11px] text-faint">{me.username}#{me.disc}</div>
              {me.activity && <div className="mt-2"><ActivityCard a={me.activity} /></div>}
            </div>
            <div className="my-1 h-px bg-line" />
            <Popover.Close onClick={openSettings} className="flex h-9 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[13.5px] outline-none hover:bg-rose-soft hover:text-rose-deep">
              <Gear size={16} />设置<span className="ml-auto font-mono text-[10.5px] text-faint">Ctrl ,</span>
            </Popover.Close>
            <Popover.Close onClick={() => logout()} className="flex h-9 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[13.5px] text-rose-deep outline-none hover:bg-rose-soft">
              <LogOut size={16} />退出登录
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
    <Key label="设置" size={34} onClick={openSettings}><Gear size={17} /></Key>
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
