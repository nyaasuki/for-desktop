import { createComputed, createRoot, untrack } from 'solid-js'
import type { Client } from '../stoat'
import type { Presence } from '../ui'
import { syncedKey } from './synced'

/*
  在线状态的持续时间：闲置 / 专注 / 请勿打扰 / 隐身可以设「持续 15 分钟…3 天」，到点自动变回在线。

  到期时间跟着账号存在同步设置里（键 presence-expiry，和 Discord 的 status_expires_at_ms 一样的思路），不动服务端：
  - 客户端开着：到点、连上、睡醒、窗口回到前台时检查；哪台电脑先发现过期就改回在线，再把记录清掉。
  - 全关着：别人本来就看到离线；下次打开时在连上之前先用 REST 查一下改回去，别人看不到旧状态。
  只有状态还是当时设的那个才改回（中途在别处换过状态就只清记录，不动状态）。
*/

type Expiry = { until?: number; presence?: Presence }

const KEY = 'presence-expiry'
const TIMED: Presence[] = ['Idle', 'Focus', 'Busy', 'Invisible']

function clean(x: unknown): Expiry {
  const o = (x ?? {}) as Expiry
  return typeof o.until === 'number' && Number.isFinite(o.until) && o.until > 0 && TIMED.includes(o.presence as Presence)
    ? { until: o.until, presence: o.presence } : {}
}

const store = syncedKey<Expiry>(KEY, () => ({}), clean)

/** 状态 p 什么时候到期（毫秒时间戳），永久就是 undefined。在 useSnapshot 里读会跟着变 */
export const presenceUntil = (p: Presence) => { const e = store.get(); return e.presence === p ? e.until : undefined }

/** 持续时间选项 */
export const DURATIONS: { label: string; ms: number }[] = [
  { label: '持续 15 分钟', ms: 15 * 60_000 },
  { label: '持续 1 小时', ms: 3600_000 },
  { label: '持续 8 小时', ms: 8 * 3600_000 },
  { label: '持续 24 小时', ms: 24 * 3600_000 },
  { label: '持续 3 天', ms: 3 * 24 * 3600_000 },
]

/** 到期时间的说法：今天就只写时分，不是今天带上月日 */
export function untilText(t: number) {
  const d = new Date(t)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
}

/** 改自己的在线状态。ms 不给就是永久（顺便清掉以前的到期时间） */
export async function setPresence(c: Client, p: Presence, ms?: number) {
  await c.user!.edit({ status: { presence: p } } as never)
  store.update(() => (ms && p !== 'Online' ? { until: Date.now() + ms, presence: p } : {}))
  store.flush()
}

let reverting = false
async function check(c: Client) {
  const e = store.get()
  if (!e.until || !e.presence || Date.now() < e.until) return
  // 还没连上（或者断着）时读到的状态不准，等 ready 再来
  if (!c.user || !c.ready() || reverting) return
  reverting = true
  try {
    if ((c.user.status?.presence ?? 'Online') === e.presence) await c.user.edit({ status: { presence: 'Online' } } as never)
    // 别的设备刚好设了新的持续时间（推过来了）就不要清
    if (store.get().until === e.until) { store.update(() => ({})); store.flush() }
  } catch { /* 没改成：下次连上、回到前台时再试 */ } finally {
    reverting = false
  }
}

/** 连上以后调：拉记录、听别的设备改动、到点改回在线。返回取消函数 */
export function bindPresenceExpiry(c: Client) {
  const unbind = store.bind(c)
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = () => void check(c)
  const dispose = createRoot((d) => {
    // 记录变了（自己设的、别的设备推来的、刚拉到的）就重新定时
    createComputed(() => {
      const until = store.get().until
      store.loaded()
      clearTimeout(timer)
      if (until) timer = setTimeout(run, Math.min(Math.max(0, until - Date.now()) + 500, 2 ** 31 - 1))
      untrack(run)
    })
    return d
  })
  const onVisible = () => { if (document.visibilityState === 'visible') run() }
  c.on('ready', run)
  window.addEventListener('focus', run)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    clearTimeout(timer)
    dispose()
    c.off('ready', run)
    window.removeEventListener('focus', run)
    document.removeEventListener('visibilitychange', onVisible)
    unbind()
  }
}

export const resetPresenceExpiry = () => store.reset()

const within = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))])

/**
 * 启动时、连 WebSocket 之前：上次关着的时候过期了就先改回在线，免得一连上别人先看到旧状态。
 * 最多等 4 秒，出错或超时就算了（连上以后 bindPresenceExpiry 会补改）
 */
export async function expireBeforeConnect(c: Client) {
  await within((async () => {
    const r = await c.api.post('/sync/settings/fetch' as never, { keys: [KEY] } as never) as Record<string, [number, string]> | undefined
    if (!r?.[KEY]) return
    const e = clean(JSON.parse(r[KEY][1]))
    if (!e.until || Date.now() < e.until) return
    const me = await c.api.get('/users/@me' as never) as { status?: { presence?: Presence } }
    if ((me.status?.presence ?? 'Online') === e.presence) await c.api.patch('/users/@me' as never, { status: { presence: 'Online' } } as never)
    await c.api.post('/sync/settings/set' as never, { timestamp: Date.now(), [KEY]: JSON.stringify({}) } as never)
  })(), 4000)
}
