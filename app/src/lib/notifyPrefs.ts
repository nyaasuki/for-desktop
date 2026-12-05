import { createSignal } from 'solid-js'
import type { Channel, Client } from '../stoat'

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
  return (!!ch.serverId && serverMuted(ch.serverId)) || channelMutedOnly(ch.id)
}
export function muteUntil(kind: 'server' | 'channel', id: string) { return prefs()[`${kind}_mutes`][id]?.until }

export function serverLevel(id: string): Level { return prefs().server[id] ?? 'mention' }
/** 这个频道自己设的级别（没设是 undefined，跟服务器） */
export function channelOwnLevel(id: string): Level | undefined { return prefs().channel[id] }
export function levelFor(ch: Channel): Level {
  const own = prefs().channel[ch.id]
  if (own) return own
  if (ch.serverId) return serverLevel(ch.serverId)
  return 'all'
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
function update(fn: (p: Prefs) => void) {
  const next = structuredClone(prefs())
  fn(next)
  setPrefs(next)
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, 400)
}
async function save() {
  if (!client) return
  ts = Date.now()
  await client.api.post('/sync/settings/set' as never, { timestamp: ts, [KEY]: JSON.stringify(prefs()) } as never).catch(() => {})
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

function apply(remoteTs: number, json: string) {
  if (remoteTs < ts) return
  try { ts = remoteTs; setPrefs(clean(JSON.parse(json))) } catch { /* 坏数据不管 */ }
}

/** 连上以后拉一次，之后听别的设备改动 */
export function bindNotifyPrefs(c: Client) {
  client = c
  void (c.api.post('/sync/settings/fetch' as never, { keys: [KEY] } as never) as Promise<Record<string, [number, string]>>)
    .then((r) => { if (r?.[KEY]) apply(r[KEY][0], r[KEY][1]) })
    .catch(() => {})
  const onUpdate = (_id: string, u: Record<string, [number, string]>) => { if (u[KEY]) apply(u[KEY][0], u[KEY][1]) }
  c.on('userSettingsUpdate', onUpdate)
  const tick = setInterval(() => setNow(Date.now()), 30_000)
  return () => { c.off('userSettingsUpdate', onUpdate); clearInterval(tick); if (client === c) client = null }
}

/** 退出登录时清掉，免得下个账号看到 */
export function resetNotifyPrefs() { setPrefs(empty()); ts = 0 }

/** 「静音到…」的文字 */
export function untilText(until?: number) {
  if (!until) return '一直静音'
  const d = new Date(until)
  const today = new Date().toDateString() === d.toDateString()
  return `静音到 ${today ? '' : `${d.getMonth() + 1}月${d.getDate()}日 `}${d.toTimeString().slice(0, 5)}`
}
