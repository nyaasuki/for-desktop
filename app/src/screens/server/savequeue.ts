import { useEffect, useRef, useState } from 'react'
import { errorText } from '../../lib/client'

/*
  权限开关的「先改界面，后台排队提交」。
  - 点开关马上变，本地先记着想要的值（按身份组分开）
  - 停手 400 ms 后才提交，连点几下只发最后的结果；所有提交排成一队，一条发完再发下一条
  - 被限流（429）就按服务器给的时间等一下再发，最多重试 3 次
  - 失败了：这个身份组的开关弹回服务器上的值，显示原因
  - 服务器推来的值和本地想要的一样、又没有在排队的，就不再用本地的值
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

export function useSaveQueue<V>(server: Record<string, V | undefined>, send: (key: string, value: V) => Promise<unknown>, same: (a: V, b: V) => boolean) {
  const [local, setLocal] = useState<Record<string, V>>({})
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const wanted = useRef(new Map<string, V>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const busy = useRef(new Set<string>())
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const sendRef = useRef(send)
  sendRef.current = send
  const alive = useRef(true)
  // 关掉窗口时还没到时间的改动马上发出去，不丢
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      for (const [k, t] of [...timers.current]) { clearTimeout(t); flush(k) }
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // 服务器的值跟上了：不再用本地的
  useEffect(() => {
    setLocal((m) => {
      let changed = false
      const next = { ...m }
      for (const [k, v] of Object.entries(m)) {
        const s = server[k]
        if (s !== undefined && same(s, v) && !wanted.current.has(k) && !busy.current.has(k)) { delete next[k]; changed = true }
      }
      return changed ? next : m
    })
  }, [server]) // eslint-disable-line react-hooks/exhaustive-deps

  const flush = (key: string) => {
    timers.current.delete(key)
    chain.current = chain.current.then(async () => {
      if (!wanted.current.has(key)) return
      const value = wanted.current.get(key)!
      wanted.current.delete(key)
      busy.current.add(key)
      if (alive.current) setSaving(true)
      try {
        for (let attempt = 0; ; attempt++) {
          try { await sendRef.current(key, value); break } catch (e) {
            const wait = retryAfter(e)
            if (wait === null || attempt >= 3) throw e
            await sleep(wait + 100)
          }
        }
      } catch (e) {
        if (!alive.current) return
        setErr(errorText(e))
        // 后面没有新的改动在等：弹回服务器上的值
        if (!wanted.current.has(key)) setLocal((m) => { const next = { ...m }; delete next[key]; return next })
      } finally {
        busy.current.delete(key)
        if (alive.current) setSaving(busy.current.size > 0 || wanted.current.size > 0)
      }
    })
  }

  const change = (key: string, value: V) => {
    setErr('')
    setLocal((m) => ({ ...m, [key]: value }))
    wanted.current.set(key, value)
    setSaving(true)
    clearTimeout(timers.current.get(key))
    timers.current.set(key, setTimeout(() => flush(key), DELAY))
  }

  return { local, change, err, setErr, saving }
}
