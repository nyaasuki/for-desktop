import { createComputed, createRoot, untrack } from 'solid-js'
import type { Client } from '../stoat'
import type { Presence } from '../ui'
import { retryAfter, sleep } from './ratelimit'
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

/** 一个请求，被限流（429）就按服务器说的时间等一下再发，最多重试 3 次。
 *  等的时候每秒告诉界面还要等多久（onWait(毫秒)，等完 onWait(0)）；等的时候又点了别的、或者退出登录了（stale）
 *  就不等了也不发了，返回 false */
async function withRetry(f: () => Promise<unknown>, stale: () => boolean, onWait?: (ms: number) => void): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try { await f(); return true } catch (e) {
      const wait = retryAfter(e)
      if (wait === null || attempt >= 3) throw e
      const end = Date.now() + wait + 150
      for (let left = end - Date.now(); left > 0 && !stale(); left = end - Date.now()) {
        onWait?.(left)
        await sleep(Math.min(1000, left))
      }
      onWait?.(0)
      if (stale()) return false
    }
  }
}

// 改状态的请求排成一队，一次只发一个；排队时又点了别的，只发最后一次
let chain: Promise<unknown> = Promise.resolve()
let latest = 0
// 和服务器上的状态对得上的那份到期记录。先存了新记录、状态还没改成的时候记着它（被顶掉的那次也不清），
// 状态改成了就清掉；最后没改成就恢复成它。不用每次现取的本机记录：那可能是前一次被顶掉、没生效的
let base: Expiry | undefined

/** 改自己的在线状态。ms 不给就是永久（顺便清掉以前的到期时间）。
 *  服务器对改资料（PATCH /users/@me）限得很紧：15 秒只能 2 次，玩游戏自动挂「正在玩」也算在里面。所以：
 *  - 状态没变、只换持续时间（闲置 8 小时 → 闲置 24 小时），只改到期时间，不再发改状态的请求
 *  - 被限流就按服务器给的时间等一下自动再发（onWait 告诉界面在等），等的时候又点了别的就只发最后那次
 *  到期时间先存（等服务器确认），存不上就报错、状态也不改，免得看着有倒计时、其实是永久；
 *  状态最后没改成，就把到期时间恢复成原来的。
 *  返回 true = 改好了；false = 被后来点的顶掉了（或者退出登录了），这次什么都不用说 */
export function setPresence(c: Client, p: Presence, ms?: number, onWait?: (ms: number) => void): Promise<boolean> {
  const my = ++latest
  const stale = () => my !== latest
  const job = chain.then(async () => {
    if (stale()) return false
    const timed = !!ms && p !== 'Online'
    try {
      if (timed) {
        if (!base) base = store.get()
        if (!await withRetry(() => store.commit({ until: Date.now() + ms!, presence: p }), stale, onWait)) return false
      }
      // 用 user.presence，不用原始的 status.presence：服务器给自己的用户对象在隐身时不带 presence（只给 online=false），
      // 原始值是空、会被当成在线；user.presence 在 online 为 false 时算隐身，正好补上
      const now = c.user?.presence
      if (now !== p && !await withRetry(() => c.user!.edit({ status: { presence: p } } as never), stale, onWait)) return false
    } catch (e) {
      // 已经退出登录（或者又点了别的）就不碰记录：store 可能已经换成别的账号了，后来那次会自己处理
      if (base && !stale()) { const b = base; base = undefined; await store.commit(b).catch(() => {}) }
      throw e
    }
    base = undefined
    if (!timed) {
      // 不看本机记录：本机的可能是旧的空记录，服务器上还留着别的设备设的到期时间。
      // 等清空存好了再算完，免得和下一次存的新记录同时发出、服务器上谁后到算谁；存不上就交给后台重试
      try { if (!await withRetry(() => store.commit({}), stale, onWait)) return false } catch { store.update(() => ({})); store.flush() }
    }
    return true
  })
  chain = job.catch(() => {})
  return job
}

const readExpiry = async (c: Client): Promise<Expiry> => {
  const r = await c.api.post('/sync/settings/fetch' as never, { keys: [KEY] } as never) as Record<string, [number, string]> | undefined
  try { return r?.[KEY] ? clean(JSON.parse(r[KEY][1])) : {} } catch { return {} }
}

/**
 * 到期了就改回在线。全用服务器上的最新数据，不用本机缓存（睡醒、断线以后本机的可能是旧的，
 * 另一台电脑可能刚改过持续时间或状态）：重新读记录和自己的状态，记录确实过期、状态还是当时设的那个才改；
 * 清记录前再读一次，别的设备刚设了新的就不清。返回服务器上现在的记录
 */
async function expireNow(c: Client): Promise<Expiry> {
  const e = await readExpiry(c)
  if (!e.until || Date.now() < e.until) return e
  const me = await c.api.get('/users/@me' as never) as { status?: { presence?: Presence | null } | null }
  // 服务器给自己的用户对象在隐身时不带 presence（和没设过状态一样是空；改成在线过会明确写 Online），
  // 所以记录是隐身、服务器回来的是空，就算对得上
  const cur = me.status?.presence ?? undefined
  if (cur === e.presence || (e.presence === 'Invisible' && cur === undefined)) await c.api.patch('/users/@me' as never, { status: { presence: 'Online' } } as never)
  const again = await readExpiry(c)
  if (again.until !== e.until) return again
  await c.api.post('/sync/settings/set' as never, { timestamp: Date.now(), [KEY]: JSON.stringify({}) } as never)
  return {}
}

/** 连上以后调：拉记录、听别的设备改动、到点改回在线。返回取消函数 */
export function bindPresenceExpiry(c: Client) {
  const unbind = store.bind(c)
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let reverting = false
  let stopped = false
  // 本机记录只用来决定什么时候去看；改不改由 expireNow 拿服务器数据决定
  const check = async () => {
    const until = store.get().until
    if (!until || Date.now() < until || stopped || reverting || !c.ready()) return
    reverting = true
    clearTimeout(retry)
    try {
      await expireNow(c)
      failures = 0
      // 推送会把本机记录改过来；万一没推到，也重拉一次
      store.refresh()
    } catch {
      // 限流、网络抖：过 30 秒再试几次（回到前台、重连也会再试）
      if (!stopped && failures++ < 5) retry = setTimeout(() => void check(), 30_000)
    } finally {
      reverting = false
    }
  }
  const run = () => void check()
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
  // 断线期间别的设备推来的改动收不到：每次重连都重拉。
  // 这里挂上时第一次 ready 已经过去了（Shell 在 ready 之后才挂载），所以每次收到都是重连
  const onReady = () => store.refresh()
  const onVisible = () => { if (document.visibilityState === 'visible') run() }
  c.on('ready', onReady)
  window.addEventListener('focus', run)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    stopped = true
    clearTimeout(timer); clearTimeout(retry)
    dispose()
    c.off('ready', onReady)
    window.removeEventListener('focus', run)
    document.removeEventListener('visibilitychange', onVisible)
    unbind()
  }
}

/** 退出登录时调：还在等着重发的改状态作废（醒来就是 stale），记录清掉 */
export const resetPresenceExpiry = () => { latest++; base = undefined; store.reset() }

const within = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))])

/**
 * 启动时、连 WebSocket 之前：上次关着的时候过期了就先改回在线，免得一连上别人先看到旧状态。
 * 最多等 4 秒，出错或超时就算了（连上以后 bindPresenceExpiry 会补改）
 */
export async function expireBeforeConnect(c: Client) {
  await within(expireNow(c), 4000)
}
