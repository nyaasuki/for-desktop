import type { ToastAction, ToastItem } from '../screens/toast/ToastCard'
import type { ToastState } from '../screens/toast/ToastWindow'
import { useSyncExternalStore } from 'react'
import { getSettings } from './settings'
import { isWeb } from './native'

/*
  自绘通知（主窗口这一侧）：管着现在显示哪几张卡片，推给通知窗口（toast.rs 建的 toast 窗口）。
  - 同一个频道的新消息合并到一张卡片上（「还有 N 条」），计时重新开始；最多 3 张，多了挤掉最早的。
  - 卡片上「打开」「已读」「×」、到时间自己收起，都从通知窗口经 Rust 转回来（toast-action），交给 onAction。
  桌面版：全屏游戏、演示模式下不弹（返回 false，调用方就只响提示音）。
  网页端：没有通知窗口，卡片画在页面里（Shell 的 ToastLayer 订阅 useToasts），点了什么走 toastAction。
*/

const MAX = 3

let items: ToastItem[] = []
let handler: ((id: string, a: ToastAction) => void) | null = null
let bound: Promise<void> | null = null
let rev = 0
const subs = new Set<() => void>()
const changed = () => subs.forEach((f) => f())

async function invoke<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

function state(): ToastState {
  const s = getSettings()
  const h = document.documentElement
  return { items, dark: h.classList.contains('dark'), accent: h.dataset.accent ?? s.accent, reduceMotion: s.reduceMotion }
}

async function push() {
  if (isWeb) { changed(); return }
  const { emitTo } = await import('@tauri-apps/api/event')
  await emitTo('toast', 'toast-state', state())
}

function bind() {
  return (bound ??= import('@tauri-apps/api/event').then(async ({ listen }) => {
    await listen('toast-ready', () => { void push().catch(() => {}) })
    await listen<{ id: string; action: ToastAction }>('toast-action', (e) => {
      const { id, action } = e.payload
      if (!items.some((t) => t.id === id)) return
      items = items.filter((t) => t.id !== id)
      void push().catch(() => {})
      handler?.(id, action)
    })
  }))
}

/** 卡片上点了什么（打开 / 已读 / 关掉或到时间）交给谁处理 */
export function onToastAction(f: (id: string, a: ToastAction) => void) {
  handler = f
}

/** 网页端页面里那几张卡片 */
export function useToasts() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => items)
}

/** 网页端：页面里的卡片点了什么（桌面版是通知窗口经 Rust 转回来的 toast-action） */
export function toastAction(id: string, action: ToastAction) {
  if (!items.some((t) => t.id === id)) return
  items = items.filter((t) => t.id !== id)
  changed()
  handler?.(id, action)
}

/** 弹一张（或者更新同一个频道那张）。不适合弹（全屏游戏等）返回 false */
export async function showToast(t: Omit<ToastItem, 'rev' | 'more' | 'at'>): Promise<boolean> {
  if (isWeb) {
    // 页面在后台（切到别的标签页）看不到，交给浏览器的系统通知
    if (document.visibilityState !== 'visible') return false
    const old = items.find((x) => x.id === t.id)
    items = [...items.filter((x) => x.id !== t.id), { ...t, rev: ++rev, at: Date.now(), more: old ? old.more + 1 : 0 }].slice(-MAX)
    changed()
    return true
  }
  if (!(await invoke<boolean>('toast_can_show').catch(() => true))) return false
  await bind()
  const old = items.find((x) => x.id === t.id)
  const item: ToastItem = { ...t, rev: ++rev, at: Date.now(), more: old ? old.more + 1 : 0 }
  items = [...items.filter((x) => x.id !== t.id), item].slice(-MAX)
  await invoke('toast_open')
  await push().catch(() => {})
  return true
}

/** 频道在主窗口里看过了 / 标成已读了：那张卡片收起来 */
export function dismissToast(id: string) {
  if (!items.some((t) => t.id === id)) return
  items = items.filter((t) => t.id !== id)
  void push().catch(() => {})
}
