import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Tooltip } from '@base-ui/react/tooltip'

/* 和原型（prototype/ui/src/ui.tsx）同一套基础组件 */

export const spring = { type: 'spring', stiffness: 500, damping: 34, mass: 0.8 } as const
export const soft = { type: 'spring', stiffness: 280, damping: 30 } as const
export const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ')
export const now = () => new Date().toTimeString().slice(0, 5)

/* ---------- primitives ---------- */

export type Presence = 'Online' | 'Idle' | 'Focus' | 'Busy' | 'Invisible'
export const presenceColor: Record<Presence, string> = { Online: '#3aa57a', Idle: '#d99a2b', Focus: '#5b8def', Busy: '#e0567a', Invisible: '#b5b0aa' }
export const presenceText: Record<Presence, string> = { Online: '在线', Idle: '离开', Focus: '专注', Busy: '请勿打扰', Invisible: '离线' }

const tints = ['#f4b3c3', '#f3d29a', '#d6c6f2', '#acdcd5', '#f7e0a8', '#d9c9e8', '#c7e3c9', '#cde0e8', '#f1d1c5', '#c9d8f2']
/** 没头像时按 id 选一个暖色底 */
export const tintFor = (id: string) => tints[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % tints.length]

/** 圆头像：有图用图，没有就显示名字第一个字；右下角在线状态点 */
export function Avatar({ id, name, src, size = 36, presence, speaking }: { id: string; name: string; src?: string; size?: number; presence?: Presence; speaking?: boolean }) {
  const [broken, setBroken] = useState(false)
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <AnimatePresence>
        {speaking && (
          <motion.div key="ripple" className="pointer-events-none absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
            <span className="ripple" />
            <span className="ripple" style={{ animationDelay: '0.6s' }} />
            <span className="absolute -inset-[2px] rounded-full ring-[1.5px] ring-rose" />
          </motion.div>
        )}
      </AnimatePresence>
      {src && !broken ? (
        <img src={src} alt="" draggable={false} onError={() => setBroken(true)} className="relative size-full rounded-full object-cover" />
      ) : (
        <div className="relative grid size-full place-items-center rounded-full font-bold" style={{ background: tintFor(id), color: '#3b3330', fontSize: size * 0.42 }}>
          {[...name][0]?.toUpperCase()}
        </div>
      )}
      {presence && size >= 26 && <div className="absolute right-0 bottom-0 rounded-full" style={{ width: size * 0.28, height: size * 0.28, background: presenceColor[presence], boxShadow: '0 0 0 2px #eeece9' }} />}
    </div>
  )
}



export function Tip({ label, side = 'top', children }: { label: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={<span className="inline-flex" />}>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={10} className="z-[80]">
          <Tooltip.Popup className="raised origin-[var(--transform-origin)] rounded-xl px-3 py-1.5 text-[13px] font-semibold text-sub transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.3)] data-starting-style:scale-75 data-starting-style:opacity-0 data-ending-style:scale-90 data-ending-style:opacity-0">
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** 实体按键：按下有下沉感，激活时保持凹陷并亮起 LED。
 *  其余属性和 ref 直接给里面的 <button>，所以可以当 Base UI 的 Trigger 用：<Popover.Trigger render={<Key …/>} /> */
type KeyProps = {
  label: string; on?: boolean; led?: boolean; tone?: 'rose'; size?: number; side?: 'top' | 'bottom' | 'right' | 'left'; children: ReactNode; className?: string
  ref?: Ref<HTMLButtonElement>
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className' | 'style' | 'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart'>
export function Key({ label, on, led, tone, size = 34, side, children, className, ...rest }: KeyProps) {
  return (
    <Tip label={label} side={side}>
      <motion.button
        {...rest}
        aria-label={label}
        aria-pressed={on}
        whileTap={{ scale: 0.93 }}
        transition={spring}
        className={cx('relative grid place-items-center rounded-[11px] transition-[background,box-shadow,color] duration-150',
          on ? 'pressed text-rose-deep' : tone === 'rose' ? 'text-white hover:brightness-105' : 'text-sub hover:bg-black/[0.05] hover:text-ink', className)}
        style={{ width: size, height: size, ...(tone === 'rose' && !on ? { background: '#e0567a' } : {}) }}
      >
        {children}
        {led && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-rose" />}
      </motion.button>
    </Tip>
  )
}

/** 刻字式分组标题：文字 + 细线 */
export function Label({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-1.5 py-1.5">
      <span className="text-[12px] font-semibold tracking-wide text-faint">{children}</span>
      <span className="h-px flex-1 bg-gradient-to-r from-dim to-transparent" />
      {right}
    </div>
  )
}

/** 点阵波形 */
export function DotWave({ live, cols = 26 }: { live: boolean; cols?: number }) {
  const [lv, setLv] = useState<number[]>(() => Array(cols).fill(0))
  useEffect(() => {
    if (!live) { setLv(Array(cols).fill(0)); return }
    const t = setInterval(() => setLv((p) => p.map((_, i) => {
      const base = Math.abs(Math.sin(Date.now() / 260 + i * 0.55)) * 3.2 + Math.random() * 2.2
      return Math.min(5, Math.round(base))
    })), 110)
    return () => clearInterval(t)
  }, [live, cols])
  return (
    <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${cols}, 3px)` }} aria-hidden="true">
      {Array.from({ length: 5 }).flatMap((_, r) => lv.map((v, c) => (
        <i key={r + '-' + c} className="block size-[3px] rounded-full transition-colors duration-100"
          style={{ background: 5 - r <= v ? (r < 2 ? '#e0567a' : '#e88aa3') : 'color-mix(in srgb, var(--color-ink) 10%, transparent)' }} />
      )))}
    </div>
  )
}

/** 数字翻滚 */
export function Roll({ value, className }: { value: string | number; className?: string }) {
  return (
    <span className={cx('relative inline-flex h-[1.2em] overflow-hidden tabular-nums', className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={value} initial={{ y: '100%', opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: '-100%', opacity: 0 }} transition={spring}>{value}</motion.span>
      </AnimatePresence>
    </span>
  )
}


/** 直播中标记 */
export function Live({ solid }: { solid?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-[5px] px-1 pt-[3px] pb-[2px] font-mono text-[9.5px] leading-none font-bold',
      solid ? 'bg-rose px-1.5 py-[5px] text-white' : 'text-rose-deep ring-1 ring-rose-line')}>
      <span className={cx('size-[5px] animate-pulse rounded-full', solid ? 'bg-white' : 'bg-rose')} />LIVE
    </span>
  )
}

/** 通话时长 03:25 / 1:02:03 */
export const clock = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`
}

/** 每秒刷新一次的当前时间，给通话时长用 */
export function useNow(ms = 1000) {
  const [t, setT] = useState(Date.now())
  useEffect(() => { const i = setInterval(() => setT(Date.now()), ms); return () => clearInterval(i) }, [ms])
  return t
}
