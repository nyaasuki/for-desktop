import { createSignal } from 'solid-js'
import type { Channel, Client, Message } from '../stoat'

/*
  频道里没看过的消息有几条（频道列表右边的数字）。
  服务器只给「读到哪条」，不给数量，所以这里自己数：
  - 第一次要显示时，拉「读到的那条」之后的消息，最多 100 条（再多就显示 99+）
  - 之后收到新消息直接 +1；万一漏了事件（频道最后一条比数到的新），过一会儿只补拉漏掉的那段
  - 读到的位置变了（看过、在别的设备上看过）就重新数
  自己发的消息不算。
*/

const CAP = 100
type Tally = { from: string; upTo: string; n: number }
const [tallies, setTallies] = createSignal<Record<string, Tally>>({})
const busy = new Set<string>()
const timers = new Map<string, number>()
// 客户端放在信号里：列表先渲染、后绑定时，绑上之后数字会自己出来
const [bound, setBound] = createSignal<Client | null>(null)
let client: Client | null = null

const after = (a: string, b: string) => a.localeCompare(b) > 0
const readMarker = (c: Client, ch: Channel) => c.channelUnreads.get(ch.id)?.lastMessageId ?? '0'

/** 频道列表里显示的数字；还没数好时是 0 */
export function unreadCount(ch: Channel): number {
  const c = bound()
  if (!c) return 0
  const from = readMarker(c, ch)
  const last = ch.lastMessageId
  if (!last || !after(last, from)) return 0
  const t = tallies()[ch.id]
  if (!t || t.from !== from) { schedule(ch, from, null, 0); return 0 }
  if (after(last, t.upTo) && t.n < CAP) schedule(ch, from, t, 1500)
  return t.n
}

function schedule(ch: Channel, from: string, t: Tally | null, wait: number) {
  if (busy.has(ch.id) || timers.has(ch.id)) return
  timers.set(ch.id, window.setTimeout(() => { timers.delete(ch.id); void count(ch, from, t) }, wait))
}

async function count(ch: Channel, from: string, t: Tally | null) {
  const c = client
  if (!c || busy.has(ch.id)) return
  busy.add(ch.id)
  try {
    const start = t && t.from === from ? t.upTo : from
    const msgs = (await c.api.get(`/channels/${ch.id as ''}/messages`, { after: start, limit: CAP, sort: 'Oldest' })) as { _id: string; author: string }[]
    if (readMarker(c, ch) !== from) return // 数的时候已经看过了，下次重新数
    const mine = c.user?.id
    const lastSeen = msgs.length ? msgs[msgs.length - 1]._id : (ch.lastMessageId ?? start) // 一条都没拉到（被删了）也算数到最后，免得反复拉
    setTallies((all) => {
      // 拉的时候可能已经靠新消息事件 +1 过了，只加比那更新的
      const prev = all[ch.id]?.from === from ? all[ch.id] : null
      const fresh = msgs.filter((m) => m.author !== mine && (!prev || after(m._id, prev.upTo))).length
      const upTo = prev && after(prev.upTo, lastSeen) ? prev.upTo : lastSeen
      return { ...all, [ch.id]: { from, upTo, n: Math.min(CAP, (prev?.n ?? 0) + fresh) } }
    })
  } catch { /* 拉不到就先不显示数字，粗体和竖条照常 */ } finally {
    busy.delete(ch.id)
  }
}

function onMessage(m: Message) {
  const c = client
  if (!c || m.authorId === c.user?.id) return
  setTallies((all) => {
    const t = all[m.channelId]
    if (!t || !after(m.id, t.upTo) || t.n >= CAP) return all
    return { ...all, [m.channelId]: { ...t, upTo: m.id, n: t.n + 1 } }
  })
}

/** 连上客户端时调用一次，返回解绑函数 */
export function bindUnreadCounts(c: Client) {
  client = c
  setTallies({})
  setBound(() => c)
  c.on('messageCreate', onMessage)
  return () => {
    c.off('messageCreate', onMessage)
    if (client === c) { client = null; setBound(null) }
    for (const id of timers.values()) clearTimeout(id)
    timers.clear()
  }
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __unread: unknown }).__unread = {
    set: (m: Record<string, number>) => setTallies((all) => {
      const next = { ...all }
      for (const [id, n] of Object.entries(m)) next[id] = { from: client?.channelUnreads.get(id)?.lastMessageId ?? '0', upTo: '~', n }
      return next
    }),
  }
}
