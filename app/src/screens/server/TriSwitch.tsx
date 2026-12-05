import { Check, Slash, X } from 'lucide-react'
import { cx } from '../../ui'

/** 一项权限的三种状态：拒绝 / 继承（不管，照更低一层的设置）/ 允许 */
export type Tri = 'deny' | 'inherit' | 'allow'

export function TriSwitch({ value, set, label, disabled }: { value: Tri; set: (v: Tri) => void; label: string; disabled?: boolean }) {
  const opts: { v: Tri; icon: typeof X; tip: string; on: string }[] = [
    { v: 'deny', icon: X, tip: '拒绝', on: 'bg-rose text-white' },
    { v: 'inherit', icon: Slash, tip: '继承', on: 'bg-paper text-sub shadow-[0_1px_3px_rgb(60_50_40/.2)]' },
    { v: 'allow', icon: Check, tip: '允许', on: 'bg-mint text-white' },
  ]
  return (
    <div role="radiogroup" aria-label={label} className="well flex shrink-0 gap-0.5 rounded-[11px] p-[3px]">
      {opts.map((o) => (
        <button key={o.v} role="radio" aria-checked={value === o.v} aria-label={`${label}：${o.tip}`} title={o.tip} disabled={disabled} onClick={() => set(o.v)}
          className={cx('grid h-7 w-8 place-items-center rounded-[8px] transition-colors disabled:cursor-default disabled:opacity-60', value === o.v ? o.on : 'text-faint hover:text-ink')}>
          <o.icon size={14} strokeWidth={2.4} />
        </button>
      ))}
    </div>
  )
}
