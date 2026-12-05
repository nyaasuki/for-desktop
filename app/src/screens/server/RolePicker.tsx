import { motion } from 'motion/react'
import { Check } from 'lucide-react'
import { cx } from '../../ui'

/** 选哪些身份组：建频道和「谁能看到」卡片都用 */
export function RolePicker({ roles, value, toggle }: { roles: { id: string; name: string; colour?: string }[]; value: string[]; toggle: (id: string, on: boolean) => void }) {
  if (!roles.length) return <div className="text-[12.5px] text-faint">服务器里还没有身份组，先去「服务器设置 → 身份组与权限」建一个。</div>
  return (
    <div className="flex flex-wrap gap-1.5">
      {roles.map((r) => {
        const on = value.includes(r.id)
        return (
          <motion.button type="button" key={r.id} whileTap={{ scale: 0.95 }} onClick={() => toggle(r.id, !on)} aria-pressed={on}
            className={cx('flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] font-semibold transition-colors', on ? 'bg-paper text-ink ring-2 ring-rose-line' : 'bg-black/[0.04] text-sub hover:bg-black/[0.07]')}>
            <span className="size-2.5 rounded-full" style={{ background: r.colour ?? '#b5b0aa' }} />{r.name}
            {on && <Check size={13} className="text-rose" />}
          </motion.button>
        )
      })}
    </div>
  )
}
