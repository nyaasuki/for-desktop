import { useRef } from 'react'

/*
  长按（手指设备上代替右键）：按住 450 毫秒不动就触发，轻震一下；
  手指挪开超过 10 像素（在滚动）、抬起、被系统打断都算取消。触发后紧跟着的那次点击吞掉，
  免得长按完松手又点开了消息里的链接、图片。安卓长按会发 contextmenu，也拦下来不弹系统菜单。
*/
export function useLongPress(fire: (target: HTMLElement) => void, enabled = true) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const eater = useRef<((ev: Event) => void) | null>(null)
  // 抬手以后浏览器补的那次点击很快就到；过一小会儿就撤掉拦截，免得吞掉用户真正点的下一下
  const stopEating = () => {
    const f = eater.current
    if (!f) return
    eater.current = null
    setTimeout(() => window.removeEventListener('click', f, true), 80)
  }
  const cancel = () => { if (t.current) clearTimeout(t.current); t.current = null; start.current = null }
  if (!enabled) return {}
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') return
      fired.current = false
      const el = e.target as HTMLElement
      cancel()
      start.current = { x: e.clientX, y: e.clientY }
      t.current = setTimeout(() => {
        t.current = null
        fired.current = true
        navigator.vibrate?.(10)
        // 手指抬起时浏览器会在抬起的位置补一次点击；这时面板已经升起来，那一下会点到面板里的按钮。吞掉它
        const eat = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); window.removeEventListener('click', eat, true) }
        eater.current = eat
        window.addEventListener('click', eat, true)
        setTimeout(() => window.removeEventListener('click', eat, true), 1500)
        fire(el)
      }, 450)
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s = start.current
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) cancel()
    },
    onPointerUp: () => { cancel(); stopEating() },
    // 长按触发过：抬起时不让浏览器补那次点击
    onTouchEnd: (e: React.TouchEvent<HTMLElement>) => { if (fired.current && e.cancelable) e.preventDefault(); stopEating() },
    onPointerCancel: () => { cancel(); stopEating() },
    // 安卓长按会发 contextmenu（可能比我们的计时还早）；触屏设备上接了鼠标点右键也是它：都直接出面板
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      const el = e.target as HTMLElement
      if (el.closest('input, textarea, [contenteditable]')) return
      e.preventDefault()
      if (fired.current) return
      if (t.current) { cancel(); fired.current = true; navigator.vibrate?.(10) }
      fire(el)
    },
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      if (!fired.current) return
      fired.current = false
      e.preventDefault()
      e.stopPropagation()
    },
  }
}
