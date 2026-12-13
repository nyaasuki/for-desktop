import { Fragment, cloneElement, createContext, isValidElement, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Client } from '../stoat'
import { ChatContext } from '../screens/chat/context'
import { Check, Copy } from 'lucide-react'
import { useClient } from './client'
import { useSnapshot } from './solid'
import { openExternal } from './native'
import { inviteCode, messageLink, openInvite, openMessageLink } from './invite'
import { cx } from '../ui'
import { TOK_CLASS, highlight } from './highlight'

/*
  Stoat 消息的 Markdown 渲染。不用 innerHTML，全部生成 React 节点，所以消息内容不会注入脚本。

  支持：代码块 ```、行内代码、粗体、斜体、删除线、剧透 ||…|| 或 !!…!!、引用 >、标题 #、列表、
  链接（自动识别和 [文字](地址)）、提及 <@用户> <%身份组> <#频道>、自定义表情 :ID:、时间戳 <t:秒:格式>。
*/

const ULID = '[0-9A-HJKMNP-TV-Z]{26}'

/* ---------- 块级 ---------- */

/** after：接在最后一段末尾的内容（比如「已编辑」），最后一块不是普通段落就另起一行 */
export function Markdown({ text, className, after }: { text: string; className?: string; after?: ReactNode }) {
  const big = emojiOnly(text)
  const nodes = blocks(text)
  const last = nodes[nodes.length - 1]
  if (after) {
    if (isValidElement<{ children?: ReactNode }>(last) && String(last.key).startsWith('p')) nodes[nodes.length - 1] = cloneElement(last, {}, last.props.children, after)
    else nodes.push(<div key="after">{after}</div>)
  }
  return <div className={cx('md break-words', big && 'md-jumbo', className)}>{nodes}</div>
}

/** 回复预览、通知里用的纯文字：去掉 Markdown 符号，换行变空格；给了 client 就把提及、表情代码换成名字 */
export function plain(text: string, c?: Client | null, serverId?: string) {
  if (c) {
    text = text
      .replace(new RegExp(`<@(${ULID})>`, 'g'), (_, id) => '@' + ((serverId && c.serverMembers.getByKey({ server: serverId, user: id })?.nickname) || c.users.get(id)?.displayName || '未知用户'))
      .replace(new RegExp(`<%(${ULID})>`, 'g'), (_, id) => '@' + (c.servers.toList().find((s) => s.roles?.get(id))?.roles.get(id)?.name ?? '身份组'))
      .replace(new RegExp(`<#(${ULID})>`, 'g'), (_, id) => '#' + (c.channels.get(id)?.name ?? '频道'))
      .replace(new RegExp(`:(${ULID}):`, 'g'), (_, id) => `:${c.emojis.get(id)?.name ?? '表情'}:`)
  }
  return text
    .replace(/```[\s\S]*?```/g, (f) => parseFence(f).code)
    .replace(/(\*\*|__|~~|\|\||!!|`)/g, '')
    .replace(/^>\s?|^#{1,3}\s+/gm, '')
    // [文字](链接) 只留文字；列表开头的 - * 1. 去掉
    .replace(/\[([^\]\n]+)\]\((?:https?:\/\/|mailto:)[^)\s]+\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 标题行：1–3 个 # 加空格，后面要有真正的字（单独一个「# 」不算标题，当普通文字） */
const HEAD = /^(#{1,3})\s+(\S.*)$/

function blocks(text: string): ReactNode[] {
  const out: ReactNode[] = []
  // 先切出代码块，代码块里面什么都不解析
  const parts = text.split(/(```[\s\S]*?```)/g)
  parts.forEach((part, pi) => {
    if (pi % 2) { const f = parseFence(part); out.push(<CodeBlock key={'c' + pi} lang={f.lang} code={f.code} />); return }
    if (!part) return
    // 代码块前后的空行不算内容，不然代码块上下会多出一大块空白
    const trimmed = part.replace(/^\n+|\n+$/g, '')
    if (!trimmed) return
    const lines = trimmed.split('\n')
    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      // 引用：连续的 > 行合成一块
      if (/^>\s?/.test(line)) {
        const q: string[] = []
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''))
        out.push(<blockquote key={`q${pi}-${i}`} className="my-1 border-l-[3px] border-rose/40 pl-3 text-sub">{blocks(q.join('\n'))}</blockquote>)
        continue
      }
      const h = HEAD.exec(line)
      if (h) {
        const size = ['text-[20px]', 'text-[17.5px]', 'text-[15.5px]'][h[1].length - 1]
        out.push(<div key={`h${pi}-${i}`} className={cx('mt-1 font-bold', size)}>{inline(h[2])}</div>)
        i++; continue
      }
      // 列表
      if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
        const items: { n?: string; t: string }[] = []
        while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
          const m = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(lines[i++])!
          items.push({ n: /\d/.test(m[1]) ? m[1] : undefined, t: m[2] })
        }
        out.push(
          <ul key={`l${pi}-${i}`} className="my-0.5">
            {items.map((it, k) => (
              <li key={k} className="flex gap-2"><span className="shrink-0 text-faint">{it.n ?? '•'}</span><span className="min-w-0">{inline(it.t)}</span></li>
            ))}
          </ul>,
        )
        continue
      }
      // 普通段落：一直收到下一个特殊行。第一行无论如何都收进来，保证每轮至少往前走一行（不然像「# 」这种行会死循环）
      const para: string[] = [lines[i++]]
      while (i < lines.length && !/^>\s?/.test(lines[i]) && !HEAD.test(lines[i]) && !/^\s*([-*+]|\d+\.)\s+/.test(lines[i])) para.push(lines[i++])
      out.push(<div key={`p${pi}-${i}`} className="whitespace-pre-wrap">{inline(para.join('\n'))}</div>)
    }
  })
  return out
}

/**
  拆开一个 ```…``` 代码块（含两头的 ```）。和 Discord 一样：
  - 开头 ``` 后面紧跟换行之前的那段，是不带空格的一个词才算语言名（```js、```c++）；
  - 整块只有一行（```测试文本```）时里面全是代码，没有语言名。以前这种会把「测试文本」当成语言名，代码是空的。
*/
export function parseFence(fence: string): { lang: string; code: string } {
  const inner = fence.slice(3, -3)
  const nl = inner.indexOf('\n')
  let lang = ''
  let code = inner
  if (nl >= 0) {
    const first = inner.slice(0, nl).trim()
    if (!first || /^[\w+#.-]+$/.test(first)) { lang = first; code = inner.slice(nl + 1) }
  }
  return { lang, code: code.replace(/^\n+|\n+$/g, '') }
}

/** 复制到剪贴板，成功后 1.2 秒内 copied 为 true（按钮换成对勾） */
function useCopy() {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1200)
    }, () => {})
  }
  return [copied, copy] as const
}

/*
  复制键常驻在右上角（以前只在鼠标悬停时出现，触屏上根本点不到），平时是淡色，悬停代码块时变深。
  复制键单占右边一列，代码的横向滚动区到它左边为止，长行横着滚的时候字不会从键底下穿过去。
  没有语言名时：行高固定 20，单行代码块正好 40 高，28 的键上下各 6 居中；有语言名时：语言名那一行 32 高，键和它同一中线。
*/
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, copy] = useCopy()
  const toks = useMemo(() => (lang ? highlight(code, lang) : null), [lang, code])
  return (
    <div data-code data-lang={lang || undefined} className="lcd group/code my-1.5 flex max-w-[720px] rounded-xl">
      <div className="min-w-0 flex-1">
        {lang && <div className="truncate py-2 pl-3.5 font-mono text-[10.5px] leading-4 tracking-wider text-faint uppercase">{lang}</div>}
        <pre className={cx('overflow-x-auto py-2.5 pr-2 pl-3.5 font-mono text-[12.5px] leading-5 text-text', lang && 'pt-0.5')}><code>{toks ? toks.map((t, i) => (t.k ? <span key={i} className={TOK_CLASS[t.k]}>{t.v}</span> : t.v)) : code}</code></pre>
      </div>
      <button type="button" aria-label={copied ? '已复制' : '复制代码'} title={copied ? '已复制' : '复制代码'} onClick={() => copy(code)}
        className={cx('mr-1.5 grid size-7 shrink-0 place-items-center rounded-lg text-faint transition-colors group-hover/code:text-sub hover:bg-black/[0.06] hover:text-ink', lang ? 'mt-0.5' : 'mt-1.5')}>
        {copied ? <Check size={14} className="text-mint" /> : <Copy size={14} />}
      </button>
    </div>
  )
}

/**
  行内代码：点一下复制里面的字（拖选文字时、在链接文字里时不复制），复制后短暂变绿。
  鼠标点下去先等 250 毫秒：双击是为了选中一个词，这时第二下来了就取消，不复制整段。手指和触控笔点了当场复制（见下）。
*/
function InlineCode({ text }: { text: string }) {
  const [copied, copy] = useCopy()
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pointer = useRef('mouse')
  useEffect(() => () => clearTimeout(wait.current), [])
  return (
    <code role="button" tabIndex={0} title={copied ? '已复制' : '点击复制'}
      onPointerDown={(e) => { pointer.current = e.pointerType }}
      onClick={(e) => {
        clearTimeout(wait.current)
        if (e.detail > 1 || (e.target as Element).closest('a')) return
        // 手指、触控笔当场复制：Safari / iPhone 只许在点击处理里当场写剪贴板，放进定时器会被拒
        if (pointer.current !== 'mouse') { if (!window.getSelection()?.toString()) copy(text); return }
        wait.current = setTimeout(() => { if (!window.getSelection()?.toString()) copy(text) }, 250)
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); copy(text) } }}
      className={cx('cursor-pointer rounded-md px-1.5 py-px font-mono text-[0.88em] transition-colors',
        copied ? 'bg-mint/15 text-mint' : 'bg-black/[0.06] text-rose-deep hover:bg-black/[0.1]')}>{text}</code>
  )
}

/* ---------- 行内 ---------- */

const RULES: [string, RegExp][] = [
  ['code', /`([^`\n]+)`/],
  ['user', new RegExp(`<@(${ULID})>`)],
  ['role', new RegExp(`<%(${ULID})>`)],
  ['channel', new RegExp(`<#(${ULID})>`)],
  ['mass', /(?<![\w@])@(everyone|online)(?![\w])/],
  ['emoji', new RegExp(`:(${ULID}):`)],
  ['time', /<t:(-?\d{1,13})(?::([tTdDfFR]))?>/],
  ['mlink', /\[([^\]\n]+)\]\(<?(https?:\/\/[^\s)>]+)>?\)/],
  ['link', /<?(https?:\/\/[^\s<>]*[^\s<>.,:;"')\]!?])>?/],
  ['bold', /\*\*([\s\S]+?)\*\*|__([\s\S]+?)__/],
  ['strike', /~~([\s\S]+?)~~/],
  ['spoiler', /\|\|([\s\S]+?)\|\||!!([\s\S]+?)!!/],
  ['italic', /\*([^*\n]+?)\*|(?<![\w])_([^_\n]+?)_(?![\w])/],
]

function inline(text: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = []
  let rest = text
  let key = 0
  while (rest) {
    // 找最靠前的一个匹配；同一位置按 RULES 顺序优先
    let best: { kind: string; m: RegExpExecArray } | null = null
    for (const [kind, re] of RULES) {
      const m = re.exec(rest)
      if (m && (!best || m.index < best.m.index)) best = { kind, m }
    }
    if (!best || depth > 6) { out.push(rest); break }
    const { kind, m } = best
    if (m.index > 0) out.push(rest.slice(0, m.index))
    const g = m[1] ?? m[2]
    const k = key++
    switch (kind) {
      case 'code': out.push(<InlineCode key={k} text={g} />); break
      case 'user': out.push(<UserMention key={k} id={g} />); break
      case 'role': out.push(<RoleMention key={k} id={g} />); break
      case 'channel': out.push(<ChannelMention key={k} id={g} />); break
      case 'mass': out.push(<MassMention key={k} kind={g} />); break
      case 'emoji': out.push(<CustomEmoji key={k} id={g} />); break
      case 'time': out.push(<Timestamp key={k} unix={Number(m[1])} fmt={m[2]} raw={m[0]} />); break
      case 'mlink': out.push(<Link key={k} href={m[2]}>{inline(m[1], depth + 1)}</Link>); break
      case 'link': out.push(<Link key={k} href={g}>{g}</Link>); break
      case 'bold': out.push(<strong key={k} className="font-bold">{inline(g, depth + 1)}</strong>); break
      case 'strike': out.push(<s key={k}>{inline(g, depth + 1)}</s>); break
      case 'spoiler': out.push(<Spoiler key={k}>{inline(g, depth + 1)}</Spoiler>); break
      case 'italic': out.push(<em key={k}>{inline(g, depth + 1)}</em>); break
    }
    rest = rest.slice(m.index + m[0].length)
  }
  return out.map((n, i) => (typeof n === 'string' ? <Fragment key={'t' + i}>{n}</Fragment> : n))
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  const { client } = useClient()
  return (
    <a href={href} title={href} onClick={(e) => {
      e.preventDefault()
      const code = inviteCode(href)
      const msg = code ? null : messageLink(client, href)
      if (code) openInvite(code)
      else if (msg) openMessageLink(msg)
      else openExternal(href)
    }}
      className="text-link underline-offset-2 hover:underline">{children}</a>
  )
}

function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <span role="button" tabIndex={0} aria-label={open ? undefined : '剧透，点击显示'} onClick={() => setOpen(true)} onKeyDown={(e) => e.key === 'Enter' && setOpen(true)}
      className={cx('rounded-md px-0.5 transition-colors', open ? 'bg-black/[0.06]' : 'cursor-pointer bg-spoiler text-transparent select-none [&_*]:invisible')}>
      {children}
    </span>
  )
}

// 提及名牌：半透明底，落在悬停、多选选中等任何底色上都自然；被提到的消息整行不再另外高亮
const pill = 'rounded-md bg-rose/15 px-1 font-semibold text-rose-deep'

/* 提到自己的名牌：第一次完整出现在屏幕上时，「@」轻轻跳两下（只播一次，减少动态效果时不播，样式见 index.css .mention-hop） */
/** 名牌所在消息的 id（Message.tsx 提供）。按消息记「跳过了」，切频道回来消息重新渲染也不会再跳；重启客户端后才会再跳 */
export const MentionMessage = createContext<string | null>(null)
const playedAt = new Map<string, number>()
const playedEl = new WeakSet<Element>()
const reduced = () => document.documentElement.hasAttribute('data-reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches
const hopIO = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es) => {
  const now = performance.now()
  for (const e of es) {
    if (!e.isIntersecting) continue
    hopIO!.unobserve(e.target)
    const mid = (e.target as HTMLElement).dataset.hopMid
    if (mid) {
      // 同一条消息里的几个名牌一起出现时都跳；这条消息跳过一秒以上就不再跳
      const t = playedAt.get(mid)
      if (t !== undefined && now - t > 1000) continue
      if (t === undefined) playedAt.set(mid, now)
    } else {
      if (playedEl.has(e.target)) continue
      playedEl.add(e.target)
    }
    // 开着减少动态效果：记成跳过了但不播，之后关掉开关也不会补跳
    if (reduced()) continue
    const el = e.target
    el.setAttribute('data-hop', '')
    // 跳完把标记去掉，名牌回到和没跳过的一模一样
    el.addEventListener('animationend', () => el.removeAttribute('data-hop'), { once: true })
  }
}, { threshold: 1 })

function MePill({ label, className = pill, style, title }: { label: string; className?: string; style?: CSSProperties; title?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const mid = useContext(MentionMessage)
  useEffect(() => {
    const el = ref.current
    if (!el || !hopIO) return
    // 早就跳过的消息不用再观察
    if (mid && playedAt.has(mid) && performance.now() - playedAt.get(mid)! > 1000) return
    hopIO.observe(el)
    return () => hopIO.unobserve(el)
  }, [mid])
  // 「@」单独做成 inline-block 才能动；和名字第一个字绑在一起不换行，免得 @ 落在行尾
  const [first = '', ...rest] = [...label]
  return <span ref={ref} title={title} style={style} data-hop-mid={mid ?? undefined} className={cx(className, 'mention-hop')}><span className="whitespace-nowrap"><span className="mention-at">@</span>{first}</span>{rest.join('')}</span>
}

function UserMention({ id }: { id: string }) {
  const { client } = useClient()
  const serverId = useContext(ChatContext)?.serverId
  const name = useSnapshot(() => (serverId && client?.serverMembers.getByKey({ server: serverId, user: id })?.nickname) || client?.users.get(id)?.displayName, [id, serverId])
  if (id === client?.user?.id) return <MePill label={name ?? '未知用户'} />
  return <span className={pill}>@{name ?? '未知用户'}</span>
}

function RoleMention({ id }: { id: string }) {
  const { client } = useClient()
  const role = useSnapshot(() => {
    for (const s of client?.servers.toList() ?? []) {
      const r = s.roles?.get(id)
      // mine：我有这个身份组，且没在这个服务器的通知设置里屏蔽身份组提及
      if (r) return { name: r.name, colour: r.colour, mine: r.assigned && !client?.options.mentionSuppressed?.(s.id, 'roles') }
    }
    return null
  }, [id])
  const style = role?.colour && !role.colour.includes('gradient') ? { color: role.colour, background: 'color-mix(in srgb, var(--color-ink) 6%, transparent)' } : undefined
  if (role?.mine) return <MePill label={role.name} style={style} />
  return <span className={pill} style={style}>@{role?.name ?? '未知身份组'}</span>
}

/** @所有人 / @在线：也算提到自己，除非这个服务器的通知设置屏蔽了它们 */
function MassMention({ kind }: { kind: string }) {
  const { client } = useClient()
  const serverId = useContext(ChatContext)?.serverId
  const label = kind === 'everyone' ? '所有人' : '在线'
  const off = useSnapshot(() => !!serverId && !!client?.options.mentionSuppressed?.(serverId, 'everyone'), [serverId])
  return off ? <span className={pill} title={'@' + kind}>@{label}</span> : <MePill label={label} title={'@' + kind} />
}

function ChannelMention({ id }: { id: string }) {
  const { client } = useClient()
  const name = useSnapshot(() => client?.channels.get(id)?.name, [id])
  return <span className={pill}>#{name ?? '未知频道'}</span>
}

function CustomEmoji({ id }: { id: string }) {
  const { client } = useClient()
  const info = useSnapshot(() => ({ url: `${client?.configuration?.features.autumn.url}/emojis/${id}`, name: client?.emojis.get(id)?.name }), [id])
  return <img src={info.url} alt={`:${info.name ?? id}:`} title={info.name ? `:${info.name}:` : undefined} draggable={false} className="emoji inline-block size-[1.375em] object-contain align-[-0.3em]" />
}

const timeFmt: Record<string, Intl.DateTimeFormatOptions> = {
  t: { hour: '2-digit', minute: '2-digit' },
  T: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  d: { year: 'numeric', month: '2-digit', day: '2-digit' },
  D: { year: 'numeric', month: 'long', day: 'numeric' },
  f: { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' },
  F: { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit' },
}

function Timestamp({ unix, fmt = 'f', raw }: { unix: number; fmt?: string; raw: string }) {
  const d = new Date(unix * 1000)
  // 超出日期范围（比如 <t:99999999999999999>）：原样显示，不让整条消息渲染失败
  if (Number.isNaN(d.getTime())) return <>{raw}</>
  const text = fmt === 'R' ? relative(d) : d.toLocaleString('zh-CN', timeFmt[fmt] ?? timeFmt.f)
  return <span title={d.toLocaleString('zh-CN', timeFmt.F)} className="rounded-md bg-black/[0.05] px-1">{text}</span>
}

export function relative(d: Date) {
  if (Number.isNaN(d.getTime())) return ''
  const s = Math.round((d.getTime() - Date.now()) / 1000)
  const rtf = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' })
  const abs = Math.abs(s)
  if (abs < 60) return rtf.format(s, 'second')
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour')
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), 'day')
  if (abs < 86400 * 365) return rtf.format(Math.round(s / 86400 / 30), 'month')
  return rtf.format(Math.round(s / 86400 / 365), 'year')
}

/** 只有 1～6 个表情、没有别的字时放大显示 */
function emojiOnly(text: string) {
  const t = text.trim()
  if (!t || t.length > 200) return false
  const stripped = t.replace(new RegExp(`:${ULID}:`, 'g'), '\u{1F600}').replace(/\s+/g, '')
  const seg = [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(stripped)]
  return seg.length <= 6 && seg.every((s) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s.segment))
}
