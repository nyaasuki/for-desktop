import { isTauri } from './native'

/*
  人是不是正在看这个窗口（用户 2026-12-13 要的）：
  - 窗口「露着」= 没最小化、没收进托盘（网页端：标签页在前台）。露着的时候，正在看的频道来消息不弹通知、自动标已读。
    窗口被别的程序挡住看不出来，只要没最小化就算露着。
  - 「没在操作」= 窗口没有焦点，或者 IDLE_MS 内没有鼠标、键盘、滚轮、触摸。这时来的新消息上面画一条「新消息」分隔线，
    回来一眼看到从哪开始是新的。人一动（或者窗口拿回焦点）就算回来了，下一次走开再来消息，分隔线挪到新位置。
*/

/** 多久没动鼠标键盘算走开了 */
export const IDLE_MS = 2 * 60_000

let lastInput = Date.now()
let away = false
/** 第几次「回来」：每次从走开变回在操作加一，聊天区用它分清是不是同一次走开 */
let epoch = 0
let shown = true
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

function active() {
  lastInput = Date.now()
  if (away) { away = false; epoch++ }
}

if (typeof window !== 'undefined') {
  let lastMove = 0
  const opts = { capture: true, passive: true } as const
  for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) window.addEventListener(e, active, opts)
  // 鼠标移动很密，隔一秒记一次就够
  window.addEventListener('pointermove', () => { const t = Date.now(); if (t - lastMove > 1000) { lastMove = t; active() } }, opts)
  window.addEventListener('focus', () => { active(); void refresh() })
  window.addEventListener('blur', () => { away = true })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') away = true; void refresh() })
  if (isTauri) {
    // 最小化、还原、收进托盘再叫出来：窗口大小和焦点都会变，借这两个事件重新看一下露没露着
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
      const w = getCurrentWindow()
      void w.onResized(() => { void refresh() }).catch(() => {})
      void w.onFocusChanged(() => { void refresh() }).catch(() => {})
    }).catch(() => {})
  }
}

/** 重新查一次窗口露没露着；变了就通知订阅的人 */
async function refresh(): Promise<boolean> {
  let now = document.visibilityState === 'visible'
  if (now && isTauri) {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      const w = getCurrentWindow()
      const [min, vis] = await Promise.all([w.isMinimized(), w.isVisible()])
      now = !min && vis
    } catch { /* 查不到就按网页的可见性算 */ }
  }
  if (!now) away = true
  if (now !== shown) { shown = now; emit() }
  return now
}

/** 窗口露着（没最小化、没收进托盘；网页端标签页在前台） */
export const windowShown = () => refresh()
/** 上一次查到的结果（同步拿，不准就再 windowShown()） */
export const windowShownNow = () => shown

/** 人现在没在操作这个窗口 */
export function isAway() {
  if (!away && (!document.hasFocus() || Date.now() - lastInput > IDLE_MS || !shown)) away = true
  return away
}

/** 现在是第几次回来（同一次走开期间不变） */
export const awayEpoch = () => epoch

/** 窗口露没露着变了的时候叫一下 */
export function onShownChange(f: () => void) {
  subs.add(f)
  return () => { subs.delete(f) }
}
