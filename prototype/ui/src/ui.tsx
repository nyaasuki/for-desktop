import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Tooltip } from '@base-ui/react/tooltip'
import type { Person } from './data'

export const spring = { type: 'spring', stiffness: 500, damping: 34, mass: 0.8 } as const
export const soft = { type: 'spring', stiffness: 280, damping: 30 } as const
export const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ')
export const now = () => new Date().toTimeString().slice(0, 5)

export const tint: Record<string, string> = {
  me: '#f4b3c3', yuki: '#f3d29a', shigure: '#d6c6f2', yuudachi: '#acdcd5', hibiki: '#d8d5d0', ikazuchi: '#d8d5d0',
  inazuma: '#f7e0a8', akatsuki: '#d9c9e8', kongou: '#f0c4cf', haruna: '#c7e3c9', mutsuki: '#f3d9b5', kisaragi: '#e6cbe0',
  yayoi: '#cde0e8', uzuki: '#f1d1c5', satsuki: '#d6e2b8', nagatsuki: '#c9d8f2', fumizuki: '#f2c9b8', minazuki: '#d2e6df',
}
export const nameInk: Record<string, string> = { me: '#b8325a', yuki: '#a4681a', shigure: '#7350b8', yuudachi: '#1f7f72' }

/* ---------- primitives ---------- */

export function Tip({ label, side = 'top', children }: { label: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={<span className="inline-flex" />}>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={10}>
          <Tooltip.Popup className="raised origin-[var(--transform-origin)] rounded-xl px-3 py-1.5 text-[13px] font-semibold text-sub transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.3)] data-starting-style:scale-75 data-starting-style:opacity-0 data-ending-style:scale-90 data-ending-style:opacity-0">
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** 实体按键：按下有下沉感，激活时保持凹陷并亮起 LED */
export function Key({ label, onClick, on, led, tone, size = 34, side, children, className }: {
  label: string; onClick?: () => void; on?: boolean; led?: boolean; tone?: 'rose'; size?: number; side?: 'top' | 'bottom' | 'right' | 'left'; children: ReactNode; className?: string
}) {
  return (
    <Tip label={label} side={side}>
      <motion.button
        aria-label={label}
        aria-pressed={on}
        onClick={onClick}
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

export function Avatar({ p, size = 36, speaking }: { p: Person; size?: number; speaking?: boolean }) {
  const dot = { online: '#3aa57a', idle: '#d99a2b', dnd: '#e0567a', offline: '#b5b0aa' }[p.status]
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
      <div className="relative grid size-full place-items-center rounded-full font-bold"
        style={{ background: tint[p.id], color: '#3b3330', fontSize: size * 0.42, opacity: p.status === 'offline' ? 0.55 : 1 }}>
        {p.initial}
      </div>
      {size >= 26 && <div className="absolute right-0 bottom-0 rounded-full" style={{ width: size * 0.28, height: size * 0.28, background: dot, boxShadow: '0 0 0 2px #eeece9' }} />}
    </div>
  )
}

/** 刻字式分组标题：文字 + 细线 */
export function Label({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-1.5 py-1.5">
      <span className="text-[12px] font-semibold tracking-wide text-faint">{children}</span>
      <span className="h-px flex-1 bg-gradient-to-r from-[#d3d0cb] to-transparent" />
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
          style={{ background: 5 - r <= v ? (r < 2 ? '#e0567a' : '#e88aa3') : 'rgb(60 50 40 / .10)' }} />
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

/** 游戏图标占位：真实客户端里用 Steam / 游戏库的图标 */
export const gameArt: Record<string, [string, string]> = { elden: ['#d8b46a', '#6b5530'], stardew: ['#9fd17a', '#4f8ac9'] }
export function GameIcon({ id, size = 16 }: { id: string; size?: number }) {
  const [a, b] = gameArt[id] ?? ['#d8d5d0', '#a7a19a']
  return (
    <span className="relative shrink-0 overflow-hidden rounded-[4px] ring-1 ring-black/5" style={{ width: size, height: size, background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <span className="dots-ink absolute inset-0 opacity-60" style={{ backgroundSize: '3px 3px' }} />
    </span>
  )
}
export const played = (sec: number) => (sec < 3600 ? `${Math.floor(sec / 60)} 分` : `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`)

export const scenes = [
  ['#ffd1dc', '#f48fab', '#7cc6c9', '#5c8f5a'],
  ['#ffb86b', '#ff7a59', '#6b3f5f', '#4a2a44'],
  ['#bfe3f2', '#8fb8e8', '#5a7bb8', '#2f4a80'],
]
export function scene(seed: string) {
  const [a, b, c, d] = scenes[[...seed].reduce((n, ch) => n + ch.charCodeAt(0), 0) % scenes.length]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><circle cx="226" cy="74" r="26" fill="#fff6e6" opacity=".9"/><path d="M0 128 60 86l46 30 58-52 70 58 38-24 48 32v50H0z" fill="${c}"/><path d="M0 150 74 118l58 22 64-28 64 26 60-18v60H0z" fill="${d}"/></svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}


export const clock = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`
}

/** solid：放在画面上时用实心樱粉底，避免浅色描边在深色画面上像白框 */
export function Live({ solid }: { solid?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-[5px] px-1 pt-[3px] pb-[2px] font-mono text-[9.5px] leading-none font-bold',
      solid ? 'bg-rose px-1.5 py-[5px] text-white' : 'text-rose-deep ring-1 ring-[#f0b7c6]')}>
      <span className={cx('size-[5px] animate-pulse rounded-full', solid ? 'bg-white' : 'bg-rose')} />LIVE
    </span>
  )
}


/** 直播画面占位：一张像游戏截图的 SVG（金色天空、城堡剪影、血条） */
export function streamFrame() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6d99a"/><stop offset=".55" stop-color="#d79a5a"/><stop offset="1" stop-color="#5a3b2a"/></linearGradient>
<radialGradient id="sun" cx=".72" cy=".34" r=".35"><stop offset="0" stop-color="#fff4d6" stop-opacity=".95"/><stop offset="1" stop-color="#fff4d6" stop-opacity="0"/></radialGradient></defs>
<rect width="640" height="360" fill="url(#s)"/><rect width="640" height="360" fill="url(#sun)"/>
<path d="M0 250 90 200l70 30 90-70 80 60 60-30 110 70 140-50v200H0z" fill="#8a5a3c" opacity=".75"/>
<path d="M420 250v-60h10v-22h8v22h14v-40h10v40h14v-22h8v22h10v60z" fill="#3c2820"/>
<path d="M0 290 120 255l90 25 120-35 110 30 200-30v115H0z" fill="#3c2820"/>
<rect x="120" y="26" width="180" height="7" rx="3.5" fill="#00000055"/><rect x="120" y="26" width="132" height="7" rx="3.5" fill="#d8455e"/>
<rect x="120" y="38" width="140" height="5" rx="2.5" fill="#00000055"/><rect x="120" y="38" width="96" height="5" rx="2.5" fill="#5fb87d"/>
<circle cx="500" cy="318" r="16" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="2"/></svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}
