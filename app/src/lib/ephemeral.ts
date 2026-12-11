import { useMemo, useSyncExternalStore } from 'react'
import { ulid } from 'ulid'
import type { Client } from '../stoat'

/*
  「仅你可见」的东西：只在本机内存里，不存盘，重启就没了。
  - 运行斜杠命令后先放一条「正在等 机器人…」（pending）
  - 机器人私密回复（EphemeralMessage 事件）到了：替换掉对应的 pending，位置不变
  - 机器人在这个频道发了普通消息：认为它公开回复了，pending 去掉
  - 机器人用表单回应（ModalOpen）：pending 去掉，表单由 botModals 弹出；提交后再放一条等待行
  - 15 秒没回应：pending 变成「没有回应」
  - 机器人说「处理中」（InteractionDeferred）：pending 变成 deferred，最多再等 15 分钟
  - 机器人改了私密回复（EphemeralMessageUpdate）：按消息 id 换内容
  - 「忽略」：去掉
  每条记着是哪个登录收到的，换账号以后不显示。
*/

export type EphemeralEmbed = { title?: string; description?: string; url?: string; icon_url?: string; colour?: string }
export type EphemeralMsg = { _id: string; author: string; content?: string; embeds?: (EphemeralEmbed & { type?: string })[]; user?: { _id: string; username: string; display_name?: string; avatar?: { _id: string; tag?: string } } }

export type Ephemeral = {
  /** 本机的键：pending 是运行时本机生成的 ULID，私密消息用消息 id */
  id: string
  /** 在消息流里排在哪：拿到服务器给的调用 id 后用它（不受本机时钟快慢影响），之前先用本机的 */
  sort: string
  owner: Client
  channelId: string
  bot: string
  kind: 'pending' | 'deferred' | 'message' | 'timeout'
  /** 回应的是哪个命令（主动发来的提醒没有）；点按钮的是按钮上的字 */
  command?: string
  /** command 是斜杠命令、按钮 / 下拉，还是提交的表单（command 是表单标题） */
  ikind?: 'command' | 'component' | 'modal'
  interaction?: string
  message?: EphemeralMsg
}

const WAIT_MS = 15_000
const DEFER_MS = 15 * 60_000
/** 接口返回前就收到的「处理中」 */
const deferredEarly = new Set<string>()
/** 公开回复比运行接口的返回先到时记下它回应的交互 id（30 秒） */
const answeredEarly = new Set<string>()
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
      const ikind = ev.kind === 'component' ? 'component' as const : ev.kind === 'modal' ? 'modal' as const : 'command' as const
      const waiting = interaction ? items.find((x) => x.owner === c && x.interaction === interaction && x.kind !== 'message') : undefined
      if (waiting) {
        clear(waiting.id)
        items = items.map((x) => (x === waiting ? { ...x, kind: 'message', message } : x))
      } else {
        items = [...items, { id: message._id, sort: message._id, owner: c, channelId: message.channel, bot: message.author, kind: 'message', command, ikind, interaction, message }]
      }
      emit()
    } else if (ev.type === 'EphemeralMessageUpdate') {
      // 机器人改了私密回复（「处理中…」换成结果）
      const id = ev.id as string
      let hit = false
      items = items.map((x) => {
        if (x.owner !== c || x.message?._id !== id) return x
        hit = true
        return { ...x, message: { ...x.message, content: ev.content as string | undefined, embeds: ev.embeds as EphemeralMsg['embeds'] } }
      })
      if (hit) emit()
    } else if (ev.type === 'InteractionDeferred') {
      const id = ev.id as string
      const waiting = items.find((x) => x.owner === c && x.interaction === id && (x.kind === 'pending' || x.kind === 'timeout'))
      if (waiting) deferItem(waiting.id)
      else { deferredEarly.add(id); setTimeout(() => deferredEarly.delete(id), 30_000) }
    } else if (ev.type === 'ModalOpen' && typeof ev.interaction === 'string') {
      // 机器人用表单回应了：不再等（表单由 botModals 弹出）
      const iid = ev.interaction
      const before = items.length
      items = items.filter((x) => !(x.owner === c && x.interaction === iid && (x.kind === 'pending' || x.kind === 'deferred' || x.kind === 'timeout')))
      if (items.length !== before) emit()
      else { answeredEarly.add(iid); setTimeout(() => answeredEarly.delete(iid), 30_000) }
    } else if (ev.type === 'Message') {
      // 机器人公开回复了：不再等。新服务端的回复带 interaction，只收这一次的等待行（机器人给别人的回复不算）；
      // 旧服务端不带，就照老办法：这个机器人在这个频道发了消息就收掉
      const before = items.length
      const iid = (ev.interaction as { id?: string } | undefined)?.id
      if (iid) {
        items = items.filter((x) => !(x.owner === c && x.interaction === iid && (x.kind === 'pending' || x.kind === 'deferred' || x.kind === 'timeout')))
        if (items.length === before && ev.author !== c.user?.id) { answeredEarly.add(iid); setTimeout(() => answeredEarly.delete(iid), 30_000) }
      } else items = items.filter((x) => !(x.owner === c && (x.kind === 'pending' || x.kind === 'deferred') && x.channelId === ev.channel && x.bot === ev.author))
      if (items.length !== before) emit()
    }
  }) as never)
}

function clear(id: string) {
  const t = timers.get(id)
  if (t) { clearTimeout(t); timers.delete(id) }
}

/** 运行命令前放一条等待中的；返回它的 id，拿到调用 id 后用 attach 关联 */
export function addPending(c: Client, channelId: string, bot: string, command: string, ikind?: Ephemeral['ikind']): string {
  watch(c)
  const id = ulid()
  items = [...items, { id, sort: id, owner: c, channelId, bot, kind: 'pending', command, ikind }]
  timers.set(id, setTimeout(() => {
    timers.delete(id)
    items = items.map((x) => (x.id === id && x.kind === 'pending' ? { ...x, kind: 'timeout' } : x))
    emit()
  }, WAIT_MS))
  emit()
  return id
}

export function attachInteraction(id: string, interaction: string) {
  // 机器人的回复比运行接口的返回先到：回复已经在了，等待行直接去掉
  if (items.some((x) => x.interaction === interaction && x.kind === 'message') || answeredEarly.delete(interaction)) { dismiss(id); return }
  items = items.map((x) => (x.id === id ? { ...x, interaction, sort: interaction } : x))
  emit()
  if (deferredEarly.delete(interaction)) deferItem(id)
}

/** 机器人说在处理：等待行改成「正在处理」，最多再等 15 分钟 */
function deferItem(id: string) {
  clear(id)
  items = items.map((x) => (x.id === id ? { ...x, kind: 'deferred' } : x))
  timers.set(id, setTimeout(() => {
    timers.delete(id)
    items = items.map((x) => (x.id === id && x.kind === 'deferred' ? { ...x, kind: 'timeout' } : x))
    emit()
  }, DEFER_MS))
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
  deferredEarly.clear()
  answeredEarly.clear()
  items = []
  emit()
}

export function useEphemeral(c: Client, channelId: string): Ephemeral[] {
  const all = useSyncExternalStore(sub, () => items)
  return useMemo(() => all.filter((x) => x.owner === c && x.channelId === channelId).sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0)), [all, c, channelId])
}
