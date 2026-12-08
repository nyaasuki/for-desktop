import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AnimatePresence, motion } from 'motion/react'
import { ToastCard, type ToastAction, type ToastItem } from './ToastCard'
import { soft } from '../../ui'

/*
  通知窗口的整个页面：透明底，卡片从下往上叠（最新的在最下面，贴着任务栏）。
  主窗口推 toast-state 过来；这里量好内容高度报给 Rust（toast_layout）摆窗口，点了什么、到时间了就报 toast_action。
  鼠标在窗口上时所有卡片暂停计时。
*/

export type ToastState = { items: ToastItem[]; dark: boolean; accent?: string; reduceMotion?: boolean }

const tauri = '__TAURI_INTERNALS__' in window
async function invoke(cmd: string, args?: Record<string, unknown>) {
  if (!tauri) return
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke(cmd, args).catch((e) => console.error('[toast]', cmd, e))
}

/** 四周留给阴影的空隙（逻辑像素），和 toast.rs 的窗口宽度 384 = 360 + 2×12 对上 */
const PAD = 12

function Root() {
  const [s, setS] = useState<ToastState | null>(() => (window as { __toastDemo?: ToastState }).__toastDemo ?? null)
  const [hover, setHover] = useState(false)
  // 已经点了 / 到时间的卡片先在这边藏起来，不等主窗口回话
  const [gone, setGone] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!tauri) return
    let off: (() => void) | undefined
    let dead = false
    let got = false
    let timer: ReturnType<typeof setTimeout> | undefined
    import('@tauri-apps/api/event').then(async ({ listen }) => {
      const un = await listen<ToastState>('toast-state', (e) => { got = true; setS(e.payload) })
      if (dead) { un(); return }
      off = un
      const ask = () => { if (dead || got) return; void invoke('toast_ready'); timer = setTimeout(ask, 1000) }
      ask()
    }).catch((e) => console.error('[toast]', e))
    return () => { dead = true; clearTimeout(timer); off?.() }
  }, [])

  // 主题跟主窗口
  useEffect(() => {
    if (!s) return
    const h = document.documentElement
    h.classList.toggle('dark', s.dark)
    if (s.accent && s.accent !== 'rose') h.dataset.accent = s.accent
    else delete h.dataset.accent
  }, [s?.dark, s?.accent]) // eslint-disable-line react-hooks/exhaustive-deps

  const items = (s?.items ?? []).filter((t) => gone[t.id] !== t.rev)
  const act = (t: ToastItem, a: ToastAction) => {
    setGone((g) => ({ ...g, [t.id]: t.rev }))
    void invoke('toast_action', { id: t.id, action: a })
  }

  // 量内容高度报给 Rust 摆窗口；全收起后（退场动画放完）报 0 藏起来
  const box = useRef<HTMLDivElement>(null)
  const sent = useRef(-1)
  const report = (h: number) => { if (h !== sent.current) { sent.current = h; void invoke('toast_layout', { height: h }) } }
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => { const h = el.offsetHeight; if (h > 0) report(Math.ceil(h + PAD * 2)) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // 鼠标移出窗口时 mouseleave 不一定来（窗口被缩小了），所以每次列表空了也清掉悬停
  useEffect(() => { if (!items.length) setHover(false) }, [items.length])

  return (
    <div className="flex h-screen items-end justify-end" style={{ padding: PAD }}>
      <div ref={box} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} className="flex w-[360px] flex-col items-end gap-2.5">
        <AnimatePresence initial={false} onExitComplete={() => { if (!box.current?.childElementCount) report(0) }}>
          {items.map((t) => (
            <motion.div key={t.id} layout={!s?.reduceMotion} initial={{ opacity: 0, x: 40, scale: 0.96 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 60, transition: { duration: 0.16 } }} transition={soft}>
              <ToastCard t={t} paused={hover} act={(a) => act(t, a)} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}

/** 独立的透明小窗口四周给投影留的位置是按浅投影定的：这里不用加重的那层（不然被窗口边切出直边） */
const NO_DEPTH = ' :root, :root.dark, .dark { --raised-depth: 0 0 #0000 !important; --well-depth: 0 0 #0000 !important; --lcd-depth: 0 0 #0000 !important; }'

export function mountToast(el: HTMLElement) {
  const css = document.createElement('style')
  css.textContent = 'html, body, #root { background: transparent !important; overflow: hidden; }' + NO_DEPTH
  document.head.appendChild(css)
  document.title = 'Stoat 通知'
  createRoot(el).render(<StrictMode><Root /></StrictMode>)
}
