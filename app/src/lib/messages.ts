import { useCallback, useEffect, useRef, useState } from 'react'
import type { Client } from '../stoat'

/*
  一个频道的消息列表。stoat.js 只缓存消息对象，不管「这个频道显示哪些消息」，
  所以这里自己维护一份按时间排好的 id 列表：
    - 打开频道拉最新 50 条
    - 往上滚调 loadOlder 拉更早的
    - 新消息 / 删除走 WebSocket 事件实时改列表；编辑不用管，消息对象本身是响应式的
    - 断线重连后重新拉一次最新的，补上断线期间漏掉的、去掉被删的；漏了一整页以上就整个换成最新一页
    - 停在底部时列表太长就丢掉最上面的（trim），频道开一整天也不会越来越卡；往上滚会重新拉
*/

const PAGE = 50

export type MessageList = {
  ids: string[]
  /** 第一次加载中 */
  loading: boolean
  /** 已经到频道开头了 */
  atStart: boolean
  loadingOlder: boolean
  error: string | null
  loadOlder: () => Promise<void>
  /** 一直往前加载，直到列表里有这条消息（最多 2000 条），找到了返回 true */
  loadUntil: (id: string) => Promise<boolean>
  reload: () => void
  /** 只留最新的 keep 条（停在底部、列表太长时用） */
  trim: (keep: number) => void
}

export function useMessages(client: Client, channelId: string): MessageList {
  const [ids, setIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [atStart, setAtStart] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const idsRef = useRef(ids)
  idsRef.current = ids
  const busy = useRef(false)

  // 拉最新一页
  useEffect(() => {
    let alive = true
    const ch = client.channels.get(channelId)
    setIds([]); setLoading(true); setAtStart(false); setError(null)
    if (!ch) return
    ch.fetchMessagesWithUsers({ limit: PAGE, sort: 'Latest' })
      .then(({ messages }) => {
        if (!alive) return
        const fresh = messages.map((m) => m.id).reverse()
        setIds(fresh)
        setAtStart(messages.length < PAGE)
      })
      .catch(() => alive && setError('消息加载失败'))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [client, channelId, nonce])

  // 实时事件
  useEffect(() => {
    const onCreate = (m: { id: string; channelId: string }) => {
      if (m.channelId !== channelId) return
      setIds((list) => (list.includes(m.id) ? list : insertSorted(list, m.id)))
    }
    const onDelete = (m: { id: string; channelId?: string; channel?: string }) => {
      setIds((list) => (list.includes(m.id) ? list.filter((x) => x !== m.id) : list))
    }
    const onBulk = (ms: { id: string }[]) => {
      const gone = new Set(ms.map((m) => m.id))
      setIds((list) => (list.some((x) => gone.has(x)) ? list.filter((x) => !gone.has(x)) : list))
    }
    // 重连：补拉最新一页，和现有列表合并。聊天窗口只在连上以后才出现，所以这里收到的 ready 都是重连
    const onReady = () => {
      client.channels.get(channelId)?.fetchMessagesWithUsers({ limit: PAGE, sort: 'Latest' })
        .then(({ messages }) => {
          const fresh = messages.map((m) => m.id).reverse()
          const list = idsRef.current
          if (!fresh.length) return
          // 断线期间来了一整页以上：中间接不上，直接换成最新一页（往上滚会再拉）
          if (fresh.length >= PAGE && list.length && fresh[0] > list[list.length - 1]) { setIds(fresh); setAtStart(false); return }
          // 这一页时间范围里、列表有但服务器没有的，是断线期间被删的
          const got = new Set(fresh)
          let next = list.filter((x) => x < fresh[0] || got.has(x))
          const set = new Set(next)
          for (const id of fresh) if (!set.has(id)) next = insertSorted(next, id)
          if (next.length !== list.length || next.some((x, i) => x !== list[i])) setIds(next)
        })
        .catch(() => {})
    }
    client.on('messageCreate', onCreate as never)
    client.on('messageDelete', onDelete as never)
    client.on('messageDeleteBulk', onBulk as never)
    client.on('ready', onReady)
    return () => {
      client.off('messageCreate', onCreate as never)
      client.off('messageDelete', onDelete as never)
      client.off('messageDeleteBulk', onBulk as never)
      client.off('ready', onReady)
    }
  }, [client, channelId])

  const loadOlder = useCallback(async () => {
    const first = idsRef.current[0]
    if (busy.current || !first) return
    const ch = client.channels.get(channelId)
    if (!ch) return
    busy.current = true
    setLoadingOlder(true)
    try {
      const { messages } = await ch.fetchMessagesWithUsers({ limit: PAGE, before: first, sort: 'Latest' })
      const older = messages.map((m) => m.id).reverse()
      setIds((list) => [...older.filter((x) => !list.includes(x)), ...list])
      if (messages.length < PAGE) setAtStart(true)
    } catch {
      setError('更早的消息加载失败')
    } finally {
      busy.current = false
      setLoadingOlder(false)
    }
  }, [client, channelId])

  const loadUntil = useCallback(async (target: string) => {
    const ch = client.channels.get(channelId)
    if (!ch) return false
    while (busy.current) await new Promise((r) => setTimeout(r, 50))
    busy.current = true
    setLoadingOlder(true)
    try {
      // 先把要的几页都拉下来，最后一次性放进列表，免得每页都重新渲染一遍
      let list = idsRef.current
      let start = false
      for (let i = 0; i < 20 && !list.includes(target); i++) {
        const first = list[0]
        // 比最早的那条还新却不在列表里：消息被删了
        if (!first || target > first) break
        const { messages } = await ch.fetchMessagesWithUsers({ limit: 100, before: first, sort: 'Latest' })
        const older = messages.map((m) => m.id).reverse()
        list = [...older.filter((x) => !list.includes(x)), ...list]
        if (messages.length < 100) { start = true; break }
      }
      if (list !== idsRef.current) {
        const fresh = idsRef.current
        // 等待期间来的新消息也留着
        const merged = [...list, ...fresh.filter((x) => x > list[list.length - 1])]
        idsRef.current = merged
        setIds(merged)
      }
      if (start) setAtStart(true)
      return list.includes(target)
    } catch {
      return false
    } finally {
      busy.current = false
      setLoadingOlder(false)
    }
  }, [client, channelId])

  const trim = useCallback((keep: number) => {
    if (busy.current || idsRef.current.length <= keep) return
    setIds((list) => (list.length > keep ? list.slice(-keep) : list))
    setAtStart(false)
  }, [])

  return { ids, loading, atStart, loadingOlder, error, loadOlder, loadUntil, reload: () => setNonce((n) => n + 1), trim }
}

/** ULID 按字符串比较就是按时间排序 */
function insertSorted(list: string[], id: string) {
  if (!list.length || id > list[list.length - 1]) return [...list, id]
  const i = list.findIndex((x) => x > id)
  return [...list.slice(0, i), id, ...list.slice(i)]
}
