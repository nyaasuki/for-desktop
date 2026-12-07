import { useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Volume2, VolumeX } from 'lucide-react'
import { getSettings, setSettings, useSettings } from '../../lib/settings'
import { usePhone } from '../../lib/layout'
import { useLongPress } from '../../lib/longpress'
import { Sheet } from '../../components/Sheet'
import { useVoice } from '../../lib/voice/voice'
import { useStreamSound } from '../../lib/voice/streamSound'
import { MusicMark, cx } from '../../ui'

/* 语音里右键某个人：单独调他的音量（0–200%），或者只在本机把他静音；他在带声音直播时，还能开关、调他的直播声音。
   手指设备上是长按，从底部升起面板 */

export function PersonMenu({ id, name, disabled, children, className }: { id: string; name: string; disabled?: boolean; children: ReactNode; className?: string }) {
  const s = useSettings()
  // 缩减版的长按面板只在手机布局用；触屏的电脑布局（iPad 横屏、Windows 平板）照旧用完整的右键菜单（长按也能打开）
  const touch = usePhone()
  const [sheet, setSheet] = useState(false)
  const press = useLongPress(() => setSheet(true), touch && !disabled)
  const ss = useStreamSound(id)
  const streaming = useVoice().streamAudio.includes(id)
  // 他在放背景音乐时多一段：单独调他的背景音乐音量，或者只关掉他的背景音乐（说话照常听）
  const playing = useVoice().music.includes(id)
  const mVol = s.musicVolumes[id] ?? 1
  const mOff = !!s.musicMutes[id]
  const setMVol = (v: number) => setSettings({ musicVolumes: { ...getSettings().musicVolumes, [id]: v } })
  const toggleMusic = () => setSettings({ musicMutes: { ...getSettings().musicMutes, [id]: !mOff } })
  // 关掉过他的背景音乐时，他没在放也留着这一段，随时能改回来（不然要等他再放歌才找得到入口）
  const showMusic = playing || mOff
  if (disabled) return <div className={className}>{children}</div>
  const vol = s.userVolumes[id] ?? 1
  const muted = !!s.userMutes[id]
  const setVol = (v: number) => setSettings({ userVolumes: { ...getSettings().userVolumes, [id]: v } })
  const toggleMute = () => setSettings({ userMutes: { ...getSettings().userMutes, [id]: !muted } })
  if (touch) return (
    <>
      <div className={className} {...press}>{children}</div>
      <Sheet open={sheet} onClose={() => setSheet(false)} label={name}>
        <div className="truncate px-5 pb-2 text-[17px] font-bold">{name}</div>
        <div className="well mx-4 rounded-[16px] px-4 py-3.5">
          <div className="mb-2 flex items-center justify-between text-[13px] text-sub"><span>{streaming || showMusic ? '说话音量' : '音量'}</span><span className="font-mono tabular-nums">{Math.round(vol * 100)}%</span></div>
          <input type="range" aria-label={`${name} 的音量`} min={0} max={2} step={0.05} value={vol} disabled={muted}
            onChange={(e) => setVol(+e.target.value)} className="h-2 w-full accent-[var(--color-rose)] disabled:opacity-40" />
        </div>
        <button onClick={toggleMute} className={cx('mt-1 flex h-12 w-full items-center gap-3.5 px-5 text-left text-[15px] active:bg-black/[0.04]', muted ? 'text-rose-deep' : 'text-ink')}>
          <span className="grid size-6 shrink-0 place-items-center"><VolumeX size={20} /></span>{muted ? '取消本机静音' : '在本机静音'}
        </button>
        {showMusic && (
          <>
            <div className="well mx-4 mt-2 rounded-[16px] px-4 py-3.5">
              <div className="mb-2 flex items-center justify-between text-[13px] text-sub"><span>背景音乐音量</span><span className="font-mono tabular-nums">{mOff ? '关' : `${Math.round(mVol * 100)}%`}</span></div>
              <input type="range" aria-label={`${name} 的背景音乐音量`} min={0} max={2} step={0.05} value={mVol} disabled={mOff}
                onChange={(e) => setMVol(+e.target.value)} className="h-2 w-full accent-[var(--color-rose)] disabled:opacity-40" />
            </div>
            <button onClick={toggleMusic} className={cx('mt-1 flex h-12 w-full items-center gap-3.5 px-5 text-left text-[15px] active:bg-black/[0.04]', mOff ? 'text-(--color-music)' : 'text-ink')}>
              <span className="grid size-6 shrink-0 place-items-center"><MusicMark size={20} off={!mOff} color="text-current" /></span>{mOff ? '重新听他的背景音乐' : '不听他的背景音乐'}
            </button>
          </>
        )}
        {streaming && (
          <>
            <div className="well mx-4 mt-2 rounded-[16px] px-4 py-3.5">
              <div className="mb-2 flex items-center justify-between text-[13px] text-sub"><span>直播音量</span><span className="font-mono tabular-nums">{ss.on ? `${Math.round(ss.vol * 100)}%` : '关'}</span></div>
              <input type="range" aria-label={`${name} 的直播音量`} min={0} max={2} step={0.05} value={ss.vol} disabled={!ss.on}
                onChange={(e) => ss.setVol(+e.target.value)} className="h-2 w-full accent-[var(--color-rose)] disabled:opacity-40" />
            </div>
            <button onClick={ss.toggle} className="mt-1 flex h-12 w-full items-center gap-3.5 px-5 text-left text-[15px] text-ink active:bg-black/[0.04]">
              <span className="grid size-6 shrink-0 place-items-center">{ss.on ? <VolumeX size={20} /> : <Volume2 size={20} />}</span>{ss.on ? '关闭直播声音' : '打开直播声音'}
            </button>
          </>
        )}
      </Sheet>
    </>
  )
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div className={className} />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal className="relative z-50">
        <ContextMenu.Positioner className="z-50 outline-none">
          <ContextMenu.Popup className="raised w-60 origin-[var(--transform-origin)] rounded-[18px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="truncate px-2.5 pt-1.5 pb-2 text-[13.5px] leading-5 font-bold">{name}</div>
            <div className="well rounded-[13px] px-3 py-2.5">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] leading-4 text-faint"><span>{streaming || showMusic ? '说话音量' : '音量'}</span><span className="tabular-nums">{Math.round(vol * 100)}%</span></div>
              <input type="range" aria-label={`${name} 的音量`} min={0} max={2} step={0.01} value={vol} disabled={muted}
                onChange={(e) => setVol(+e.target.value)} onDoubleClick={() => setVol(1)} className="h-1.5 w-full cursor-pointer accent-[var(--color-rose)] disabled:opacity-40" />
            </div>
            <ContextMenu.Item closeOnClick={false} onClick={toggleMute}
              className={cx('mt-1.5 flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] outline-none select-none data-highlighted:bg-rose-soft data-highlighted:text-rose-deep', muted ? 'text-rose-deep' : 'text-ink')}>
              <VolumeX size={16} />{muted ? '取消本机静音' : '在本机静音'}
            </ContextMenu.Item>
            {showMusic && (
              <>
                <div className="well mt-1.5 rounded-[13px] px-3 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] leading-4 text-faint"><span>背景音乐音量</span><span className="tabular-nums">{mOff ? '关' : `${Math.round(mVol * 100)}%`}</span></div>
                  <input type="range" aria-label={`${name} 的背景音乐音量`} min={0} max={2} step={0.01} value={mVol} disabled={mOff}
                    onChange={(e) => setMVol(+e.target.value)} onDoubleClick={() => setMVol(1)} className="h-1.5 w-full cursor-pointer accent-[var(--color-rose)] disabled:opacity-40" />
                </div>
                <ContextMenu.Item closeOnClick={false} onClick={toggleMusic}
                  className={cx('mt-1.5 flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] outline-none select-none data-highlighted:bg-rose-soft data-highlighted:text-rose-deep', mOff ? 'text-(--color-music)' : 'text-ink')}>
                  <MusicMark size={16} off={!mOff} color="text-current" />{mOff ? '重新听他的背景音乐' : '不听他的背景音乐'}
                </ContextMenu.Item>
              </>
            )}
            {streaming && (
              <>
                <div className="well mt-1.5 rounded-[13px] px-3 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] leading-4 text-faint"><span>直播音量</span><span className="tabular-nums">{ss.on ? `${Math.round(ss.vol * 100)}%` : '关'}</span></div>
                  <input type="range" aria-label={`${name} 的直播音量`} min={0} max={2} step={0.01} value={ss.vol} disabled={!ss.on}
                    onChange={(e) => ss.setVol(+e.target.value)} onDoubleClick={() => ss.setVol(1)} className="h-1.5 w-full cursor-pointer accent-[var(--color-rose)] disabled:opacity-40" />
                </div>
                <ContextMenu.Item closeOnClick={false} onClick={ss.toggle}
                  className="mt-1.5 flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-ink outline-none select-none data-highlighted:bg-rose-soft data-highlighted:text-rose-deep">
                  {ss.on ? <VolumeX size={16} /> : <Volume2 size={16} />}{ss.on ? '关闭直播声音' : '打开直播声音'}
                </ContextMenu.Item>
              </>
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
