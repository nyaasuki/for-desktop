import { useSyncExternalStore } from 'react'
import type { Client } from '../stoat'
import { rawRequest } from '../stoat/lib/rawRequest'

/*
  机器人弹窗表单（本站服务端，见 stoatchat developers/llm.md 7.9）。
  - 机器人对一次命令 / 点击回「打开表单」：服务端只推给触发的人（ModalOpen，带 interaction）
  - 同一个账号可能开着好几台设备：只在发起这次命令 / 点击的这台弹出（本机记下自己发起的交互 id）
  - 事件可能比运行接口的返回先到：30 秒内先存着，接口回来、记下 id 时再弹
  - 提交：POST /channels/{频道}/modals/{表单}，返回新的交互 id，之后照命令那样等机器人回应
  - 同时来了好几个就排队，一个一个弹
*/

export type ModalSelectOption = { label: string; value: string; description?: string; emoji?: string; default?: boolean }
export type ModalTextField = { type: 'text'; id: string; label: string; description?: string; style?: 'short' | 'paragraph'; placeholder?: string; value?: string; min_length?: number; max_length?: number; required?: boolean }
export type ModalSelectField = { type: 'select'; id: string; label: string; description?: string; placeholder?: string; options: ModalSelectOption[]; min?: number; max?: number }
export type ModalField = ModalTextField | ModalSelectField
export type BotModal = { id: string; interaction: string; channel: string; bot: string; title: string; fields: ModalField[]; owner: Client }
export type ModalAnswer = { id: string; value?: string; values?: string[] }

const KEEP_MS = 30_000
/** 本机发起的交互 id → 时间 */
const mine = new Map<string, number>()
/** 交互 id 还没记下就先到的表单 */
const early = new Map<string, { m: BotModal; at: number }>()
let queue: BotModal[] = []
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const watching = new WeakSet<Client>()

function prune() {
  const now = Date.now()
  for (const [id, at] of mine) if (now - at > KEEP_MS * 4) mine.delete(id)
  for (const [id, x] of early) if (now - x.at > KEEP_MS) early.delete(id)
}

function show(m: BotModal) {
  if (queue.some((x) => x.id === m.id)) return
  queue = [...queue, m]
  emit()
}

function watch(c: Client) {
  if (watching.has(c)) return
  watching.add(c)
  c.events.on('event', ((ev: { type: string } & Record<string, unknown>) => {
    if (ev.type !== 'ModalOpen' || typeof ev.id !== 'string' || typeof ev.interaction !== 'string' || !Array.isArray(ev.fields)) return
    const m: BotModal = { id: ev.id, interaction: ev.interaction, channel: String(ev.channel), bot: String(ev.bot), title: String(ev.title ?? ''), fields: ev.fields as ModalField[], owner: c }
    prune()
    if (mine.has(m.interaction)) show(m)
    else early.set(m.interaction, { m, at: Date.now() })
  }) as never)
}

/** 登录后调用一次 */
export const watchBotModals = watch

/** 本机发起了一次命令 / 点击（拿到交互 id 时调用）：之后它打开的表单在这台弹出 */
export function noteInteraction(c: Client, interaction: string) {
  watch(c)
  prune()
  mine.set(interaction, Date.now())
  const e = early.get(interaction)
  if (e && e.m.owner === c) { early.delete(interaction); show(e.m) }
}

export function closeModal(id: string) {
  queue = queue.filter((x) => x.id !== id)
  emit()
}

export function resetBotModals() {
  mine.clear(); early.clear(); queue = []; emit()
}

/** 现在要弹的表单（排在最前面的），只认当前登录 */
export function useBotModal(c: Client | null | undefined): BotModal | null {
  const all = useSyncExternalStore(sub, () => queue)
  return all.find((x) => x.owner === c) ?? null
}

/** 提交，返回新的交互 id */
export async function submitModal(m: BotModal, fields: ModalAnswer[]): Promise<string> {
  const r = await rawRequest<{ id: string }>(m.owner.api, 'POST', `/channels/${m.channel}/modals/${m.id}`, { fields })
  return r.id
}

/* ---------- 和服务端一样的检查（stoatchat check_modal_answers），提交前在本机先拦一遍 ---------- */

const MAX_TEXT = 4000
const count = (s: string) => [...s].length
export const textRange = (f: ModalTextField) => [f.min_length ?? 0, f.max_length ?? MAX_TEXT] as const
export const selectRange = (f: ModalSelectField) => [f.min ?? 1, f.max ?? 1] as const
export const isRequired = (f: ModalField) => (f.type === 'text' ? f.required !== false : selectRange(f)[0] > 0)

/** 这一项现在有什么问题（给人看的话），没问题回 null；blank=true 表示还没填（不算错，只是提交键灰着） */
export function fieldProblem(f: ModalField, a: ModalAnswer | undefined): { text: string; blank?: boolean } | null {
  if (f.type === 'text') {
    const v = a?.value ?? ''
    const [min, max] = textRange(f)
    const empty = !v.trim()
    if (empty) return f.required !== false ? { text: '必填', blank: true } : null
    const n = count(v)
    if (n < min) return { text: `至少 ${min} 个字，还差 ${min - n} 个` }
    if (n > max) return { text: `最多 ${max} 个字，多了 ${n - max} 个` }
    return null
  }
  const vs = a?.values ?? []
  const [min, max] = selectRange(f)
  if (vs.length < min) return vs.length === 0 ? { text: '必选', blank: true } : { text: `至少选 ${min} 个` }
  if (vs.length > max) return { text: `最多选 ${max} 个` }
  return null
}

/** 表单的初始答案：预填的文字、默认选中的项 */
export function initialAnswers(m: BotModal): Record<string, ModalAnswer> {
  const out: Record<string, ModalAnswer> = {}
  for (const f of m.fields) {
    if (f.type === 'text') out[f.id] = { id: f.id, value: f.value ?? '' }
    else out[f.id] = { id: f.id, values: f.options.filter((o) => o.default).map((o) => o.value).slice(0, selectRange(f)[1]) }
  }
  return out
}

/** 提交失败时给人看的话 */
export function modalError(e: unknown): string {
  if (typeof e === 'string') { try { e = JSON.parse(e) } catch { /* 不是 JSON */ } }
  const x = (typeof e === 'object' && e ? e : {}) as { type?: string; error?: string; retry_after?: number }
  switch (x.type) {
    case 'BotOffline': return '机器人现在不在线，内容还在，过一会儿再提交'
    case 'UnknownInteraction': return '这个表单已经过期或提交过了，关掉后重新打开'
    case 'FailedValidation': return x.error ? `有一项不符合要求：${x.error}` : '有一项不符合要求'
    case 'MissingPermission': return '你现在不能提交（可能被禁言了）'
    case 'NotFound': return '你已经看不到这个频道了'
  }
  if (x.retry_after !== undefined) return '提交得太快了，稍等一下'
  if (e instanceof TypeError) return '网络断了，没提交成功，内容还在'
  return '没提交成功，再试一次'
}
