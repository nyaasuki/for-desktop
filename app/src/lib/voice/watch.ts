import { useEffect, useState } from 'react'

/*
  「观看直播」：资料卡上点了以后，语音画面要把这个人的直播放大。
  画面那边可能还没加载、人也可能还没连上，所以先记着，等能放大的时候再用掉。
*/

let pending: string | null = null
const subs = new Set<(id: string) => void>()

export function requestWatch(userId: string) {
  pending = userId
  subs.forEach((f) => f(userId))
}

/** 语音画面用：visual 是现在能放大的人；想看的人出现在里面就调用 focus，然后清掉 */
export function useWatchRequest(visual: string[], focus: (id: string) => void) {
  const [want, setWant] = useState<string | null>(pending)
  useEffect(() => { const f = (id: string) => setWant(id); subs.add(f); return () => { subs.delete(f) } }, [])
  useEffect(() => {
    if (want && visual.includes(want)) { focus(want); setWant(null); if (pending === want) pending = null }
  }, [want, visual.join()]) // eslint-disable-line react-hooks/exhaustive-deps
}
