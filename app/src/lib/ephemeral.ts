import { useMemo, useSyncExternalStore } from 'react'
import { ulid } from 'ulid'
import type { Client } from '../stoat'

/*
  「仅你可见」的东西：只在本机内存里，不存盘，重启就没了。
  - 运行斜杠命令后先放一条「正在等 机器人…」（pending）
  - 机器人私密回复（EphemeralMessage 事件）到了：替换掉对应的 pending，位置不变
  - 机器人在这个频道发了普通消息：认为它公开回复了，pending 去掉
  - 15 秒没回应：pending 变成「没有回应」
  - 「忽略」：去掉
  每条记着是哪个登录收到的，换账号以后不显示。
*/

export type EphemeralEmbed = { title?: string; description?: string; url?: string; icon_url?: string; colour?: string }
export type EphemeralMsg = { _id: string; author: string; content?: string; embeds?: (EphemeralEmbed & { type?: string })[]; user?: { _id: string; username: string; display_name?: string; avatar?: { _id: string; tag?: string } } }

export type Ephemeral = {
  /** 排序用：pending 是运行时本机生成的 ULID，私密消息用消息 id */
  id: string
  owner: Client
  channelId: string
  bot: string
  kind: 'pending' | 'message' | 'timeout'
  /** 回应的是哪个命令（主动发来的提醒没有） */
  command?: string
  interaction?: string
  message?: EphemeralMsg
}

const WAIT_MS = 15_000
let items: Ephemeral[] = []
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const watching = new WeakSet<Client>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()

function watch(c: Client) {
  if (watching.has(c)) return
  watching.add(c)
  c.events.on('event', ((ev: { type: string } & Record<string, unknown>) => {
    if (ev.type === 'EphemeralMessage') {
      const message = ev.message as EphemeralMsg & { channel: string }
      const interaction = ev.interaction as string | undefined
      const command = ev.command as string | undefined
      const waiting = interaction ? items.find((x) => x.owner === c && x.interaction === interaction && x.kind !== 'message') : undefined
      if (waiting) {
        clear(waiting.id)
        items = items.map((x) => (x === waiting ? { ...x, kind: 'message', message } : x))
      } else {
        items = [...items, { id: message._id, owner: c, channelId: message.channel, bot: message.author, kind: 'message', command, interaction, message }]
      }
      emit()
    } else if (ev.type === 'Message') {
      // 机器人公开回复了：不再等
      const before = items.length
      items = items.filter((x) => !(x.owner === c && x.kind === 'pending' && x.channelId === ev.channel && x.bot === ev.author))
      if (items.length !== before) emit()
    }
  }) as never)
}

function clear(id: string) {
  const t = timers.get(id)
  if (t) { clearTimeout(t); timers.delete(id) }
}

/** 运行命令前放一条等待中的；返回它的 id，拿到调用 id 后用 attach 关联 */
export function addPending(c: Client, channelId: string, bot: string, command: string): string {
  watch(c)
  const id = ulid()
  items = [...items, { id, owner: c, channelId, bot, kind: 'pending', command }]
  timers.set(id, setTimeout(() => {
    timers.delete(id)
    items = items.map((x) => (x.id === id && x.kind === 'pending' ? { ...x, kind: 'timeout' } : x))
    emit()
  }, WAIT_MS))
  emit()
  return id
}

export function attachInteraction(id: string, interaction: string) {
  items = items.map((x) => (x.id === id ? { ...x, interaction } : x))
  emit()
}

export function dismiss(id: string) {
  clear(id)
  items = items.filter((x) => x.id !== id)
  emit()
}

/** 先开始监听（登录后调用一次），免得没运行过命令时机器人主动发来的私密提醒收不到 */
export const watchEphemeral = watch

/** 退出登录时清掉 */
export function resetEphemeral() {
  timers.forEach((t) => clearTimeout(t))
  timers.clear()
  items = []
  emit()
}

export function useEphemeral(c: Client, channelId: string): Ephemeral[] {
  const all = useSyncExternalStore(sub, () => items)
  return useMemo(() => all.filter((x) => x.owner === c && x.channelId === channelId), [all, c, channelId])
}
