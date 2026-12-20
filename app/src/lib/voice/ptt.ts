import { isMac, isMacApp, isTauri } from '../native'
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
/*
  Command 键只在 Mac 上给（Rust 那边按 Windows 的 VK 号换成 Mac 的键）。Windows 上同一个码是 Win 键：
  当全局按键说话的话每松开一次都弹开始菜单，所以 Windows 录键时不收它（见 canRecord），以前选过的也只在窗口里有效
*/
const MAC_VK: Record<string, number> = { MetaLeft: 0x5b, MetaRight: 0x5c }

export function vkFor(code: string): number | undefined {
  if (VK[code]) return VK[code]
  if (isMacApp && MAC_VK[code]) return MAC_VK[code]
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

/** Mac 键盘上的叫法 */
const MAC_NAMES: Record<string, string> = {
  ControlLeft: '左 Control', ControlRight: '右 Control', AltLeft: '左 Option', AltRight: '右 Option',
  MetaLeft: '左 Command', MetaRight: '右 Command', Backspace: 'Delete', Enter: 'Return',
}

/** 设置页上显示的键名 */
export function keyName(code: string) {
  return (isMacApp ? MAC_NAMES[code] : undefined) ?? NAMES[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, '小键盘 ')
}

/** 录键时收不收这个键：Win 键不收（按下就弹开始菜单），Mac 的 Command 照收 */
export function canRecord(code: string) {
  return isMac || !(code in MAC_VK)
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
  // 每次开始监听加一：注册还没回来就关掉、换键或者卸载时，迟到的注册和回调靠它认出自己过期了
  let gen = 0
  let closed = false

  const startNative = async () => {
    const mine = ++gen
    stopNative?.()
    stopNative = undefined
    nativeOk = false
    const s = getSettings()
    const vk = vkFor(s.pttKey)
    if (closed || !isTauri || !s.ptt || vk === undefined) return
    const { Channel, invoke } = await import('@tauri-apps/api/core')
    if (mine !== gen) return
    const ch = new Channel<boolean>()
    ch.onmessage = (down) => { if (mine === gen && !paused) pushToTalk(down) }
    const id = await invoke<number | null>('ptt_watch', { vk, onChange: ch }).catch(() => null)
    const stop = () => { if (id != null) invoke('ptt_stop', { id }).catch(() => {}) }
    // 等注册的时候已经关了或者换了：只停掉这一个
    if (mine !== gen) { stop(); return }
    nativeOk = id != null
    stopNative = stop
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
    closed = true
    gen++
    unsub()
    stopNative?.()
    stopNative = undefined
    window.removeEventListener('keydown', kd)
    window.removeEventListener('keyup', ku)
    window.removeEventListener('mousedown', md)
    window.removeEventListener('mouseup', mu)
    window.removeEventListener('blur', blur)
  }
}
