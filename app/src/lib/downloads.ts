import { useSyncExternalStore } from 'react'
import { isTauri } from './native'

/*
  附件下载。桌面版在 Rust 里下（不弹浏览器、不受跨域限制），直接存进「下载」文件夹，
  下完可以打开文件或在资源管理器里定位。浏览器里（npm run dev）退回成普通的浏览器下载。
  状态按附件 ID 存，同一个附件在哪里显示都是同一份进度。
*/

export type Download =
  | { state: 'running'; received: number; total?: number }
  | { state: 'done'; path: string }
  | { state: 'error'; message: string }

let map = new Map<string, Download>()
const subs = new Set<() => void>()

function set(id: string, d: Download | null) {
  map = new Map(map)
  if (d) map.set(id, d)
  else map.delete(id)
  subs.forEach((f) => f())
}

export function useDownload(id: string): Download | undefined {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => map.get(id))
}

async function invoke<T>(cmd: string, args: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

function message(e: unknown) {
  return typeof e === 'string' ? e : e instanceof Error ? e.message : '下载失败'
}

export async function startDownload(id: string, url: string, name: string) {
  if (map.get(id)?.state === 'running') return
  if (!isTauri) { browserDownload(url, name); return }
  set(id, { state: 'running', received: 0 })
  try {
    const { Channel } = await import('@tauri-apps/api/core')
    const ch = new Channel<{ received: number; total?: number | null }>()
    ch.onmessage = (p) => { if (map.get(id)?.state === 'running') set(id, { state: 'running', received: p.received, total: p.total ?? undefined }) }
    const path = await invoke<string>('download_start', { id, url, name, onProgress: ch })
    set(id, { state: 'done', path })
  } catch (e) {
    const m = message(e)
    set(id, m === '已取消' ? null : { state: 'error', message: m })
  }
}

export function cancelDownload(id: string) {
  if (isTauri) invoke('download_cancel', { id }).catch(() => {})
}

export function clearDownload(id: string) { set(id, null) }

/** 打开下好的文件；文件被删了就回到「可下载」状态 */
export async function openDownload(id: string, path: string) {
  try { await invoke('download_open', { path }) } catch (e) { set(id, { state: 'error', message: message(e) }) }
}

export async function revealDownload(id: string, path: string) {
  try { await invoke('download_reveal', { path }) } catch (e) { set(id, { state: 'error', message: message(e) }) }
}

/** 浏览器里：能跨域取到就存成文件，取不到就新标签页打开 */
async function browserDownload(url: string, name: string) {
  try {
    const blob = await (await fetch(url)).blob()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  } catch {
    window.open(url, '_blank', 'noopener')
  }
}
