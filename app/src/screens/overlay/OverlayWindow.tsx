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
    if ('__TAURI_INTERNALS__' in window) {
      import('@tauri-apps/api/event').then(async ({ listen, emitTo }) => {
        const un = await listen<OverlayState>('overlay-state', (e) => setS(e.payload))
        if (dead) un(); else off = un
        await emitTo('main', 'overlay-ready')
      }).catch((e) => console.error('[overlay]', e))
    }
    return () => { dead = true; off?.() }
  }, [])
  return s ? <OverlayView s={s} /> : null
}

export function mountOverlay(el: HTMLElement) {
  // 整个窗口透明，只有头像和名字是实的
  const css = document.createElement('style')
  css.textContent = 'html, body, #root { background: transparent !important; overflow: hidden; user-select: none; }'
  document.head.appendChild(css)
  document.title = 'Stoat 覆盖层'
  createRoot(el).render(<StrictMode><Root /></StrictMode>)
}
