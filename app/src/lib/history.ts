import { useEffect, useRef, useState } from 'react'
import { isMac, isWeb } from './native'

/*
  前进 / 后退：记住看过的地方（服务器 + 频道），像浏览器一样来回跳。
  Alt ← / →、鼠标侧键、标题栏上的箭头都走这里。最多记 50 个；跳的时候跳过已经不在的频道、服务器。
  网页端不接管按键和侧键：交给浏览器自己的历史（Shell 里的 useWebAddress 跟地址栏同步）。
*/

export type Loc = { server: string; channel: string }

const same = (a?: Loc, b?: Loc) => !!a && !!b && a.server === b.server && a.channel === b.channel
const MAX = 50

/** 有对话框、菜单开着的时候不抢按键 */
const overlayOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')

export function useNavHistory(loc: Loc, go: (l: Loc) => void, valid: (l: Loc) => boolean) {
  const h = useRef<{ list: Loc[]; i: number }>({ list: [], i: -1 })
  const [, bump] = useState(0)
  useEffect(() => {
    const x = h.current
    // 自己跳过去的那一次，位置已经在列表里，不再记
    if (same(x.list[x.i], loc)) return
    x.list = [...x.list.slice(0, x.i + 1), loc].slice(-MAX)
    x.i = x.list.length - 1
    bump((n) => n + 1)
  }, [loc.server, loc.channel]) // eslint-disable-line react-hooks/exhaustive-deps

  const ref = useRef({ go, valid })
  ref.current = { go, valid }
  const find = (d: -1 | 1) => {
    const x = h.current
    for (let j = x.i + d; j >= 0 && j < x.list.length; j += d) if (ref.current.valid(x.list[j]) && !same(x.list[j], x.list[x.i])) return j
    return -1
  }
  const step = (d: -1 | 1) => {
    const j = find(d)
    if (j < 0) return
    h.current.i = j
    bump((n) => n + 1)
    ref.current.go(h.current.list[j])
  }

  useEffect(() => {
    if (isWeb) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      // Mac 上 ⌥← / → 是输入框里按词移动光标，后退前进用系统的习惯 ⌘[ / ⌘]
      const dir = isMac
        ? (e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight') ? (e.code === 'BracketLeft' ? -1 : 1) : 0)
        : (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') ? (e.key === 'ArrowLeft' ? -1 : 1) : 0)
      if (!dir || overlayOpen()) return
      e.preventDefault()
      step(dir)
    }
    // 鼠标侧键：3 后退、4 前进。mousedown 也要拦，不然 WebView 自己会去翻页面历史
    const onDown = (e: MouseEvent) => { if (e.button === 3 || e.button === 4) e.preventDefault() }
    const onUp = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      if (!overlayOpen()) step(e.button === 3 ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('mouseup', onUp)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); window.removeEventListener('mouseup', onUp) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return { back: () => step(-1), forward: () => step(1), canBack: find(-1) >= 0, canForward: find(1) >= 0 }
}
