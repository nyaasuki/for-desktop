import type { ComponentType } from 'react'
import { Hash, Megaphone, MessagesSquare, Volume2 } from 'lucide-react'

/*
  频道图标（# / 喇叭 / 公告 / 论坛），私密频道右上角挖一个缺口放小锁，照 Discord 的带锁 #。
  缺口用 CSS mask 挖（不是盖一块底色），所以放在选中条、未读底色、深浅色上都对。
  锁的大小和位置都取整数 CSS 像素，挖口和锁之间留 1.5px 空隙。
*/

export type GlyphKind = 'text' | 'voice' | 'ann' | 'forum'
const ICONS: Record<GlyphKind, ComponentType<{ size?: number; className?: string; style?: React.CSSProperties }>> = { text: Hash, voice: Volume2, ann: Megaphone, forum: MessagesSquare }

/** 锁的边长：16 的图标配 9，18 配 10，22 配 12；锁往右上伸出图标框 1px（和 Discord 一样压在角上） */
const lockSize = (s: number) => (s >= 22 ? 12 : s >= 18 ? 10 : 9)
const OUT = 1

const rr = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`

const masks = new Map<number, string>()
function maskFor(s: number) {
  let m = masks.get(s)
  if (!m) {
    const L = lockSize(s), g = 1.5
    // 锁占右上角 L×L（贴边），缺口比锁大一圈 g；锁身在下半部分，上半部分只有锁梁，缺口也只挖到锁梁外沿
    const x = s - L + OUT - g, y = -OUT - g
    const hole = rr(x, y, L + g * 2, L + g * 2, 2.5)
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${s}' height='${s}' viewBox='0 0 ${s} ${s}'><path fill-rule='evenodd' d='M0 0H${s}V${s}H0Z${hole}'/></svg>`
    m = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
    masks.set(s, m)
  }
  return m
}

export function Lock9({ size }: { size: number }) {
  // 9×9 网格画的小锁：锁梁（描边）+ 实心锁身，按 size 等比放大
  return (
    <svg width={size} height={size} viewBox="0 0 9 9" aria-hidden className="absolute" style={{ top: -OUT, right: -OUT }}>
      <path d="M2.4 4.2V2.9a2.1 2.1 0 0 1 4.2 0v1.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <rect x="0.6" y="4" width="7.8" height="5" rx="1.3" fill="currentColor" />
    </svg>
  )
}

export function ChannelGlyph({ kind, size, locked, className }: { kind: GlyphKind; size: number; locked?: boolean; className?: string }) {
  const Icon = ICONS[kind]
  if (!locked) return <span className={className}><Icon size={size} /></span>
  const m = maskFor(size)
  return (
    <span className={className} title="私密频道" aria-label="私密频道">
      <span className="relative block" style={{ width: size, height: size }}>
        <Icon size={size} style={{ display: 'block', maskImage: m, WebkitMaskImage: m, maskSize: '100% 100%', WebkitMaskSize: '100% 100%' }} />
        <Lock9 size={lockSize(size)} />
      </span>
    </span>
  )
}
