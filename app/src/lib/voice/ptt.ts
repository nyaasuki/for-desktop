import { isTauri } from '../native'
import { getSettings, subscribeSettings } from '../settings'
import { pushToTalk } from './voice'

/*
  按键说话。桌面版在 Rust 里轮询按键（窗口不在前台也能用，键也不会被吞掉）；
  浏览器里只能在窗口有焦点时监听。键用 KeyboardEvent.code 存，鼠标侧键是 Mouse4 / Mouse5。
*/

const VK: Record<string, number> = {
  Backquote: 0xc0, Space: 0x20, Tab: 0x09, CapsLock: 0x14, Enter: 0x0d, Backspace: 0x08, Escape: 0x1b,
  ShiftLeft: 0xa0, ShiftRight: 0xa1, ControlLeft: 0xa2, ControlRight: 0xa3, AltLeft: 0xa4, AltRight: 0xa5,
  Minus: 0xbd, Equal: 0xbb, BracketLeft: 0xdb, BracketRight: 0xdd, Backslash: 0xdc, Semicolon: 0xba, Quote: 0xde,
  Comma: 0xbc, Period: 0xbe, Slash: 0xbf, Insert: 0x2d, Delete: 0x2e, Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22,
  ArrowUp: 0x26, ArrowDown: 0x28, ArrowLeft: 0x25, ArrowRight: 0x27, Pause: 0x13, ScrollLock: 0x91,
  NumpadMultiply: 0x6a, NumpadAdd: 0x6b, NumpadSubtract: 0x6d, NumpadDecimal: 0x6e, NumpadDivide: 0x6f,
  Mouse4: 0x05, Mouse5: 0x06, MouseMiddle: 0x04,
}

export function vkFor(code: string): number | undefined {
  if (VK[code]) return VK[code]
  let m = /^Key([A-Z])$/.exec(code)
  if (m) return m[1].charCodeAt(0)
  m = /^Digit(\d)$/.exec(code)
  if (m) return 0x30 + +m[1]
  m = /^Numpad(\d)$/.exec(code)
  if (m) return 0x60 + +m[1]
  m = /^F(\d{1,2})$/.exec(code)
  if (m && +m[1] >= 1 && +m[1] <= 24) return 0x6f + +m[1]
  return undefined
}

const NAMES: Record<string, string> = {
  Backquote: '`', Space: '空格', CapsLock: '大写锁定', ShiftLeft: '左 Shift', ShiftRight: '右 Shift', ControlLeft: '左 Ctrl', ControlRight: '右 Ctrl',
  AltLeft: '左 Alt', AltRight: '右 Alt', Mouse4: '鼠标侧键（后）', Mouse5: '鼠标侧键（前）', MouseMiddle: '鼠标中键',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
}

/** 设置页上显示的键名 */
export function keyName(code: string) {
  return NAMES[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, '小键盘 ')
}

/** 鼠标按钮 → 代码（录键时用） */
export function mouseCode(button: number) {
  return button === 3 ? 'Mouse4' : button === 4 ? 'Mouse5' : button === 1 ? 'MouseMiddle' : undefined
}

/** 正在录新的按键时暂停按键说话 */
let paused = false
export function pausePtt(v: boolean) { paused = v; if (v) pushToTalk(false) }

export function bindPushToTalk() {
  let stopNative: (() => void) | undefined
  let nativeOk = false

  const startNative = async () => {
    stopNative?.()
    stopNative = undefined
    nativeOk = false
    const s = getSettings()
    const vk = vkFor(s.pttKey)
    if (!isTauri || !s.ptt || vk === undefined) return
    const { Channel, invoke } = await import('@tauri-apps/api/core')
    const ch = new Channel<boolean>()
    ch.onmessage = (down) => { if (!paused) pushToTalk(down) }
    nativeOk = await invoke<boolean>('ptt_watch', { vk, onChange: ch }).catch(() => false)
    stopNative = () => { invoke('ptt_stop').catch(() => {}) }
  }

  // 窗口内监听：浏览器里用，或者系统不支持轮询时用
  const match = (code?: string) => { const s = getSettings(); return s.ptt && !nativeOk && !paused && code === s.pttKey }
  const kd = (e: KeyboardEvent) => { if (match(e.code) && !e.repeat) pushToTalk(true) }
  const ku = (e: KeyboardEvent) => { if (match(e.code)) pushToTalk(false) }
  const md = (e: MouseEvent) => { if (match(mouseCode(e.button))) pushToTalk(true) }
  const mu = (e: MouseEvent) => { if (match(mouseCode(e.button))) pushToTalk(false) }
  const blur = () => { if (!nativeOk) pushToTalk(false) }
  window.addEventListener('keydown', kd)
  window.addEventListener('keyup', ku)
  window.addEventListener('mousedown', md)
  window.addEventListener('mouseup', mu)
  window.addEventListener('blur', blur)

  let last = { ptt: getSettings().ptt, key: getSettings().pttKey }
  void startNative()
  const unsub = subscribeSettings(() => {
    const s = getSettings()
    if (s.ptt === last.ptt && s.pttKey === last.key) return
    last = { ptt: s.ptt, key: s.pttKey }
    void startNative()
  })

  return () => {
    unsub()
    stopNative?.()
    window.removeEventListener('keydown', kd)
    window.removeEventListener('keyup', ku)
    window.removeEventListener('mousedown', md)
    window.removeEventListener('mouseup', mu)
    window.removeEventListener('blur', blur)
  }
}
