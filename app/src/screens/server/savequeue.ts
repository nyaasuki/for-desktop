import { useEffect, useRef, useSyncExternalStore } from 'react'
import { errorText } from '../../lib/client'

/*
  权限开关的「先改界面，后台排队提交」。
  - 点开关马上变，本地先记着想要的值（按身份组分开）
  - 停手 400 ms 后才提交，连点几下只发最后的结果；所有提交排成一队，一条发完再发下一条
  - 被限流（429）就按服务器给的时间等一下再发，最多重试 3 次
  - 失败了：这个身份组的开关弹回服务器上的值，显示原因
  - 服务器推来的值和本地想要的一样、又没有在排队的，就不再用本地的值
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
}

export function createSaveStore<V>(): SaveStore<V> {
  return { snap: { local: {}, err: '', saving: false }, wanted: new Map(), timers: new Map(), busy: new Set(), chain: Promise.resolve(), send: async () => {}, subs: new Set() }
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
      update(st, { saving: st.busy.size > 0 || st.wanted.size > 0 })
    }
  })
}

export function useSaveQueue<V>(server: Record<string, V | undefined>, send: (key: string, value: V) => Promise<unknown>, same: (a: V, b: V) => boolean, shared?: SaveStore<V>) {
  const own = useRef<SaveStore<V> | null>(null)
  if (!shared && !own.current) own.current = createSaveStore<V>()
  const st = shared ?? own.current!
  st.send = send
  const snap = useSyncExternalStore((f) => { st.subs.add(f); return () => { st.subs.delete(f) } }, () => st.snap)

  // 关掉窗口时还没到时间的改动马上发出去，不丢
  useEffect(() => () => { for (const k of [...st.timers.keys()]) flush(st, k) }, [st])

  // 服务器的值跟上了：不再用本地的
  useEffect(() => {
    const m = st.snap.local
    let changed = false
    const next = { ...m }
    for (const [k, v] of Object.entries(m)) {
      const s = server[k]
      if (s !== undefined && same(s, v) && !st.wanted.has(k) && !st.busy.has(k)) { delete next[k]; changed = true }
    }
    if (changed) update(st, { local: next })
  }, [server, st]) // eslint-disable-line react-hooks/exhaustive-deps

  const change = (key: string, value: V) => {
    st.wanted.set(key, value)
    update(st, (s) => ({ err: '', saving: true, local: { ...s.local, [key]: value } }))
    clearTimeout(st.timers.get(key))
    st.timers.set(key, setTimeout(() => flush(st, key), DELAY))
  }
  const setErr = (err: string) => update(st, { err })

  return { local: snap.local, change, err: snap.err, setErr, saving: snap.saving }
}
