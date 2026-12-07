import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'
import { useBackClose } from '../lib/backstack'
import { isTauri } from '../lib/native'
import { cx } from '../ui'

/*
  平板 / 窄窗口（700–1099）的右侧抽屉：成员列表、搜索、置顶消息不再挤在聊天旁边，
  点了才从右边滑出来，盖在聊天上面。点遮罩、按 Esc、按浏览器返回键都能关。
  桌面版（界面大小调大的窄窗口也会用）从标题栏下面开始，不盖住最小化、关闭键，标题栏照样能拖窗口。
  宽度：最宽 340，左边至少留 344 给从抽屉里点开的资料卡（320 宽），但不窄于 260。
  里面的面板用 full 模式（占满抽屉，不做宽度动画）。
*/
export function SideDrawer({ open, onClose, label, title, sub, icon, children }: {
  open: boolean; onClose: () => void; label: string
  /** 给了 title 才画抽屉自己的标题栏（搜索、置顶面板自带标题栏和关闭键） */
  title?: string; sub?: string; icon?: ReactNode; children: ReactNode
}) {
  useBackClose(open, onClose, true)
  const ref = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // 抽屉里点开的资料卡、菜单，或者别的弹窗开着：Esc 先关它们
      if (ref.current?.querySelector('[data-popup-open]')) return
      if (document.querySelector('[role=dialog][data-open], [role=menu]')) return
      closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="veil" aria-hidden className={cx('fixed inset-x-0 bottom-0 z-40 bg-veil/25', isTauri ? 'top-12' : 'top-0')} onClick={onClose}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />
      )}
      {open && (
        <motion.aside key="drawer" ref={ref} aria-label={label} data-side-drawer
          initial={{ x: 'calc(100% + 16px)' }} animate={{ x: 0 }} exit={{ x: 'calc(100% + 16px)', transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }} transition={{ type: 'spring', stiffness: 420, damping: 42 }}
          className={cx('raised fixed right-2 bottom-[max(8px,env(safe-area-inset-bottom))] z-40 flex w-[min(340px,max(260px,calc(100%-344px)))] flex-col overflow-hidden rounded-[26px]', isTauri ? 'top-14' : 'top-2')}>
          {title && (
            <header className="flex h-16 shrink-0 items-center gap-2.5 pr-3 pl-5">
              {icon && <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-rose-soft text-rose">{icon}</span>}
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[15px] font-bold">{title}</div>
                {sub && <div className="truncate text-[11.5px] text-faint">{sub}</div>}
              </div>
              <button aria-label={'关闭' + title} onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-[11px] text-sub hover:bg-black/[0.05]"><X size={18} /></button>
            </header>
          )}
          {children}
        </motion.aside>
      )}
    </AnimatePresence>,
    document.body,
  )
}
