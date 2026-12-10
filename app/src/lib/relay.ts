import { isWeb } from './native'
import { DEFAULT_INSTANCE } from './session'

/*
  国内中转线路。
  服务器在海外（东京），有的国内网络连不上或很慢。国内另有一个中转入口（构建配置 relayServer），
  它把所有请求原样转给默认服务器，并在 /relay.json 里给出语音中转（TURN）的地址和账号。

  桌面版启动时（第一次连默认服务器前）判断一次：
    - 直连 2 秒内连上、并且延迟不超过 120 ms → 直连，不去碰中转
    - 连不上 → 中转能通就走中转
    - 连得上但延迟超过 120 ms → 也量一下经中转的延迟，中转更快才走中转（离东京远的海外成员不会被误切）
  延迟 = 连上以后连续 3 次小请求的中位数，不算建连接的握手。
  走中转时这次启动一直走它（接口、消息推送、文件、语音都走），中转入口只当默认服务器的另一条路：
  登录会话、本机记的服务器地址都还是默认服务器，不用重新登录。界面上只有右上角延迟的点变成蓝色，没有设置、没有提示。

  语音另有一道（lib/voice/voice.ts）：接口直连时，进语音后 5 秒内没走 UDP 连上、或者通话中连续 10 秒很差，
  语音也改走中转的 TURN（voiceRelayIce）。

  网页版：页面从哪个域名打开就连哪个。从中转入口打开时 /relay.json 存在，语音就走中转。

  中转入口会把 /api 的配置和加入语音的回应里的服务器域名换成中转域名，
  所以消息推送、文件、语音信令地址不用客户端自己改。
*/

export type Relay = { origin: string; /** 它转发的服务器 */ target: string; iceServers: RTCIceServer[] }

/** 中转入口地址（构建时配置）；网页端没有，它看自己是不是从中转打开的 */
export const RELAY_SERVER: string = isWeb ? '' : __RELAY_SERVER__

/** 直连多久连不上就算连不上（用户定的 2 秒） */
const CONNECT_MS = 2000
/** 延迟超过这个就去比一比中转（用户定的 120 ms） */
const SLOW_MS = 120
/** 中转入口在国内，正常很快；直连不通时给宽一点，免得网络刚好抖一下就当它也不通 */
const RELAY_MS = 6000
/** 直连通、只是慢时读中转最多等多久：离东京远的海外成员每次启动都要走这一步，不能让他们多等 */
const RELAY_SLOW_MS = 2000
/** 量延迟时每一次小请求最多等多久 */
const PING_MS = 1000

let active: Relay | null = null

/** 接口这次启动是不是走中转 */
export const usingRelay = () => active !== null
/** 接口走中转时语音用的 TURN；直连是 null */
export const relayIce = (): RTCIceServer[] | null => active?.iceServers ?? null

/** 走中转时，中转入口和它转发的服务器算同一个服务器的两个域名（认邀请链接、消息链接用） */
export function aliasHosts(): string[] {
  if (!active) return []
  try { return [new URL(active.origin).host, new URL(active.target).host] } catch { return [] }
}

/** 请求实际发往的地址：这个服务器正在走中转就换成中转入口，否则原样 */
export function transportOrigin(instance: string): string {
  return active && !isWeb && instance === DEFAULT_INSTANCE ? active.origin : instance
}

function timeout(ms: number) {
  const abort = new AbortController()
  const t = setTimeout(() => abort.abort(), ms)
  return { signal: abort.signal, done: () => clearTimeout(t) }
}

/** 一次小请求：只要拿到任何回应（哪怕是 429、跨域拿不到内容）就算通 */
async function hit(origin: string, ms: number): Promise<boolean> {
  const t = timeout(ms)
  try {
    await fetch(`${origin}/api/`, { mode: 'no-cors', cache: 'no-store', signal: t.signal })
    return true
  } catch {
    return false
  } finally { t.done() }
}

/** 已经连上的地址再连续请求 3 次，取中位数（毫秒）；一次都没回来是 null */
async function warmRtt(origin: string): Promise<number | null> {
  const rtts: number[] = []
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now()
    if (await hit(origin, PING_MS)) rtts.push(performance.now() - t0)
  }
  if (!rtts.length) return null
  rtts.sort((a, b) => a - b)
  return rtts[Math.floor(rtts.length / 2)]
}

/**
  读中转入口的 /relay.json。forInstance 给了就要求中转是给它的（别的服务器的中转不认）。
  不是中转（比如网页端在默认服务器上打开，回来的是网页本身）就是 null
*/
async function loadRelay(origin: string, ms: number, forInstance?: string): Promise<Relay | null> {
  const t = timeout(ms)
  try {
    const res = await fetch(`${origin}/relay.json`, { cache: 'no-store', redirect: 'error', signal: t.signal })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null
    const j: unknown = await res.json()
    if (!j || typeof j !== 'object') return null
    const { for: target, iceServers } = j as { for?: unknown; iceServers?: unknown }
    if (typeof target !== 'string') return null
    if (forInstance && new URL(target).origin !== forInstance) return null
    if (!Array.isArray(iceServers)) return null
    const ice = iceServers.filter((s): s is RTCIceServer => !!s && typeof s === 'object'
      && (typeof (s as RTCIceServer).urls === 'string' || Array.isArray((s as RTCIceServer).urls)))
    return ice.length ? { origin, target: new URL(target).origin, iceServers: ice } : null
  } catch {
    return null
  } finally { t.done() }
}

let relayInfo: Promise<Relay | null> | null = null
/** 桌面版的中转信息，读一次就记着（读不到下次再试） */
function desktopRelay(instance: string, ms = RELAY_MS): Promise<Relay | null> {
  if (!relayInfo) {
    relayInfo = loadRelay(RELAY_SERVER, ms, instance)
    void relayInfo.then((r) => { if (!r) relayInfo = null })
  }
  return relayInfo
}

/** 语音单独走中转时用的 TURN（接口直连、语音 UDP 不通或者很卡时）；没配中转或读不到是 null */
export async function voiceRelayIce(): Promise<RTCIceServer[] | null> {
  if (active) return active.iceServers
  if (isWeb || !RELAY_SERVER || !DEFAULT_INSTANCE) return null
  return (await desktopRelay(DEFAULT_INSTANCE))?.iceServers ?? null
}

/** 经中转到服务器的延迟（毫秒，量法同上）；不通是 null。语音通话中直连很卡时，用它判断换过去会不会更好 */
export async function relayRtt(): Promise<number | null> {
  if (isWeb || !RELAY_SERVER) return null
  return await hit(RELAY_SERVER, RELAY_MS) ? warmRtt(RELAY_SERVER) : null
}

/** relay：走哪条（null = 直连）；settled：结果能不能记住（两边都不通时不记，下次连之前再判断） */
type Decision = { relay: Relay | null; settled: boolean }

async function decide(instance: string): Promise<Decision> {
  // 网页端：从中转入口打开的页面能读到 /relay.json，接口本来就走它，只有语音要用里面的 TURN
  if (isWeb) return { relay: await loadRelay(location.origin, CONNECT_MS), settled: true }
  if (!RELAY_SERVER || instance !== DEFAULT_INSTANCE) return { relay: null, settled: true }
  const direct = await hit(instance, CONNECT_MS) ? await warmRtt(instance) : null
  if (direct !== null && direct <= SLOW_MS) return { relay: null, settled: true }
  const relay = await desktopRelay(instance, direct === null ? RELAY_MS : RELAY_SLOW_MS)
  if (!relay) {
    // 两边都不通：多半是开机自启网络还没好。这次按直连走但不记住，网络好了以后下一次连之前重新判断
    if (direct === null) { console.warn('[relay] 默认服务器连不上，中转也不通，先按直连走，下次再判断'); return { relay: null, settled: false } }
    return { relay: null, settled: true }
  }
  // 直连不通：中转能读到就走它。直连只是慢：经中转再量一次，更快才走
  if (direct === null) return { relay, settled: true }
  const via = await warmRtt(relay.origin)
  console.info(`[relay] 直连 ${Math.round(direct)} ms，经中转 ${via === null ? '不通' : Math.round(via) + ' ms'}`)
  return { relay: via !== null && via < direct ? relay : null, settled: true }
}

let decided: Promise<boolean> | null = null

/**
  连服务器之前调（每次重试前也调）：这次启动里第一次连默认服务器时判断走哪条路，之后直接用结果。
  两边都不通时结果不记住，下次调用重新判断（开机自启网络还没好的情况），所以连不上时的重试循环每次都要先调它。
  别的服务器不走中转，不用判断。
  返回 false：两边都不通（这次没判断出来，先按直连走）。调用方仍要照常试直连：慢线路的直连会被误判成不通
*/
export function ensureRoute(instance: string): Promise<boolean> {
  if (!instance || (!isWeb && instance !== DEFAULT_INSTANCE)) return Promise.resolve(true)
  if (decided) return decided
  const p: Promise<boolean> = decide(instance).then(({ relay, settled }) => {
    active = relay
    if (relay) console.info('[relay] 走国内中转', relay.origin)
    if (!settled && decided === p) decided = null
    return settled
  })
  decided = p
  return p
}
