import { useSyncExternalStore } from 'react'
import { ulid } from 'ulid'
import type { Client } from '../../stoat'
import { errorText } from '../../lib/client'

/*
  发件箱：按回车以后消息先放这里，显示在列表最下面（「发送中…」），输入框马上清空可以接着打字。
  同一个频道按顺序一条条发；发出去了就去掉（真正的消息由服务器推过来）。
  去掉要等真消息画出来：消息列表比这里晚一两次渲染，马上去掉的话中间会有一帧两条都没有，看着闪一下。
  所以送到后先标成 sent、记下真消息的 ID，页面上看到真消息就不画这条（Chat.tsx 的 Outbox），过几秒再真正删掉。
  失败的留着，可以重试、放回输入框或者删掉。

  重复发送：每条带一个 Idempotency-Key（服务器存成消息的 nonce）。服务器一收到请求就把这个 key 记下，
  之后同一个 key 一律回 409，不管上次成没成。所以：
    - 服务器推来的消息带着我们的 nonce → 已经发出去了（哪怕 HTTP 回复还没到或者丢了），直接去掉
    - 失败后先查一下频道里有没有这个 nonce 的消息，有就是其实发成了
    - 没有：服务器明确拒绝过（有错误类型、限流、409）就换个新 key 重试；断网、网关超时这种说不准的，沿用旧 key
  每条记着是哪个登录（Client）发的：只有它自己能看到、重试、接着发；退出登录时整个清空（resetOutbox）。
*/

export type Payload = { content?: string; attachments?: string[]; replies?: { id: string; mention: boolean }[] }

export type Outgoing = {
  key: string
  /** 哪个登录发的 */
  owner: Client
  channelId: string
  payload: Payload
  /** 发给服务器的 Idempotency-Key，也就是发出去以后消息上的 nonce */
  nonce: string
  /** 显示用的文字（输入框里的样子） */
  text: string
  files: number
  /** sent：已经送到，等真消息画出来接替它 */
  status: 'sending' | 'failed' | 'sent'
  /** 送到以后真消息的 ID */
  messageId?: string
  error?: string
  /** 放回输入框要用的东西（输入框自己知道怎么用） */
  draft: unknown
  /** 发出去或删掉以后要做的清理（比如释放图片预览） */
  done?: () => void
}

let items: Outgoing[] = []
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const running = new WeakMap<Client, Set<string>>()
const restorers = new Map<string, (draft: unknown) => void>()
const watching = new WeakSet<Client>()
/** 确实发出去了的（不是被删掉的）：按 key 记最近一些，打招呼按钮用来判断成没成 */
const sent = new Set<string>()
function markSent(key: string) {
  sent.add(key)
  if (sent.size > 200) sent.delete(sent.values().next().value!)
}
export const wasSent = (key: string) => sent.has(key)

function set(key: string, patch: Partial<Outgoing>) {
  items = items.map((x) => (x.key === key ? { ...x, ...patch } : x))
  emit()
}
function drop(key: string) {
  const x = items.find((i) => i.key === key)
  if (!x) return
  items = items.filter((i) => i.key !== key)
  x.done?.()
  emit()
}

/** 送到了：先留着占位置，真消息画出来就换掉它；留几秒是给画得慢的电脑，真消息早就在页面上时它不显示 */
const LINGER = 3000
function deliver(key: string, messageId: string) {
  const x = items.find((i) => i.key === key)
  if (!x || x.status === 'sent') return
  markSent(key)
  x.done?.()
  set(key, { status: 'sent', messageId, done: undefined })
  setTimeout(() => drop(key), LINGER)
}
/** 这条真消息是不是刚接替了发件箱里的占位（是的话直接出现在原位，不再做新消息的淡入） */
export const replacesOutbox = (messageId: string) => items.some((x) => x.messageId === messageId)

/** 服务器推来的消息带着发件箱里某条的 nonce：那条已经发出去了，换成真消息（免得和真消息同时出现，或者回复丢了还显示失败） */
function watch(c: Client) {
  if (watching.has(c)) return
  watching.add(c)
  c.on('messageCreate', (m) => {
    const n = m.nonce
    const x = n ? items.find((i) => i.owner === c && i.nonce === n) : undefined
    if (x) deliver(x.key, m.id)
  })
}

/** 这个 nonce 的消息是不是已经在频道里了（本地缓存里找，找不到再问服务器最新一页） */
async function landed(c: Client, channelId: string, nonce: string) {
  if (c.messages.find((m) => m.channelId === channelId && m.nonce === nonce)) return true
  try {
    const list = await c.api.get(`/channels/${channelId as ''}/messages`, { limit: 20 }) as { nonce?: string }[]
    return list.some((m) => m.nonce === nonce)
  } catch {
    return false
  }
}

/** 服务器明确回了「不行」（这次的 key 已经用掉了，重试要换新的）；断网、网关错误这种说不准的算 false */
function rejected(e: unknown) {
  if (typeof e === 'string') {
    if (/<title>409\b/.test(e)) return true
    try { e = JSON.parse(e) } catch { return false }
  }
  return typeof e === 'object' && !!e && ('type' in e || 'retry_after' in e)
}

async function pump(c: Client, channelId: string) {
  let mine = running.get(c)
  if (!mine) running.set(c, (mine = new Set()))
  if (mine.has(channelId)) return
  mine.add(channelId)
  try {
    for (;;) {
      const next = items.find((x) => x.owner === c && x.channelId === channelId && x.status === 'sending')
      if (!next) break
      const ch = c.channels.get(channelId)
      try {
        if (!ch) throw new Error('频道不见了')
        const m = await ch.sendMessage(next.payload as never, next.nonce)
        deliver(next.key, m.id)
      } catch (e) {
        if (!items.some((i) => i.key === next.key && i.status !== 'sent')) continue
        // 回复丢了、或者上次其实发成了这次撞了 409：消息已经在频道里，就当发成了
        if (ch && await landed(c, channelId, next.nonce)) { markSent(next.key); drop(next.key); continue }
        set(next.key, { status: 'failed', error: errorText(e), ...(rejected(e) ? { nonce: ulid() } : {}) })
      }
    }
  } finally {
    mine.delete(channelId)
  }
}

/**
  不进发件箱、直接发一条（资料卡底部私信框用，失败要在卡片上就地显示）。
  防重复和发件箱一样：失败后先查是不是其实发成了；服务器明确拒绝过的，下次要换新 key（nonce 返回给调用方）。
*/
export async function sendNow(c: Client, channelId: string, payload: Payload, nonce: string): Promise<{ ok: true } | { ok: false; error: string; nonce: string }> {
  const ch = c.channels.get(channelId)
  if (!ch) return { ok: false, error: '频道不见了', nonce }
  try {
    await ch.sendMessage(payload as never, nonce)
    return { ok: true }
  } catch (e) {
    if (await landed(c, channelId, nonce)) return { ok: true }
    return { ok: false, error: errorText(e), nonce: rejected(e) ? ulid() : nonce }
  }
}

/**
  资料卡私信框按人记的两样东西，卡片关了也留着：没发出去的字、这条用的 nonce。
  回车后马上关卡片、重开再按回车时还是同一个 nonce，服务器回 409、查到已到达，就不会重复发。
*/
export const quickDm = { text: new Map<string, string>(), nonce: new Map<string, string>() }
export function quickDmNonce(userId: string) {
  let n = quickDm.nonce.get(userId)
  if (!n) quickDm.nonce.set(userId, (n = ulid()))
  return n
}

export function enqueue(c: Client, x: Omit<Outgoing, 'key' | 'status' | 'nonce' | 'owner'>) {
  watch(c)
  const key = ulid()
  items = [...items, { ...x, owner: c, key, nonce: key, status: 'sending' }]
  emit()
  void pump(c, x.channelId)
  return key
}
export function retry(c: Client, key: string) {
  const x = items.find((i) => i.key === key)
  if (!x || x.owner !== c) return
  set(key, { status: 'sending', error: undefined })
  void pump(c, x.channelId)
}

export const discard = (key: string) => drop(key)

/** 退出登录、换账号：没发出去的全部丢掉（释放预览），不让下一个账号看到或者替它重发 */
export function resetOutbox() {
  const old = items
  items = []
  for (const x of old) x.done?.()
  cache.clear()
  sent.clear()
  quickDm.text.clear()
  quickDm.nonce.clear()
  emit()
}

/** 放回输入框：从发件箱拿掉，交给那个频道的输入框 */
export function restore(key: string) {
  const x = items.find((i) => i.key === key)
  const fn = x && restorers.get(x.channelId)
  if (!x || !fn) return
  items = items.filter((i) => i.key !== key)
  emit()
  fn(x.draft)
}

/** 输入框挂上自己的「放回」处理 */
export function onRestore(channelId: string, fn: (draft: unknown) => void) {
  restorers.set(channelId, fn)
  return () => { if (restorers.get(channelId) === fn) restorers.delete(channelId) }
}

const EMPTY: Outgoing[] = []
const cache = new Map<string, { all: Outgoing[]; list: Outgoing[] }>()
function forChannel(c: Client | null, channelId: string) {
  const hit = cache.get(channelId)
  if (hit && hit.all === items) return hit.list
  const list = items.filter((x) => x.owner === c && x.channelId === channelId)
  // 内容没变就还给同一个数组，免得 React 以为变了
  const same = hit && hit.list.length === list.length && hit.list.every((x, i) => x === list[i])
  const out = same ? hit.list : list.length ? list : EMPTY
  cache.set(channelId, { all: items, list: out })
  return out
}

export function useOutbox(c: Client | null, channelId: string) {
  return useSyncExternalStore(sub, () => forChannel(c, channelId))
}
