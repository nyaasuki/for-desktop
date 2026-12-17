import type { ReactNode } from 'react'
import { Minus, Square, X } from 'lucide-react'
import { cx } from '../ui'
import { isMacApp, isTauri, windowControls } from '../lib/native'

/** 自绘标题栏：整条可以拖动窗口，双击最大化；右边三个窗口按钮。
    Mac 上窗口按钮是系统的红黄绿，盖在左上角（lib.rs 里 traffic_light_position 18,26），左边让出位置；
    双击交给 Tauri 的拖动脚本（Mac 上它在松开鼠标时缩放窗口），这里再切一次就抵消了 */
export function TitleBar({ children, right }: { children?: ReactNode; right?: ReactNode }) {
  const btn = 'grid h-9 w-11 place-items-center rounded-[10px] text-faint transition-colors'
  return (
    <div data-tauri-drag-region onDoubleClick={isMacApp ? undefined : () => windowControls.toggleMaximize()} className={cx('flex h-12 shrink-0 items-center gap-3 select-none', isMacApp ? 'pr-3 pl-[86px]' : 'pr-1 pl-5')}>
      <span data-tauri-drag-region className="shrink-0 font-mono text-[13px] font-extrabold tracking-[0.22em] text-rose">STOAT</span>
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center justify-center">{children}</div>
      {right}
      {isTauri && !isMacApp && (
        <div className="flex" onDoubleClick={(e) => e.stopPropagation()}>
          <button aria-label="最小化" onClick={() => windowControls.minimize()} className={cx(btn, 'hover:bg-black/[0.05] hover:text-ink')}><Minus size={15} /></button>
          <button aria-label="最大化" onClick={() => windowControls.toggleMaximize()} className={cx(btn, 'hover:bg-black/[0.05] hover:text-ink')}><Square size={12} /></button>
          <button aria-label="关闭" onClick={() => windowControls.close()} className={cx(btn, 'hover:bg-rose hover:text-white')}><X size={15} /></button>
        </div>
      )}
    </div>
  )
}
