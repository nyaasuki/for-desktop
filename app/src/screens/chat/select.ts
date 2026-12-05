import { useSyncExternalStore } from 'react'

/*
  批量选消息（管理员批量删除用）。同一时间只看得到一个聊天窗口，所以放在模块里，
  不放进 ChatContext：点一条消息只让那一条和底部的操作条重画，不会整个列表都重画。
*/

type State = { channelId: string | null; ids: Set<string>; anchor: string | null }
let st: State = { channelId: null, ids: new Set(), anchor: null }
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
/** 列表现在的顺序，Shift 点选范围用 */
let order: string[] = []
export const setSelectOrder = (ids: string[]) => { order = ids }

export function startSelect(channelId: string, first?: string) {
  st = { channelId, ids: new Set(first ? [first] : []), anchor: first ?? null }
  emit()
}
export function stopSelect() { if (st.channelId) { st = { channelId: null, ids: new Set(), anchor: null }; emit() } }

/** 点一下选 / 取消；按住 Shift 选从上次点的那条到这条 */
export function toggleSelect(id: string, range = false) {
  const ids = new Set(st.ids)
  if (range && st.anchor && order.includes(st.anchor) && order.includes(id)) {
    const [a, b] = [order.indexOf(st.anchor), order.indexOf(id)].sort((x, y) => x - y)
    order.slice(a, b + 1).forEach((x) => ids.add(x))
  } else if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  st = { ...st, ids, anchor: id }
  emit()
}

export const selectedIds = () => [...st.ids]

/** 这个频道是不是在选消息 */
export function useSelecting(channelId: string) {
  return useSyncExternalStore(sub, () => st.channelId === channelId)
}
export function useSelectedCount() {
  return useSyncExternalStore(sub, () => st.ids.size)
}
export function useIsSelected(id: string) {
  return useSyncExternalStore(sub, () => st.channelId !== null && st.ids.has(id))
}
