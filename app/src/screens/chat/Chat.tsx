import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { UserBadges } from '../../lib/badges'
import { ProfilePopover } from '../Profile'
import { activityOf } from '../../lib/games'
import { ActivityLine } from '../../lib/games/ui'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDown, BellRing, Check, ChevronLeft, ChevronRight, Hash, Megaphone, MessageCircle, MessagesSquare, NotebookPen, Paperclip, Phone, Pin, Plus, Search, Users, Volume2, ShieldAlert } from 'lucide-react'
import { ChannelGlyph } from '../../components/ChannelGlyph'
import { isPrivateChannel } from '../../lib/privateChannel'
import { SearchPanel } from './SearchPanel'
import { PinsPanel } from './PinsPanel'
import { onMessageLink, takeJump } from '../../lib/invite'
import { joinVoice, useVoice } from '../../lib/voice/voice'
import { DmCall } from '../voice/DmCall'
import { SelectBar } from './SelectBar'
import { setSelectOrder, stopSelect, useSelecting } from './select'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { annDefault, channelOwnLevel, isFollowing, levelFor, serverLevel, setFollowing, setLevel } from '../../lib/notifyPrefs'
import { tagsOf } from '../../lib/forum'
import { PostMenu } from '../forum/PostMenu'
import { Chip, TagChip } from '../forum/parts'
import { useMessages } from '../../lib/messages'
import { Avatar, CapText, Key, Label, cx, spring, type Presence } from '../../ui'
import { MessageItem, dayLabel, sameDay } from './Message'
import { Members } from './Members'
import { Composer } from './Composer'
import { discard, replacesOutbox, restore, retry, useOutbox } from './outbox'
import { EphemeralItem } from './Ephemeral'
import { useEphemeral } from '../../lib/ephemeral'
import { ChatContext, useChat, type ChatCtx } from './context'
import { useNarrowLayout, usePhone, useSize } from '../../lib/layout'
import { isWeb, kbd } from '../../lib/native'
import { awayEpoch, isAway, onShownChange, windowShown } from '../../lib/attention'
import { SideDrawer } from '../../components/SideDrawer'
import { PhonePage } from '../../components/PhonePage'
import { PhoneCallStrip } from '../mobile/PhoneVoice'
import { useNav } from '../../lib/nav'
import { HOME } from '../../lib/route'

/*
  中间的聊天区：标题栏、消息列表、输入框，右边可开成员栏。
  私信和群聊的标题栏有通话按钮，通话中标题下面多一块通话面板（DmCall）。
  外面用 key={channelId} 渲染，换频道时整个重建，状态不用手动清。
*/

const GROUP_GAP = 7 * 60 * 1000

export function Chat({ channelId, serverId, onVoice, onBack, backCount = 0 }: {
  channelId: string; serverId?: string; onVoice?: () => void
  /** 手机聊天页：左上角返回（回列表页），旁边带着别处的未读数 */
  onBack?: () => void; backCount?: number
}) {
  const phone = usePhone()
  const nav = useNav()
  const { client } = useClient()
  const c = client!
  const selecting = useSelecting(channelId)
  // 换频道、关掉聊天时退出选择
  useEffect(() => () => stopSelect(), [channelId])
  const head = useSnapshot(() => {
    const x = c.channels.get(channelId)
    if (!x) return null
    const u = x.type === 'DirectMessage' ? x.recipient : undefined
    const notes = x.type === 'SavedMessages'
    return {
      name: notes ? '笔记' : u ? u.displayName : (x.name ?? ''), topic: notes ? '或许是树洞？' : u ? u.statusMessage(() => '') || undefined : x.description,
      kind: notes ? ('notes' as const) : u ? ('dm' as const) : x.type === 'Group' ? ('group' as const) : x.isVoice ? ('voice' as const) : x.isAnnouncement ? ('ann' as const) : x.post ? ('post' as const) : ('text' as const),
      // 论坛里的帖子：标题当名字，头上带返回、关注
      post: x.post ? { title: x.post.title, forum: x.postForum?.name ?? '', closed: !!x.post.closed, following: isFollowing(x), canModerate: x.havePermission('ManageMessages') } : undefined,
      // 公告频道：头上的小铃铛（新公告提醒我）
      // 静音（频道或整个服务器）时不会弹，铃铛也显示关
      annBell: x.isAnnouncement ? levelFor(x) === 'all' && !x.muted : false,
      annMuted: x.isAnnouncement && x.muted,
      priv: !x.post && isPrivateChannel(x),
      uid: u?.id, avatar: u?.avatar ? u.avatarURL : undefined, icon: !u && x.icon ? x.iconURL : undefined, activity: activityOf(u), badges: u?.customBadges ?? [], presence: u ? (u.online ? u.presence : 'Invisible') as Presence : undefined,
      canSend: x.havePermission('SendMessage'),
      // 私信对方不是好友、没屏蔽、不是机器人：能不能发要看有没有共同服务器，本地成员缓存不全，得问服务器
      askMutual: !!u && !u.bot && (u.relationship === 'None' || u.relationship === 'Incoming' || u.relationship === 'Outgoing'),
      canUpload: x.havePermission('UploadFiles'),
      mature: !!x.mature || !!x.server?.mature,
    }
  }, [channelId])
  // 私信里本地算出不能发时，先问一次服务器有没有共同服务器（问的时候输入框先照常可用，服务器最后把关）
  const [mutualAsked, setMutualAsked] = useState<string | null>(null)
  const uid = head?.uid, askMutual = !!head?.askMutual && !head.canSend
  useEffect(() => {
    if (!askMutual || !uid) return
    let dead = false
    c.users.get(uid)?.fetchMutual().catch(() => {}).finally(() => { if (!dead) setMutualAsked(channelId) })
    return () => { dead = true }
  }, [c, channelId, uid, askMutual])
  // 关闭了的帖子：只有能管理消息的人还能回（服务器也这样拦）
  const canSend = !!head && (head.canSend || (head.askMutual && mutualAsked !== channelId)) && (!head.post?.closed || head.post.canModerate)
  // 在帖子里回过话就自动关注（以后的回复都提醒我），自己明确取消过关注的不动
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent).detail !== channelId) return
      const ch = c.channels.get(channelId)
      if (ch?.post && channelOwnLevel(channelId) === undefined && !isFollowing(ch)) setFollowing(ch, true)
    }
    window.addEventListener('stoat:sent', on)
    return () => window.removeEventListener('stoat:sent', on)
  }, [c, channelId])
  // 成人内容频道：每次打开都问一次（不记在本机）
  const [matureOk, setMatureOk] = useState(false)
  const [replies, setReplies] = useState<{ id: string; mention: boolean }[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const addRef = useRef<(f: File[]) => void>(() => {})
  const focusRef = useRef<() => void>(() => {})
  const jumpRef = useRef<(id: string) => Promise<boolean>>(async () => false)
  const ctx = useMemo((): ChatCtx => ({
    channelId, serverId, replies, editing, setEditing,
    setReplies: (fn) => setReplies(fn),
    reply: (id) => { setReplies((rs) => (rs.some((r) => r.id === id) ? rs : [...rs, { id, mention: true }].slice(-5))); focusRef.current() },
    addFiles: (f) => addRef.current(f), bindAddFiles: (fn) => { addRef.current = fn },
    focusComposer: () => focusRef.current(), bindFocus: (fn) => { focusRef.current = fn },
    jumpTo: (id) => jumpRef.current(id), bindJump: (fn) => { jumpRef.current = fn },
  }), [channelId, serverId, replies, editing])
  const [drag, setDrag] = useState(0)
  // 在消息区随手打字直接进输入框（和 Discord 一样）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || t.closest('input, textarea, [contenteditable], [role="menu"], [role="dialog"]')) return
      focusRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const voice = useVoice()
  const inCall = voice.channelId === channelId && voice.status !== 'idle'
  const [showMembers, setShowMembers] = useState(() => localStorage.getItem('stoat:members') !== '0')
  // 右边栏：成员（默认）/ 搜索 / 置顶消息
  const [panel, setPanel] = useState<'' | 'search' | 'pins'>('')
  // 手机上成员列表是整页；平板宽度（网页端 700–1099）成员、搜索、置顶都是右边滑出的抽屉，不挤占聊天
  const [membersPage, setMembersPage] = useState(false)
  // 抽屉一次只开一个：开搜索/置顶时同一次更新里收起成员（等下一轮再收，成员那条历史就退不掉了）
  const openPanel = (p: '' | 'search' | 'pins') => { if (p) setMembersPage(false); setPanel(p) }
  const toggle = (p: 'search' | 'pins') => openPanel(panel === p ? '' : p)
  // Ctrl F 搜这个频道的消息
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); setMembersPage(false); setPanel('search') } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => { localStorage.setItem('stoat:members', showMembers ? '1' : '0') }, [showMembers])
  // 桌面版平时成员栏在旁边；界面大小调大、排版宽度窄于 940 时也改抽屉（不然输入框被挤没）
  const narrowLayout = useNarrowLayout()
  const drawer = useSize() === 'tablet' && (isWeb || narrowLayout)
  // 标题栏窄了给标题留位置。tight：缩小间距，帖子还把「置顶消息」收进更多菜单。
  // snug：收起标题前面的图标，帖子的「关注」只留铃铛；帖子按键多，所以收得早
  const headRef = useRef<HTMLElement>(null)
  const [headW, setHeadW] = useState(Infinity)
  const hasHead = !!head && !(head.mature && !matureOk) // 成人内容那一页没有标题栏，点进去以后要重新量
  useLayoutEffect(() => {
    const el = headRef.current
    if (!el) return
    const measure = () => setHeadW(el.offsetWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [phone, hasHead])
  const snug = headW < (head?.post ? 540 : 340)
  const tight = headW < 420

  if (!head) return <main className="flex-1" />
  const title = head.kind === 'dm' ? '@' + head.name : head.kind === 'group' || head.kind === 'notes' || head.kind === 'voice' ? head.name : head.post ? head.post.title : '#' + head.name
  const membersAllowed = head.kind !== 'dm' && head.kind !== 'notes'
  if (head.mature && !matureOk) {
    const ok = () => setMatureOk(true)
    return (
      <main className="flex min-w-0 flex-1 flex-col py-2">
        <div className="raised relative grid flex-1 place-items-center overflow-hidden rounded-[26px]">
          <div className="dots-rose absolute inset-0 opacity-20" />
          <div className="relative flex max-w-[380px] flex-col items-center gap-3 px-6 text-center">
            <span className="grid size-14 place-items-center rounded-[18px] bg-rose-soft text-rose"><ShieldAlert size={26} /></span>
            <div className="text-[18px] font-bold">#{head.name} 是成人内容频道</div>
            <div className="text-[13.5px] leading-relaxed text-sub">这里可能有不适合未成年人看的内容。确认你已满 18 岁并且愿意看，再进去。</div>
            <button onClick={ok} className="mt-2 h-10 rounded-[12px] bg-rose px-5 text-[13.5px] font-bold text-white hover:brightness-105">我已满 18 岁，进去看</button>
          </div>
        </div>
      </main>
    )
  }
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')
  return (
    <ChatContext.Provider value={ctx}>
      <main className={cx('flex min-h-0 min-w-0 flex-1 flex-col', phone ? 'bg-surface' : 'py-2')}
        onDragEnter={(e) => { if (head.canUpload && hasFiles(e)) { e.preventDefault(); setDrag((d) => d + 1) } }}
        onDragLeave={(e) => { if (hasFiles(e)) setDrag((d) => Math.max(0, d - 1)) }}
        onDragOver={(e) => { if (head.canUpload && hasFiles(e)) e.preventDefault() }}
        onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setDrag(0); ctx.addFiles([...e.dataTransfer.files]) }}>
        <div className={cx('relative flex min-h-0 flex-1 flex-col', !phone && 'raised rounded-[26px]')}>
          <AnimatePresence>
            {drag > 0 && (
              <motion.div key="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
                className="pointer-events-none absolute inset-0 z-30 grid place-items-center rounded-[26px] bg-surface/85 backdrop-blur-[3px]">
                <motion.div initial={{ scale: 0.94 }} animate={{ scale: 1 }} transition={spring} className="relative grid h-[220px] w-[360px] place-items-center overflow-hidden rounded-[26px] border-2 border-dashed border-rose/60">
                  <div className="dots-rose absolute inset-0 opacity-25" />
                  <div className="relative text-center">
                    <motion.div animate={{ y: [0, -6, 0] }} transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }} className="mx-auto grid size-14 place-items-center rounded-[18px] bg-rose text-white"><Paperclip size={24} /></motion.div>
                    <div className="mt-3 text-[16px] font-bold">松手上传</div>
                    <div className="mt-1 text-[12.5px] text-sub">发送到 {head.kind === 'dm' ? '@' + head.name : head.kind === 'group' || head.kind === 'notes' || head.kind === 'voice' ? head.name : '#' + head.name}</div>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
          {phone ? (
            <header className="shrink-0 pt-[env(safe-area-inset-top)] shadow-[0_1px_0_var(--color-line)]">
              <div className="flex h-14 items-center gap-1 pr-1.5 pl-1">
                <button aria-label="返回" onClick={onBack} className="flex h-11 shrink-0 items-center pr-1 text-sub">
                  <span className="grid h-11 w-8 place-items-center"><ChevronLeft size={26} /></span>
                  {backCount > 0 && <span className="-ml-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose px-1.5 font-mono text-[11.5px] leading-none font-bold text-white"><CapText>{backCount > 99 ? '99+' : backCount}</CapText></span>}
                </button>
                {head.kind === 'dm' ? <span className="ml-1"><Avatar id={head.uid!} name={head.name} src={head.avatar} size={36} presence={head.presence} /></span>
                  : head.icon ? <img src={head.icon} alt="" className="ml-1 size-9 shrink-0 rounded-xl object-cover" />
                  : <div className="ml-1 grid size-9 shrink-0 place-items-center rounded-xl bg-rose-soft text-rose">{head.priv && (head.kind === 'voice' || head.kind === 'ann' || head.kind === 'text') ? <ChannelGlyph kind={head.kind} size={18} locked /> : head.kind === 'voice' ? <Volume2 size={18} /> : head.kind === 'group' ? <MessageCircle size={18} /> : head.kind === 'notes' ? <NotebookPen size={18} /> : head.kind === 'ann' ? <Megaphone size={18} /> : head.kind === 'post' ? <MessagesSquare size={18} /> : <Hash size={18} />}</div>}
                {/* 点名字看置顶消息（频道详情页之后再做） */}
                <button onClick={() => openPanel('pins')} className="ml-1.5 flex h-11 min-w-0 flex-1 flex-col justify-center text-left leading-tight">
                  <span className="flex items-center gap-0.5"><span className="min-w-0 truncate text-[16px] font-bold">{head.post ? head.post.title : head.name}</span><ChevronRight size={14} className="shrink-0 text-faint" /></span>
                  {head.post ? <span className="block truncate text-[12px] text-faint">{head.post.forum}</span>
                    : head.activity ? <ActivityLine a={head.activity} className="text-[12px] text-sub" />
                    : head.topic && <span className="block truncate text-[12px] text-faint">{head.topic}</span>}
                </button>
                {onVoice && <Key tip={false} size={40} label="回到语音画面" onClick={onVoice}><Volume2 size={20} /></Key>}
                {(head.kind === 'dm' || head.kind === 'group') && !inCall && (
                  <Key tip={false} size={40} label={head.kind === 'dm' ? '语音通话' : '发起群通话'} onClick={() => joinVoice(c, channelId)}><Phone size={20} /></Key>
                )}
                {head.post && <Key tip={false} size={40} label={head.post.following ? '已关注（点一下取消）' : '关注这个帖子'} on={head.post.following} onClick={() => { const ch = c.channels.get(channelId); if (ch) setFollowing(ch, !head.post!.following) }}><BellRing size={20} /></Key>}
                {head.post && <PostMenu postId={channelId} size={40} />}
                {!head.post && <Key tip={false} size={40} label="搜索消息" onClick={() => openPanel('search')}><Search size={20} /></Key>}
                {membersAllowed && !head.post && <Key tip={false} size={40} label="成员" onClick={() => setMembersPage(true)}><Users size={20} /></Key>}
              </div>
            </header>
          ) : (
          <header ref={headRef} className={cx('flex h-16 shrink-0 items-center', tight ? 'gap-1 px-4' : 'gap-3 px-6')}>
            {head.post && onBack && <span className="-mr-1 -ml-2"><Key label="回到帖子列表" side="bottom" size={36} onClick={onBack}><ChevronLeft size={20} /></Key></span>}
            {head.kind === 'dm' ? <ProfilePopover userId={head.uid!} side="bottom"><Avatar id={head.uid!} name={head.name} src={head.avatar} size={36} presence={head.presence} /></ProfilePopover>
              : snug ? null
              : head.icon ? <img src={head.icon} alt="" className="size-9 shrink-0 rounded-xl object-cover" />
              : <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-rose-soft text-rose">{head.priv && (head.kind === 'voice' || head.kind === 'ann' || head.kind === 'text') ? <ChannelGlyph kind={head.kind} size={18} locked /> : head.kind === 'voice' ? <Volume2 size={18} /> : head.kind === 'group' ? <MessageCircle size={18} /> : head.kind === 'notes' ? <NotebookPen size={18} /> : head.kind === 'ann' ? <Megaphone size={18} /> : head.kind === 'post' ? <MessagesSquare size={18} /> : <Hash size={18} />}</div>}
            <div className={cx('min-w-0 flex-1 leading-tight', tight && (head.kind === 'dm' || !snug) && 'ml-2')}>
              <div className="flex items-center gap-1.5"><span title={head.post?.title} className="min-w-0 truncate text-[16px] font-bold">{head.post ? head.post.title : head.name}</span><UserBadges ids={head.badges} /></div>
              {head.post ? <div className="mt-0.5 flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-faint"><span className="truncate">{head.post.forum}</span>{head.post.closed && <><span className="shrink-0">·</span><span className="shrink-0">已关闭</span></>}</div>
                : head.activity ? <ActivityLine a={head.activity} className="text-[12px] text-sub" />
                : head.topic && <div className="truncate text-[12px] text-faint">{head.topic}</div>}
            </div>
            {onVoice && <Key label="回到语音画面" side="bottom" onClick={onVoice}><Volume2 size={16} /></Key>}
            {(head.kind === 'dm' || head.kind === 'group') && !inCall && (
              <Key label={head.kind === 'dm' ? '语音通话' : '发起群通话'} side="bottom" onClick={() => joinVoice(c, channelId)}><Phone size={16} /></Key>
            )}
            {head.post && snug && <Key label={head.post.following ? '已关注（点一下取消）' : '关注这个帖子'} side="bottom" on={head.post.following} onClick={() => { const ch = c.channels.get(channelId); if (ch) setFollowing(ch, !head.post!.following) }}><BellRing size={16} /></Key>}
            {head.post && !snug && (
              <button onClick={() => { const ch = c.channels.get(channelId); if (ch) setFollowing(ch, !head.post!.following) }} aria-pressed={head.post.following}
                className={cx('flex h-[34px] shrink-0 items-center gap-1.5 rounded-[11px] px-3 text-[12.5px] font-bold whitespace-nowrap transition-colors', head.post.following ? 'pressed text-rose-deep' : 'text-sub hover:bg-black/[0.05] hover:text-ink')}>
                {head.post.following ? <Check size={15} /> : <Plus size={15} />}{head.post.following ? '已关注' : '关注'}
              </button>
            )}
            {head.kind === 'ann' && <Key label={head.annMuted ? '新公告提醒我（静音中，先解除静音）' : head.annBell ? '新公告提醒我（开）' : '新公告提醒我（关）'} side="bottom" on={head.annBell} led={head.annBell} onClick={() => { if (!head.annMuted) toggleAnnBell(c, channelId) }}><BellRing size={16} /></Key>}
            {!(head.post && tight) && <Key label="置顶消息" side="bottom" on={panel === 'pins'} onClick={() => toggle('pins')}><Pin size={16} /></Key>}
            <Key label={kbd('搜索消息（Ctrl F）')} side="bottom" on={panel === 'search'} onClick={() => toggle('search')}><Search size={16} /></Key>
            {head.post && <PostMenu postId={channelId} size={34} onPins={tight ? () => toggle('pins') : undefined} />}
            {membersAllowed && (drawer
              ? <Key label="成员" side="bottom" on={membersPage} onClick={() => { setPanel(''); setMembersPage((v) => !v) }}><Users size={16} /></Key>
              : <Key label={showMembers ? '隐藏成员' : '显示成员'} side="bottom" on={showMembers && !panel} onClick={() => { setShowMembers(panel ? true : !showMembers); setPanel('') }}><Users size={16} /></Key>
            )}
          </header>
          )}
          {phone && <PhoneCallStrip channelId={channelId} onOpen={(id) => nav.openChannel(c.channels.get(id)?.serverId || HOME, id, 'stage')} />}
          {(head.kind === 'dm' || head.kind === 'group') && <DmCall channelId={channelId} />}
          <MessageList channelId={channelId} title={head.name} kind={head.kind} />
          <Typing channelId={channelId} />
          {selecting ? <SelectBar channelId={channelId} />
            : <Composer title={title} canSend={canSend} canUpload={head.canUpload} ann={head.kind === 'ann'} hint={head.post ? '回复这个帖子' : undefined} closed={!!head.post?.closed} />}
        </div>
      </main>
      {phone ? (
        <>
          <PhonePage open={panel === 'search'} onClose={() => setPanel('')}><SearchPanel full onClose={() => setPanel('')} /></PhonePage>
          <PhonePage open={panel === 'pins'} onClose={() => setPanel('')}><PinsPanel full onClose={() => setPanel('')} /></PhonePage>
          {membersAllowed && <PhonePage open={membersPage} onClose={() => setMembersPage(false)} title="成员" sub={title}><Members full serverId={serverId} channelId={channelId} /></PhonePage>}
        </>
      ) : drawer ? (
        <>
          <SideDrawer open={panel === 'search'} onClose={() => setPanel('')} label="搜索消息"><SearchPanel full onClose={() => setPanel('')} /></SideDrawer>
          <SideDrawer open={panel === 'pins'} onClose={() => setPanel('')} label="置顶消息"><PinsPanel key={'pins' + channelId} full onClose={() => setPanel('')} /></SideDrawer>
          {membersAllowed && <SideDrawer open={membersPage} onClose={() => setMembersPage(false)} label="成员" title="成员" sub={title} icon={<Users size={16} />}><Members full serverId={serverId} channelId={channelId} /></SideDrawer>}
        </>
      ) : <AnimatePresence initial={false}>
        {panel === 'search' ? <SearchPanel key="search" onClose={() => setPanel('')} />
          : panel === 'pins' ? <PinsPanel key={'pins' + channelId} onClose={() => setPanel('')} />
          : membersAllowed && showMembers && <Members key="members" serverId={serverId} channelId={channelId} />}
      </AnimatePresence>}
    </ChatContext.Provider>
  )
}

/* ---------- 消息列表 ---------- */

const sizeOf = (el: HTMLElement) => `${el.clientWidth}x${el.clientHeight}`

function MessageList({ channelId, title, kind }: { channelId: string; title: string; kind: 'dm' | 'group' | 'voice' | 'text' | 'notes' | 'ann' | 'post' }) {
  const { client } = useClient()
  const c = client!
  const phone = usePhone()
  const list = useMessages(c, channelId)
  const ephemeral = useEphemeral(c, channelId)
  const { ids, loading, atStart, loadingOlder, loadOlder } = list
  setSelectOrder(ids)
  const me = c.user?.id

  // 打开频道那一刻的已读位置，用来画「新消息」分隔线
  // 语音频道里新成员没有已读记录时按加入服务器的时间算（加入前的历史不画分隔线）
  // 打开那一刻服务器记的已读 ID；分隔线一直按它算，不受之后自动标已读影响
  const [openAck] = useState(() => c.channelUnreads.get(channelId)?.lastMessageId ?? '0')
  // 打开时这个位置是不是自己手动标的，也一起定下来（之后自动标已读会清掉手动标记）
  const [openManual] = useState(() => !!c.channels.get(channelId)?.isManualUnread(openAck))
  const markerFrom = () => { const ch = c.channels.get(channelId); const r = ch ? ch.readMarkerFor(openAck, openManual) : openAck; return r && r !== '0' ? r : undefined }
  const [lastRead, setLastRead] = useState(markerFrom)
  // 刚加入服务器时自己的加入时间可能还没拿到：拿到后按打开时的已读 ID 重算一次（只一次，之后分隔线固定）
  const waitJoin = useRef((() => { const ch = c.channels.get(channelId); return !!ch?.server && ch.isVoice && !ch.joinFloor })())
  const joinFloor = useSnapshot(() => c.channels.get(channelId)?.joinFloor, [channelId])
  useEffect(() => { if (waitJoin.current && joinFloor) { waitJoin.current = false; setLastRead(markerFrom()) } }, [joinFloor]) // eslint-disable-line react-hooks/exhaustive-deps
  const meta = useSnapshot(() => ids.map((id) => {
    const m = c.messages.get(id)
    return { id, author: m?.authorId ?? m?.masquerade?.name ?? '', at: m?.createdAt ?? new Date(0), sys: !!m?.systemMessage, reply: !!m?.replyIds?.length || !!m?.interaction, masq: m?.masquerade?.name }
  }), [ids])
  // 帖子：第一条消息（楼主的正文）下面写「N 条回复」。列表总是从最新连续往上加载，看得到第一条时后面的回复都在
  const firstOfPost = useSnapshot(() => c.channels.get(channelId)?.post?.first_message, [channelId])
  const answerId = useSnapshot(() => c.channels.get(channelId)?.post?.answer, [channelId])
  const replyCount = useMemo(() => { const i = meta.findIndex((x) => x.id === firstOfPost); return i < 0 ? 0 : meta.slice(i + 1).filter((x) => !x.sys).length }, [meta, firstOfPost])
  const unreadFrom = useMemo(() => (lastRead ? meta.find((x) => x.id > lastRead && x.author !== me)?.id : undefined), [meta, lastRead, me])
  // 顶部「N 条新消息」提示：分隔线滚到上面看不见时出现；没加载到分隔线（未读太多）时数字带 +
  const newCount = useMemo(() => (lastRead ? meta.filter((x) => x.id > lastRead && x.author !== me && !x.sys).length : 0), [meta, lastRead, me])
  const newSince = useMemo(() => (unreadFrom ? meta.find((x) => x.id === unreadFrom)?.at : undefined), [meta, unreadFrom])
  const [dividerAbove, setDividerAbove] = useState(false)
  const [bannerOff, setBannerOff] = useState(false)

  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  // 上一次滚动事件时的位置：用来分清是人往上翻了，还是内容变高把底部推远了
  const lastTop = useRef(0)
  // 上一次滚动时消息区的宽高：变了说明滚动是窗口、界面大小、输入框变化带出来的，不是人翻的
  const boxSize = useRef('')
  const [atBottom, setAtBottom] = useState(true)
  const initial = useRef(true)
  // 第一批消息画出来、滚到未读或底部以后才算「看到了」，之前不标已读
  const [positioned, setPositioned] = useState(false)
  const knownIds = useRef(new Set<string>())
  const prevFirst = useRef<string | undefined>(undefined)
  const prevLast = useRef<string | undefined>(undefined)
  const fromBottom = useRef(0)

  // 代码自己改滚动位置时同步记下来：之后那次滚动事件不会被当成「人往上翻了」。
  // 比如自己刚发的消息到了，发件箱里那条占位先撤掉，内容变矮、滚动位置被浏览器往回收了一点；
  // 不同步的话，同一帧里新消息又把内容撑高，滚动事件看到「位置往上走了、离底又远」，就不再贴底
  const setTop = (el: HTMLElement, top: number) => { el.scrollTop = top; lastTop.current = el.scrollTop; boxSize.current = sizeOf(el) }

  // 要不要做新消息的入场动画：打开时那一页不做；自己刚发的已经有占位在那儿了，直接换成真的，不从透明重新淡入
  const isFresh = (id: string) => !initial.current && !knownIds.current.has(id) && !replacesOutbox(id)

  // 列表变化后调整滚动：首次到底部；往上加载时保持位置；在底部时跟着新消息。
  // 按已经画出来的列表（meta）算，不按 ids：meta 用 useSnapshot 取，比 ids 晚一次渲染才更新。
  // 按 ids 算的话新消息、更早的消息还没进页面就滚完了，等它们画出来内容才变高：
  // 自己刚发的消息停在输入框下面、往上加载更早的消息时画面跳走
  const shownFirst = meta[0]?.id
  const shownLast = meta[meta.length - 1]?.id
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !meta.length) return
    // 第一页还没回来（列表里只有加载期间实时来的几条），或回来了但还没画出来（meta 比 ids 晚一次渲染）：先不定位。
    // 不然 initial 提前变 false，第一页画出来时整页都算「新消息」一起做入场动画
    if (initial.current && (loading || meta.length !== ids.length)) return
    if (initial.current) {
      initial.current = false
      // 打开时总是到最底下；上面还有没看的，顶上出「N 条新消息 · 跳过去」
      setTop(el, el.scrollHeight)
      setAtBottom(true)
      setPositioned(true)
    } else if (prevFirst.current && shownFirst !== prevFirst.current) {
      setTop(el, el.scrollHeight - fromBottom.current)
    } else {
      // 自己刚发的消息：不管现在滚在哪都回到底部（发带附件的消息时，附件栏收起会触发一次滚动事件，把「贴底」误判成离开了底部）
      if (shownLast !== prevLast.current && c.messages.get(shownLast!)?.authorId === me) stick.current = true
      if (stick.current) setTop(el, el.scrollHeight)
    }
    prevFirst.current = shownFirst
    prevLast.current = shownLast
    // 下一帧之后出现的才算「新消息」，带入场动画
    requestAnimationFrame(() => meta.forEach((x) => knownIds.current.add(x.id)))
  }, [meta, loading]) // eslint-disable-line react-hooks/exhaustive-deps

  // 贴底的时候列表超过 400 条就只留最新 250 条（离开底部往上翻时不动）
  useEffect(() => { if (ids.length > 400 && stick.current && !loadingOlder) list.trim(250) }, [ids.length, loadingOlder]) // eslint-disable-line react-hooks/exhaustive-deps

  // 图片加载完内容会变高；输入框变高（多行、附件栏、回复条）消息区会变矮：贴底时都继续贴底
  useEffect(() => {
    const el = box.current, content = inner.current
    if (!el || !content) return
    const ro = new ResizeObserver(() => { if (stick.current) setTop(el, el.scrollHeight) })
    ro.observe(content)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const onScroll = useCallback(() => {
    const el = box.current
    if (!el) return
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    // 只有滚动位置真的往上走了（人往上翻）才不再贴底；消息刷得快、画得慢时内容先变高、把底部推远，
    // 这时滚动位置没往上走，还是贴底，等内容变高的补滚把它带回底部
    const size = sizeOf(el)
    const resized = size !== boxSize.current
    boxSize.current = size
    // 消息区自己变了大小（改窗口、改界面大小、输入框变高）时浏览器也会动滚动位置，不算人翻的
    const up = !resized && el.scrollTop < lastTop.current - 1
    // 慢慢往上滑时每次只动 1 像素以内：攒着比，攒够了才算往上翻（往下走、或者已经算过往上翻了才更新）
    if (up || resized || el.scrollTop > lastTop.current) lastTop.current = el.scrollTop
    if (gap < 40) stick.current = true
    else if (up) stick.current = false
    setAtBottom(gap < 120 || stick.current)
    fromBottom.current = el.scrollHeight - el.scrollTop
    const d = el.querySelector('[data-divider]')
    setDividerAbove(d instanceof HTMLElement ? d.offsetTop + d.offsetHeight < el.scrollTop : !!lastRead && !atStart && !!ids.length && ids[0] > lastRead)
    if (el.scrollTop < 400 && !atStart && !loading) loadOlder()
  }, [atStart, loading, loadOlder, lastRead, ids])

  // 看到底了而且窗口露着（没最小化、没收进托盘；不用有焦点）→ 标为已读
  const unread = useSnapshot(() => c.channels.get(channelId)?.unread ?? false, [channelId])
  useEffect(() => {
    const seen = positioned || (!loading && !ids.length)
    let live = true
    const ack = () => { if (live && seen && atBottom && c.channels.get(channelId)?.unread) void windowShown().then((ok) => { if (ok && live && c.channels.get(channelId)?.unread) void c.channels.get(channelId)?.ack() }) }
    ack()
    window.addEventListener('focus', ack)
    const off = onShownChange(ack)
    return () => { live = false; window.removeEventListener('focus', ack); off() }
  }, [c, channelId, atBottom, unread, ids.length, positioned, loading])

  // 人没在操作（窗口没焦点、最小化、两分钟没动）时来了别人的消息：分隔线挪到这条上面，回来一眼看到从哪开始是新的。
  // 同一次走开只挪一次（第一条），人回来以后再走开、再来消息才挪到新位置
  const placedEpoch = useRef(-1)
  const lastSeen = useRef<string | undefined>(undefined)
  useEffect(() => {
    const prev = lastSeen.current
    const last = ids[ids.length - 1]
    lastSeen.current = last
    // 刚打开、往上加载更早的、列表被裁：最后一条没变或者还没定位好，不算新来的
    if (!positioned || !prev || !last || last <= prev) return
    const fresh = ids.some((id) => { if (id <= prev) return false; const m = c.messages.get(id); return !!m && m.authorId !== me && !m.systemMessage })
    if (!fresh) return
    // 人在看着、贴着底：这些新消息当场看到了，不画线。已读位置跟到最新（上面还有没看完的未读线就不动它）
    if (!isAway()) {
      const pending = !!lastRead && meta.some((x) => x.id > lastRead && x.id <= prev && x.author !== me)
      if (stick.current && !pending) setLastRead(last)
      return
    }
    if (placedEpoch.current === awayEpoch()) return
    placedEpoch.current = awayEpoch()
    // 人走开之前没看到底（往上翻着、或者打开时的未读还没看完）：原来的分隔线还有用，不挪
    if (!stick.current || (lastRead && lastRead >= prev)) return
    setLastRead(prev)
    setBannerOff(false)
  }, [ids, positioned]) // eslint-disable-line react-hooks/exhaustive-deps

  // 跳到某条消息：先确保加载到了，再滚到中间闪一下
  const chat = useChat()
  const { loadUntil } = list
  useEffect(() => chat.bindJump(async (id) => {
    const ok = await loadUntil(id)
    if (!ok) return false
    stick.current = false
    // 等 React 把加载出来的消息画上去
    let el: Element | null | undefined
    for (let i = 0; i < 30 && !(el = box.current?.querySelector(`[data-mid="${id}"]`)); i++) await new Promise((r) => requestAnimationFrame(r))
    await new Promise((r) => requestAnimationFrame(r))
    const scroller = box.current
    if (!(el instanceof HTMLElement) || !scroller) return false
    stick.current = false
    setTop(scroller, Math.max(0, el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - scroller.clientHeight / 3))
    stick.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40
    el.removeAttribute('data-flash'); void el.offsetWidth; el.setAttribute('data-flash', '')
    setTimeout(() => el.removeAttribute('data-flash'), 2000)
    return true
  }), [chat, loadUntil])

  // 点了别处的消息链接打开这个频道：第一批消息到了以后再跳，免得被「滚到底」盖掉
  const loaded = ids.length > 0
  useEffect(() => {
    if (!loaded) return
    const go = () => { const mid = takeJump(channelId); if (mid) setTimeout(() => void chat.jumpTo(mid), 150) }
    go()
    return onMessageLink((l) => { if (l.cid === channelId) go() })
  }, [loaded, channelId, chat])

  // 自己按了发送：不管滚在哪都回到底部，看得到「发送中」的那条
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail === channelId && box.current) { stick.current = true; setTop(box.current, box.current.scrollHeight) } }
    window.addEventListener('stoat:sent', on)
    return () => window.removeEventListener('stoat:sent', on)
  }, [channelId])

  const toBottom = () => { const el = box.current; if (el) { stick.current = true; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) } }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} onScroll={onScroll} className={cx('min-h-0 flex-1 overflow-y-auto px-2 [overflow-anchor:none] [mask-image:linear-gradient(180deg,transparent,#000_24px)]', kind === 'ann' ? 'pb-8' : 'pb-3')}>
        <div ref={inner} className="flex min-h-full flex-col">
          <div className="flex-1" />
          {loading ? <Skeleton /> : (
            <>
              {atStart ? (kind === 'post' ? <PostHero channelId={channelId} /> : <Welcome title={title} kind={kind} />) : <div className="grid h-12 place-items-center font-mono text-[11px] text-faint">{loadingOlder ? '加载更早的消息…' : ''}</div>}
              {kind === 'post' && <PostAnswerBar channelId={channelId} />}
              {list.error && <div className="mx-4 my-2 rounded-xl bg-rose-soft px-3 py-2 text-[13px] text-rose-deep">{list.error} <button className="ml-2 font-bold underline" onClick={list.reload}>重试</button></div>}
              {meta.map((x, i) => {
                const prev = meta[i - 1]
                const newDay = !prev || !sameDay(prev.at, x.at)
                const divider = x.id === unreadFrom
                // 「仅你可见」的按时间插在消息之间
                const before = ephemeral.filter((e) => e.sort < x.id && (!prev || e.sort > prev.id))
                // 公告频道每条公告单独一张卡片，不合并
                const grouped = kind !== 'ann' && !!prev && !before.length && !newDay && !divider && !x.sys && !prev.sys && !x.reply && prev.id !== firstOfPost && x.id !== answerId && prev.id !== answerId && prev.author === x.author && prev.masq === x.masq && x.at.getTime() - prev.at.getTime() < GROUP_GAP
                return (
                  <Fragment key={x.id}>
                    {before.map((e) => <EphemeralItem key={e.id} e={e} />)}
                    {newDay && <DayLine label={dayLabel(x.at)} />}
                    {divider && <UnreadLine />}
                    {kind === 'ann' && !x.sys
                      ? <div className={cx('raised mt-3.5 rounded-[20px]', phone ? 'mx-2' : 'mx-5')}><MessageItem id={x.id} grouped={false} ann isNew={!!unreadFrom && x.id >= unreadFrom && x.author !== me} fresh={isFresh(x.id)} /></div>
                      : kind === 'ann'
                        // 公告频道里的系统消息（置顶了一条消息之类）：和卡片一样的上边距、左右和卡片内容对齐，上下间距才一样
                        ? <div className={cx('@container', prev?.sys && !newDay && !divider ? 'mt-1' : 'mt-3.5', phone ? 'mx-2 [&>[data-mid]]:px-4' : 'mx-5 [&>[data-mid]]:px-5')}><MessageItem id={x.id} grouped={false} fresh={isFresh(x.id)} /></div>
                        : <MessageItem id={x.id} grouped={grouped} fresh={isFresh(x.id)} />}
                    {kind === 'post' && x.id === firstOfPost && <div className="px-4 pt-3"><Label>{replyCount > 0 ? <><span className="font-mono">{replyCount}</span> 条回复</> : '还没有回复'}</Label></div>}
                  </Fragment>
                )
              })}
              {ephemeral.filter((e) => !meta.length || e.sort > meta[meta.length - 1].id).map((e) => <EphemeralItem key={e.id} e={e} />)}
              <Outbox channelId={channelId} shown={(id) => knownIds.current.has(id) || meta.some((x) => x.id === id)} />
            </>
          )}
        </div>
      </div>
      <AnimatePresence>
        {newCount > 0 && dividerAbove && !bannerOff && (
          <motion.div key="new" role="status" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring}
            className={cx('absolute top-2 left-1/2 z-10 flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-1 rounded-full bg-rose pr-1 pl-4 font-semibold whitespace-nowrap text-white shadow-[0_6px_18px_-6px_color-mix(in_srgb,var(--color-rose)_60%,transparent)]', phone ? 'h-11 text-[13.5px]' : 'h-9 text-[12.5px]')}>
            {/* 手机上放不下「从几点起」，只说条数；按钮不换行、不被挤 */}
            <span className="mr-2 min-w-0 truncate">{newCount}{ids[0] && lastRead && ids[0] > lastRead && !atStart ? '+' : ''} 条新消息{newSince && !phone ? `，从 ${newSince.toTimeString().slice(0, 5)} 起` : ''}</span>
            <button onClick={() => { setBannerOff(true); if (unreadFrom) void chat.jumpTo(unreadFrom) }} className={cx('shrink-0 rounded-full px-3 hover:bg-white/15', phone ? 'h-9' : 'h-7')}>跳过去</button>
            <button onClick={() => { setBannerOff(true); void c.channels.get(channelId)?.ack() }} className={cx('shrink-0 rounded-full bg-white/20 px-3 hover:bg-white/30', phone ? 'h-9' : 'h-7')}>标为已读</button>
          </motion.div>
        )}
        {!atBottom && !loading && (
          <motion.button key="jump" initial={{ opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.9 }} transition={spring}
            onClick={toBottom} className="raised absolute right-5 bottom-3 flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold text-sub hover:text-ink">
            <ArrowDown size={15} />{unread ? '有新消息' : '回到最新'}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  )
}

/** 还在发的、发失败的消息（发件箱），排在列表最下面。已经送到的留到真消息画出来（shown）那一刻，和它同一次渲染里换掉 */
function Outbox({ channelId, shown }: { channelId: string; shown: (messageId: string) => boolean }) {
  const { client } = useClient()
  const c = client!
  const list = useOutbox(c, channelId).filter((x) => !x.messageId || !shown(x.messageId))
  if (!list.length) return null
  return (
    <>
      {list.map((x) => (
        <div key={x.key} data-outbox={x.status} className="flex gap-3.5 rounded-2xl px-4 py-0.5">
          {/* 字号、左边空的宽度和真消息用同一套（跟着「消息字号」「紧凑」设置走），换成真的时字不跳 */}
          <span className="msg-gutter w-[38px] shrink-0" />
          <div className="min-w-0 flex-1">
            <div className={cx('msg-text leading-relaxed break-words whitespace-pre-wrap text-text transition-opacity', x.status === 'sending' && 'opacity-55')}>
              {x.text}{x.files > 0 && <span className="ml-1 text-[12.5px] text-faint">[{x.files} 个附件]</span>}
              {x.status === 'sending' && <span className="ml-2 font-mono text-[10.5px] text-faint opacity-0 [animation:fadein_.2s_1s_forwards]">发送中…</span>}
            </div>
            {x.status === 'failed' && (
                <div role="alert" className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
                  <span className="font-semibold text-rose-deep">没发出去{x.error ? `：${x.error}` : ''}</span>
                  <button onClick={() => retry(c, x.key)} className="font-semibold text-sub underline-offset-2 hover:text-ink hover:underline">重试</button>
                  <button onClick={() => restore(x.key)} className="font-semibold text-sub underline-offset-2 hover:text-ink hover:underline">放回输入框</button>
                  <button onClick={() => discard(x.key)} className="font-semibold text-sub underline-offset-2 hover:text-ink hover:underline">删除</button>
                </div>
            )}
          </div>
        </div>
      ))}
    </>
  )
}

function DayLine({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 px-5 pt-4 pb-1">
      <span className="h-px flex-1 bg-edge" />
      <span className="font-mono text-[11px] text-faint">{label}</span>
      <span className="h-px flex-1 bg-edge" />
    </div>
  )
}

// 「新消息」两边的波浪线：一段 12×6 的波形横着铺，颜色用遮罩从背景色里抠出来（跟着主题色和深浅色走）
const WAVE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='6' viewBox='0 0 12 6'%3E%3Cpath d='M0 3Q3 .6 6 3T12 3' fill='none' stroke='%23000' stroke-width='1.1'/%3E%3C/svg%3E")`
const wave = (side: 'left' | 'right') => ({ maskImage: WAVE, WebkitMaskImage: WAVE, maskRepeat: 'repeat-x', WebkitMaskRepeat: 'repeat-x', maskSize: '12px 6px', WebkitMaskSize: '12px 6px', maskPosition: `${side} center`, WebkitMaskPosition: `${side} center` }) as const

function UnreadLine() {
  return (
    <div data-divider className="flex items-center gap-2.5 px-5 pt-3 pb-1">
      {/* 左边从右往左铺、右边从左往右铺：两段波浪在字的两边是同一个相位，看着对称 */}
      <span className="h-1.5 min-w-4 flex-1 bg-rose/55" style={wave('right')} />
      <span className="shrink-0 text-[12px] leading-4 font-semibold text-rose">新消息</span>
      <span className="h-1.5 min-w-4 flex-1 bg-rose/55" style={wave('left')} />
    </div>
  )
}

/** 帖子最上面：标签 + 大标题（和频道开头的欢迎一个底子） */
function PostHero({ channelId }: { channelId: string }) {
  const { client } = useClient()
  const c = client!
  const x = useSnapshot(() => {
    const ch = c.channels.get(channelId)
    return { title: ch?.post?.title ?? '', tags: tagsOf(ch?.postForum, ch?.post?.tags), closed: !!ch?.post?.closed, pinned: !!ch?.post?.pinned, forum: ch?.postForum?.name ?? '' }
  }, [channelId])
  return (
    <div className="relative mx-4 mt-5 mb-2 overflow-hidden rounded-[20px] px-5 py-5">
      <div className="dots-ink fade-l absolute inset-0" />
      <div className="relative">
        {(x.tags.length > 0 || x.closed || x.pinned) && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {x.pinned && <Chip tone="rose"><Pin size={10} />置顶</Chip>}
            {x.closed && <Chip>已关闭</Chip>}
            {x.tags.map((t) => <TagChip key={t.id} t={t} />)}
          </div>
        )}
        <div className="text-[28px] leading-tight font-extrabold tracking-tight [overflow-wrap:anywhere] text-rose">{x.title}</div>
        <div className="mt-2 truncate text-[13px] text-sub">发在 {x.forum}</div>
      </div>
    </div>
  )
}

/** 帖子有答案时：一条点阵小屏，写着谁答的、答了什么，点「跳过去」滚到那条 */
function PostAnswerBar({ channelId }: { channelId: string }) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const answer = useSnapshot(() => c.channels.get(channelId)?.post?.answer, [channelId])
  // 答案那条可能不在已加载的消息里：问一次服务器
  useEffect(() => { if (answer && !c.messages.has(answer)) void c.messages.fetch(channelId, answer).catch(() => {}) }, [c, channelId, answer])
  const m = useSnapshot(() => {
    const x = answer ? c.messages.get(answer) : undefined
    return x ? { name: x.username ?? '', text: x.contentPlain || (x.attachments?.length ? '[附件]' : '') } : undefined
  }, [answer])
  if (!answer) return null
  return (
    <div className="lcd mx-4 mb-3 flex h-10 min-w-0 items-center gap-2 rounded-[14px] pr-1 pl-3">
      <Chip tone="mint"><i className="block size-1.5 shrink-0 rounded-full bg-mint" />答案</Chip>
      <span className="min-w-0 flex-1 truncate text-[13px] text-text">{m ? <><b>{m.name}</b>：{m.text}</> : <span className="text-faint">加载中…</span>}</span>
      <button onClick={() => void chat.jumpTo(answer)} className="h-8 shrink-0 rounded-[10px] px-2.5 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05] hover:text-ink">跳过去</button>
    </div>
  )
}

function Welcome({ title, kind }: { title: string; kind: string }) {
  return (
    <div className="relative mx-4 mt-5 mb-2 overflow-hidden rounded-[20px] px-5 py-5">
      <div className="dots-ink fade-l absolute inset-0" />
      <div className="relative">
        <div className="text-[30px] leading-none font-extrabold tracking-tight [overflow-wrap:anywhere] text-rose">{kind === 'dm' ? '@' : kind === 'group' || kind === 'notes' || kind === 'ann' || kind === 'voice' ? '' : '#'}{title}</div>
        <div className="mt-2 text-[13px] text-sub">{kind === 'dm' ? `这是你和 ${title} 私信的开始。` : kind === 'group' ? '这是群聊的开始。' : kind === 'notes' ? '只有你自己能看见的对话，不会有人回复哦' : kind === 'ann' ? '服务器的重要通知都发在这里。新公告默认提醒所有人，不想收可以在频道的通知设置里改。' : '频道从这里开始。'}</div>
      </div>
    </div>
  )
}

function Skeleton() {
  return (
    <div className="px-4 pb-2" aria-label="加载中">
      {[0.62, 0.38, 0.8, 0.5, 0.7].map((w, i) => (
        <div key={i} className="mt-4 flex animate-pulse gap-3.5" style={{ animationDelay: i * 90 + 'ms' }}>
          <div className="size-[38px] shrink-0 rounded-full bg-black/[0.06]" />
          <div className="flex-1 pt-1">
            <div className="h-3 w-24 rounded-full bg-black/[0.07]" />
            <div className="mt-2 h-3 rounded-full bg-black/[0.05]" style={{ width: w * 100 + '%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/* ---------- 正在输入 ---------- */

function Typing({ channelId }: { channelId: string }) {
  const { client } = useClient()
  const c = client!
  const names = useSnapshot(() => (c.channels.get(channelId)?.typing ?? []).filter((u) => u && u.id !== c.user?.id).map((u) => u.displayName), [channelId])
  const text = names.length === 0 ? '' : names.length <= 3 ? names.join('、') : `${names.length} 个人`
  return (
    <div className="h-6 shrink-0">
      <AnimatePresence>
        {text && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="flex h-6 items-center gap-2 px-6 text-[12.5px] text-faint">
            <span className="flex gap-[3px]">
              {[0, 1, 2].map((i) => <motion.i key={i} className="block size-[4px] rounded-full bg-rose" animate={{ opacity: [0.25, 1, 0.25] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}
            </span>
            <b className="font-semibold text-sub">{text}</b>正在输入…
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** 公告频道的小铃铛：开着就改成只提醒 @ 我；关着就回到公告默认（全部提醒），服务器设了不通知时直接设成全部 */
function toggleAnnBell(c: NonNullable<ReturnType<typeof useClient>['client']>, channelId: string) {
  const ch = c.channels.get(channelId)
  if (!ch) return
  if (levelFor(ch) === 'all') { setLevel('channel', channelId, 'mention'); return }
  const fallback = ch.serverId ? annDefault(true, serverLevel(ch.serverId)) : 'all'
  setLevel('channel', channelId, fallback === 'all' && channelOwnLevel(channelId) ? undefined : 'all')
}
