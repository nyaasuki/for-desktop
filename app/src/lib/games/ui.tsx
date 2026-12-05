import { useState } from 'react'
import { Gamepad2 } from 'lucide-react'
import { cx, useNow } from '../../ui'
import { activityText, activityVerb, type Activity } from './index'

/** 玩了多久，像 Discord 那样带秒：「0:42」「52:17」「1:02:03」。时间不对（在未来、格式坏了）就是空的 */
export function playedFor(startedAt: string | undefined, now: number) {
  const t = startedAt ? Date.parse(startedAt) : NaN
  if (!Number.isFinite(t)) return ''
  const total = Math.max(0, Math.floor((now - t) / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** 每秒走的计时（单独一个组件，只有它每秒重画） */
function PlayedClock({ startedAt }: { startedAt: string }) {
  const now = useNow(1000)
  const text = playedFor(startedAt, now)
  if (!text) return null
  return (
    <div className="mt-0.5 flex items-center gap-1 font-mono text-[10.5px] text-mint tabular-nums" title={`从 ${new Date(startedAt).toLocaleString()} 开始`}>
      <Gamepad2 size={11} className="shrink-0" />{text}
    </div>
  )
}

/** 一行的「🎮 正在玩 XXX」，成员栏、用户卡、私信标题用 */
export function ActivityLine({ a, className }: { a: Activity; className?: string }) {
  return (
    <span className={cx('flex min-w-0 items-center gap-1', className)} title={activityText(a)}>
      <Gamepad2 size={12} className="shrink-0 text-rose" />
      <span className="truncate">{activityText(a)}</span>
    </span>
  )
}

/** 资料弹窗里的大一点的卡片：商店小图 + 名字 + 玩了多久 */
export function ActivityCard({ a }: { a: Activity }) {
  const [broken, setBroken] = useState(false)
  const img = a.icon_url && !broken
  return (
    <div className="well flex items-center gap-2.5 rounded-[13px] p-2">
      {img
        ? <img src={a.icon_url} alt="" onError={() => setBroken(true)} className="h-[34px] w-[90px] shrink-0 rounded-lg object-cover" />
        : <span className="grid size-[34px] shrink-0 place-items-center rounded-lg bg-rose-soft text-rose-deep"><Gamepad2 size={18} /></span>}
      <div className="min-w-0 leading-tight">
        <div className="font-mono text-[10.5px] text-faint">{activityVerb[a.type ?? 'Playing'] ?? '正在玩'}</div>
        <div className="truncate text-[13px] font-semibold">{a.name}</div>
        {a.started_at && <PlayedClock startedAt={a.started_at} />}
      </div>
    </div>
  )
}
