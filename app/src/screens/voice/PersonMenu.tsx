import type { ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { VolumeX } from 'lucide-react'
import { getSettings, setSettings, useSettings } from '../../lib/settings'
import { cx } from '../../ui'

/* 语音里右键某个人：单独调他的音量（0–200%），或者只在本机把他静音 */

export function PersonMenu({ id, name, disabled, children, className }: { id: string; name: string; disabled?: boolean; children: ReactNode; className?: string }) {
  const s = useSettings()
  if (disabled) return <div className={className}>{children}</div>
  const vol = s.userVolumes[id] ?? 1
  const muted = !!s.userMutes[id]
  const setVol = (v: number) => setSettings({ userVolumes: { ...getSettings().userVolumes, [id]: v } })
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div className={className} />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50 outline-none">
          <ContextMenu.Popup className="raised w-60 origin-[var(--transform-origin)] rounded-[18px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="truncate px-2.5 pt-1.5 pb-2 text-[13.5px] font-bold">{name}</div>
            <div className="well rounded-[13px] px-3 py-2.5">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] text-faint"><span>音量</span><span className="tabular-nums">{Math.round(vol * 100)}%</span></div>
              <input type="range" aria-label={`${name} 的音量`} min={0} max={2} step={0.01} value={vol} disabled={muted}
                onChange={(e) => setVol(+e.target.value)} onDoubleClick={() => setVol(1)} className="h-1.5 w-full cursor-pointer accent-[var(--color-rose)] disabled:opacity-40" />
            </div>
            <ContextMenu.Item closeOnClick={false} onClick={() => setSettings({ userMutes: { ...getSettings().userMutes, [id]: !muted } })}
              className={cx('mt-1.5 flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] outline-none select-none data-highlighted:bg-rose-soft data-highlighted:text-rose-deep', muted ? 'text-rose-deep' : 'text-ink')}>
              <VolumeX size={15} />{muted ? '取消本机静音' : '在本机静音'}
            </ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
