import { useEffect, useRef, useSyncExternalStore } from 'react'
import { errorText } from '../../lib/client'

/*
  权限开关的「先改界面，后台排队提交」。
  - 点开关马上变，本地先记着想要的值（按身份组分开）
  - 停手 400 ms 后才提交，连点几下只发最后的结果；所有提交排成一队，一条发完再发下一条
  - 被限流（429）就按服务器给的时间等一下再发，最多重试 3 次
  - 失败了：这个身份组的开关弹回服务器上的值，显示原因
  - 服务器推来的值和本地想要的一样、又没有在排队的，就不再用本地的值。请求结束时也对一次：
    网关可能比 HTTP 响应先到。结束时服务器的值还不一样，就等它下一次变：那时服务器说了算
  几个窗口改的是同一批值时（分类权限和频道权限），传同一个 createSaveStore() 进来：
  本地值和队列都共用，一个窗口改了，另一个窗口在它的基础上改，不会拿旧值整个盖掉。
*/

const DELAY = 400

function retryAfter(e: unknown): number | null {
  let v = e
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { return null } }
  if (v && typeof v === 'object' && 'retry_after' in v) return Number((v as { retry_after: unknown }).retry_after) || 1000
  if (v && typeof v === 'object' && (v as { type?: unknown }).type === 'RateLimited') return 1500
  return null
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Snap<V> = { local: Record<string, V>; err: string; saving: boolean }
export type SaveStore<V> = {
  snap: Snap<V>
  wanted: Map<string, V>
  timers: Map<string, ReturnType<typeof setTimeout>>
  busy: Set<string>
  chain: Promise<unknown>
  send: (key: string, value: V) => Promise<unknown>
  subs: Set<() => void>
  /** 最新的服务器值（按项，哪个窗口渲染就更新哪几项）和比较方法，请求结束时对账用 */
  server: Record<string, V | undefined>
  same: (a: V, b: V) => boolean
  /** 请求已经结束、但当时服务器的值还没跟上的项：记下那时服务器的值，服务器再变就丢掉本地的 */
  settled: Map<string, V | undefined>
  /** 等某一项结果的：和要发的值一起取走，发完告诉它们成没成 */
  waiters: Map<string, ((ok: boolean) => void)[]>
}

export function createSaveStore<V>(): SaveStore<V> {
  return { snap: { local: {}, err: '', saving: false }, wanted: new Map(), timers: new Map(), busy: new Set(), chain: Promise.resolve(), send: async () => {}, subs: new Set(), server: {}, same: Object.is, settled: new Map(), waiters: new Map() }
}

function update<V>(st: SaveStore<V>, patch: Partial<Snap<V>> | ((s: Snap<V>) => Partial<Snap<V>>)) {
  const p = typeof patch === 'function' ? patch(st.snap) : patch
  st.snap = { ...st.snap, ...p }
  st.subs.forEach((f) => f())
}

function flush<V>(st: SaveStore<V>, key: string) {
  clearTimeout(st.timers.get(key))
  st.timers.delete(key)
  st.chain = st.chain.then(async () => {
    if (!st.wanted.has(key)) return
    const value = st.wanted.get(key)!
    st.wanted.delete(key)
    const waiters = st.waiters.get(key) ?? []
    st.waiters.delete(key)
    let ok = false
    st.busy.add(key)
    update(st, { saving: true })
    try {
      for (let attempt = 0; ; attempt++) {
        try { await st.send(key, value); break } catch (e) {
          const wait = retryAfter(e)
          if (wait === null || attempt >= 3) throw e
          await sleep(wait + 100)
        }
      }
      ok = true
    } catch (e) {
      // 后面没有新的改动在等：弹回服务器上的值
      update(st, (s) => {
        if (st.wanted.has(key)) return { err: errorText(e) }
        const local = { ...s.local }
        delete local[key]
        return { err: errorText(e), local }
      })
    } finally {
      st.busy.delete(key)
      // 对账：没有新的改动在等时，服务器已经是这个值就不用本地的；还不是就等服务器下一次变
      const local = st.snap.local
      let next = local
      if (!st.wanted.has(key) && key in local) {
        const s = st.server[key]
        if (s !== undefined && st.same(s, local[key])) {
          next = { ...local }
          delete next[key]
        } else {
          st.settled.set(key, s)
        }
      }
      update(st, { saving: st.busy.size > 0 || st.wanted.size > 0, local: next })
      for (const done of waiters) done(ok)
    }
  })
}

export function useSaveQueue<V>(server: Record<string, V | undefined>, send: (key: string, value: V) => Promise<unknown>, same: (a: V, b: V) => boolean, shared?: SaveStore<V>) {
  const own = useRef<SaveStore<V> | null>(null)
  if (!shared && !own.current) own.current = createSaveStore<V>()
  const st = shared ?? own.current!
  st.send = send
  // 几个窗口共用时，每个窗口只带自己那部分的服务器值：按项合并，不整个换掉（不然另一个窗口的项会被当成服务器上没有）
  st.server = { ...st.server, ...server }
  st.same = same
  const snap = useSyncExternalStore((f) => { st.subs.add(f); return () => { st.subs.delete(f) } }, () => st.snap)

  // 关掉窗口时还没到时间的改动马上发出去，不丢
  useEffect(() => () => { for (const k of [...st.timers.keys()]) flush(st, k) }, [st])

  // 服务器的值跟上了：不再用本地的
  useEffect(() => {
    const m = st.snap.local
    let changed = false
    const next = { ...m }
    for (const [k, v] of Object.entries(m)) {
      // 不归这个窗口管的项，由管它的那个窗口对账
      if (st.wanted.has(k) || st.busy.has(k) || !(k in server)) continue
      const s = server[k]
      const was = st.settled.get(k)
      const moved = st.settled.has(k) && (s === undefined || was === undefined ? s !== was : !same(s, was))
      if ((s !== undefined && same(s, v)) || moved) { delete next[k]; st.settled.delete(k); changed = true }
    }
    if (changed) update(st, { local: next })
  }, [server, st]) // eslint-disable-line react-hooks/exhaustive-deps

  /** 改一项。返回的 Promise 在这个值（或者之后并进来的值）提交完时告诉成没成 */
  const change = (key: string, value: V): Promise<boolean> => {
    const result = new Promise<boolean>((done) => st.waiters.set(key, [...(st.waiters.get(key) ?? []), done]))
    st.wanted.set(key, value)
    st.settled.delete(key)
    update(st, (s) => ({ err: '', saving: true, local: { ...s.local, [key]: value } }))
    clearTimeout(st.timers.get(key))
    st.timers.set(key, setTimeout(() => flush(st, key), DELAY))
    return result
  }
  const setErr = (err: string) => update(st, { err })

  return { local: snap.local, change, err: snap.err, setErr, saving: snap.saving }
}
