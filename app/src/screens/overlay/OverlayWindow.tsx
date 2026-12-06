import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { OverlayState } from '../../lib/overlay'
import { OverlayView } from './OverlayView'

/* 覆盖层窗口的整个页面：透明底，只听主窗口推过来的 overlay-state */

function Root() {
  const [s, setS] = useState<OverlayState | null>(() => (window as { __overlayDemo?: OverlayState }).__overlayDemo ?? null)
  useEffect(() => {
    let off: (() => void) | undefined
    let dead = false
    let got = false
    let timer: ReturnType<typeof setTimeout> | undefined
    if ('__TAURI_INTERNALS__' in window) {
      Promise.all([import('@tauri-apps/api/event'), import('@tauri-apps/api/core')]).then(async ([{ listen }, { invoke }]) => {
        const un = await listen<OverlayState>('overlay-state', (e) => { got = true; setS(e.payload) })
        if (dead) { un(); return }
        off = un
        // 告诉主窗口「准备好了」，一直到收到名单为止（第一次可能主窗口还没在听）
        const ask = () => { if (dead || got) return; invoke('overlay_ready').catch(() => {}); timer = setTimeout(ask, 1000) }
        ask()
      }).catch((e) => console.error('[overlay]', e))
    }
    return () => { dead = true; clearTimeout(timer); off?.() }
  }, [])
  // 游戏窗口小的时候覆盖层也会变矮，按实际高度决定放几个人
  const [h, setH] = useState(window.innerHeight)
  const [w, setW] = useState(window.innerWidth)
  useEffect(() => { const f = () => { setH(window.innerHeight); setW(window.innerWidth) }; window.addEventListener('resize', f); return () => window.removeEventListener('resize', f) }, [])
  return s ? <OverlayView s={s} height={h} width={w} /> : null
}

export function mountOverlay(el: HTMLElement) {
  // 整个窗口透明，只有头像和名字是实的
  const css = document.createElement('style')
  css.textContent = 'html, body, #root { background: transparent !important; overflow: hidden; user-select: none; }'
  document.head.appendChild(css)
  document.title = 'Stoat 覆盖层'
  createRoot(el).render(<StrictMode><Root /></StrictMode>)
}
