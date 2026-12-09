import { motion } from 'motion/react'
import { Check } from 'lucide-react'
import { Tip, cx } from '../../ui'

/** 选哪些身份组：建频道和「谁能看到」卡片都用。locked 里的置灰不能点（自己改不了它的权限），鼠标停上去看 lockedTip */
export function RolePicker({ roles, value, toggle, locked = [], lockedTip }: { roles: { id: string; name: string; colour?: string }[]; value: string[]; toggle: (id: string, on: boolean) => void; locked?: string[]; lockedTip?: string | ((id: string) => string) }) {
  if (!roles.length) return <div className="text-[12.5px] text-faint">服务器里还没有身份组，先去「服务器设置 → 身份组与权限」建一个。</div>
  return (
    <div className="flex flex-wrap gap-1.5">
      {roles.map((r) => {
        const on = value.includes(r.id)
        const off = locked.includes(r.id)
        const btn = (
          <motion.button type="button" key={r.id} whileTap={off ? undefined : { scale: 0.95 }} onClick={() => !off && toggle(r.id, !on)} aria-pressed={on} aria-disabled={off || undefined}
            className={cx('flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] font-semibold transition-colors', off ? 'bg-black/[0.04] text-faint opacity-55' : on ? 'bg-paper text-ink ring-2 ring-rose-line' : 'bg-black/[0.04] text-sub hover:bg-black/[0.07]')}>
            <span className="size-2.5 rounded-full" style={{ background: r.colour ?? '#b5b0aa' }} />{r.name}
            {on && !off && <Check size={13} className="text-rose" />}
          </motion.button>
        )
        return off && lockedTip ? <Tip key={r.id} label={typeof lockedTip === 'function' ? lockedTip(r.id) : lockedTip}>{btn}</Tip> : btn
      })}
    </div>
  )
}
