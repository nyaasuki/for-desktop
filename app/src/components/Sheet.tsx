import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useDragControls } from 'motion/react'
import { useBackClose } from '../lib/backstack'
import { useLongPress } from '../lib/longpress'
import { cx } from '../ui'

/*
  手机上的底部面板：长按菜单、服务器菜单、资料卡、下拉选择都用它。
  从底部升起，上面一条小横杠可以往下拖着关；点遮罩、按返回键也关。底部垫了安全区（iPhone 的横条）。
*/
/** 弹窗（Base UI Dialog）的 onOpenChange 包一层：点到叠在弹窗上面的底部面板时，弹窗当成「点了外面」，这种不关 */
export function keepOpenForSheet<T extends { reason?: string; event?: Event; cancel?: () => void }>(setOpen: (v: boolean) => void) {
  return (open: boolean, d?: T) => {
    if (!open && d?.reason === 'outside-press' && (d.event?.target as Element | null)?.closest?.('[data-phone-ui]')) { d.cancel?.(); return }
    setOpen(open)
  }
}

/** above：叠在弹窗（z-60）上面，比如弹窗里的下拉框 */
export function Sheet({ open, onClose, children, label, className, above }: { open: boolean; onClose: () => void; children: ReactNode; label: string; className?: string; above?: boolean }) {
  useBackClose(open, onClose)
  const drag = useDragControls()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  return createPortal(
    <AnimatePresence>
      {open && (
        <div key="sheet" data-phone-ui className={cx('safe-x fixed inset-x-0 top-0 flex h-[var(--app-h,100dvh)] flex-col justify-end', above ? 'z-[70]' : 'z-50')}>
          <motion.div className="absolute inset-0 bg-veil/45" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose} />
          <motion.div role="dialog" aria-modal="true" aria-label={label}
            initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 420, damping: 40 }}
            drag="y" dragControls={drag} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.7 }}
            onDragEnd={(_, i) => { if (i.offset.y > 90 || i.velocity.y > 600) onClose() }}
            className={cx('relative flex max-h-[88%] flex-col overflow-hidden rounded-t-[26px] bg-surface shadow-[0_-10px_40px_-10px_rgb(0_0_0/.3)]', className)}>
            <div onPointerDown={(e) => drag.start(e)} className="grid h-6 shrink-0 touch-none place-items-center"><span className="h-1 w-9 rounded-full bg-dim" /></div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 8px)' }}>{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

/** 面板里的一行：图标 + 文字，48 高 */
export function SheetRow({ icon, children, danger, right, onClick, disabled }: { icon: ReactNode; children: ReactNode; danger?: boolean; right?: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className={cx('flex h-12 w-full items-center gap-3.5 px-5 text-left text-[15px] active:bg-black/[0.04] disabled:opacity-45', danger ? 'text-rose-deep' : 'text-ink')}>
      <span className={cx('grid size-6 shrink-0 place-items-center', danger ? 'text-rose-deep' : 'text-sub')}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {right}
    </button>
  )
}

/** 手机上长按一行（频道、私信、服务器图标）弹出的面板。title 是面板顶上的标题，rows 拿到 close 自己决定点了关不关 */
export function LongPressSheet({ label, title, rows, children, className }: { label: string; title?: ReactNode; rows: (close: () => void) => ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  const press = useLongPress(() => setOpen(true))
  const close = () => setOpen(false)
  return (
    <>
      <div className={className} {...press}>{children}</div>
      <Sheet open={open} onClose={close} label={label}>
        {title ?? <div className="truncate px-5 pb-2 text-[17px] font-bold">{label}</div>}
        {rows(close)}
      </Sheet>
    </>
  )
}

/** 面板里的小标题 */
export function SheetLabel({ children }: { children: ReactNode }) {
  return <div className="px-5 pt-2 pb-1.5 text-[12.5px] text-faint">{children}</div>
}
