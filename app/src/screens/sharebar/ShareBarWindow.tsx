import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useNow } from '../../ui'
import { ShareBarView, type ShareBarState } from './ShareBarView'
// 加载设置模块就会套上和主窗口一样的深浅色、强调色
import '../../lib/settings'

/*
  共享小条窗口的整个页面：透明底，只听主窗口推过来的 sharebar-state。
  一出来是展开的，3 秒后自己收成小圆点（红点 + 时长），点一下再展开；展开后 3 秒没碰它又收起。
  窗口大小跟着内容走：量好自己多大告诉 Rust（sharebar_resize），Rust 把窗口摆在屏幕顶部正中。
*/

type Pushed = Omit<ShareBarState, 'collapsed'>
const AUTO_COLLAPSE = 3000

function Root() {
  const [s, setS] = useState<Pushed | null>(() => (window as { __sharebarDemo?: Pushed }).__sharebarDemo ?? null)
  const [collapsed, setCollapsed] = useState(false)
  const [hover, setHover] = useState(false)
  const now = useNow(1000)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let off: (() => void) | undefined
    let dead = false
    let got = false
    let timer: ReturnType<typeof setTimeout> | undefined
    if ('__TAURI_INTERNALS__' in window) {
      Promise.all([import('@tauri-apps/api/event'), import('@tauri-apps/api/core')]).then(async ([{ listen }, { invoke }]) => {
        const un = await listen<Pushed>('sharebar-state', (e) => { got = true; setS(e.payload) })
        if (dead) { un(); return }
        off = un
        const ask = () => { if (dead || got) return; invoke('sharebar_ready').catch(() => {}); timer = setTimeout(ask, 1000) }
        ask()
      }).catch((e) => console.error('[sharebar]', e))
    }
    return () => { dead = true; clearTimeout(timer); off?.() }
  }, [])

  // 展开着、鼠标不在上面：3 秒后收起
  useEffect(() => {
    if (!s || collapsed || hover) return
    const t = setTimeout(() => setCollapsed(true), AUTO_COLLAPSE)
    return () => clearTimeout(t)
  }, [s, collapsed, hover])

  // 量大小交给 Rust 摆窗口（含阴影的留白）
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !('__TAURI_INTERNALS__' in window)) return
    let last = ''
    const send = () => {
      const r = el.getBoundingClientRect()
      const key = `${Math.ceil(r.width)}x${Math.ceil(r.height)}`
      if (key === last) return
      last = key
      import('@tauri-apps/api/core').then(({ invoke }) => invoke('sharebar_resize', { width: Math.ceil(r.width), height: Math.ceil(r.height) })).catch(() => {})
    }
    const ro = new ResizeObserver(send)
    ro.observe(el)
    send()
    return () => ro.disconnect()
  }, [s])

  if (!s) return null
  const stop = () => import('@tauri-apps/api/core').then(({ invoke }) => invoke('sharebar_action', { action: 'stop' })).catch(() => {})
  return (
    // 留白给阴影：左右 10，上 4，下 16。窗口就是这个框的大小，不多占屏幕。
    // w-max：按内容的完整宽度量，不受当前窗口宽度限制（收起时窗口很窄，展开那一刻不能按窄窗口去挤名字）
    <div ref={box} className="w-max px-[10px] pt-[4px] pb-[16px]" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <ShareBarView s={{ ...s, collapsed }} now={now} onStop={stop} onToggle={() => setCollapsed((c) => !c)} />
    </div>
  )
}

export function mountShareBar(el: HTMLElement) {
  const css = document.createElement('style')
  css.textContent = 'html, body, #root { background: transparent !important; overflow: hidden; user-select: none; height: auto; }'
  document.head.appendChild(css)
  document.title = 'Stoat 正在共享'
  createRoot(el).render(<StrictMode><Root /></StrictMode>)
}
