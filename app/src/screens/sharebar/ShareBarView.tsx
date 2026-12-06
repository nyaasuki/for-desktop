import { ChevronUp, Volume2 } from 'lucide-react'
import { clock, cx } from '../../ui'

/*
  共享中的小条：屏幕顶部居中，单独一个透明小窗口（不进任务栏、不抢焦点、不会被共享出去）。
  展开：红点 · 正在共享 · 共享的东西 · 时长 · 停止 · 收起；收起后只剩红点和时长，点一下再展开。
*/

export type ShareBarState = { name: string; kind: 'window' | 'screen'; audio: boolean; since: number; collapsed: boolean }

export function ShareBarView({ s, now, onStop, onToggle }: { s: ShareBarState; now: number; onStop: () => void; onToggle: () => void }) {
  const time = clock(now - s.since)
  const dot = (
    <span className="relative grid size-4 shrink-0 place-items-center">
      <span className="absolute size-2 animate-ping rounded-full bg-rose/60" />
      <span className="relative size-2 rounded-full bg-rose" />
    </span>
  )
  if (s.collapsed) {
    return (
      <button type="button" onClick={onToggle} aria-label="展开共享提示" title="正在共享，点一下展开"
        className="raised flex h-7 items-center gap-1.5 rounded-full pr-3 pl-2 text-ink hover:brightness-[1.03]">
        {dot}
        <span className="font-mono text-[11.5px] leading-none font-semibold tabular-nums">{time}</span>
      </button>
    )
  }
  return (
    <div className="raised flex h-9 max-w-[380px] items-center gap-2 rounded-full pr-1 pl-2.5 text-ink">
      {dot}
      <span className="shrink-0 text-[12.5px] font-bold">正在共享</span>
      <span className="flex min-w-0 items-center gap-1 text-[12.5px] text-sub">
        <span className="min-w-0 truncate">{s.name}</span>
        {s.audio && <Volume2 size={12} className="shrink-0 text-faint" aria-label="含声音" />}
      </span>
      <span className="shrink-0 font-mono text-[11.5px] font-semibold text-faint tabular-nums">{time}</span>
      <button type="button" onClick={onStop} className="h-7 shrink-0 rounded-full bg-rose px-3 text-[12px] font-bold text-white hover:brightness-105">停止</button>
      <button type="button" onClick={onToggle} aria-label="收起" title="收起"
        className={cx('grid size-7 shrink-0 place-items-center rounded-full text-faint hover:bg-black/[0.05] hover:text-ink')}>
        <ChevronUp size={16} />
      </button>
    </div>
  )
}
