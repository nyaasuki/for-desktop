import { Check, Slash, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../../ui'
import { LACK } from './perms'

/** 一项权限的三种状态：拒绝 / 继承（不管，照更低一层的设置）/ 允许 */
export type Tri = 'deny' | 'inherit' | 'allow'

/** locked：锁住的那几格和原因（悬停提示），比如自己没有的权限不能点「允许」 */
export function TriSwitch({ value, set, label, disabled, locked }: { value: Tri; set: (v: Tri) => void; label: string; disabled?: boolean; locked?: Partial<Record<Tri, string>> }) {
  const opts: { v: Tri; icon: typeof X; tip: string; on: string }[] = [
    { v: 'deny', icon: X, tip: '拒绝', on: 'bg-rose text-white' },
    { v: 'inherit', icon: Slash, tip: '继承', on: 'bg-paper text-sub shadow-[0_1px_3px_rgb(60_50_40/.2)]' },
    { v: 'allow', icon: Check, tip: '允许', on: 'bg-mint text-white' },
  ]
  return (
    <div role="radiogroup" aria-label={label} className="well flex shrink-0 gap-0.5 rounded-[11px] p-[3px]">
      {opts.map((o) => {
        const lk = value !== o.v ? locked?.[o.v] : undefined
        return (
          <button key={o.v} role="radio" aria-checked={value === o.v} aria-label={`${label}：${o.tip}${lk ? `（${lk}）` : ''}`} title={lk ?? o.tip} disabled={disabled || !!lk} onClick={() => set(o.v)}
            className={cx('grid h-7 w-8 place-items-center rounded-[8px] transition-colors', lk ? 'cursor-not-allowed! opacity-30' : disabled && 'cursor-default opacity-60',
              value === o.v ? o.on : cx('text-faint', !lk && !disabled && 'hover:text-ink'))}>
            <o.icon size={14} strokeWidth={2.4} />
          </button>
        )
      })}
    </div>
  )
}

/** 权限行的说明：自己没有这项时在前面加一句「你自己没有这个权限」；lossy = 改了以后回不到现在这格 */
export function lackNote(lack: boolean, desc?: ReactNode, lossy?: boolean): ReactNode {
  if (!lack) return desc
  return <><span className="font-semibold text-warn">{LACK}{lossy && '，改了就改不回来'}</span>{desc && <>{' · '}{desc}</>}</>
}
