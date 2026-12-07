import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft } from 'lucide-react'
import { useBackClose } from '../lib/backstack'
import { cx } from '../ui'

/*
  手机上从右边滑进来的整页（成员、搜索、置顶消息……）。占一条浏览器历史，返回键、左上角返回都退回来。
  title 给了就画一条页头（返回 + 标题）；不给就由里面的内容自己画（比如搜索面板自带关闭按钮）。
*/
export function PhonePage({ open, onClose, title, sub, right, children, className }: {
  open: boolean; onClose: () => void; title?: string; sub?: string; right?: ReactNode; children: ReactNode; className?: string
}) {
  useBackClose(open, onClose)
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="page" role="dialog" aria-label={title} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 420, damping: 42 }}
          className={cx('safe-x fixed inset-x-0 top-0 z-40 flex h-[var(--app-h,100dvh)] flex-col bg-surface', className)}>
          {title && <PageHead title={title} sub={sub} right={right} onBack={onClose} />}
          {children}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

/** 手机页头：左边返回，标题，右边按钮。顶上垫状态栏的安全区 */
export function PageHead({ title, sub, right, onBack }: { title: string; sub?: string; right?: ReactNode; onBack?: () => void }) {
  return (
    <header className="shrink-0 pt-[env(safe-area-inset-top)]">
      <div className="flex h-14 items-center gap-1 pr-2 pl-1">
        {onBack ? <button aria-label="返回" onClick={onBack} className="grid size-11 shrink-0 place-items-center text-sub"><ChevronLeft size={26} /></button> : <span className="w-3" />}
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[17px] font-bold">{title}</div>
          {sub && <div className="truncate font-mono text-[11.5px] text-faint">{sub}</div>}
        </div>
        {right}
      </div>
    </header>
  )
}
