import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { UserBadges } from '../../lib/badges'
import { useCompact } from '../../lib/settings'
import { ProfilePopover } from '../Profile'
import { motion, useReducedMotion } from 'motion/react'
import { inviteCode, inviteCodes } from '../../lib/invite'
import { InviteCard } from './InviteCard'
import { Check, CircleCheck, FileText, Pin, Plus, Reply } from 'lucide-react'
import { ImageViewer, useDownloadUi } from './Download'
import type { Client, Message as SMessage } from '../../stoat'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { Markdown, MentionMessage, plain } from '../../lib/markdown'
import { openExternal, safeExternal } from '../../lib/native'
import { Avatar, Tip, cx, spring } from '../../ui'
import { AddReaction, DeleteDialog, EditBox, HoverBar, MessageMenu, type Perms } from './Actions'
import { usePhone, useTouch } from '../../lib/layout'
import { useChat } from './context'
import { SystemLine } from './SystemLine'
import { BotComponents, InteractionLine } from './BotComponents'
import { clock, nameStyle } from './format'
export { clock, nameStyle } from './format'
import { toggleSelect, useIsSelected, useSelecting } from './select'
import { Chip } from '../forum/parts'

/* 一条消息。所有显示用的字段都在 snapshot 里一次取出来，消息被编辑、加回应时自动刷新。 */

type Att = { id: string; name: string; url: string; preview: string; kind: 'image' | 'video' | 'audio' | 'text' | 'file'; w?: number; h?: number; size: string; bytes?: number; spoiler: boolean }
/** ext：媒体在别人的服务器上（实例没开 January 代理），打开频道时先不加载，点了才请求 */
export type Embed =
  | { t: 'image'; url: string; w: number; h: number; ext: boolean }
  | { t: 'video'; url: string; w: number; h: number; ext: boolean }
  | { t: 'site'; url?: string; site?: string; title?: string; desc?: string; icon?: string; colour?: string; image?: { url: string; w: number; h: number; ext: boolean }; large: boolean }

export type MsgView = ReturnType<typeof view>

/** 这个地址是不是走自己服务器（January 代理、Autumn 文件服务、实例本身）：是的话自动加载不会把查看者暴露给第三方 */
function ownMedia(c: Client, url: string) {
  const f = c.configuration?.features
  const bases = [f?.january?.enabled ? f.january.url : undefined, f?.autumn?.url].filter((x): x is string => !!x)
  if (bases.some((b) => url.startsWith(b.replace(/\/?$/, '/')))) return true
  try { return new URL(url).host === new URL(c.configuration?.app ?? 'invalid:').host } catch { return false }
}

function view(c: Client, m: SMessage) {
  const me = c.user?.id
  const u = m.author
  return {
    id: m.id,
    channelId: m.channelId,
    authorId: m.authorId ?? m.webhook?.id ?? m.id,
    name: m.username ?? '未知用户',
    colour: m.roleColour ?? undefined,
    avatar: m.customAvatarURL,
    bot: !!u?.bot || !!m.webhook,
    badges: m.webhook ? [] : (u?.customBadges ?? []),
    userId: m.webhook || !m.authorId ? undefined : m.authorId,
    content: m.content,
    edited: m.editedAt,
    at: m.createdAt,
    replyIds: m.replyIds ?? [],
    system: !!m.systemMessage,
    pinned: m.pinned,
    attachments: (m.attachments ?? []).map((f): Att => {
      const md = f.metadata as { type: string; width?: number; height?: number }
      const kind = md.type === 'Image' ? 'image' : md.type === 'Video' ? 'video' : md.type === 'Audio' ? 'audio' : md.type === 'Text' ? 'text' : 'file'
      return { id: f.id, name: f.filename ?? '文件', url: f.originalUrl, preview: f.previewUrl, kind, w: md.width, h: md.height, size: f.humanReadableSize.replace('Unknown size', ''), bytes: f.size, spoiler: f.isSpoiler }
    }),
    embeds: (m.embeds ?? []).flatMap((e): Embed[] => {
      const x = e as unknown as Record<string, unknown> & { type: string }
      if (x.type === 'Image' || x.type === 'Video') {
        const url = (x.proxiedURL as string) ?? (x.url as string)
        return [{ t: x.type === 'Image' ? 'image' : 'video', url, w: x.width as number, h: x.height as number, ext: !ownMedia(c, url) }]
      }
      // 邀请链接用下面的邀请卡，不显示网站预览
      if (x.type === 'Website' && typeof x.url === 'string' && inviteCode(x.url)) return []
      if (x.type === 'Website' || x.type === 'Text') {
        const img = x.image as { proxiedURL?: string; url: string; width: number; height: number; size: string } | undefined
        const media = x.media as { previewUrl: string; metadata: { width?: number; height?: number } } | undefined
        return [{
          t: 'site', url: x.url as string | undefined, site: x.siteName as string | undefined, title: x.title as string | undefined, desc: x.description as string | undefined,
          // 网站小图标不值得点开加载：不走自己服务器的就不显示
          icon: typeof x.proxiedIconURL === 'string' && ownMedia(c, x.proxiedIconURL) ? x.proxiedIconURL : undefined, colour: x.colour as string | undefined,
          image: img ? { url: img.proxiedURL ?? img.url, w: img.width, h: img.height, ext: !ownMedia(c, img.proxiedURL ?? img.url) }
            : media ? { url: media.previewUrl, w: media.metadata.width ?? 400, h: media.metadata.height ?? 300, ext: !ownMedia(c, media.previewUrl) } : undefined,
          large: img?.size === 'Large',
        }]
      }
      return []
    }),
    invites: inviteCodes(m.content),
    reactions: reactionList(c, m, me),
    components: m.components,
    interaction: m.interaction,
  }
}

type ReactionView = { emoji: string; count: number; mine: boolean; who: string[]; preset: boolean }

/** 回应一排：机器人发消息时带的预设回应（interactions.reactions）按它给的顺序排前面，没人点也显示；后面是别人加的、有人点的 */
function reactionList(c: Client, m: SMessage, me: string | undefined): ReactionView[] {
  const preset = m.interactions?.reactions ?? []
  const one = (emoji: string, users: Iterable<string> | undefined, isPreset: boolean): ReactionView => {
    const list = [...(users ?? [])]
    return { emoji, count: list.length, mine: !!me && list.includes(me), who: list.slice(0, 12).map((id) => (id === me ? '你' : c.users.get(id)?.displayName ?? '有人')), preset: isPreset }
  }
  return [
    ...preset.map((e) => one(e, m.reactions.get(e), true)),
    ...[...m.reactions.entries()].filter(([e]) => !preset.includes(e)).map(([e, u]) => one(e, u, false)).filter((r) => r.count > 0),
  ]
}

const fullTime = (d: Date) => d.toLocaleString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit' })

/** ann：公告频道的一张卡片（头像名字一行、第一行当标题、回应后面常驻加表情）；isNew：没读过的公告，右上角「新公告」 */
export function MessageItem({ id, grouped, fresh, ann = false, isNew = false }: { id: string; grouped: boolean; fresh: boolean; ann?: boolean; isNew?: boolean }) {
  const { client } = useClient()
  const c = client!
  const v = useSnapshot(() => {
    const m = c.messages.get(id)
    return m ? view(c, m) : null
  }, [id])
  const perms = useSnapshot((): Perms => {
    const m = c.messages.get(id)
    const ch = m?.channel
    const mine = !!m && m.authorId === c.user?.id && !m.webhook
    const mod = !!ch?.havePermission('ManageMessages')
    // 帖子里：第一条（楼主正文）和系统消息不能标为答案
    const p = ch?.post
    const answer = p && m && !m.systemMessage && p.first_message !== id && (mod || p.author === c.user?.id) ? (p.answer === id ? 'unmark' as const : 'mark' as const) : undefined
    const react = !!ch?.havePermission('React')
    // 机器人设了「只许点预设回应」：不给选别的表情（服务器也会拒），预设的照样能点
    const restrict = !!m?.interactions?.restrict_reactions
    return { mine, canReply: !!ch?.havePermission('SendMessage'), canReact: react && !restrict, canTapReaction: react, canDelete: mine || mod, canPin: mod, answer }
  }, [id])
  // 论坛帖子里的消息：楼主标记、答案、第一条下面的默认表情
  const post = useSnapshot(() => {
    const m = c.messages.get(id)
    const p = m?.channel?.post
    if (!p || !m) return undefined
    const first = p.first_message === id
    const dr = first ? m.channel?.postForum?.forum?.default_reaction : undefined
    return { op: !!m.authorId && m.authorId === p.author, answer: p.answer === id, defaultReaction: dr && !m.reactions.get(dr)?.size ? dr : undefined }
  }, [id])
  const chat = useChat()
  const editing = chat.editing === id
  const selecting = useSelecting(chat.channelId)
  // 手指设备没有悬停：不放悬停工具条，长按出面板（Actions.tsx）
  const touch = useTouch()
  const phone = usePhone()
  const selected = useIsSelected(id)
  const [confirm, setConfirm] = useState(false)
  const reduce = useReducedMotion()
  const compact = useCompact()
  if (!v) return null
  const del = (skip: boolean) => { if (skip) c.messages.get(id)?.delete().catch(() => {}); else setConfirm(true) }

  // 系统消息（有人加入、置顶之类）单独一种样子
  if (v.system) return <SystemLine id={id} />

  // 公告：多行的公告第一行当标题
  const head = ann && !editing ? annTitle(v.content) : null
  const text = head ? head[1] : v.content
  // MentionMessage 包住整个消息体（正文、消息卡片），提到我的「@」按消息只跳一次
  const body = (
    <MentionMessage.Provider value={id}>
      {head && <Markdown text={head[0]} className="mb-1 text-[calc(var(--msg-size,14.5px)+2.5px)] leading-snug font-extrabold text-ink" />}
      {editing ? <EditBox id={id} initial={v.content} onDeleteAsk={() => setConfirm(true)} /> : text && (
        <div className="msg-text leading-relaxed text-text">
          <Markdown text={text} after={v.edited && <span title={'编辑于 ' + fullTime(v.edited)} className="ml-1.5 align-baseline font-mono text-[10.5px] text-faint">(已编辑)</span>} />
        </div>
      )}
      {v.attachments.length > 0 && <div className={cx('flex flex-wrap items-start gap-2', !(ann && !head && !text) && 'mt-1.5')}>{v.attachments.map((a) => <Attachment key={a.id} a={a} mid={id} />)}</div>}
      {v.embeds.map((e, i) => <EmbedView key={i} e={e} />)}
      {v.invites.map((code) => <InviteCard key={code} code={code} />)}
      {/* 机器人消息带的按钮和下拉：能看见这个频道的人（不是机器人）都能点 */}
      {v.components && v.components.length > 0 && !editing && <BotComponents messageId={id} channelId={v.channelId} serverId={chat.serverId} rows={v.components} canUse={!c.user?.bot && !selecting} />}
      {(v.reactions.length > 0 || (post?.defaultReaction && perms.canReact) || (ann && perms.canReact && !editing && !selecting && !touch)) && (
        <div className={cx('flex flex-wrap gap-1.5', ann ? 'mt-2.5' : 'mt-1.5')}>
          {v.reactions.map((r) => <Reaction key={r.emoji} r={r} canTap={perms.canTapReaction} onToggle={() => { const m = c.messages.get(id); if (m) (r.mine ? m.unreact(r.emoji) : m.react(r.emoji)).catch(() => {}) }} />)}
          {/* 论坛设了默认表情：楼主正文下面先摆一个空的，点一下就是 +1 */}
          {post?.defaultReaction && perms.canReact && <GhostReaction emoji={post.defaultReaction} onClick={() => void c.messages.get(id)?.react(post.defaultReaction!).catch(() => {})} />}
          {ann && perms.canReact && !editing && !selecting && !touch && <AddReaction id={id} />}
        </div>
      )}
    </MentionMessage.Provider>
  )

  const deleteDialog = (
    <DeleteDialog open={confirm} setOpen={setConfirm} onConfirm={() => { c.messages.get(id)?.delete().catch(() => {}); if (editing) chat.setEditing(null) }}
      preview={<div className="flex gap-2.5"><Avatar id={v.authorId} name={v.name} src={v.avatar} size={28} /><div className="min-w-0"><div className="text-[13px] font-bold" style={nameStyle(v.colour)}>{v.name}</div><div className="line-clamp-4 text-sub">{plain(v.content, c, chat.serverId) || '[附件]'}</div></div></div>} />
  )
  const avatar = (size: number) => v.userId
    ? <ProfilePopover userId={v.userId} serverId={chat.serverId}><Avatar id={v.authorId} name={v.name} src={v.avatar} size={size} /></ProfilePopover>
    : <Avatar id={v.authorId} name={v.name} src={v.avatar} size={size} />
  const name = v.userId
    ? <ProfilePopover userId={v.userId} serverId={chat.serverId} className="min-w-0 rounded-md text-left hover:underline"><span className="block truncate text-[14px] leading-5 font-bold" style={nameStyle(v.colour) ?? { color: 'var(--color-ink)' }}>{v.name}</span></ProfilePopover>
    : <span className="truncate text-[14px] leading-5 font-bold" style={nameStyle(v.colour) ?? { color: 'var(--color-ink)' }}>{v.name}</span>
  const time = <span title={fullTime(v.at)} className="shrink-0 font-mono text-[10.5px] leading-none whitespace-nowrap text-faint @max-[260px]/card:hidden">{dayLabel(v.at, true)}{clock(v.at)}</span>

  // 时间：卡片极窄（界面大小 150% 的最小窗口、320 宽的手机）时整个不显示，不截成「10:…」
  // 公告：一张卡片。上面一行小头像 + 名字 + 时间，下面正文占满整宽（不再缩在头像右边）
  // 公告卡片里的悬停工具条（只读成员没有能放的键，就不出）
  const bar = !editing && !selecting && !touch && (perms.canReply || perms.mine || perms.canDelete)
  if (ann) return (
    <motion.div data-mid={id} data-ann="" initial={fresh && !reduce ? { opacity: 0, y: 12 } : false} animate={{ opacity: 1, y: 0 }} transition={spring}>
      <MessageMenu id={id} perms={perms} onDelete={del}>
        <div onClickCapture={selecting ? (e) => { e.preventDefault(); e.stopPropagation(); toggleSelect(id, e.shiftKey) } : undefined}
          aria-selected={selecting ? selected : undefined}
          className={cx('group @container/card relative rounded-[20px] pt-4 pb-4', phone ? 'px-4' : 'px-5', selecting && 'cursor-pointer select-none', selected && '!bg-rose-soft/70 shadow-[inset_3px_0_0_var(--color-rose)]')}>
          <div className="flex h-7 min-w-0 items-center gap-2">
            {selecting && (
              <span className={cx('grid size-[18px] shrink-0 place-items-center rounded-md ring-1 transition-colors', selected ? 'bg-rose text-white ring-rose' : 'bg-paper/70 ring-black/15')}>
                {selected && <Check size={12} strokeWidth={3} />}
              </span>
            )}
            <div className="flex shrink-0">{avatar(28)}</div>
            <div className="@container/head flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              {name}
              <UserBadges ids={v.badges} size={15} fit />
              {v.bot && <span className="shrink-0 rounded-md bg-blue-soft px-1.5 font-mono text-[10px] font-bold text-blue">BOT</span>}
              {/* 卡片窄（桌面最小窗口开着成员栏、手机）时「置顶」只留图钉，把地方让给名字和时间 */}
              {v.pinned && <Pinned narrow />}
              {time}
            </div>
            {/* 悬停工具条出来时「新公告」先让开，免得被盖住 */}
            {isNew && <span className={cx('flex shrink-0', bar && 'transition-opacity duration-150 group-hover:opacity-0')}><Chip tone="rose"><i className="block size-1.5 shrink-0 rounded-full bg-rose" />新公告</Chip></span>}
          </div>
          {v.interaction && <div className="mt-2"><InteractionLine i={v.interaction} serverId={chat.serverId} /></div>}
          {v.replyIds.length > 0 && <div className="mt-2">{v.replyIds.map((r) => <ReplyLine key={r} id={r} channelId={v.channelId} />)}</div>}
          <div className="mt-2.5">{body}</div>
          {bar && <HoverBar id={id} perms={perms} onDelete={del} inside />}
        </div>
      </MessageMenu>
      {deleteDialog}
    </motion.div>
  )

  return (
    <motion.div data-mid={id} initial={fresh && !reduce ? { opacity: 0, y: 12 } : false} animate={{ opacity: 1, y: 0 }} transition={spring}>
      <MessageMenu id={id} perms={perms} onDelete={del}>
        <div onClickCapture={selecting ? (e) => { e.preventDefault(); e.stopPropagation(); toggleSelect(id, e.shiftKey) } : undefined}
          aria-selected={selecting ? selected : undefined}
          className={cx('group relative flex gap-3.5 rounded-2xl px-4 transition-colors hover:bg-paper/45',
          selecting && 'cursor-pointer select-none',
          selected && '!bg-rose-soft/70 shadow-[inset_3px_0_0_var(--color-rose)]',
          grouped ? 'py-0.5' : 'msg-head mt-2 pt-2 pb-1',
          editing && 'bg-paper/45',
          // 帖子里被标为答案的回复：薄荷淡底 + 左边一条圆头细线（单独画，不用内阴影，免得顺着圆角弯）
          post?.answer && 'bg-mint-soft/60 pb-2 hover:bg-mint-soft/80')}>
          {post?.answer && <i aria-hidden className="pointer-events-none absolute top-3 bottom-3 left-0 w-[3px] rounded-full bg-mint" />}
          {selecting && (
            // 连着发的那几条没有头像和名字：勾选框和第一行字上下居中（行高 = 字号 × 1.625，单独一个大表情是 2.1 × 1.25；跟着字号设置变）
            <span className={cx('flex shrink-0 items-center', grouped ? 'h-[calc(var(--msg-size,14.5px)*1.625)] group-has-[.md-jumbo]:h-[calc(var(--msg-size,14.5px)*2.625)]' : compact ? 'mt-[7px] h-[18px]' : 'mt-3 h-[18px]')}>
              <span className={cx('grid size-[18px] place-items-center rounded-md ring-1 transition-colors', selected ? 'bg-rose text-white ring-rose' : 'bg-paper/70 ring-black/15')}>
                {selected && <Check size={12} strokeWidth={3} />}
              </span>
            </span>
          )}
          {grouped ? (
            <span title={fullTime(v.at)} className="msg-gutter w-[38px] shrink-0 pt-[5px] text-center font-mono text-[10px] text-faint opacity-0 group-hover:opacity-100">{clock(v.at)}</span>
          ) : (
            <div className="msg-avatar flex items-start pt-0.5">{v.userId
              ? <ProfilePopover userId={v.userId} serverId={chat.serverId}><Avatar id={v.authorId} name={v.name} src={v.avatar} size={compact ? 28 : 38} /></ProfilePopover>
              : <Avatar id={v.authorId} name={v.name} src={v.avatar} size={compact ? 28 : 38} />}</div>
          )}
          <div className="min-w-0 flex-1">
            {!grouped && v.interaction && <InteractionLine i={v.interaction} serverId={chat.serverId} />}
            {!grouped && v.replyIds.length > 0 && v.replyIds.map((r) => <ReplyLine key={r} id={r} channelId={v.channelId} />)}
            {!grouped && (
              <div className="@container/head flex h-5 items-center gap-2">
                {v.userId
                  ? <ProfilePopover userId={v.userId} serverId={chat.serverId} className="min-w-0 rounded-md text-left hover:underline"><span className="block truncate text-[14px] leading-5 font-bold" style={nameStyle(v.colour) ?? { color: 'var(--color-ink)' }}>{v.name}</span></ProfilePopover>
                  : <span className="truncate text-[14px] leading-5 font-bold" style={nameStyle(v.colour) ?? { color: 'var(--color-ink)' }}>{v.name}</span>}
                <UserBadges ids={v.badges} size={15} fit />
                {v.bot && <span className="rounded-md bg-blue-soft px-1.5 font-mono text-[10px] font-bold text-blue">BOT</span>}
                {post?.op && <Chip tone="rose">楼主</Chip>}
                {post?.answer && <Chip tone="mint"><CircleCheck size={11} />答案</Chip>}
                <span title={fullTime(v.at)} className="shrink-0 font-mono text-[10.5px] leading-none whitespace-nowrap text-faint">{dayLabel(v.at, true)}{clock(v.at)}</span>
                {v.pinned && <Pinned />}
              </div>
            )}
            {grouped && v.pinned && <div className="flex h-5 items-center"><Pinned /></div>}
            <div className={grouped ? 'msg-cont' : 'mt-0.5'}>{body}</div>
          </div>
          {!editing && !selecting && !touch && <HoverBar id={id} perms={perms} onDelete={del} />}
        </div>
      </MessageMenu>
      {deleteDialog}
    </motion.div>
  )
}

/** 公告第一行当标题：要有第二行、第一行不长（≤ 60 字）、不是列表 / 引用 / 代码 / 标题这类本身有样子的 Markdown */
export function annTitle(s: string): [string, string] | null {
  const i = s.indexOf('\n')
  if (i < 0) return null
  const t = s.slice(0, i).trim()
  const rest = s.slice(i + 1).replace(/^(\s*\n)+/, '')
  if (!t || !rest.trim() || [...t].length > 60) return null
  if (/^(#{1,6}\s|>|```|[-*+]\s|\d+[.)]\s|\||!\[)/.test(t)) return null
  // 只有 @提及 / 链接 / 表情的一行（「@所有人」单独开头很常见）不当标题：去掉这些后要剩下字
  const words = t.replace(/<[@%#][0-9A-Z]{26}>|@(everyone|online)\b|:[0-9A-Z]{26}:|\[[^\]\n]*\]\([^)\n]*\)|<?https?:\/\/\S+/g, '').replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}/gu, '')
  if (!/[\p{L}\p{N}]/u.test(words)) return null
  // 以句号、感叹号、问号结尾的是一整句话，不是标题
  if (/[。！？.!?…]$/.test(t.replace(/[*_~|」』）)\s]+$/, ''))) return null
  // 跨行的粗体、删除线、剧透、行内代码：第一行里没配上对就不拆，免得两边都露出符号
  if (['**', '__', '~~', '||', '!!'].some((m) => t.split(m).length % 2 === 0) || (t.match(/`/g)?.length ?? 0) % 2) return null
  // 整行加粗的标题去掉星号，本来就是粗体
  return [t.replace(/^\*\*(.+)\*\*$/, '$1'), rest]
}

const Pinned = ({ narrow = false }: { narrow?: boolean }) => <span title="已置顶" className="flex shrink-0 items-center gap-0.5 whitespace-nowrap font-mono text-[10.5px] leading-none text-rose"><Pin size={11} /><span className={narrow ? '@max-[400px]/card:hidden' : undefined}>置顶</span></span>

/** 回复引用：被回复的消息不在缓存里就去拉一次 */
function ReplyLine({ id, channelId }: { id: string; channelId: string }) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const chatServer = chat.serverId
  const r = useSnapshot(() => {
    const m = c.messages.get(id)
    return m ? { name: m.username ?? '未知用户', text: m.content || (m.attachments?.length ? '[附件]' : ''), colour: m.roleColour ?? undefined, avatar: m.customAvatarURL, uid: m.authorId ?? id } : null
  }, [id])
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (c.messages.get(id)) return
    c.channels.get(channelId)?.fetchMessage(id).catch(() => setMissing(true))
  }, [c, id, channelId])
  return (
    <button type="button" onClick={() => { if (r) void chat.jumpTo(id) }} title={r ? '跳到原消息' : undefined}
      className="mb-0.5 flex w-full min-w-0 items-center gap-1.5 text-left text-[12.5px] text-faint hover:text-sub">
      <Reply size={12} className="shrink-0 -scale-x-100" />
      {r ? (
        <>
          <Avatar id={r.uid} name={r.name} src={r.avatar} size={16} />
          <span className="max-w-[50%] shrink-0 truncate font-semibold" style={nameStyle(r.colour)}>{r.name}</span>
          <span className="truncate">{plain(r.text, c, chatServer)}</span>
        </>
      ) : <span className="italic">{missing ? '原消息已删除' : '加载中…'}</span>}
    </button>
  )
}

function Reaction({ r, canTap, onToggle }: { r: ReactionView; canTap: boolean; onToggle: () => void }) {
  const { client } = useClient()
  const custom = /^[0-9A-Z]{26}$/.test(r.emoji)
  // 鼠标停上去看是谁点的（最多列 12 个）；机器人预设的、还没人点：提示点一下
  const who = (r.count === 0 ? (canTap ? '还没人点，点一下回应' : '还没人点') : r.who.join('、') + (r.count > r.who.length ? ` 等 ${r.count} 人` : '')) + (canTap ? '' : '（你在这里不能回应）')
  const empty = r.count === 0
  return (
    <Tip label={who}>
    <motion.button layout onClick={onToggle} disabled={!canTap} aria-label={empty ? `回应 ${custom ? '表情' : r.emoji}，还没人点` : `${who} 回应了 ${custom ? '表情' : r.emoji}`} whileTap={canTap ? { scale: 0.9 } : undefined} transition={spring}
      className={cx('flex h-7 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] transition-[background,box-shadow] disabled:cursor-default disabled:opacity-55',
        r.mine ? 'pressed text-rose-deep' : 'bg-card text-sub ring-1 ring-black/[0.06] enabled:hover:ring-black/15')}>
      {custom ? <img src={`${client?.configuration?.features.autumn.url}/emojis/${r.emoji}`} alt="" className="size-[18px] object-contain" /> : <span>{r.emoji}</span>}
      <span className={cx('font-mono text-[11.5px] font-bold tabular-nums', empty && 'text-faint')}>{r.count}</span>
    </motion.button>
    </Tip>
  )
}

/** 还没人点的默认表情：虚一点的空格子，带个小加号 */
function GhostReaction({ emoji, onClick }: { emoji: string; onClick: () => void }) {
  const { client } = useClient()
  const custom = /^[0-9A-Z]{26}$/.test(emoji)
  return (
    <Tip label="点一下回应">
      <motion.button layout onClick={onClick} aria-label={`回应 ${custom ? '表情' : emoji}`} whileTap={{ scale: 0.9 }} transition={spring}
        className="flex h-7 items-center gap-1 rounded-[10px] px-2.5 text-[13px] text-faint ring-1 ring-black/[0.06] ring-inset hover:bg-card hover:text-sub">
        {custom ? <img src={`${client?.configuration?.features.autumn.url}/emojis/${emoji}`} alt="" className="size-[18px] object-contain opacity-70" /> : <span className="opacity-70">{emoji}</span>}
        <Plus size={12} />
      </motion.button>
    </Tip>
  )
}

/* ---------- 附件 ---------- */

/** 按比例缩到盒子里；聊天区比它还窄时再按宽度等比缩小，不撑出去、也不裁掉两边 */
function fit(w = 400, h = 300, maxW = 420, maxH = 320): CSSProperties {
  const s = Math.min(1, maxW / w, maxH / h)
  const width = Math.max(60, Math.round(w * s)), height = Math.max(40, Math.round(h * s))
  return { width, maxWidth: '100%', aspectRatio: `${width} / ${height}` }
}

function Attachment({ a, mid }: { a: Att; mid?: string }) {
  const [hidden, setHidden] = useState(a.spoiler)
  const [loaded, setLoaded] = useState(false)
  const [viewing, setViewing] = useState(false)
  const dl = useDownloadUi(a)
  if (a.kind === 'image') {
    const box = fit(a.w, a.h)
    return (
      <>
        <button onClick={() => (hidden ? setHidden(false) : setViewing(true))} title={a.name}
          className="raised relative overflow-hidden rounded-[16px]" style={box}>
          {!loaded && <div className="dots-ink absolute inset-0 animate-pulse" />}
          <img src={a.preview} alt={a.name} draggable={false} onLoad={() => setLoaded(true)}
            className={cx('absolute inset-0 size-full object-cover transition-[opacity,filter] duration-300', loaded ? 'opacity-100' : 'opacity-0', hidden && 'blur-2xl')} />
          {hidden && <span className="absolute inset-0 grid place-items-center"><span className="rounded-lg bg-shade/55 px-2.5 py-1 text-[12px] font-bold text-white">剧透 · 点击查看</span></span>}
        </button>
        <ImageViewer f={a} open={viewing} setOpen={setViewing} w={a.w} h={a.h} mid={mid} />
      </>
    )
  }
  if (a.kind === 'video') {
    return (
      <div className="group/vid relative max-w-full">
        <video src={a.url} controls preload="metadata" className="raised rounded-[16px]" style={fit(a.w, a.h)} />
        <div className={cx('raised absolute top-2 right-2 rounded-[12px] p-0.5 transition-opacity group-hover/vid:opacity-100', dl.busy ? 'opacity-100' : 'opacity-0')}>{dl.buttons}</div>
      </div>
    )
  }
  if (a.kind === 'audio') {
    return (
      <div className="raised flex w-[min(340px,100%)] flex-col gap-2 rounded-[16px] p-3">
        <FileLine a={a} />
        <audio src={a.url} controls preload="none" className="h-9 w-full" />
      </div>
    )
  }
  if (a.kind === 'text') return <TextAttachment a={a} />
  return <div className="raised w-[min(340px,100%)] rounded-[16px] p-3"><FileLine a={a} /></div>
}

/** 文本、代码文件：小于 256 KB 自动拉下来显示前面一段，太长可以展开；大文件点了才加载 */
const TEXT_AUTO = 256 * 1024
const TEXT_MAX = 64 * 1024
function TextAttachment({ a }: { a: Att }) {
  const [text, setText] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [open, setOpen] = useState(false)
  const load = () => {
    setState('loading')
    fetch(a.url).then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((t) => { setText(t.length > TEXT_MAX ? t.slice(0, TEXT_MAX) + '\n…' : t); setState('idle') })
      .catch(() => setState('error'))
  }
  useEffect(() => { if (!a.bytes || a.bytes <= TEXT_AUTO) load() }, [a.url]) // eslint-disable-line react-hooks/exhaustive-deps
  const long = text !== null && (text.split('\n').length > 12 || text.length > 1200)
  return (
    <div className="raised w-[min(560px,100%)] overflow-hidden rounded-[16px]">
      <div className="p-3"><FileLine a={a} /></div>
      {text !== null ? (
        <div className="relative border-t border-line">
          <pre aria-label={`${a.name} 的内容`} className={cx('lcd m-0 overflow-x-auto px-3.5 py-2.5 font-mono text-[12px] leading-[1.55] whitespace-pre text-ink', !open && long && 'max-h-[220px] overflow-y-hidden')}>{text || '（空文件）'}</pre>
          {long && (
            <button onClick={() => setOpen(!open)} className={cx('w-full py-1.5 text-[12px] font-semibold text-sub hover:text-ink', !open && 'absolute bottom-0 bg-gradient-to-t from-lcd via-lcd/90 to-transparent pt-6')}>
              {open ? '收起' : '展开全部'}
            </button>
          )}
        </div>
      ) : (
        <div className="border-t border-line px-3.5 py-2 text-[12px] text-faint">
          {state === 'loading' ? '加载中…' : state === 'error' ? <>预览加载失败，<button onClick={load} className="font-semibold text-sub underline">再试一次</button></> : <button onClick={load} className="font-semibold text-sub hover:text-ink">加载预览（{a.size}）</button>}
        </div>
      )}
    </div>
  )
}

function FileLine({ a }: { a: Att }) {
  const ui = useDownloadUi(a)
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-[11px] bg-rose-soft text-rose"><FileText size={20} /></span>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[13.5px] font-semibold" title={a.name}>{a.name}</div>
        <div className="truncate font-mono text-[11px] text-faint">{ui.sub}</div>
      </div>
      {ui.buttons}
    </div>
  )
}

/** 外部媒体的占位：点了才去请求 */
function Deferred({ url, style, className, onLoad }: { url: string; style: CSSProperties; className: string; onLoad: () => void }) {
  let host = ''
  try { host = new URL(url).host } catch { /* 显示不了来源就不显示 */ }
  return (
    <button onClick={onLoad} style={style} title={url} className={cx(className, 'well grid place-items-center px-3 text-center text-[12.5px] text-faint hover:text-sub')}>
      <span>外部{host ? `（${host}）` : ''}的图片或视频<br /><span className="font-semibold text-link">点一下加载</span></span>
    </button>
  )
}

export function EmbedView({ e }: { e: Embed }) {
  // 点过「加载」的是哪个地址：消息改了、换成别的外部地址，要重新点
  const [allowed, setLoad] = useState<string | null>(null)
  const show = (m: { ext: boolean; url: string }) => !m.ext || allowed === m.url
  if (e.t === 'image') return show(e) ? <img src={e.url} alt="" draggable={false} className="raised mt-1.5 rounded-[16px] object-cover" style={fit(e.w, e.h)} />
    : <Deferred url={e.url} style={fit(e.w, e.h)} className="mt-1.5 rounded-[16px]" onLoad={() => setLoad(e.url)} />
  if (e.t === 'video') return show(e) ? <video src={e.url} controls muted loop preload="metadata" className="raised mt-1.5 rounded-[16px]" style={fit(e.w, e.h)} />
    : <Deferred url={e.url} style={fit(e.w, e.h)} className="mt-1.5 rounded-[16px]" onLoad={() => setLoad(e.url)} />
  if (!e.title && !e.desc && !e.image) return null
  return (
    <div className="raised relative mt-1.5 flex max-w-[440px] flex-col gap-1.5 overflow-hidden rounded-[16px] p-3 pl-4">
      <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: e.colour || 'var(--color-rose)' }} />
      {(e.site || e.icon) && (
        <div className="flex items-center gap-1.5 text-[11.5px] text-faint">
          {e.icon && <img src={e.icon} alt="" className="size-4 rounded" />}{e.site}
        </div>
      )}
      {e.title && (e.url ? <Linkish href={e.url}><span className="text-[14px] font-bold text-link">{e.title}</span></Linkish> : <div className="text-[14px] font-bold">{e.title}</div>)}
      {e.desc && <div className="line-clamp-4 text-[13px] text-sub"><Markdown text={e.desc} /></div>}
      {e.image && (show(e.image)
        ? <img src={e.image.url} alt="" draggable={false} className="mt-1 rounded-[12px] object-cover" style={e.large ? fit(e.image.w, e.image.h, 410, 260) : { width: 80, height: 80 }} />
        : <Deferred url={e.image.url} style={e.large ? fit(e.image.w, e.image.h, 410, 260) : { width: 80, height: 80 }} className="mt-1 rounded-[12px]" onLoad={() => setLoad(e.image!.url)} />)}
    </div>
  )
}

function Linkish({ href, children }: { href: string; children: ReactNode }) {
  return <a href={safeExternal(href) ? href : undefined} onClick={(ev) => { ev.preventDefault(); void openExternal(href) }} className="cursor-pointer hover:underline">{children}</a>
}

/* ---------- 日期 ---------- */

export function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** 今天 / 昨天 / 12月3日 / 2025年12月3日 */
export function dayLabel(d: Date, prefixOnly = false) {
  const today = new Date()
  const y = new Date(); y.setDate(today.getDate() - 1)
  if (sameDay(d, today)) return prefixOnly ? '' : '今天'
  if (sameDay(d, y)) return prefixOnly ? '昨天 ' : '昨天'
  const s = d.getFullYear() === today.getFullYear()
    ? d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
    : d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
  return prefixOnly ? s + ' ' : s
}
