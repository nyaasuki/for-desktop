import { HeadphoneOff, MicOff } from 'lucide-react'
import { useState } from 'react'
import type { OverlayPerson, OverlayState } from '../../lib/overlay'

/*
  覆盖层里显示的东西：一列头像 + 名字，说话的人头像外一圈强调色，闭麦 / 关闭声音的人带个红色小图标。
  盖在游戏画面上，不跟深浅色主题走：底色固定是半透明的深色、字是白的，所以这里直接写颜色。
*/

const ROW = 36
const PILL = 'rgba(20, 18, 22, 0.66)'
const RED = '#f0607e'

function Face({ p, size, accent }: { p: OverlayPerson; size: number; accent: string }) {
  // 记的是哪张图坏了：换了头像就重新试
  const [broken, setBroken] = useState<string>()
  return (
    <span className="relative shrink-0 rounded-full transition-shadow duration-150"
      style={{ width: size, height: size, boxShadow: p.speaking ? `0 0 0 2px ${accent}, 0 0 10px 1px ${accent}` : `0 0 0 1.5px ${PILL}` }}>
      {p.avatar && broken !== p.avatar
        ? <img src={p.avatar} alt="" draggable={false} onError={() => setBroken(p.avatar)} className="size-full rounded-full object-cover" />
        : <span className="grid size-full place-items-center rounded-full font-bold" style={{ background: '#5b5560', color: '#fff', fontSize: size * 0.42 }}>{[...p.name][0]?.toUpperCase()}</span>}
    </span>
  )
}

/** 窗口比这个还窄（像素）时只显示头像：名字连一两个字都放不下了 */
const COMPACT_BELOW = 120

/** height 是能用的高度（像素），放不下的人收成「还有 N 人」；正在说话的人总是排得进来。width 给了且很窄时只显示头像 */
export function OverlayView({ s, height, width, className }: { s: OverlayState; height: number; width?: number; className?: string }) {
  const compact = width !== undefined && width < COMPACT_BELOW
  const list = s.speakingOnly ? s.people.filter((p) => p.speaking) : s.people
  const right = s.corner.endsWith('r')
  const bottom = s.corner.startsWith('b')
  const middle = s.corner.startsWith('m') // 左中 / 右中：上下都贴满，内容在竖直方向居中
  const fit = Math.max(1, Math.floor((height - 8) / ROW))
  const max = list.length > fit ? fit - 1 : fit // 留一行给「还有 N 人」
  let shown = list
  if (list.length > max) {
    // 先保证说话的人在里面，剩下的位置按原来的顺序（加入早的在前）补上，顺序不变
    const keep = new Set(list.filter((p) => p.speaking).slice(0, max).map((p) => p.id))
    for (const p of list) { if (keep.size >= max) break; keep.add(p.id) }
    shown = list.filter((p) => keep.has(p.id))
  }
  return (
    <div className={'pointer-events-none absolute flex max-w-full flex-col gap-1.5 p-1 ' + (className ?? '')}
      style={{ opacity: s.opacity, ...(middle ? { top: 0, bottom: 0 } : { [bottom ? 'bottom' : 'top']: 0 }), [right ? 'right' : 'left']: 0, alignItems: right ? 'flex-end' : 'flex-start', justifyContent: middle ? 'center' : bottom ? 'flex-end' : 'flex-start' }}>
      {shown.map((p) => (
        <div key={p.id} className="flex min-w-0 max-w-full items-center gap-1.5">
          <span className="relative flex shrink-0">
            <Face p={p} size={30} accent={s.accent} />
            {/* 只显示头像时，闭麦 / 关闭声音改成头像右下角的红色小标（14 的圆里放 10 的图标，差 4 居中不偏） */}
            {compact && (p.micOff || p.deaf) && (
              <span className="absolute bottom-0 right-0 grid size-3.5 place-items-center rounded-full" style={{ background: PILL }}>
                {p.deaf ? <HeadphoneOff size={10} style={{ color: RED }} /> : <MicOff size={10} style={{ color: RED }} />}
              </span>
            )}
          </span>
          {/* 游戏窗口很窄时整行跟着缩：名字先省略，头像和静音图标不缩 */}
          {!compact && <span className="flex h-6 min-w-0 max-w-[200px] items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold"
            style={{ background: PILL, color: p.speaking ? '#fff' : 'rgba(255,255,255,0.82)' }}>
            <span className="truncate">{p.name}</span>
            {p.micOff && <MicOff size={12} className="shrink-0" style={{ color: RED }} />}
            {p.deaf && <HeadphoneOff size={12} className="shrink-0" style={{ color: RED }} />}
          </span>}
        </div>
      ))}
      {list.length > shown.length && (
        <span className="rounded-full px-2.5 py-0.5 font-mono text-[11.5px]" style={{ background: PILL, color: 'rgba(255,255,255,0.82)' }}>{compact ? `+${list.length - shown.length}` : `+ 还有 ${list.length - shown.length} 人`}</span>
      )}
    </div>
  )
}
