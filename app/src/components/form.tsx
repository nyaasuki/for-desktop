import type { ReactNode } from 'react'
import { LayoutGroup, motion } from 'motion/react'
import { cx, spring } from '../ui'
import { usePhone } from '../lib/layout'

/* 设置页、服务器设置、频道权限共用的小控件：开关、分段选择、一行设置、一组设置、按钮和输入框样式 */

/** tip：锁住时鼠标停上去的说明（同时显示禁止手势） */
export function Switch({ on, set, label, disabled, tip }: { on: boolean; set: (v: boolean) => void; label: string; disabled?: boolean; tip?: string }) {
  // 手指设备上按的范围往外扩到 60×44（看起来还是原来大小）
  // 尺寸都取 4 的倍数（44×28、圆钮 20、四周留 4）：125%、150%、175% 缩放下每段都是整设备像素，圆钮上下留边一样；
  // 原来 26 高、留 3，在这些缩放下是 32.5 / 3.75 这种半像素，圆钮会上下差 1 个像素
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={tip && disabled ? `${label}（${tip}）` : label} title={disabled ? tip : undefined} disabled={disabled} onClick={() => { if (!disabled) set(!on) }}
      className={cx('relative h-7 w-[44px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50', tip && disabled && 'cursor-not-allowed!', 'pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-2', on ? 'bg-rose' : 'bg-dim')}>
      <motion.span layout transition={spring} className="absolute top-1 size-5 rounded-full bg-white shadow-[0_1px_3px_rgb(60_50_40/.3)]" style={{ left: on ? 20 : 4 }} />
    </button>
  )
}

export function Seg<T extends string | number>({ value, set, options, id }: { value: T; set: (v: T) => void; options: { v: T; label: ReactNode }[]; id: string }) {
  // 手机上占满一行、每格一样宽、按钮 40 高（和设计稿一样）；超过 4 个（界面大小 80%…150%）320 宽放不下，排成两行三列
  const phone = usePhone()
  return (
    <LayoutGroup id={'seg-' + id}>
      <div className={cx('well gap-1 rounded-[13px] p-1', !phone ? 'inline-flex flex-wrap' : options.length > 4 ? 'grid w-full grid-cols-3' : 'flex w-full')}>
        {options.map((o) => (
          <button type="button" key={String(o.v)} onClick={() => set(o.v)} aria-pressed={value === o.v}
            className={cx('relative rounded-[10px] text-[13px] font-semibold transition-colors', phone ? 'h-10 min-w-0 flex-1 px-1.5' : 'h-8 px-3', value === o.v ? 'text-rose-deep' : 'text-sub hover:text-ink')}>
            {value === o.v && <motion.span layoutId="pill" transition={spring} className="raised absolute inset-0 rounded-[10px]" />}
            <span className={cx('relative flex items-center gap-1.5', phone && 'justify-center whitespace-nowrap')}>{o.label}</span>
          </button>
        ))}
      </div>
    </LayoutGroup>
  )
}

export function Row({ title, desc, children }: { title: string; desc?: ReactNode; children?: ReactNode }) {
  return (
    // 右边的控件放不下就换到下一行，文字不被挤成一字一行（手机、平板竖屏的设置窗口会换；电脑上宽度够，照旧一行）
    <div className={cx('flex flex-wrap items-center gap-x-6 gap-y-2.5 py-3.5')}>
      <div className="min-w-0 flex-1 basis-[140px]">
        <div className="text-[14px] font-semibold">{title}</div>
        {desc && <div className="mt-0.5 text-[12.5px] leading-relaxed text-faint">{desc}</div>}
      </div>
      {children}
    </div>
  )
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-1 font-mono text-[11px] font-semibold tracking-wider text-faint">{title}</div>
      <div className="divide-y divide-line">{children}</div>
    </section>
  )
}

export const btn = 'well h-9 shrink-0 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub hover:text-ink disabled:opacity-50'
export const field = 'well h-10 w-full rounded-[12px] px-3 text-[13.5px] outline-none focus:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]'
