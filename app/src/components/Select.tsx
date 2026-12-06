import { Select as S } from '@base-ui/react/select'
import { Check, ChevronDown } from 'lucide-react'
import { cx } from '../ui'

/*
  下拉框：替代系统原生 <select>（原生的弹出列表是白底 Windows 样式，和深色粉色界面不搭）。
  和通话卡设备面板同一套样子：浮起的圆角卡片、选中项粉色勾、悬停浅底、长名字省略号（悬停看全名）、太多就滚动。
  键盘：↑↓ 选、回车确定、Esc 关、打字跳到对应项（Base UI Select 自带）。
*/

export type SelectOption = { value: string; label: string; /** 频道：前面加个淡色 # */ hash?: boolean }

export function Select({ value, onChange, options, label, className, disabled, placeholder }: {
  value: string; onChange: (v: string) => void; options: SelectOption[]; label: string
  /** 宽度等，加在按钮上（要写宽度：w-full、w-[220px]、flex-1…） */
  className?: string; disabled?: boolean; placeholder?: string
}) {
  const cur = options.find((o) => o.value === value)
  return (
    <S.Root value={value} onValueChange={(v) => { if (v !== null) onChange(v as string) }} disabled={disabled}
      items={options.map((o) => ({ value: o.value, label: o.label }))}>
      <S.Trigger aria-label={label} title={cur?.label}
        className={cx('well flex h-10 min-w-0 items-center gap-2 rounded-[12px] px-3 text-left text-[13.5px] outline-none transition-shadow',
          'focus-visible:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]',
          'data-popup-open:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]',
          'disabled:cursor-not-allowed! disabled:opacity-50', className)}>
        {cur?.hash && <span className="shrink-0 text-faint">#</span>}
        <span className={cx('min-w-0 flex-1 truncate', !cur && 'text-faint')}>{cur ? cur.label : placeholder ?? ''}</span>
        <S.Icon className="grid size-4 shrink-0 place-items-center text-faint transition-transform duration-150 in-data-popup-open:rotate-180 in-data-popup-open:text-rose">
          <ChevronDown size={16} />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Positioner alignItemWithTrigger={false} side="bottom" align="start" sideOffset={6} collisionPadding={10} className="z-[90] outline-none">
          <S.Popup className="raised max-h-[var(--available-height)] max-w-[min(380px,var(--available-width))] min-w-[var(--anchor-width)] origin-[var(--transform-origin)] overflow-hidden rounded-[16px] p-1.5 outline-none transition-[scale,opacity,translate] duration-150 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:-translate-y-1 data-starting-style:scale-[.97] data-starting-style:opacity-0 data-ending-style:scale-[.98] data-ending-style:opacity-0 data-ending-style:duration-100">
            <S.List className="max-h-[min(300px,calc(var(--available-height)-12px))] overflow-y-auto">
              {options.map((o) => (
                <S.Item key={o.value || '\u0000'} value={o.value} title={o.label}
                  className="flex cursor-default items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-[13px] text-sub outline-none select-none data-highlighted:bg-black/[0.05] data-highlighted:text-ink data-selected:font-semibold data-selected:text-ink">
                  {o.hash && <span className="shrink-0 text-faint">#</span>}
                  <S.ItemText className="min-w-0 flex-1 truncate">{o.label}</S.ItemText>
                  <span className="grid size-4 shrink-0 place-items-center">
                    <S.ItemIndicator><Check size={14} className="text-rose" /></S.ItemIndicator>
                  </span>
                </S.Item>
              ))}
            </S.List>
          </S.Popup>
        </S.Positioner>
      </S.Portal>
    </S.Root>
  )
}
