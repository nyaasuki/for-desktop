import { createSignal } from 'solid-js'
import type { Client } from '../stoat'

/*
  服务器上同步的设置（/sync/settings），一个 key 一份 JSON，跟网页端共用。
  拿到的数据放在 Solid signal 里，界面用 useSnapshot 读就会跟着变；改了以后稍等一下再存，
  别的设备改了会推 userSettingsUpdate，时间戳比本地新才用。
*/

export function syncedKey<T>(key: string, empty: () => T, clean: (input: unknown) => T) {
  const [get, set] = createSignal<T>(empty())
  let ts = 0
  let client: Client | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  async function save() {
    if (!client) return
    ts = Date.now()
    await client.api.post('/sync/settings/set' as never, { timestamp: ts, [key]: JSON.stringify(get()) } as never).catch(() => {})
  }
  function apply(remoteTs: number, json: string) {
    if (remoteTs < ts) return
    try { ts = remoteTs; set(() => clean(JSON.parse(json))) } catch { /* 坏数据不管 */ }
  }

  return {
    get,
    /** 改一份新的（fn 拿到的是拷贝，可以直接改），400 毫秒后存到服务器 */
    update(fn: (v: T) => T | void) {
      const copy = structuredClone(get())
      const next = (fn(copy) ?? copy) as T
      set(() => clean(next))
      clearTimeout(timer)
      timer = setTimeout(save, 400)
    },
    /** 连上以后拉一次，之后听别的设备改动 */
    bind(c: Client) {
      client = c
      void (c.api.post('/sync/settings/fetch' as never, { keys: [key] } as never) as Promise<Record<string, [number, string]>>)
        .then((r) => { if (r?.[key]) apply(r[key][0], r[key][1]) })
        .catch(() => {})
      const onUpdate = (_id: string, u: Record<string, [number, string]>) => { if (u[key]) apply(u[key][0], u[key][1]) }
      c.on('userSettingsUpdate', onUpdate)
      return () => { c.off('userSettingsUpdate', onUpdate); if (client === c) client = null }
    },
    /** 退出登录时清掉，免得下个账号看到 */
    reset() { clearTimeout(timer); set(() => empty()); ts = 0 },
  }
}
