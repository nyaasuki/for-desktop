import { isTauri } from './native'
import { getSettings } from './settings'
import { matchGame } from './games'

/*
  游戏内语音覆盖层（主窗口这一侧）。
  - 在语音里时每秒问一次前台程序（Rust 的 foreground_app），认出是游戏就让覆盖层窗口贴到游戏窗口的角上，
    切出游戏就藏起来，离开语音就关掉窗口（不占内存）。
  - 覆盖层显示的内容由这里推过去（overlay-state 事件），覆盖层窗口自己不连服务器。
    覆盖层刚打开时会发 overlay-ready，这边再推一次最新的。
  只在 Windows 桌面版上有；独占全屏的游戏看不到（不注入游戏），无边框窗口化可以。
*/

/** 第一个字母上中下（t / m / b），第二个左右（l / r） */
export type Corner = 'tl' | 'tr' | 'ml' | 'mr' | 'bl' | 'br'
export const CORNERS: { id: Corner; name: string }[] = [
  { id: 'tl', name: '左上' }, { id: 'tr', name: '右上' }, { id: 'ml', name: '左中' }, { id: 'mr', name: '右中' }, { id: 'bl', name: '左下' }, { id: 'br', name: '右下' },
]

export type OverlayPerson = { id: string; name: string; avatar?: string; speaking: boolean; micOff: boolean; deaf: boolean }
export type OverlayState = { people: OverlayPerson[]; corner: Corner; opacity: number; speakingOnly: boolean; accent: string }

const EVERY = 1000

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

let latest: OverlayState | null = null
let sentKey = ''

async function emit(s: OverlayState) {
  const { emitTo } = await import('@tauri-apps/api/event')
  await emitTo('overlay', 'overlay-state', s)
}

/** 把最新的语音状态推给覆盖层（没变就不推；没推出去下次再推） */
export function pushOverlay(s: OverlayState) {
  latest = s
  if (!isTauri) return
  const k = JSON.stringify(s)
  if (k === sentKey) return
  sentKey = k
  emit(s).catch(() => { if (sentKey === k) sentKey = '' })
}

type Fg = { path: string; hwnd: number; pid: number }

/** 开始看前台是不是游戏，返回停止函数（离开语音、关掉覆盖层时调用，会把窗口关掉） */
export function startOverlayWatch() {
  if (!isTauri) return () => {}
  let stopped = false
  let shown = false
  let timer: ReturnType<typeof setTimeout> | undefined
  // 覆盖层页面订阅好了会通知一声（覆盖层每次新建都会），这时把现在的名单再推一次
  let unready: (() => void) | undefined
  import('@tauri-apps/api/event').then(({ listen }) => listen('overlay-ready', () => { if (latest) { sentKey = ''; pushOverlay(latest) } }))
    .then((un) => { if (stopped) un(); else unready = un }).catch((e) => console.error('[overlay]', e))
  // 会话号：离开语音后，还在路上的「显示」请求作废，不会再把窗口建出来
  const session = invoke<number>('overlay_begin').catch(() => 0)
  const cache = new Map<string, boolean>()
  const isGame = async (path: string) => {
    const s = getSettings()
    // 「不显示的游戏」只是不告诉别人，覆盖层照样出
    const k = path + '|' + JSON.stringify(s.customGames)
    let v = cache.get(k)
    if (v === undefined) { v = !!(await matchGame([path], s.customGames, [])); cache.set(k, v) }
    return v
  }
  const tick = async () => {
    const fg = await invoke<Fg | null>('foreground_app').catch(() => null)
    if (stopped) return
    if (fg?.path && await isGame(fg.path)) {
      if (stopped) return
      await invoke('overlay_show', { session: await session, hwnd: fg.hwnd, pid: fg.pid, corner: getSettings().overlayCorner }).catch((e) => console.error('[overlay]', e))
      shown = true
    } else if (shown) {
      shown = false
      await invoke('overlay_hide').catch(() => {})
    }
  }
  const loop = async () => {
    await tick().catch(() => {})
    if (!stopped) timer = setTimeout(loop, EVERY)
  }
  void loop()
  return () => {
    stopped = true
    clearTimeout(timer)
    unready?.()
    sentKey = ''
    latest = null
    session.then((s) => invoke('overlay_close', { session: s })).catch(() => {})
  }
}
