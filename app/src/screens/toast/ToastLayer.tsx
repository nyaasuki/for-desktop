import { useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { ToastCard } from './ToastCard'
import { toastAction, useToasts } from '../../lib/toast'
import { useSettings } from '../../lib/settings'
import { soft } from '../../ui'

/*
  网页端的弹出通知：和桌面版通知窗口里同一张卡片，画在页面右上角（标题栏下面），新的在最上面。
  鼠标放在上面时全部暂停计时。桌面版不挂这个（用独立的通知窗口）。
*/
export function ToastLayer() {
  const items = useToasts()
  const { reduceMotion } = useSettings()
  const [hover, setHover] = useState(false)
  // 挂到 body 上、层级在所有弹窗之上：设置窗口开着时点「发一条测试通知」也看得到
  return createPortal(
    <div className="pointer-events-none fixed top-14 right-3 z-[95] flex flex-col items-end gap-2.5">
      <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} className="pointer-events-auto flex flex-col items-end gap-2.5">
        <AnimatePresence initial={false} onExitComplete={() => { if (!items.length) setHover(false) }}>
          {[...items].reverse().map((t) => (
            <motion.div key={t.id} layout={!reduceMotion} initial={{ opacity: 0, y: -16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 60, transition: { duration: 0.16 } }} transition={soft}
              className="rounded-[18px] shadow-[0_18px_40px_-18px_rgb(60_50_40/.45)]">
              <ToastCard t={t} paused={hover} act={(a) => toastAction(t.id, a)} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>,
    document.body,
  )
}
