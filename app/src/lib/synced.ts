import { createSignal } from 'solid-js'
import type { Client } from '../stoat'

/*
  服务器上同步的设置（/sync/settings），一个 key 一份 JSON，跟网页端共用。
  拿到的数据放在 Solid signal 里，界面用 useSnapshot 读就会跟着变；改了以后稍等一下再存，
  别的设备改了会推 userSettingsUpdate，时间戳比本地新才用。
*/

/** 拉设置失败后隔多久再拉（毫秒），都失败就算拉完了 */
export const FETCH_RETRY = [2000, 5000, 15000]

export function syncedKey<T>(key: string, empty: () => T, clean: (input: unknown) => T) {
  const [get, set] = createSignal<T>(empty())
  // 第一次从服务器拉完了没有（拉失败也算完）。要根据它决定弹不弹窗的地方先看这个
  const [loaded, setLoaded] = createSignal(false)
  let ts = 0
  let client: Client | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  // 本地改了还没发出去时，不接受服务器推来的（可能是旧的）值
  let dirty = false

  async function save(tries = 0) {
    const c = client
    if (!c) return
    dirty = false
    ts = Date.now()
    try {
      await c.api.post('/sync/settings/set' as never, { timestamp: ts, [key]: JSON.stringify(get()) } as never)
    } catch {
      // 没存上：还是同一个账号、期间没再改，就过一会儿再试（最多三次）
      if (client === c && !dirty && tries < 3) { dirty = true; timer = setTimeout(() => void save(tries + 1), 5000) }
    }
  }
  function apply(remoteTs: number, json: string) {
    if (dirty || remoteTs < ts) return
    try { ts = remoteTs; set(() => clean(JSON.parse(json))) } catch { /* 坏数据不管 */ }
  }

  return {
    get,
    loaded,
    /** 改一份新的（fn 拿到的是拷贝，可以直接改），400 毫秒后存到服务器 */
    update(fn: (v: T) => T | void) {
      const copy = structuredClone(get())
      const next = (fn(copy) ?? copy) as T
      set(() => clean(next))
      dirty = true
      clearTimeout(timer)
      timer = setTimeout(() => void save(), 400)
    },
    /** 马上换成 next 并存到服务器，等它存完；没存上就恢复原来的值并抛错（要让用户知道没存上的地方用） */
    async commit(next: T) {
      const c = client
      if (!c) throw new Error('还没连上')
      const prev = get()
      const prevTs = ts
      clearTimeout(timer)
      set(() => clean(next))
      dirty = false
      const mine = ts = Date.now()
      try {
        await c.api.post('/sync/settings/set' as never, { timestamp: mine, [key]: JSON.stringify(get()) } as never)
      } catch (e) {
        // 期间没被别的改动盖掉才恢复
        if (ts === mine && client === c) { set(() => prev); ts = prevTs }
        throw e
      }
    },
    /** 重新拉一次（断线期间别的设备推来的改动收不到，重连后调） */
    refresh() {
      const c = client
      if (!c) return
      void (c.api.post('/sync/settings/fetch' as never, { keys: [key] } as never) as Promise<Record<string, [number, string]>>)
        .then((r) => { if (client === c && r?.[key]) apply(r[key][0], r[key][1]) })
        .catch(() => { /* 下次重连再拉 */ })
    },
    /** 马上存，不等 400 毫秒（比如看完引导紧接着可能退出登录） */
    flush() {
      clearTimeout(timer)
      if (dirty) void save()
    },
    /** 连上以后拉一次，之后听别的设备改动 */
    bind(c: Client) {
      client = c
      clearTimeout(retry)
      // 刚连上时好几处一起拉，服务器偶尔回 429；没拉到就过一会儿再拉，不然这次一直用空的设置
      const pull = (tries: number) => {
        void (c.api.post('/sync/settings/fetch' as never, { keys: [key] } as never) as Promise<Record<string, [number, string]>>)
          // 退出登录以后才回来的结果不要了（不然会写进下一个账号）
          .then((r) => { if (client !== c) return; if (r?.[key]) apply(r[key][0], r[key][1]); setLoaded(true) })
          .catch(() => {
            if (client !== c) return
            if (tries < FETCH_RETRY.length) retry = setTimeout(() => { if (client === c) pull(tries + 1) }, FETCH_RETRY[tries])
            else setLoaded(true)
          })
      }
      pull(0)
      const onUpdate = (_id: string, u: Record<string, [number, string]>) => { if (u[key]) apply(u[key][0], u[key][1]) }
      c.on('userSettingsUpdate', onUpdate)
      return () => { c.off('userSettingsUpdate', onUpdate); if (client === c) { client = null; clearTimeout(retry) } }
    },
    /** 退出登录时清掉，免得下个账号看到 */
    reset() {
      // 还没存的改动先发出去（用的还是这个账号的连接），再清
      clearTimeout(timer); clearTimeout(retry)
      if (dirty) void save()
      dirty = false; client = null; set(() => empty()); ts = 0; setLoaded(false)
    },
  }
}
