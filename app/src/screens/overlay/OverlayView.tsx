import { HeadphoneOff, MicOff } from 'lucide-react'
import { useState } from 'react'
import type { OverlayPerson, OverlayState } from '../../lib/overlay'

/*
  覆盖层里显示的东西：一列头像 + 名字，说话的人头像外一圈强调色，闭麦 / 关闭声音的人带个红色小图标。
  盖在游戏画面上，不跟深浅色主题走：底色固定是半透明的深色、字是白的，所以这里直接写颜色。
*/

const MAX = 10
const PILL = 'rgba(20, 18, 22, 0.66)'
const RED = '#f0607e'

function Face({ p, size, accent }: { p: OverlayPerson; size: number; accent: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className="relative shrink-0 rounded-full transition-shadow duration-150"
      style={{ width: size, height: size, boxShadow: p.speaking ? `0 0 0 2px ${accent}, 0 0 10px 1px ${accent}` : `0 0 0 1.5px ${PILL}` }}>
      {p.avatar && !broken
        ? <img src={p.avatar} alt="" draggable={false} onError={() => setBroken(true)} className="size-full rounded-full object-cover" />
        : <span className="grid size-full place-items-center rounded-full font-bold" style={{ background: '#5b5560', color: '#fff', fontSize: size * 0.42 }}>{[...p.name][0]?.toUpperCase()}</span>}
    </span>
  )
}

export function OverlayView({ s, className }: { s: OverlayState; className?: string }) {
  const list = s.speakingOnly ? s.people.filter((p) => p.speaking) : s.people
  const right = s.corner.endsWith('r')
  const bottom = s.corner.startsWith('b')
  const shown = list.slice(0, MAX)
  return (
    <div className={'pointer-events-none absolute flex flex-col gap-1.5 p-1 ' + (className ?? '')}
      style={{ opacity: s.opacity, [bottom ? 'bottom' : 'top']: 0, [right ? 'right' : 'left']: 0, alignItems: right ? 'flex-end' : 'flex-start', justifyContent: bottom ? 'flex-end' : 'flex-start' }}>
      {shown.map((p) => (
        <div key={p.id} className="flex items-center gap-1.5">
          <Face p={p} size={30} accent={s.accent} />
          <span className="flex h-6 max-w-[200px] items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold"
            style={{ background: PILL, color: p.speaking ? '#fff' : 'rgba(255,255,255,0.82)' }}>
            <span className="truncate">{p.name}</span>
            {p.micOff && <MicOff size={12} className="shrink-0" style={{ color: RED }} />}
            {p.deaf && <HeadphoneOff size={12} className="shrink-0" style={{ color: RED }} />}
          </span>
        </div>
      ))}
      {list.length > MAX && (
        <span className="rounded-full px-2.5 py-0.5 font-mono text-[11.5px]" style={{ background: PILL, color: 'rgba(255,255,255,0.82)' }}>+ 还有 {list.length - MAX} 人</span>
      )}
    </div>
  )
}
