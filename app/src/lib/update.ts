import { useSyncExternalStore } from 'react'
import { isTauri } from './native'
import { beforeQuit } from './desktop'

/*
  自动升级（只在桌面版）。检查、验签、下载都在 Rust（src-tauri/src/update.rs），这里只是接上界面：
  状态由 'update-state' 事件推过来；「重启更新」先做完退出前的事，再交给安装程序。
  换上新版本以后第一次打开，弹一次「更新了什么」（说明在升级前存进 localStorage）。
*/

export type UpdatePhase = 'idle' | 'up-to-date' | 'available' | 'downloading' | 'ready'
export type UpdateChannel = 'stable' | 'dev'
export type UpdateOffer = { version: string; date: string; notes: string; size: number }
export type UpdateState = {
  current: string
  auto: boolean
  channel: UpdateChannel
  /** 用安装程序装的，能换上新版本（开发版、旧的 MSI 版只能看） */
  canApply: boolean
  /** 不能自动更新的具体原因（Mac 上有）；没有就用通用的说法 */
  cannotApply?: string | null
  checking: boolean
  checkedAt: number | null
  phase: UpdatePhase
  offer: UpdateOffer | null
  received: number
  total: number
  checkError: string | null
  downloadError: string | null
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

let state: UpdateState | null = null
/** 没开自动更新的原因（这个版本没配更新地址，或者启动更新出错）；开着就是 null */
let off: string | null = null
const subs = new Set<() => void>()
function set(next: UpdateState | null) { state = next; subs.forEach((f) => f()) }

let bound = false
/** 启动时调用一次 */
export function bindUpdates() {
  if (!isTauri || bound) return
  bound = true
  import('@tauri-apps/api/event').then(async ({ listen }) => {
    await listen<UpdateState>('update-state', (e) => set(e.payload))
    try {
      set(await invoke<UpdateState>('update_state'))
    } catch (e) {
      // 没开更新时 Rust 那边没有更新的状态，这条命令会失败；问一下为什么
      off = await invoke<string | null>('update_unavailable').catch(() => null) ?? `自动更新没能启动：${String(e)}`
      set(null)
      console.info('[update]', off)
    }
  }).catch((e) => console.error('[update]', e))
}

/** 开发时在浏览器里看界面用：window.__update({...}) 假装有个状态 */
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __update: (s: Partial<UpdateState> | null) => void }).__update = (s) => set(s && {
    current: __APP_VERSION__, auto: true, channel: 'stable', canApply: true, checking: false, checkedAt: Date.now(), phase: 'up-to-date',
    offer: null, received: 0, total: 0, checkError: null, downloadError: null, ...state, ...s,
  })
}

/** 没开自动更新的原因；开着（或者在浏览器里）是 null */
export function useUpdatesOff() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => off)
}

export function useUpdate() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => state)
}

const run = async (cmd: string, args?: Record<string, unknown>) => {
  const next = await invoke<UpdateState | null>(cmd, args)
  if (next) set(next)
}

let applying: Promise<void> | null = null

export const updates = {
  check: () => run('update_check'),
  download: () => invoke('update_download'),
  setAuto: (auto: boolean) => run('update_set_auto', { auto }),
  setChannel: (channel: UpdateChannel) => run('update_set_channel', { channel }),
  /** 重启更新：记下更新说明，收尾，然后交给安装程序（成功的话程序会退出）。进行中再点返回同一个 Promise，不会起两次 */
  apply() {
    applying ??= (async () => {
      const offer = state?.offer
      if (offer) localStorage.setItem(NEWS, JSON.stringify({ from: state!.current, version: offer.version, notes: offer.notes }))
      try {
        await beforeQuit()
        await invoke('update_apply')
      } catch (e) {
        localStorage.removeItem(NEWS)
        applying = null
        throw e
      }
    })()
    return applying
  },
}

/* ---------- 更新后第一次打开 ---------- */

const NEWS = 'stoat:update-news'
export type UpdateNews = { from: string; version: string; notes: string }

let taken: UpdateNews | null | undefined
/** 刚换上的版本的说明；版本对不上（没装成）就不算。读过就从 localStorage 删掉，这次运行里再问还是同一个结果 */
export function takeUpdateNews(): UpdateNews | null {
  if (taken === undefined) taken = readNews()
  return taken
}

function readNews(): UpdateNews | null {
  const text = localStorage.getItem(NEWS)
  if (!text) return null
  try {
    const news = JSON.parse(text) as UpdateNews
    if (news.version !== __APP_VERSION__) {
      // 还是升级前的版本：安装没成，或者用户取消了。留着等下次，版本已经超过了就丢掉
      if (news.from !== __APP_VERSION__) localStorage.removeItem(NEWS)
      return null
    }
    localStorage.removeItem(NEWS)
    return news
  } catch {
    localStorage.removeItem(NEWS)
    return null
  }
}

/** 1.2 MB 这样的大小 */
export function sizeText(bytes: number) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  return Math.max(1, Math.round(bytes / 1024)) + ' KB'
}
