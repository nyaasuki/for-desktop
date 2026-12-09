import { createSignal } from 'solid-js'
import type { Channel, Client } from '../stoat'
import { FETCH_RETRY } from './synced'
import { getSettings, subscribeSettings } from './settings'

/*
  静音和通知级别：跟网页端存在同一个地方（服务器上同步的设置 notifications），两边改了互相看得到。
    server / channel：'all' 全部消息 / 'mention' 只有 @ / 'none' 不通知；频道没设就跟服务器，服务器默认只有 @，私信和群默认全部
    server_mutes / channel_mutes：静音，until 是到什么时候（毫秒），没有就是一直静音；服务器静音了，里面的频道都算静音
  数据放在 Solid signal 里，界面用 useSnapshot 读就会跟着变。
*/

export type Level = 'all' | 'mention' | 'none'
type Mute = { until?: number }
export type Prefs = {
  server: Record<string, Level>
  channel: Record<string, Level>
  server_mutes: Record<string, Mute>
  channel_mutes: Record<string, Mute>
}

const LEVELS: Level[] = ['all', 'mention', 'none']
const KEY = 'notifications'
const empty = (): Prefs => ({ server: {}, channel: {}, server_mutes: {}, channel_mutes: {} })

const [prefs, setPrefs] = createSignal<Prefs>(empty())
// 定时静音到点要自己解除，所以「现在」也是个每分钟走一次的 signal
const [now, setNow] = createSignal(Date.now())
let ts = 0
let client: Client | null = null

// 按服务器的几个开关：屏蔽 @所有人 和 @在线、屏蔽身份组提及、隐藏静音的频道。
// 单独存一个同步设置（网页端的 notifications 不认这些字段，放进去会被它改设置时丢掉）
export type ServerFlag = 'everyone' | 'roles' | 'hideMuted'
const FLAGS: ServerFlag[] = ['everyone', 'roles', 'hideMuted']
type Suppress = Record<string, Partial<Record<ServerFlag, boolean>>>
const KEY2 = 'desktop_mentions'
const [suppress, setSuppressSig] = createSignal<Suppress>({})
let ts2 = 0

/** 从服务器拿到的 JSON 整理一下，丢掉不认识的值和已经过期的静音（跟网页端一样，也认旧版的 'muted'） */
export function clean(input: Partial<Record<keyof Prefs, Record<string, unknown>>>): Prefs {
  const out = empty()
  const t = Date.now()
  for (const kind of ['server', 'channel'] as const) {
    for (const [id, v] of Object.entries(input[kind] ?? {})) {
      if (v === 'muted') out[`${kind}_mutes`][id] = {}
      else if (LEVELS.includes(v as Level)) out[kind][id] = v as Level
    }
  }
  for (const kind of ['server_mutes', 'channel_mutes'] as const) {
    for (const [id, v] of Object.entries(input[kind] ?? {})) {
      const until = (v as Mute | null)?.until
      if (v && typeof v === 'object' && (until === undefined || (typeof until === 'number' && until > t))) out[kind][id] = until === undefined ? {} : { until }
    }
  }
  return out
}

const active = (m?: Mute) => !!m && (m.until === undefined || m.until > now())

export function serverMuted(id: string) { return active(prefs().server_mutes[id]) }
export function channelMutedOnly(id: string) { return active(prefs().channel_mutes[id]) }
export function isMuted(ch: Channel): boolean {
  // 帖子：论坛静音了，里面的帖子都算静音
  return (!!ch.serverId && serverMuted(ch.serverId)) || channelMutedOnly(ch.id) || (!!ch.post && channelMutedOnly(ch.post.forum))
}
export function muteUntil(kind: 'server' | 'channel', id: string) { return prefs()[`${kind}_mutes`][id]?.until }

export function serverLevel(id: string): Level { return prefs().server[id] ?? 'mention' }
/** 这个频道自己设的级别（没设是 undefined，跟服务器） */
export function channelOwnLevel(id: string): Level | undefined { return prefs().channel[id] }
/** 频道或服务器明确设过的级别；都没设是 undefined（这时由设置里的总开关决定） */
export function explicitLevel(ch: Channel, firstOfPost = false): Level | undefined {
  const own = prefs().channel[ch.id]
  if (own) return own
  const sv = ch.serverId ? prefs().server[ch.serverId] : undefined
  if (ch.post) {
    // 帖子：自己发的帖子默认关注（全部提醒），和公告一样，设置里三个通知开关全关时不算（用户 12-09 定）；
    // 论坛设了「全部」= 有新帖提醒我，只管每帖第一条，别的回复只提醒 @ 我
    if (ch.post.author === client?.user?.id && !notifyAllOff()) return 'all'
    const f = prefs().channel[ch.post.forum]
    if (f) return firstOfPost ? f : f === 'all' ? 'mention' : f
    return sv
  }
  // 公告频道自己没设过：默认全部消息都提醒，除非整个服务器设了「不通知」，或者设置里三个通知开关全关了
  if (ch.isAnnouncement && sv !== 'none' && !notifyAllOff()) return 'all'
  return sv
}
export function levelFor(ch: Channel): Level {
  const own = prefs().channel[ch.id]
  if (own) return own
  if (ch.post) return explicitLevel(ch) ?? (ch.serverId ? serverLevel(ch.serverId) : 'mention')
  if (ch.serverId) return annDefault(ch.isAnnouncement, serverLevel(ch.serverId))
  return 'all'
}
/** 频道没设级别时跟哪一档：普通频道跟服务器；公告频道是「全部消息」，服务器设了「不通知」或者三个通知开关全关时跟着服务器 */
export function annDefault(announcement: boolean, server: Level): Level {
  return announcement && server !== 'none' && !notifyAllOff() ? 'all' : server
}
/**
  设置里三个通知开关（私信、被提及、全部消息）全关：公告也不弹（用户 12-09 定）。
  只管公告的默认；在频道上自己设过（右键通知设置、标题栏小铃铛）的照旧按自己设的
*/
const allOffNow = () => { const s = getSettings(); return !s.notifyDM && !s.notifyMention && !s.notifyAll }
// 放进 signal：设置里改开关时，标题栏小铃铛、未读 @ 这些用 useSnapshot 读的地方不用重开页面就跟着变
const [allOff, setAllOff] = createSignal(allOffNow())
subscribeSettings(() => setAllOff(allOffNow()))
export function notifyAllOff() { return allOff() }

// 本地改了还没发出去（dirty）时，不让服务器推来的旧值盖掉，包括自己上一次保存的回执
let saveTimer: ReturnType<typeof setTimeout> | undefined
let dirty = false
function update(fn: (p: Prefs) => void) {
  const next = structuredClone(prefs())
  fn(next)
  setPrefs(next)
  dirty = true
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, 400)
}
async function save() {
  if (!client) return
  dirty = false
  ts = Date.now()
  await client.api.post('/sync/settings/set' as never, { timestamp: ts, [KEY]: JSON.stringify(prefs()) } as never).catch(() => {})
}

/** 帖子：关注了没有（关注 = 这个帖子的新回复都提醒我） */
export function isFollowing(ch: Channel) { return !!ch.post && levelFor(ch) === 'all' }
export function setFollowing(ch: Channel, on: boolean) {
  if (!ch.post) return
  const mine = ch.post.author === client?.user?.id
  setLevel('channel', ch.id, on ? 'all' : mine ? 'mention' : undefined)
}
/** 论坛：有新帖提醒我 */
export function forumBell(ch: Channel) { return prefs().channel[ch.id] === 'all' }
export function setForumBell(ch: Channel, on: boolean) {
  const sv = ch.serverId ? prefs().server[ch.serverId] : undefined
  setLevel('channel', ch.id, on ? 'all' : sv === 'all' ? 'mention' : undefined)
}

export function setLevel(kind: 'server' | 'channel', id: string, level: Level | undefined) {
  update((p) => { if (level) p[kind][id] = level; else delete p[kind][id] })
}
/** minutes 是多少分钟后自动解除；不给就一直静音；mute=false 解除 */
export function setMute(kind: 'server' | 'channel', id: string, mute: boolean, minutes?: number) {
  update((p) => {
    if (mute) p[`${kind}_mutes`][id] = minutes ? { until: Date.now() + minutes * 60_000 } : {}
    else delete p[`${kind}_mutes`][id]
  })
}

/** 所有服务器的屏蔽开关（变了要重新判断哪些 @ 算数） */
export const allServerFlags = () => suppress()
export function serverFlag(serverId: string, flag: ServerFlag) { return !!suppress()[serverId]?.[flag] }
/** 这个服务器里 @所有人 和 @在线（everyone）/ 身份组提及（roles）是不是屏蔽了 */
export function mentionSuppressed(serverId: string, kind: 'everyone' | 'roles') { return serverFlag(serverId, kind) }
let saveTimer2: ReturnType<typeof setTimeout> | undefined
let dirty2 = false
export function setServerFlag(serverId: string, kind: ServerFlag, on: boolean) {
  const next = structuredClone(suppress())
  const e = { ...(next[serverId] ?? {}) }
  if (on) e[kind] = true; else delete e[kind]
  if (Object.keys(e).length) next[serverId] = e; else delete next[serverId]
  setSuppressSig(next)
  dirty2 = true
  clearTimeout(saveTimer2)
  saveTimer2 = setTimeout(() => {
    if (!client) return
    dirty2 = false
    ts2 = Date.now()
    void client.api.post('/sync/settings/set' as never, { timestamp: ts2, [KEY2]: JSON.stringify(suppress()) } as never).catch(() => {})
  }, 400)
}
function apply2(remoteTs: number, json: string) {
  if (dirty2 || remoteTs < ts2) return
  try {
    const v = JSON.parse(json) as Suppress
    const out: Suppress = {}
    for (const [id, e] of Object.entries(v ?? {})) {
      if (!e || typeof e !== 'object') continue
      const f = Object.fromEntries(FLAGS.filter((k) => e[k] === true).map((k) => [k, true]))
      if (Object.keys(f).length) out[id] = f
    }
    ts2 = remoteTs; setSuppressSig(out)
  } catch { /* 坏数据不管 */ }
}

function apply(remoteTs: number, json: string) {
  if (dirty || remoteTs < ts) return
  try { ts = remoteTs; setPrefs(clean(JSON.parse(json))) } catch { /* 坏数据不管 */ }
}

let fetchRetry: ReturnType<typeof setTimeout> | undefined

/** 连上以后拉一次，之后听别的设备改动 */
export function bindNotifyPrefs(c: Client) {
  client = c
  clearTimeout(fetchRetry)
  // 没拉到（刚连上时偶尔 429）就过一会儿再拉，不然静音设置这次都不生效，静音的频道也算进未读
  const pull = (tries: number) => {
    void (c.api.post('/sync/settings/fetch' as never, { keys: [KEY, KEY2] } as never) as Promise<Record<string, [number, string]>>)
      .then((r) => { if (client !== c) return; if (r?.[KEY]) apply(r[KEY][0], r[KEY][1]); if (r?.[KEY2]) apply2(r[KEY2][0], r[KEY2][1]) })
      .catch(() => { if (client === c && tries < FETCH_RETRY.length) fetchRetry = setTimeout(() => { if (client === c) pull(tries + 1) }, FETCH_RETRY[tries]) })
  }
  pull(0)
  const onUpdate = (_id: string, u: Record<string, [number, string]>) => { if (u[KEY]) apply(u[KEY][0], u[KEY][1]); if (u[KEY2]) apply2(u[KEY2][0], u[KEY2][1]) }
  c.on('userSettingsUpdate', onUpdate)
  const tick = setInterval(() => setNow(Date.now()), 30_000)
  return () => { c.off('userSettingsUpdate', onUpdate); clearInterval(tick); if (client === c) { client = null; clearTimeout(fetchRetry) } }
}

/** 退出登录时清掉，免得下个账号看到 */
export function resetNotifyPrefs() {
  clearTimeout(saveTimer); clearTimeout(saveTimer2); clearTimeout(fetchRetry); dirty = false; dirty2 = false; client = null
  setPrefs(empty()); ts = 0; setSuppressSig({}); ts2 = 0
}

/** 「静音到…」的文字 */
export function untilText(until?: number) {
  if (!until) return '一直静音'
  const d = new Date(until)
  const today = new Date().toDateString() === d.toDateString()
  return `静音到 ${today ? '' : `${d.getMonth() + 1}月${d.getDate()}日 `}${d.toTimeString().slice(0, 5)}`
}
