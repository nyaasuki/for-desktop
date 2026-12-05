import { useState } from 'react'
import { Gamepad2 } from 'lucide-react'
import { cx, useNow } from '../../ui'
import { activityText, activityVerb, type Activity } from './index'

/** 玩了多久：「3 分钟」「1 小时 5 分」 */
export function playedFor(startedAt: string | undefined, now: number) {
  const t = startedAt ? Date.parse(startedAt) : NaN
  if (!Number.isFinite(t)) return ''
  const m = Math.max(0, Math.floor((now - t) / 60000))
  if (m < 1) return '刚刚开始'
  if (m < 60) return `${m} 分钟`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} 小时 ${m % 60} 分` : `${h} 小时`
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
  const now = useNow(30_000)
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
        {a.started_at && <div className="font-mono text-[10.5px] text-faint tabular-nums">{playedFor(a.started_at, now)}</div>}
      </div>
    </div>
  )
}
