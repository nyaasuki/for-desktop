import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Search, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { plain } from '../../lib/markdown'
import { Avatar, cx, soft } from '../../ui'
import { useChat } from './context'
import { dayLabel } from './Message'
import type { Message } from '../../stoat'

/*
  右边的搜消息面板（Ctrl F）：在这个频道里按关键字搜（服务器做全文搜索），
  可以按「最相关 / 最新 / 最早」排序；点结果跳到那条消息。
  服务器不会给中文分词，搜中文或服务器没搜到时，客户端自己往前翻消息找（见 scanLocal）。
*/

type Sort = 'Relevance' | 'Latest' | 'Oldest'
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef]/
type Hit = { id: string; uid: string; name: string; avatar?: string; at: Date; text: string }

/** 把搜索词在文字里标出来（不分大小写） */
function mark(text: string, q: string): ReactNode {
  const words = q.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!words.length) return text
  const re = new RegExp(`(${words.join('|')})`, 'gi')
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i} className="rounded-[4px] bg-rose-soft px-0.5 text-rose-deep">{part}</mark> : part))
}

/** full：手机上占满整页（外面套 PhonePage），不做宽度动画 */
export function SearchPanel({ onClose, full }: { onClose: () => void; full?: boolean }) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('Relevance')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [lost, setLost] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  useEffect(() => { inputRef.current?.focus() }, [])

  /** 本地翻找的进度：翻了多少条、翻到哪条、是不是到频道开头了 */
  const [scan, setScan] = useState<{ count: number; before?: string; done: boolean; full?: boolean } | null>(null)
  /** 上一次真正搜的词和排序：「再往前找」接着它找，不用输入框里改过的词 */
  const submitted = useRef<{ text: string; sort: Sort } | null>(null)
  const toHit = (m: Message): Hit => ({
    id: m.id, uid: m.authorId ?? m.id, name: m.username ?? '未知用户',
    avatar: m.author?.avatar || m.masquerade?.avatar ? m.avatarURL : undefined,
    at: m.createdAt, text: plain(m.content ?? '', c, chat.serverId) || (m.attachments?.length ? '[附件]' : ''),
  })
  const order = (list: Hit[], s: Sort) => [...list].sort((a, b) => (s === 'Oldest' ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id)))

  /*
    服务器的全文索引不会给中文分词，搜中文常常一条都没有。
    所以搜的词里有中文、或者服务器没搜到时，客户端自己往前翻消息找（每次最多 1000 条，可以继续往前翻）。
  */
  const scanLocal = async (text: string, s: Sort, mine: number, from?: { count: number; before?: string }, found: Hit[] = []) => {
    const ch = c.channels.get(chat.channelId)!
    const words = text.toLowerCase().split(/\s+/).filter(Boolean)
    let before = from?.before
    let count = from?.count ?? 0
    let done = false
    const seen = new Set(found.map((h) => h.id))
    const out = [...found]
    for (let page = 0; page < 10 && out.length < 200; page++) {
      const batch = await ch.fetchMessages({ limit: 100, sort: 'Latest', ...(before ? { before } : {}) })
      if (mine !== seq.current) return
      count += batch.length
      for (const m of batch) {
        if (seen.has(m.id) || m.systemMessage) continue
        const h = toHit(m)
        const hay = (h.text + ' ' + (m.content ?? '')).toLowerCase()
        if (words.every((w) => hay.includes(w))) { seen.add(m.id); out.push(h) }
      }
      if (batch.length) before = batch.reduce((a, m) => (m.id < a ? m.id : a), batch[0].id)
      if (batch.length < 100) { done = true; break }
      setScan({ count, before, done: false })
      setHits(order(out, s))
    }
    // 找够 200 条就不再往前找（按钮也不再出现）
    setScan({ count, before, done, full: out.length >= 200 })
    setHits(order(out, s))
  }

  const search = async (query = q, s = sort) => {
    const text = query.trim().slice(0, 64)
    if (!text) { setHits(null); setScan(null); submitted.current = null; return }
    submitted.current = { text, sort: s }
    const mine = ++seq.current
    setBusy(true); setErr(''); setScan(null)
    try {
      let server: Hit[] = []
      try {
        const { messages } = await c.channels.get(chat.channelId)!.searchWithUsers({ query: text, limit: 50, sort: s })
        if (mine !== seq.current) return
        server = messages.map(toHit)
      } catch (e) {
        if (mine !== seq.current) return
        // 服务器搜不了（比如词太短）也照样本地找
        if (!CJK.test(text)) setErr(errorText(e))
      }
      setHits(server)
      if (CJK.test(text) || !server.length) await scanLocal(text, s, mine, undefined, server)
    } finally {
      if (mine === seq.current) setBusy(false)
    }
  }
  const more = async () => {
    const last = submitted.current
    if (!scan || scan.done || scan.full || !hits || !last) return
    const mine = ++seq.current
    setBusy(true)
    try { await scanLocal(last.text, last.sort, mine, scan, hits) } finally { if (mine === seq.current) setBusy(false) }
  }
  const open = async (id: string) => {
    setLost('')
    if (!(await chat.jumpTo(id))) setLost(id)
    // 手机上跳过去以后把这一页关掉，才看得到那条消息
    else if (full) onClose()
  }

  return (
    <motion.aside aria-label="搜索消息" initial={full ? false : { width: 0, opacity: 0 }} animate={{ width: full ? '100%' : 320, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={soft} className={cx('shrink-0 overflow-hidden', full && 'h-full')}>
      <div className={cx('flex h-full flex-col', full ? 'w-full' : 'w-[320px] py-2 pl-1')}>
        <div className={cx('flex min-h-0 flex-1 flex-col', full ? 'bg-surface pt-[env(safe-area-inset-top)]' : 'raised rounded-[26px]')}>
          <form className="flex shrink-0 items-center gap-2 p-3" onSubmit={(e) => { e.preventDefault(); void search() }}>
            <div className="well flex h-10 flex-1 items-center gap-2 rounded-[12px] px-3">
              <Search size={15} className="shrink-0 text-faint" />
              <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}
                placeholder="搜这个频道的消息，回车搜" maxLength={64} aria-label="搜索消息" className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-faint" />
            </div>
            <button type="button" aria-label="关闭搜索" onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-[11px] text-sub hover:bg-black/[0.05]"><X size={18} /></button>
          </form>
          <div className="flex shrink-0 gap-1 px-3 pb-2">
            {([['Relevance', '最相关'], ['Latest', '最新'], ['Oldest', '最早']] as const).map(([v, label]) => (
              <button key={v} onClick={() => { setSort(v); if (q.trim()) void search(q, v) }} aria-pressed={sort === v}
                className={cx('h-7 rounded-[9px] px-2.5 text-[12px] font-semibold', sort === v ? 'bg-rose-soft text-rose-deep' : 'text-faint hover:text-ink')}>{label}</button>
            ))}
            <span className="ml-auto self-center font-mono text-[11px] text-faint">{busy && !scan ? '搜索中…' : hits ? `${hits.length} 条` : ''}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {err && <div className="mx-2 rounded-xl bg-rose-soft px-3 py-2 text-[12.5px] text-rose-deep">{err}</div>}
            {!hits && !busy && <div className="px-4 pt-6 text-center text-[12.5px] leading-relaxed text-faint">按词搜索，几个词用空格分开。<br />搜中文时会在最近的消息里逐条找。</div>}
            {scan && (
              <div className="mx-2 mb-1 flex items-center gap-2 rounded-xl bg-black/[0.03] px-3 py-1.5 text-[11.5px] text-faint">
                <span className="flex-1">{busy ? `正在翻最近的消息… 已看 ${scan.count} 条` : scan.done ? `已经翻完这个频道的 ${scan.count} 条消息` : scan.full ? `找到 200 条了，换个更具体的词试试` : `在最近 ${scan.count} 条消息里找的`}</span>
                {!busy && !scan.done && !scan.full && <button onClick={more} className="font-semibold text-rose-deep hover:underline">再往前找</button>}
              </div>
            )}
            {hits && !hits.length && !err && !busy && <div className="px-4 pt-6 text-center text-[12.5px] text-faint">没有找到</div>}
            <AnimatePresence initial={false}>
              {hits?.map((h) => (
                <motion.button key={h.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} onClick={() => open(h.id)}
                  className="flex w-full gap-2.5 rounded-[14px] px-2.5 py-2 text-left hover:bg-paper/70">
                  <Avatar id={h.uid} name={h.name} src={h.avatar} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5"><span className="truncate text-[12.5px] font-bold">{h.name}</span>
                      <span className="shrink-0 font-mono text-[10.5px] text-faint">{dayLabel(h.at, true)}{h.at.toTimeString().slice(0, 5)}</span></div>
                    <div className="mt-0.5 line-clamp-3 text-[12.5px] leading-relaxed break-words text-sub">{mark(h.text, q)}</div>
                    {lost === h.id && <div className="mt-1 text-[11.5px] text-rose-deep">消息太早了，往上翻翻看</div>}
                  </div>
                </motion.button>
              ))}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </motion.aside>
  )
}
