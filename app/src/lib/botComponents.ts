import { useSyncExternalStore } from 'react'
import type { Client } from '../stoat'
import { rawRequest } from '../stoat/lib/rawRequest'
import { noteInteraction } from './botModals'

/*
  机器人消息上的按钮和下拉菜单（本站服务端，stoatchat PR 24）。
  - 点了：POST /channels/{频道}/messages/{消息}/interact，服务端只推给机器人，返回交互 id
  - 按钮转圈，直到收到这次交互的回应：私密回复（EphemeralMessage 带同一个 interaction）、
    公开回复（Message.interaction.id 相同）、机器人改了这条消息（MessageUpdate）、机器人说「处理中」（InteractionDeferred）、
    或机器人弹了表单（ModalOpen）
  - 15 秒什么都没收到：按钮下面提示「机器人没有回应」；处理中最多等 15 分钟
  回应可能比接口返回先到：最近 30 秒见过的交互 id 记一下，接口回来时先查。
*/

export type ButtonStyle = 'primary' | 'secondary' | 'success' | 'danger' | 'link'
export type BotButton = { type: 'button'; id?: string; label?: string; emoji?: string; style?: ButtonStyle; url?: string; disabled?: boolean }
export type BotSelectOption = { label: string; value: string; description?: string; emoji?: string; default?: boolean }
export type BotSelect = { type: 'select'; id: string; placeholder?: string; options: BotSelectOption[]; min?: number; max?: number; disabled?: boolean }
export type ComponentRow = { type: 'row'; items: (BotButton | BotSelect)[] }
/** 机器人公开回复回应的是哪次交互：谁用了哪个命令 / 点了哪个按钮 */
export type MessageInteraction = { id: string; user: string; kind?: 'command' | 'component' | 'modal'; name: string }

export type ClickState = { state: 'waiting' | 'deferred' | 'failed'; interaction?: string; error?: string }

const WAIT_MS = 15_000
const DEFER_MS = 15 * 60_000
const FAIL_SHOW_MS = 6_000

let clicks: Record<string, ClickState> = {}
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const watching = new WeakSet<Client>()
/** 最近见过回应 / 处理中的交互 id → 'done' | 'deferred'（接口返回前回应就到了的情况） */
const seen = new Map<string, { what: 'done' | 'deferred'; at: number }>()

const key = (message: string, component: string) => `${message}\u0000${component}`

function set(k: string, v: ClickState | null, ms?: number) {
  const t = timers.get(k); if (t) { clearTimeout(t); timers.delete(k) }
  const next = { ...clicks }
  if (v) next[k] = v; else delete next[k]
  clicks = next
  if (v && ms) timers.set(k, setTimeout(() => {
    timers.delete(k)
    if (v.state === 'failed') set(k, null)
    else set(k, { state: 'failed', error: '机器人没有回应，过一会儿再试' }, FAIL_SHOW_MS)
  }, ms))
  emit()
}

function resolve(interaction: string, what: 'done' | 'deferred') {
  const now = Date.now()
  for (const [id, x] of seen) if (now - x.at > 30_000) seen.delete(id)
  seen.set(interaction, { what, at: now })
  for (const [k, v] of Object.entries(clicks)) {
    if (v.interaction !== interaction) continue
    if (what === 'done') set(k, null)
    else if (v.state === 'waiting') set(k, { ...v, state: 'deferred' }, DEFER_MS)
  }
}

function watch(c: Client) {
  if (watching.has(c)) return
  watching.add(c)
  c.events.on('event', ((ev: { type: string } & Record<string, unknown>) => {
    if (ev.type === 'EphemeralMessage' && typeof ev.interaction === 'string') resolve(ev.interaction, 'done')
    else if (ev.type === 'Message' && (ev.interaction as MessageInteraction | undefined)?.id) resolve((ev.interaction as MessageInteraction).id, 'done')
    else if (ev.type === 'InteractionDeferred' && typeof ev.id === 'string') resolve(ev.id, 'deferred')
    // 机器人用表单回应：按钮不再转圈，表单由 botModals 弹出
    else if (ev.type === 'ModalOpen' && typeof ev.interaction === 'string') resolve(ev.interaction, 'done')
    else if (ev.type === 'MessageUpdate' && typeof ev.id === 'string') {
      // 机器人改了这条消息（人数 +1、按钮变成已结束）：这条上所有转圈的都算回应了
      for (const [k, v] of Object.entries(clicks)) if (k.startsWith(ev.id + '\u0000') && v.state !== 'failed') set(k, null)
    }
  }) as never)
}

/** 登录后调用一次 */
export const watchBotComponents = watch

export function resetBotComponents() {
  timers.forEach((t) => clearTimeout(t)); timers.clear(); seen.clear(); clicks = {}; emit()
  memberQueue.length = 0 // 换账号后旧客户端还没发的成员请求不发了
}

/* 「某某 使用了」补拉成员：一个一个来，隔 4 秒，最多排 20 个（成员接口和这个服务器的其他请求共用 10 秒 5 次的限流） */
const memberQueue: (() => Promise<unknown>)[] = []
let pumping = false
function pumpMembers() {
  if (pumping) return
  const next = memberQueue.shift()
  if (!next) return
  pumping = true
  next().catch(() => {}).finally(() => setTimeout(() => { pumping = false; pumpMembers() }, 4000))
}
/** 排上了回 true；满了回 false */
export function queueMemberFetch(run: () => Promise<unknown>): boolean {
  if (memberQueue.length >= 20) return false
  memberQueue.push(run); pumpMembers()
  return true
}

function errorText(e: unknown): string {
  if (typeof e === 'string') { try { e = JSON.parse(e) } catch { /* 不是 JSON */ } }
  const x = (typeof e === 'object' && e ? e : {}) as { type?: string; retry_after?: number }
  switch (x.type) {
    case 'BotOffline': return '机器人现在不在线，过一会儿再试'
    case 'UnknownInteraction': return '这个按钮已经失效了'
    case 'InvalidOperation': return '这个按钮现在不能点'
    case 'FailedValidation': return '选的不对，再选一次'
    case 'NotFound': case 'MissingPermission': return '你在这里不能用这个'
  }
  if (x.retry_after !== undefined) return '点得太快了，稍等一下'
  if (e instanceof TypeError) return '网络断了，没点成功'
  return '没点成功，再试一次'
}

/** 点按钮 / 选下拉 */
export async function clickComponent(c: Client, channelId: string, messageId: string, component: string, values?: string[]) {
  watch(c)
  const k = key(messageId, component)
  if (clicks[k]?.state === 'waiting' || clicks[k]?.state === 'deferred') return
  set(k, { state: 'waiting' }, WAIT_MS)
  try {
    const r = await rawRequest<{ id: string }>(c.api, 'POST', `/channels/${channelId}/messages/${messageId}/interact`, values ? { component, values } : { component })
    noteInteraction(c, r.id)
    const cur = clicks[k]
    if (!cur || cur.state === 'failed') return // 已经被消息更新收掉了
    const early = seen.get(r.id)
    if (early?.what === 'done') set(k, null)
    else set(k, { ...cur, interaction: r.id, state: early?.what === 'deferred' ? 'deferred' : cur.state }, early?.what === 'deferred' ? DEFER_MS : WAIT_MS)
  } catch (e) {
    set(k, { state: 'failed', error: errorText(e) }, FAIL_SHOW_MS)
  }
}

/** 某条消息上各个组件的状态 */
export function useComponentStates(messageId: string): Record<string, ClickState> {
  const all = useSyncExternalStore(sub, () => clicks)
  const out: Record<string, ClickState> = {}
  for (const [k, v] of Object.entries(all)) if (k.startsWith(messageId + '\u0000')) out[k.slice(messageId.length + 1)] = v
  return out
}
