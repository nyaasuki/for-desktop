import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { BellRing, ChevronLeft, CircleCheck, LayoutGrid, List, Lock, MessageCircle, Pin, Plus, Search, Settings, X } from 'lucide-react'
import { ChannelGlyph } from '../../components/ChannelGlyph'
import { isPrivateChannel } from '../../lib/privateChannel'
import type { Channel, Client, ForumTag } from '../../stoat'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { usePhone } from '../../lib/layout'
import { plain } from '../../lib/markdown'
import { mentionCount } from '../../lib/mentionCount'
import { forumBell, setForumBell } from '../../lib/notifyPrefs'
import { ago, autoHideLabel, forumLocal, isHidden, lastActive, openPostOf, postsOf, setForumLocal, setOpenPost, tagsOf } from '../../lib/forum'
import { Avatar, Key, Label, cx, spring } from '../../ui'
import { Chat } from '../chat/Chat'
import { NewPost } from './NewPost'
import { ForumSettingsDialog } from './ForumSettings'
import { Chip, Led, TagChip, TagKey } from './parts'

/*
  论坛频道：帖子列表（或画廊）、筛选、发新帖。点开帖子就是一个普通的聊天（帖子本身是子频道），
  打开的是哪个帖子记在 lib/forum.ts，外面的「当前频道」一直是论坛。
*/

export function Forum({ channelId, serverId, onBack, backCount = 0 }: { channelId: string; serverId: string; onBack?: () => void; backCount?: number }) {
  const { client } = useClient()
  const c = client!
  const post = useSnapshot(() => { const id = openPostOf(channelId); return id && c.channels.get(id)?.post?.forum === channelId ? id : undefined }, [channelId])
  if (post) return <Chat key={post} channelId={post} serverId={serverId} onBack={() => setOpenPost(channelId, undefined)} backCount={backCount} />
  return <ForumList channelId={channelId} serverId={serverId} onBack={onBack} backCount={backCount} />
}

type Row = {
  id: string; title: string; tags: ForumTag[]; author: string; authorId: string; avatar?: string; preview: string; img?: string
  replies: number; react: number; reactEmoji: string; last: string; unread: boolean; mentions: number; solved: boolean; closed: boolean; pinned: boolean
}

function rowOf(c: Client, forum: Channel, ch: Channel, replies: Record<string, number>, forumAck: string, serverId: string): Row {
  const p = ch.post!
  const m = p.first_message ? c.messages.get(p.first_message) : undefined
  const u = c.users.get(p.author)
  const img = m?.attachments?.find((f) => (f.metadata as { type: string }).type === 'Image')
  const reactEmoji = forum.forum?.default_reaction ?? '👍'
  const react = forum.forum?.default_reaction
    ? m?.reactions.get(reactEmoji)?.size ?? 0
    : [...(m?.reactions.values() ?? [])].reduce((n, s) => n + s.size, 0)
  // 从没打开过的帖子：发帖或最后一条回复在上次看论坛之后，就算新的
  const ack = c.channelUnreads.get(ch.id)?.lastMessageId
  const lastId = ch.lastMessageId ?? ch.id
  const unread = !ch.muted && (ack ? lastId > ack : lastId > forumAck)
  return {
    id: ch.id, title: p.title, tags: tagsOf(forum, p.tags), author: m?.username ?? u?.displayName ?? '有人', authorId: p.author,
    avatar: m ? m.customAvatarURL : u?.avatar ? u.avatarURL : undefined,
    preview: m ? plain(m.content ?? '', c, serverId) || (m.attachments?.length ? '[图片或文件]' : '') : '',
    img: img?.previewUrl, replies: replies[ch.id] ?? 0, react, reactEmoji, last: ago(lastActive(ch)), unread, mentions: ch.muted ? 0 : mentionCount(c, ch),
    solved: !!p.answer, closed: !!p.closed, pinned: !!p.pinned,
  }
}

function ForumList({ channelId, serverId, onBack, backCount }: { channelId: string; serverId: string; onBack?: () => void; backCount: number }) {
  const { client } = useClient()
  const c = client!
  const priv = useSnapshot(() => isPrivateChannel(c.channels.get(channelId)), [channelId])
  const phone = usePhone()
  const head = useSnapshot(() => {
    const f = c.channels.get(channelId)
    const s = f?.forum
    return f && s ? {
      name: f.name ?? '', topic: f.description, settings: s, bell: forumBell(f) && !f.muted, muted: f.muted,
      canPost: f.havePermission('SendMessage'), canManage: f.havePermission('ManageChannel'), canModerate: f.havePermission('ManageMessages'),
    } : null
  }, [channelId])
  const local = useSnapshot(() => forumLocal(channelId), [channelId])
  const layout = local.layout ?? (head?.settings.gallery ? 'grid' : 'list')
  const sort = local.sort ?? (head?.settings.sort_by_created ? 'created' : 'activity')
  const [tag, setTag] = useState<string>()
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(query.trim()), 300); return () => clearTimeout(t) }, [query])
  const [showHidden, setShowHidden] = useState(false)
  const [composing, setComposing] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // 打开论坛那一刻的已读位置：之后看着列表会把论坛标成已读，但「哪些是新帖」按打开时算
  const [forumAck] = useState(() => c.channelUnreads.get(channelId)?.lastMessageId ?? '0')

  // 拉帖子：换排序、标签、搜索、看不看收起的帖子时从头拉
  const [state, setState] = useState<{ loading: boolean; error?: string; cursor?: string; hidden: number; more: boolean }>({ loading: true, hidden: 0, more: false })
  const [replies, setReplies] = useState<Record<string, number>>({})
  const gen = useRef(0)
  const load = async (before?: string) => {
    const f = c.channels.get(channelId)
    if (!f) return
    const my = before ? gen.current : ++gen.current
    setState((s) => ({ ...s, loading: true, error: undefined }))
    try {
      const r = await f.fetchPosts({ sort, tag, query: q || undefined, before, hidden: showHidden || undefined })
      if (my !== gen.current) return
      setReplies((x) => ({ ...x, ...r.replies }))
      setState((s) => ({ loading: false, cursor: r.cursor, more: !!r.cursor, hidden: before ? s.hidden : r.hidden }))
    } catch {
      if (my === gen.current) setState((s) => ({ ...s, loading: false, error: '帖子没拉下来' }))
    }
  }
  useEffect(() => { void load() }, [channelId, sort, tag, q, showHidden]) // eslint-disable-line react-hooks/exhaustive-deps

  // 帖子里有新消息：回复数加一（帖子的第一条不算回复）
  useEffect(() => {
    const on = (m: { id: string; channel?: Channel }) => {
      const p = m.channel?.post
      if (!p || p.forum !== channelId || !p.first_message || p.first_message === m.id) return
      setReplies((x) => ({ ...x, [m.channel!.id]: (x[m.channel!.id] ?? 0) + 1 }))
    }
    c.on('messageCreate', on as never)
    return () => { c.off('messageCreate', on as never) }
  }, [c, channelId])

  // 看着帖子列表、窗口在前台：论坛本身标为已读（频道列表那一行不再加粗）
  const forumUnread = useSnapshot(() => !!c.channels.get(channelId)?.unread, [channelId])
  useEffect(() => {
    const ack = () => { if (document.hasFocus() && c.channels.get(channelId)?.unread) void c.channels.get(channelId)?.ack() }
    ack()
    window.addEventListener('focus', ack)
    return () => window.removeEventListener('focus', ack)
  }, [c, channelId, forumUnread])

  const data = useSnapshot(() => {
    const f = c.channels.get(channelId)
    if (!f?.forum) return { pinned: [] as Row[], rows: [] as Row[] }
    const auto = f.forum.auto_hide
    const now = Date.now()
    const needle = q.toLowerCase()
    const all = postsOf(c, channelId).filter((ch) => (!tag || ch.post!.tags?.includes(tag)) && (!needle || ch.post!.title.toLowerCase().includes(needle)))
    const filtered = !!tag || !!needle
    const pinned = filtered || showHidden ? [] : all.filter((ch) => ch.post!.pinned)
    const rest = all.filter((ch) => (filtered || showHidden || !ch.post!.pinned) && isHidden(ch, auto, now) === showHidden)
    const key = (ch: Channel) => (sort === 'created' ? ch.id : ch.lastMessageId ?? ch.id)
    rest.sort((a, b) => (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0))
    return { pinned: pinned.map((ch) => rowOf(c, f, ch, replies, forumAck, serverId)), rows: rest.map((ch) => rowOf(c, f, ch, replies, forumAck, serverId)) }
  }, [channelId, tag, q, showHidden, sort, replies, forumAck])

  // 滚到底自动拉下一页
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el || !state.more || state.loading) return
    const io = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) void load(state.cursor) }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [state.more, state.loading, state.cursor]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!head) return <main className="flex-1" />
  const open = (id: string) => setOpenPost(channelId, id)
  const unreadPosts = data.rows.filter((r) => r.unread).length
  const tags = head.settings.tags ?? []
  const hideLabel = autoHideLabel(head.settings.auto_hide)

  const toolbar = (
    <div className={cx('@container shrink-0', phone ? 'px-3 pb-2' : 'px-6 pb-2')}>
      {/* 窄的时候（服务器栏展开、小窗口、平板网页）两组切换挪到第二行，搜索框至少留 160 */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label className="well flex h-10 min-w-[160px] flex-1 items-center gap-2 rounded-[12px] px-3 text-[13.5px] text-faint focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]">
          <Search size={16} className="shrink-0" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索帖子标题" aria-label="搜索帖子标题" className={cx('h-full min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint', phone && 'text-[16px]')} />
          {query && <button onClick={() => setQuery('')} aria-label="清空搜索" className="grid size-6 shrink-0 place-items-center rounded-md hover:text-ink"><X size={14} /></button>}
        </label>
        {!phone && <span className="hidden h-0 basis-full @max-[580px]:order-1 @max-[580px]:block" />}
        {!phone && <MiniSeg cls="@max-[580px]:order-2" id={'layout-' + channelId} value={layout} set={(v) => setForumLocal(channelId, { layout: v })} options={[{ v: 'list', label: <List size={16} />, tip: '列表' }, { v: 'grid', label: <LayoutGrid size={16} />, tip: '画廊' }]} />}
        {/* 特别窄（小窗口又展开服务器栏）时排序只写「回复 / 发帖」、发帖键只留加号，两组切换还能并排 */}
        {!phone && <MiniSeg cls="@max-[580px]:order-2" id={'sort-' + channelId} value={sort} set={(v) => setForumLocal(channelId, { sort: v })} options={[{ v: 'activity', label: <><span className="@max-[300px]:hidden">最新</span>回复</>, tip: '最新回复' }, { v: 'created', label: <><span className="@max-[300px]:hidden">最新</span>发帖</>, tip: '最新发帖' }]} />}
        {head.canPost && (phone
          ? <button onClick={() => setComposing(true)} aria-label="发新帖" className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-rose text-white"><Plus size={18} /></button>
          : <button onClick={() => setComposing(true)} aria-label="发新帖" className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[12px] bg-rose px-4 text-[13.5px] font-bold whitespace-nowrap text-white hover:brightness-105 @max-[300px]:w-10 @max-[300px]:px-0"><Plus size={16} /><span className="@max-[300px]:hidden">发新帖</span></button>)}
      </div>
      {phone && (
        <div className="mt-2 flex items-center gap-2">
          <MiniSeg id={'layout-' + channelId} value={layout} set={(v) => setForumLocal(channelId, { layout: v })} options={[{ v: 'list', label: <List size={16} />, tip: '列表' }, { v: 'grid', label: <LayoutGrid size={16} />, tip: '画廊' }]} />
          <MiniSeg id={'sort-' + channelId} value={sort} set={(v) => setForumLocal(channelId, { sort: v })} options={[{ v: 'activity', label: '最新回复' }, { v: 'created', label: '最新发帖' }]} />
        </div>
      )}
      {tags.length > 0 && (
        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-1 [mask-image:linear-gradient(90deg,#000_92%,transparent)] [scrollbar-width:none]">
          <span className="shrink-0 pr-1 font-mono text-[11px] font-semibold tracking-wider text-faint">标签</span>
          {tags.map((t) => <TagKey key={t.id} t={t} on={tag === t.id} onClick={() => setTag(tag === t.id ? undefined : t.id)} />)}
          <span className="w-6 shrink-0" />
        </div>
      )}
    </div>
  )

  const stats = (
    <>
      <span className="shrink-0">{data.pinned.length + data.rows.length}{state.more ? '+' : ''} 帖</span>
      {unreadPosts > 0 && <><span className="shrink-0">·</span><Led /><span className="truncate text-rose-deep">{unreadPosts} 帖有新动静</span></>}
    </>
  )
  const keys = (size: number) => (
    <>
      <Key label={head.muted ? '有新帖提醒我（静音中，先解除静音）' : head.bell ? '有新帖提醒我（开）' : '有新帖提醒我（关）'} side="bottom" size={size} tip={!phone} on={head.bell} led={head.bell}
        onClick={() => { const f = c.channels.get(channelId); if (f && !head.muted) setForumBell(f, !head.bell) }}><BellRing size={phone ? 20 : 16} /></Key>
      {head.canManage && <Key label="论坛设置" side="bottom" size={size} tip={!phone} onClick={() => setSettingsOpen(true)}><Settings size={phone ? 20 : 16} /></Key>}
    </>
  )

  const list = (
    // 顶上留 8px：滚动区会把贴着上沿的「发新帖」卡片（和第一行）的边框、投影切掉
    <div className={cx('min-h-0 flex-1 overflow-y-auto pt-2 pb-6', phone ? 'px-1.5' : 'px-3')}>
      <AnimatePresence initial={false}>
        {composing && (
          <motion.div key="new" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring}>
            <NewPost forumId={channelId} serverId={serverId} canModerate={head.canModerate} onClose={() => setComposing(false)} onPosted={(id) => { setComposing(false); open(id) }} />
          </motion.div>
        )}
      </AnimatePresence>
      {!showHidden && data.pinned.map((r) => (
        <button key={r.id} onClick={() => open(r.id)} className="lcd mx-2 mb-2 flex h-10 w-[calc(100%-16px)] min-w-0 items-center gap-2 rounded-[14px] px-3 text-left hover:brightness-[1.02]">
          <Chip tone="rose"><Pin size={11} />置顶</Chip>
          <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{r.title}</span>
          {r.closed && <Lock size={13} className="shrink-0 text-faint" aria-label="已关闭" />}
          {!phone && <span className="max-w-[40%] shrink-0 truncate font-mono text-[10.5px] text-faint">{r.author} · {r.last}</span>}
        </button>
      ))}
      {showHidden && (
        <div className="px-3 pb-1"><Label right={<button onClick={() => setShowHidden(false)} className="text-[12px] font-semibold text-sub hover:text-ink">收回去</button>}>{hideLabel ?? ''}没人回、收起来的帖子</Label></div>
      )}
      {data.rows.length === 0 && !state.loading && !data.pinned.length && (
        <div className="relative mx-2 mt-2 overflow-hidden rounded-[20px] px-5 py-6">
          <div className="dots-ink fade-l absolute inset-0" />
          <div className="relative">
            <div className="text-[22px] leading-tight font-extrabold tracking-tight text-rose">{q || tag ? '没有找到帖子' : showHidden ? '没有收起来的帖子' : '还没有帖子'}</div>
            <div className="mt-2 text-[13px] text-sub">{q || tag ? '换个关键词或标签试试。' : showHidden ? '有人回复的帖子会一直在列表里。' : head.canPost ? '点「发新帖」开个头吧。' : '等有人来发第一个帖子。'}</div>
          </div>
        </div>
      )}
      {layout === 'grid'
        ? <div className={cx('grid gap-3', phone ? 'grid-cols-2 px-1.5' : 'grid-cols-[repeat(auto-fill,minmax(196px,1fr))] px-3')}>{data.rows.map((r) => <GalleryCard key={r.id} r={r} onOpen={() => open(r.id)} />)}</div>
        // 行和行之间留 8：两条有新回复的帖子挨着时，粉底是两块，不连成一片
        : <div className="@container flex flex-col gap-2">{data.rows.map((r) => <PostRow key={r.id} r={r} phone={phone} onOpen={() => open(r.id)} />)}</div>}
      <div ref={sentinel} />
      {state.loading && <div className="grid h-12 place-items-center font-mono text-[11px] text-faint">加载帖子…</div>}
      {state.error && <div className="mx-3 my-2 rounded-xl bg-rose-soft px-3 py-2 text-[13px] text-rose-deep">{state.error} <button className="ml-2 font-bold underline" onClick={() => void load()}>重试</button></div>}
      {!showHidden && !q && !tag && state.hidden > 0 && (
        <div className="mt-2 px-3"><Label right={<button onClick={() => setShowHidden(true)} className="text-[12px] font-semibold text-sub hover:text-ink">显示</button>}>{hideLabel ?? ''}没人回的帖子收起了 · <span className="font-mono">{state.hidden}</span> 个</Label></div>
      )}
    </div>
  )

  return (
    <>
      <main className={cx('flex min-h-0 min-w-0 flex-1 flex-col', phone ? 'bg-surface' : 'py-2 pr-0')}>
        <div className={cx('relative flex min-h-0 flex-1 flex-col', !phone && 'raised rounded-[26px]')}>
          {phone ? (
            <header className="shrink-0 pt-[env(safe-area-inset-top)]">
              <div className="flex h-14 items-center gap-1 pr-1.5 pl-1">
                <button aria-label="返回" onClick={onBack} className="flex h-11 shrink-0 items-center pr-1 text-sub">
                  <span className="grid h-11 w-8 place-items-center"><ChevronLeft size={26} /></span>
                  {backCount > 0 && <span className="-ml-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose px-1.5 font-mono text-[11.5px] leading-none font-bold text-white">{backCount > 99 ? '99+' : backCount}</span>}
                </button>
                <div className="ml-1 grid size-9 shrink-0 place-items-center rounded-xl bg-rose-soft text-rose"><ChannelGlyph kind="forum" size={18} locked={priv} /></div>
                <div className="ml-1.5 min-w-0 flex-1 leading-tight">
                  <div className="truncate text-[16px] font-bold">{head.name}</div>
                  <div className="mt-0.5 flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-faint">{stats}</div>
                </div>
                {keys(40)}
              </div>
            </header>
          ) : (
            <header className="flex h-16 shrink-0 items-center gap-3 px-6">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-rose-soft text-rose"><ChannelGlyph kind="forum" size={18} locked={priv} /></div>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[16px] font-bold">{head.name}</div>
                <div className="mt-0.5 flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-faint">{stats}</div>
              </div>
              {keys(34)}
            </header>
          )}
          {toolbar}
          {list}
        </div>
      </main>
      {head.canManage && <ForumSettingsDialog forumId={channelId} open={settingsOpen} setOpen={setSettingsOpen} />}
    </>
  )
}

/** 小号分段选择（工具栏用）：凹槽里一块浮起的小片 */
function MiniSeg<T extends string>({ id, value, set, options, cls }: { id: string; value: T; set: (v: T) => void; options: { v: T; label: ReactNode; tip?: string }[]; cls?: string }) {
  return (
    <span className={cx('well inline-flex shrink-0 gap-1 rounded-[13px] p-1', cls)}>
      {options.map((o) => (
        <button key={o.v} onClick={() => set(o.v)} aria-pressed={value === o.v} aria-label={o.tip} title={o.tip}
          className={cx('relative flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors', value === o.v ? 'text-rose-deep' : 'text-sub hover:text-ink')}>
          {value === o.v && <motion.span layoutId={'mseg-' + id} transition={spring} className="raised absolute inset-0 rounded-[10px]" />}
          <span className="relative flex items-center">{o.label}</span>
        </button>
      ))}
    </span>
  )
}

/** 帖子左边的点阵小屏：回复数；有新动静时数字变粉、右上角亮小红灯 */
function Counter({ n, unread, solved }: { n: number; unread?: boolean; solved?: boolean }) {
  return (
    <span className="lcd relative flex size-[52px] shrink-0 flex-col items-center justify-center rounded-[14px]">
      <span className={cx('font-mono leading-none font-bold', n > 999 ? 'text-[13px]' : n > 99 ? 'text-[16px]' : 'text-[19px]', unread ? 'text-rose' : solved ? 'text-mint' : 'text-sub')}>{n > 999 ? '999+' : n}</span>
      <span className="mt-1 font-mono text-[9.5px] leading-none text-faint">回复</span>
      {unread && <Led className="absolute top-1.5 right-1.5" />}
    </span>
  )
}

function PostRow({ r, phone, onOpen }: { r: Row; phone: boolean; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="group relative flex w-full items-center gap-3.5 rounded-[18px] px-3 py-2.5 text-left hover:bg-paper/45">
      {r.unread && <><i className="absolute inset-0 rounded-[18px] bg-rose/[0.07]" /><i className="absolute top-1/2 -left-0.5 h-5 w-[4px] -translate-y-1/2 rounded-full bg-rose" /></>}
      <span className="relative"><Counter n={r.replies} unread={r.unread} solved={r.solved} /></span>
      <div className="relative min-w-0 flex-1">
        <div className={cx('line-clamp-2 text-[15px] leading-snug [overflow-wrap:anywhere]', r.unread ? 'font-bold text-ink' : 'font-semibold text-sub')}>
          {r.closed && <Lock size={13} className="mr-1 inline-block -translate-y-px text-faint" aria-label="已关闭" />}{r.title}
        </div>
        {r.preview && <div className="mt-0.5 truncate text-[12.5px] text-faint">{r.preview}</div>}
        <div className="@container mt-1.5 flex min-w-0 items-center gap-2">
          {/* 标签最多显示 2 个（这一排窄于 340 只显示 1 个），多的写成 +N；右边的数字不被挤掉，放不下时先收发帖人、再截标签名。
              再窄：250 以下「有答案」只留勾，180 以下不显示表情数 */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {r.solved && <Chip tone="mint"><CircleCheck size={11} /><span className="@max-[250px]:hidden">有答案</span></Chip>}
            {r.tags.slice(0, phone ? 1 : 2).map((t, i) => i === 1 ? <span key={t.id} className="flex min-w-0 shrink @max-[340px]:hidden"><TagChip t={t} squeeze /></span> : <TagChip key={t.id} t={t} squeeze />)}
            {!phone && r.tags.length === 2 && <span className="hidden shrink-0 font-mono text-[10.5px] font-bold text-faint @max-[340px]:inline">+1</span>}
            {r.tags.length > (phone ? 1 : 2) && <span className={cx('shrink-0 font-mono text-[10.5px] font-bold text-faint', !phone && '@max-[340px]:hidden')}>+{r.tags.length - (phone ? 1 : 2)}</span>}
            {!phone && r.tags.length > 2 && <span className="hidden shrink-0 font-mono text-[10.5px] font-bold text-faint @max-[340px]:inline">+{r.tags.length - 1}</span>}
            {/* 发帖人只拿剩下的地方；剩不到能放下头像加一两个字时整块不显示，标签再挤就截断标签名，谁也不压谁 */}
            <span className="@container ml-1 min-w-0 flex-1"><span className="flex items-center gap-1.5 text-[12px] text-faint @max-[44px]:hidden"><span className="shrink-0"><Avatar id={r.authorId} name={r.author} src={r.avatar} size={16} /></span><span className="truncate">{r.author}</span></span></span>
          </div>
          {r.react > 0 && <span className="flex shrink-0 items-center gap-1 font-mono @max-[180px]:hidden text-[10.5px] text-faint"><span className="text-[12px] leading-none">{r.reactEmoji}</span>{r.react}</span>}
          <span className="shrink-0 font-mono text-[10.5px] whitespace-nowrap text-faint">{r.last}</span>
          {r.mentions > 0 && <span className="flex h-[18px] shrink-0 items-center rounded-full bg-rose px-1.5 font-mono text-[11px] font-bold whitespace-nowrap text-white">@{r.mentions > 99 ? '99+' : r.mentions}</span>}
        </div>
      </div>
      {r.img && !phone && <span className="lcd relative shrink-0 rounded-[14px] p-[3px] @max-[420px]:hidden"><img src={r.img} alt="" className="block h-[46px] w-[62px] rounded-[11px] object-cover" /></span>}
    </button>
  )
}

/** 画廊卡片：图片嵌在点阵屏里；没图的帖子用点阵 + 樱粉大字当封面 */
function GalleryCard({ r, onOpen }: { r: Row; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="raised relative flex min-w-0 flex-col rounded-[20px] p-2 text-left">
      <div className="lcd relative aspect-[4/3] w-full overflow-hidden rounded-[14px]">
        {r.img ? <img src={r.img} alt="" className="absolute inset-0 size-full object-cover" />
          : <><div className="dots-rose fade-b absolute inset-0 opacity-40" /><div className="absolute inset-0 flex items-end p-3"><span className="line-clamp-3 text-[17px] leading-tight font-extrabold tracking-tight [overflow-wrap:anywhere] text-rose">{r.title}</span></div></>}
        {r.unread && <span className="absolute top-1.5 right-1.5 flex h-5 items-center gap-1 rounded-full bg-paper/90 px-2 font-mono text-[11px] font-bold text-rose-deep"><Led />新</span>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col px-1.5 pt-2.5 pb-1">
        <div className="line-clamp-2 text-[14px] leading-snug font-bold [overflow-wrap:anywhere]">{r.closed && <Lock size={12} className="mr-1 inline-block -translate-y-px text-faint" />}{r.title}</div>
        {(r.tags.length > 0 || r.solved) && <div className="mt-1.5 flex min-w-0 items-center gap-1 overflow-hidden">{r.solved && <Chip tone="mint"><CircleCheck size={11} />有答案</Chip>}{r.tags.map((t) => <TagChip key={t.id} t={t} />)}</div>}
        <span className="flex-1" />
        <div className="mt-2 flex min-w-0 items-center gap-2.5 text-[12px] text-faint">
          <span className="flex min-w-0 flex-1 items-center gap-1.5"><Avatar id={r.authorId} name={r.author} src={r.avatar} size={18} /><span className="truncate">{r.author}</span></span>
          {r.react > 0 && <span className="flex shrink-0 items-center gap-1 font-mono @max-[180px]:hidden text-[10.5px]"><span className="text-[12px] leading-none">{r.reactEmoji}</span>{r.react}</span>}
          <span className="flex shrink-0 items-center gap-1 font-mono text-[10.5px]"><MessageCircle size={12} />{r.replies}</span>
        </div>
      </div>
    </button>
  )
}

