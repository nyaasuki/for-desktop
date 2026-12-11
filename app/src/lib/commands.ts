import type { Client } from '../stoat'
import { rawRequest, rawResponse } from '../stoat/lib/rawRequest'

/*
  机器人斜杠命令（本站服务端自加，见 stoatchat developers/llm.md 第 7 节）：
  - GET  /channels/{id}/commands  这个频道里我能用的命令，按机器人分组
  - POST /channels/{id}/commands  运行，不往频道发消息，只转给机器人
  - POST /channels/{id}/autocomplete  打标了 autocomplete 的参数时问机器人要候选；机器人 3 秒内回，
    候选从 AutocompleteResult 事件里来（按返回的 id 对上）
  列表按频道缓存一分钟；服务器太旧（没有这个接口）时记住，不再问。
*/

export type OptionType = 'string' | 'integer' | 'boolean' | 'user' | 'channel' | 'role'
export type CommandValue = string | number | boolean
export type CommandChoice = { name: string; value: string | number }
export type CommandOption = { name: string; description: string; type: OptionType; required?: boolean; choices?: CommandChoice[]
  /** 打这个参数时边打边问机器人要候选（7.10） */
  autocomplete?: boolean }
export type BotCommand = { name: string; description: string; options?: CommandOption[]; permissions?: number }
export type ChannelCommand = BotCommand & { bot: string }

const TTL = 60_000
/** 拿失败了（限流、网关报错、断网）：过几秒可以再试，不缓存 */
const RETRY = 5_000
export type CommandList = { list: ChannelCommand[]; ok: boolean }
const cache = new WeakMap<Client, Map<string, { at: number; res: CommandList; p?: Promise<CommandList> }>>()
const unsupported = new WeakSet<Client>()

/** 频道里我能用的命令（拍平，带上是哪个机器人的）。ok=false 表示这次没拿到（不是没有命令） */
export function channelCommands(c: Client, channelId: string, fresh = false): Promise<CommandList> {
  if (unsupported.has(c)) return Promise.resolve({ list: [], ok: true })
  let m = cache.get(c)
  if (!m) cache.set(c, (m = new Map()))
  const hit = m.get(channelId)
  if (hit?.p) return hit.p
  if (hit && !fresh && Date.now() - hit.at < (hit.res.ok ? TTL : RETRY)) return Promise.resolve(hit.res)
  const p = rawResponse(c.api, 'GET', `/channels/${channelId}/commands`)
    .then((r): CommandList => {
      if (r.ok) {
        const groups = JSON.parse(r.text) as { bot: string; commands: BotCommand[] }[]
        return { list: groups.flatMap((g) => g.commands.map((x) => ({ ...x, bot: g.bot }))), ok: true }
      }
      // 只有「404 而且不是服务器的错误回复」才算老服务器没有这个接口；限流（正文是 {retry_after}）、网关 502 都只是这次没拿到
      if (r.status === 404 && !hasType(r.text)) { unsupported.add(c); return { list: [], ok: true } }
      return { list: hit?.res.list ?? [], ok: false }
    })
    .catch((): CommandList => ({ list: hit?.res.list ?? [], ok: false }))
    .then((res) => { m.set(channelId, { at: Date.now(), res }); return res })
  m.set(channelId, { at: hit?.at ?? 0, res: hit?.res ?? { list: [], ok: false }, p })
  return p
}

/** 频道里的机器人有变化（比如机器人刚登记了新命令）时让缓存作废 */
export function forgetCommands(c: Client, channelId?: string) {
  const m = cache.get(c)
  if (!m) return
  if (channelId) m.delete(channelId)
  else m.clear()
}

function hasType(text: string) {
  try { return !!(JSON.parse(text) as { type?: string })?.type } catch { return false }
}

/** 运行命令，返回这次调用的 id（机器人私密回复时带着它） */
export async function runCommand(c: Client, channelId: string, bot: string, command: string, options: { name: string; value: CommandValue }[]): Promise<string> {
  const r = await rawRequest<{ id: string }>(c.api, 'POST', `/channels/${channelId}/commands`, { bot, command, options })
  return r.id
}

/** 运行失败时给人看的话 */
export function commandError(e: unknown): string {
  if (typeof e === 'string') { try { e = JSON.parse(e) } catch { /* 不是 JSON */ } }
  const x = (typeof e === 'object' && e ? e : {}) as { type?: string; error?: string; permission?: string; retry_after?: number }
  switch (x.type) {
    case 'BotOffline': return '机器人现在不在线，过一会儿再试'
    case 'UnknownCommand': return '这个命令已经没有了，可能机器人刚改过命令'
    case 'FailedValidation': return validationText(x.error)
    case 'MissingPermission': return `你没有用这个命令的权限${x.permission ? `（需要「${PERM_ZH[x.permission] ?? x.permission}」）` : ''}`
    case 'IsBot': return '机器人不能用斜杠命令'
  }
  if (x.retry_after !== undefined) return '用得太快了，稍等一下'
  if (e instanceof TypeError) return '网络断了，没运行成功'
  return x.type ? `没运行成功：${x.type}` : '没运行成功，再试一次'
}

/** 服务器的英文校验信息换成中文（认不出的原样给） */
function validationText(s?: string) {
  if (!s) return '参数不对'
  const name = /`([^`]+)`/.exec(s)?.[1]
  if (/is required/.test(s)) return `「${name}」必须填`
  if (/wrong type/.test(s)) return `「${name}」填的类型不对`
  if (/one of its choices/.test(s)) return `「${name}」只能从给出的选项里选`
  if (/too long/.test(s)) return `「${name}」太长了`
  if (/does not point to anything/.test(s)) return `「${name}」找不到，或者你看不到它`
  if (/unknown option/.test(s)) return `没有「${name}」这个参数`
  if (/given twice/.test(s)) return `「${name}」填了两次`
  return '参数不对：' + s
}

const PERM_ZH: Record<string, string> = {
  ManageChannel: '管理频道', ManageServer: '管理服务器', ManagePermissions: '管理权限', ManageRole: '管理身份组',
  KickMembers: '踢出成员', BanMembers: '封禁成员', TimeoutMembers: '禁言成员', AssignRoles: '分配身份组',
  ManageMessages: '管理消息', SendMessage: '发送消息', ViewChannel: '查看频道', MuteMembers: '闭麦成员', MoveMembers: '移动成员',
}

/* ---------- 参数自动补全 ---------- */

const AC_WAIT_MS = 3_500
const AC_CACHE_MS = 30_000
/** 接口返回前就到了的候选 */
const acEarly = new Map<string, { choices: CommandChoice[]; at: number }>()
const acWaiting = new Map<string, (choices: CommandChoice[]) => void>()
const acCache = new Map<string, { choices: CommandChoice[]; at: number }>()
const acWatching = new WeakSet<Client>()

function watchAutocomplete(c: Client) {
  if (acWatching.has(c)) return
  acWatching.add(c)
  c.events.on('event', ((ev: { type: string; id?: unknown; choices?: unknown }) => {
    if (ev.type !== 'AutocompleteResult' || typeof ev.id !== 'string' || !Array.isArray(ev.choices)) return
    const choices = (ev.choices as CommandChoice[]).filter((x) => x && typeof x.name === 'string' && (typeof x.value === 'string' || typeof x.value === 'number')).slice(0, 25)
    const w = acWaiting.get(ev.id)
    if (w) { acWaiting.delete(ev.id); w(choices) }
    else {
      const now = Date.now()
      for (const [k, x] of acEarly) if (now - x.at > 10_000) acEarly.delete(k)
      acEarly.set(ev.id, { choices, at: now })
    }
  }) as never)
}

export class AutocompleteTimeout extends Error {}

/** 问机器人要候选。同一个问题 30 秒内问过就用上次的（退格回去不再问） */
export async function requestAutocomplete(c: Client, channelId: string, bot: string, command: string, focused: string, value: string,
  options: { name: string; value: CommandValue }[], signal?: AbortSignal): Promise<CommandChoice[]> {
  watchAutocomplete(c)
  const key = JSON.stringify([channelId, bot, command, focused, value, options])
  const now = Date.now()
  for (const [k, x] of acCache) if (now - x.at > AC_CACHE_MS) acCache.delete(k)
  const hit = acCache.get(key)
  if (hit) return hit.choices
  const r = await rawRequest<{ id: string }>(c.api, 'POST', `/channels/${channelId}/autocomplete`, { bot, command, focused, value, options })
  const early = acEarly.get(r.id)
  const choices = early ? (acEarly.delete(r.id), early.choices) : await new Promise<CommandChoice[]>((res, rej) => {
    const t = setTimeout(() => { acWaiting.delete(r.id); rej(new AutocompleteTimeout()) }, AC_WAIT_MS)
    acWaiting.set(r.id, (x) => { clearTimeout(t); res(x) })
    signal?.addEventListener('abort', () => { clearTimeout(t); acWaiting.delete(r.id); rej(new DOMException('aborted', 'AbortError')) })
  })
  acCache.set(key, { choices, at: Date.now() })
  return choices
}

/** 补全失败时候选框里的一行小字 */
export function autocompleteError(e: unknown): string {
  if (e instanceof AutocompleteTimeout) return '机器人没有及时给出候选，可以直接打'
  if (typeof e === 'string') { try { e = JSON.parse(e) } catch { /* 不是 JSON */ } }
  const x = (typeof e === 'object' && e ? e : {}) as { type?: string; retry_after?: number }
  if (x.type === 'BotOffline') return '机器人不在线，没有候选'
  if (x.retry_after !== undefined) return '问得太快了，停一下再看候选'
  if (x.type === 'InvalidOperation' || (x.type === undefined && !(e instanceof TypeError))) return '服务器不支持候选，可以直接打'
  return '没拿到候选，可以直接打'
}

export function resetAutocomplete() {
  acEarly.clear(); acCache.clear()
  acWaiting.clear()
}
