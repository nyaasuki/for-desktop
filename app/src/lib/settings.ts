import { useSyncExternalStore } from 'react'
import { isTauri } from './native'

/* 本机设置（不同步到服务器）：界面缩放、紧凑模式、通知开关 */

export type Settings = {
  scale: number
  compact: boolean
  notifyDM: boolean
  notifyMention: boolean
  notifyAll: boolean
  notifySound: boolean
}

const DEFAULTS: Settings = { scale: 100, compact: false, notifyDM: true, notifyMention: true, notifyAll: false, notifySound: true }
const KEY = 'stoat:settings'

let state: Settings = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return DEFAULTS }
})()
const subs = new Set<() => void>()

export function getSettings() { return state }

export function setSettings(patch: Partial<Settings>) {
  state = { ...state, ...patch }
  localStorage.setItem(KEY, JSON.stringify(state))
  apply()
  subs.forEach((f) => f())
}

export function useSettings(): Settings {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)
}

export const SCALES = [80, 90, 100, 110, 125, 150]

/** 把缩放和紧凑模式应用到界面上。桌面版用 WebView 自己的缩放（文字更清楚），浏览器里用 CSS zoom */
export function apply() {
  document.documentElement.toggleAttribute('data-compact', state.compact)
  const f = state.scale / 100
  if (isTauri) {
    import('@tauri-apps/api/webview').then(({ getCurrentWebview }) => getCurrentWebview().setZoom(f)).catch(() => { document.documentElement.style.zoom = String(f) })
  } else {
    document.documentElement.style.zoom = f === 1 ? '' : String(f)
  }
}

/** Ctrl + / Ctrl - / Ctrl 0 调整缩放 */
export function bindZoomKeys() {
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const i = SCALES.indexOf(state.scale)
    if (e.key === '=' || e.key === '+') { e.preventDefault(); setSettings({ scale: SCALES[Math.min(SCALES.length - 1, (i < 0 ? 2 : i) + 1)] }) }
    else if (e.key === '-') { e.preventDefault(); setSettings({ scale: SCALES[Math.max(0, (i < 0 ? 2 : i) - 1)] }) }
    else if (e.key === '0') { e.preventDefault(); setSettings({ scale: 100 }) }
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}
