import { useSyncExternalStore } from 'react'
import { ulid } from 'ulid'
import type { Client } from '../../stoat'
import { errorText } from '../../lib/client'

/*
  发件箱：按回车以后消息先放这里，显示在列表最下面（「发送中…」），输入框马上清空可以接着打字。
  同一个频道按顺序一条条发；发出去了就去掉（真正的消息由服务器推过来）。
  失败的留着，可以重试、放回输入框或者删掉。重试用同一个 Idempotency-Key，
  上次其实发成功了只是没收到回复的话，服务器不会再发一遍。
*/

export type Payload = { content?: string; attachments?: string[]; replies?: { id: string; mention: boolean }[] }

export type Outgoing = {
  key: string
  channelId: string
  payload: Payload
  /** 显示用的文字（输入框里的样子） */
  text: string
  files: number
  status: 'sending' | 'failed'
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
const running = new Set<string>()
const restorers = new Map<string, (draft: unknown) => void>()

function set(key: string, patch: Partial<Outgoing>) {
  items = items.map((x) => (x.key === key ? { ...x, ...patch } : x))
  emit()
}
function drop(key: string) {
  const x = items.find((i) => i.key === key)
  items = items.filter((i) => i.key !== key)
  x?.done?.()
  emit()
}

async function pump(c: Client, channelId: string) {
  if (running.has(channelId)) return
  running.add(channelId)
  try {
    for (;;) {
      const next = items.find((x) => x.channelId === channelId && x.status === 'sending')
      if (!next) break
      const ch = c.channels.get(channelId)
      try {
        if (!ch) throw new Error('频道不见了')
        await ch.sendMessage(next.payload as never, next.key)
        drop(next.key)
      } catch (e) {
        set(next.key, { status: 'failed', error: errorText(e) })
      }
    }
  } finally {
    running.delete(channelId)
  }
}

export function enqueue(c: Client, x: Omit<Outgoing, 'key' | 'status'>) {
  items = [...items, { ...x, key: ulid(), status: 'sending' }]
  emit()
  void pump(c, x.channelId)
}

export function retry(c: Client, key: string) {
  const x = items.find((i) => i.key === key)
  if (!x) return
  set(key, { status: 'sending', error: undefined })
  void pump(c, x.channelId)
}

export const discard = (key: string) => drop(key)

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
function forChannel(channelId: string) {
  const hit = cache.get(channelId)
  if (hit && hit.all === items) return hit.list
  const list = items.filter((x) => x.channelId === channelId)
  // 内容没变就还给同一个数组，免得 React 以为变了
  const same = hit && hit.list.length === list.length && hit.list.every((x, i) => x === list[i])
  const out = same ? hit.list : list.length ? list : EMPTY
  cache.set(channelId, { all: items, list: out })
  return out
}

export function useOutbox(channelId: string) {
  return useSyncExternalStore(sub, () => forChannel(channelId))
}
