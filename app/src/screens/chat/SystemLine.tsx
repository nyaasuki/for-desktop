import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Ban, Crown, Hand, Image, Info, Pencil, Phone, Pin, PinOff, UserMinus, UserPlus, type LucideIcon } from 'lucide-react'
import type { Client, Message as SMessage } from '../../stoat'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { Markdown } from '../../lib/markdown'
import { ProfilePopover } from '../Profile'
import { cx } from '../../ui'
import { enqueue, useOutbox, wasSent } from './outbox'
import { useChat } from './context'
import { clock, nameStyle } from './format'

/*
  系统消息一行：左边时间，一个小图标，文字里的人名是身份组颜色、点开是资料卡。
  有人加入时从一组欢迎语里挑一句：按消息 id 挑，谁看都是同一句；旁边可以「打个招呼」（发一条 @ 他的 👋）。
*/

/** 欢迎语，{u} 是新成员 */
const WELCOME = [
  '{u} 来啦！',
  '欢迎 {u}，来打个招呼吧！',
  '一只野生的 {u} 出现了。',
  '{u} 跳进了服务器。',
  '大家快来欢迎 {u}！',
  '{u} 加入了队伍。',
  '{u} 悄悄推门进来了。',
  '很高兴见到你，{u}。',
  '欢迎 {u}，零食在左手边第二个柜子里。',
  '{u} 降落成功！',
  '{u} 带着好心情来了。',
  '欢迎光临，{u}～',
]

/** 按消息 id 挑一句：同一条消息谁看都一样 */
export function welcomeLine(id: string) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return WELCOME[h % WELCOME.length]
}

type Who = { id?: string; name: string; colour?: string }
/** text 是固定的模板：{user} 之类换成可点的名字，{name} 之类（lit）原样当文字放进去，不再解析（群名里写 {by} 也只是文字） */
type Line = { icon: LucideIcon; tone: 'mint' | 'rose' | 'faint'; text: string; who: Record<string, Who>; lit?: Record<string, string>; target?: string; joined?: string }

function line(c: Client, m: SMessage, serverId?: string): Line {
  const s = m.systemMessage as unknown as Record<string, unknown> & { type: string }
  const person = (k: string): Who => {
    const id = (s[k + 'Id'] as string | undefined) ?? (s[k] as { id?: string } | undefined)?.id
    const u = id ? c.users.get(id) : undefined
    const member = id && serverId ? c.serverMembers.getByKey({ server: serverId, user: id }) : undefined
    return { id, name: member?.displayName ?? u?.displayName ?? '有人', colour: member?.roleColour ?? undefined }
  }
  const one = (icon: LucideIcon, tone: Line['tone'], text: string, ...keys: string[]): Line =>
    ({ icon, tone, text, who: Object.fromEntries(keys.map((k) => [k, person(k)])) })
  switch (s.type) {
    case 'text': return { icon: Info, tone: 'faint', text: String(s.content ?? ''), who: {} }
    case 'user_joined': return { ...one(ArrowRight, 'mint', welcomeLine(m.id).replace('{u}', '{user}'), 'user'), joined: person('user').id }
    case 'user_left': return one(ArrowLeft, 'faint', '{user} 离开了服务器', 'user')
    case 'user_kicked': return one(UserMinus, 'rose', '{user} 被请出了服务器', 'user')
    case 'user_banned': return one(Ban, 'rose', '{user} 被封禁了', 'user')
    case 'user_added': return one(UserPlus, 'mint', '{by} 把 {user} 拉进了群', 'user', 'by')
    case 'user_remove': return one(UserMinus, 'rose', '{by} 把 {user} 移出了群', 'user', 'by')
    // 这几种只有群聊会发（服务器频道改名不发系统消息）
    case 'channel_renamed': return { ...one(Pencil, 'faint', '{by} 把群名改成了「{name}」', 'by'), lit: { name: String(s.name ?? '') } }
    case 'channel_description_changed': return one(Pencil, 'faint', '{by} 修改了群简介', 'by')
    case 'channel_icon_changed': return one(Image, 'faint', '{by} 换了群图标', 'by')
    case 'channel_ownership_changed': return one(Crown, 'faint', '{from} 把群主转给了 {to}', 'from', 'to')
    case 'message_pinned': return { ...one(Pin, 'rose', '{by} 置顶了一条消息', 'by'), target: s.messageId as string | undefined }
    case 'message_unpinned': return { ...one(PinOff, 'faint', '{by} 取消置顶了一条消息', 'by'), target: s.messageId as string | undefined }
    case 'call_started': return one(Phone, 'mint', '{by} 发起了通话', 'by')
    default: return { icon: Info, tone: 'faint', text: m.content || s.type, who: {} }
  }
}

// 打过招呼的欢迎消息：按「账号:消息」记，换账号不会继承；确实发出去了才记
const K_WAVED = 'stoat:waved'
const waved = new Set<string>((() => { try { return JSON.parse(localStorage.getItem(K_WAVED) ?? '[]') as string[] } catch { return [] } })())
/** 正在发的招呼：「账号:消息」→ 发件箱里那条的 key（列表滚出去再回来也还在） */
const waving = new Map<string, string>()
function rememberWave(id: string) {
  waved.add(id)
  localStorage.setItem(K_WAVED, JSON.stringify([...waved].slice(-200)))
}

function Name({ who, serverId }: { who: Who; serverId?: string }) {
  const label = <span className="font-semibold text-text hover:underline" style={nameStyle(who.colour)}>{who.name}</span>
  return who.id ? <ProfilePopover userId={who.id} serverId={serverId} className="inline cursor-pointer">{label}</ProfilePopover> : label
}

export function SystemLine({ id }: { id: string }) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const v = useSnapshot(() => {
    const m = c.messages.get(id)
    if (!m) return null
    const l = line(c, m, chat.serverId)
    return { ...l, at: m.createdAt, channelId: m.channelId, me: c.user?.id, canSend: !!m.channel?.havePermission('SendMessage') }
  }, [id, chat.serverId])
  const wk = `${c.user?.id ?? ''}:${id}`
  const out = useOutbox(c, v?.channelId ?? '')
  const [, bump] = useState(0)
  // 发件箱里那条没了：确实发出去了才记成「已打招呼」；被删掉了就把按钮还回来。还在、但失败了：提示去下面重试
  const pendingKey = waving.get(wk)
  const pendingItem = pendingKey ? out.find((x) => x.key === pendingKey && x.status !== 'sent') : undefined
  useEffect(() => {
    if (!pendingKey || pendingItem) return
    waving.delete(wk)
    if (wasSent(pendingKey)) rememberWave(wk)
    bump((n) => n + 1)
  }, [pendingKey, pendingItem, wk])
  if (!v) return null
  const Icon = v.icon
  const didWave = waved.has(wk)
  // 文字里的 {user} 换成可以点的名字；纯文字的系统消息照样按 Markdown 显示
  const parts: ReactNode[] = []
  if (Object.keys(v.who).length) {
    v.text.split(/(\{\w+\})/).forEach((p, i) => {
      const k = /^\{(\w+)\}$/.exec(p)?.[1]
      parts.push(k && v.who[k] ? <Name key={i} who={v.who[k]} serverId={chat.serverId} /> : <span key={i}>{k && v.lit?.[k] !== undefined ? v.lit[k] : p}</span>)
    })
  } else {
    parts.push(<Markdown key="t" text={v.text} className="inline" />)
  }
  const canWave = !!v.joined && v.joined !== v.me && v.canSend
  const wave = () => {
    if (!v.joined || didWave || waving.has(wk)) return
    const text = `<@${v.joined}> 👋`
    waving.set(wk, enqueue(c, { channelId: v.channelId, text, files: 0, draft: { text, files: [], replies: [], marks: [] }, payload: { content: text } }))
    bump((n) => n + 1)
  }
  return (
    <div data-mid={id} className="group flex items-center gap-3 rounded-2xl px-4 py-1.5 text-[13px] text-sub transition-colors hover:bg-paper/45">
      <span className="w-[38px] shrink-0 text-center font-mono text-[10.5px] text-faint @max-[340px]:hidden">{clock(v.at)}</span>
      <span className={cx('grid size-[22px] shrink-0 place-items-center rounded-full',
        v.tone === 'mint' ? 'bg-mint-soft text-mint' : v.tone === 'rose' ? 'bg-rose-soft text-rose-deep' : 'bg-black/[0.05] text-faint')}>
        <Icon size={13} strokeWidth={2.4} />
      </span>
      <span className="min-w-0 flex-1 leading-relaxed">{parts}</span>
      {v.target && <button onClick={() => chat.jumpTo(v.target!)} className="shrink-0 text-[12.5px] font-semibold text-rose-deep hover:underline">看看是哪条</button>}
      {canWave && (didWave
        ? <span className="shrink-0 text-[12px] text-faint">已打招呼</span>
        : pendingItem
        ? <span className={cx('shrink-0 text-[12px]', pendingItem.status === 'failed' ? 'font-semibold text-rose-deep' : 'text-faint')}>{pendingItem.status === 'failed' ? '没发出去，在下面重试' : '发送中…'}</span>
        : <button onClick={wave} className="flex shrink-0 items-center gap-1 rounded-[10px] bg-rose-soft px-2.5 py-1 text-[12.5px] font-semibold text-rose-deep opacity-0 transition-opacity hover:brightness-[0.97] focus-visible:opacity-100 group-hover:opacity-100">
            <Hand size={13} />打个招呼
          </button>)}
    </div>
  )
}
