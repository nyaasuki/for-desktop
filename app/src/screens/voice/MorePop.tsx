import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { Check, Ellipsis, Info, MonitorUp, Music2, TriangleAlert, Video, VideoOff, X } from 'lucide-react'
import { useSettings } from '../../lib/settings'
import { toggleCamera, toggleShare, useVoice } from '../../lib/voice/voice'
import { bgmSupported, clearBgmError, listBgmSources, setBgmVolume, sourceName, startBgm, stopBgm, useBgm, type BgmSource } from '../../lib/voice/bgm'
import { cx, tintFor } from '../../ui'
import { isMacApp } from '../../lib/native'
import { Pop } from './AudioPop'
import { SOFT_LONG } from './SoftBadge'

/* 通话卡上「⋯」更多（摄像头、共享屏幕，左键或右键打开）和「♪」背景音乐（右键打开）的面板 */

export function MorePop({ trigger }: { trigger: ReactElement }) {
  const v = useVoice()
  const s = useSettings()
  return (
    <Pop trigger={trigger} icon={<Ellipsis size={14} />} title="更多" pressOpens>
      <Row icon={v.camera ? <Video size={16} /> : <VideoOff size={16} />} on={v.camera} title="摄像头"
        desc={!v.canVideo ? '这里不能开摄像头' : v.camera ? '开着，别人能看到你' : '关着'} disabled={!v.canVideo && !v.camera} onClick={() => void toggleCamera()} />
      <Row icon={<MonitorUp size={16} />} on={v.sharing} title="共享屏幕"
        desc={!v.canVideo && !v.sharing ? '这里不能共享屏幕' : v.sharing ? `共享中${s.shareAudio ? ' · 含声音' : ''}${v.shareSoftware ? ' · 软件编码' : ''}` : '整个屏幕或一个窗口'} disabled={!v.canVideo && !v.sharing} onClick={() => void toggleShare()} />
      {v.sharing && v.shareSoftware && <div className="mt-1 flex items-start gap-1.5 rounded-[10px] bg-warn-soft px-2.5 py-1.5 text-[11.5px] leading-relaxed text-warn"><TriangleAlert size={13} className="mt-[3px] shrink-0" /><span className="min-w-0 flex-1">{SOFT_LONG}</span></div>}
    </Pop>
  )
}

function Row({ icon, on, title, desc, disabled, onClick }: { icon: ReactNode; on: boolean; title: string; desc: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={onClick}
      className={cx('flex w-full items-center gap-2.5 rounded-[12px] px-2 py-2 text-left outline-none transition-colors hover:bg-black/[0.05] focus-visible:bg-black/[0.05] disabled:cursor-not-allowed! disabled:opacity-50 disabled:hover:bg-transparent', on && 'bg-black/[0.05]')}>
      <span className={cx('grid size-8 shrink-0 place-items-center rounded-[10px]', on ? 'bg-rose-soft text-rose-deep' : 'bg-black/[0.05] text-sub')}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-ink">{title}</span>
        <span className={cx('block truncate text-[11px]', on ? 'text-rose-deep' : 'text-faint')}>{desc}</span>
      </span>
      <span className={cx('relative h-[18px] w-8 shrink-0 rounded-full transition-colors', on ? 'bg-rose' : 'bg-dim')}>
        <span className={cx('absolute top-[2px] size-[14px] rounded-full bg-white shadow transition-[left]', on ? 'left-[16px]' : 'left-[2px]')} />
      </span>
    </button>
  )
}

export function BgmPop({ trigger, open, setOpen }: { trigger: ReactElement; open: boolean; setOpen: (v: boolean) => void }) {
  const b = useBgm()
  const s = useSettings()
  const [list, setList] = useState<BgmSource[] | null>(null)
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => { void bgmSupported().then(setOk) }, [])
  // 面板开着时每 2 秒刷新一次（看谁在出声）
  useEffect(() => {
    if (!open || ok === false) return
    let dead = false
    const load = () => listBgmSources().then((x) => { if (!dead) setList(x) }).catch(() => { if (!dead) setList([]) })
    void load()
    const t = setInterval(load, 2000)
    return () => { dead = true; clearInterval(t) }
  }, [open, ok])
  const cur = b.on || b.starting ? b.exe.toLowerCase() : ''
  const pct = Math.round(s.bgmVolume * 100)
  return (
    <Pop trigger={trigger} icon={<Music2 size={14} />} title="背景音乐" value={s.bgmVolume} open={open} onOpenChange={setOpen} width={272}>
      <div className="px-0.5 text-[11.5px] leading-5 text-faint">把一个软件的声音放进通话，大家都能听到。</div>
      {ok === false ? (
        <div className="mt-2 rounded-[10px] bg-warn-soft px-2.5 py-2 text-[12px] leading-relaxed text-warn">{isMacApp ? '要 macOS 14.2 或更新才能用。' : '这台电脑用不了：要 Windows 11。'}</div>
      ) : (
        <>
          <div className="mt-2 mb-0.5 px-1 text-[11px] leading-4 font-semibold tracking-wide text-faint">声音来源</div>
          <div className="max-h-[min(188px,28vh)] overflow-y-auto">
            {list === null ? <div className="px-2 py-2 text-[12px] text-faint">读取中…</div>
              : list.length === 0 ? <div className="px-2 py-2 text-[12px] leading-relaxed text-faint">没有正在放声音的软件。先在播放器里放一首歌。</div>
              : list.map((x) => {
                const sel = cur === x.exe.toLowerCase()
                const name = sourceName(x.exe, x.name)
                return (
                  <button key={x.exe} type="button" title={x.path} onClick={() => { if (!sel) void startBgm(x) }}
                    className={cx('flex w-full items-center gap-2.5 rounded-[11px] px-1 py-1 text-left outline-none transition-colors hover:bg-black/[0.05] focus-visible:bg-black/[0.05]', sel && 'bg-black/[0.05]')}>
                    <AppIcon src={x} name={name} sel={sel} />
                    <span className={cx('min-w-0 flex-1 truncate text-[13px]', sel ? 'font-semibold text-ink' : 'text-sub')}>{name}</span>
                    {x.playing ? <Bars /> : <span className="shrink-0 text-[11px] text-faint">没出声</span>}
                    <span className="grid size-4 shrink-0 place-items-center">{sel && (b.starting ? <span className="size-2 animate-pulse rounded-full bg-rose" /> : <Check size={14} className="text-rose" />)}</span>
                  </button>
                )
              })}
          </div>
          <div className="mt-2 border-t border-edge pt-2.5">
            <div className="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold tracking-wide text-faint"><span>大家听到的音量</span></div>
            <div className="relative px-0.5 py-1.5">
              <input type="range" aria-label="背景音乐音量" min={0} max={1} step={0.01} value={s.bgmVolume}
                onChange={(e) => setBgmVolume(+e.target.value)} onDoubleClick={() => setBgmVolume(0.3)}
                className="crop-range relative z-[1] h-1.5 w-full cursor-pointer"
                style={{ background: `linear-gradient(to right, var(--color-rose) ${pct}%, var(--color-rose-pale) ${pct}%)` }} />
              {/* 「默认 30%」对着滑块在 30% 时的中心（滑块宽 16） */}
              <div className="relative mt-1 flex justify-between font-mono text-[10px] text-faint"><span>0</span><span className="absolute left-[calc(8px+(100%-16px)*0.3)] -ml-8 w-16 text-center">默认 30%</span><span>100%</span></div>
            </div>
          </div>
          {b.held && b.on && <div className="mt-1.5 flex items-start gap-1.5 rounded-[10px] bg-warn-soft px-2.5 py-1.5 text-[11.5px] leading-relaxed text-warn"><TriangleAlert size={13} className="mt-px shrink-0" />共享屏幕带着系统声音，里面已经有音乐了，背景音乐先静音。</div>}
          {/* 选的程序关了：Rust 每秒找一次同名程序，重开就自动接上 */}
          {b.away && b.on && !b.held && <div className="mt-1.5 flex items-start gap-1.5 rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 text-[11.5px] leading-relaxed text-sub"><Info size={13} className="mt-px shrink-0 text-faint" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{b.name || sourceName(b.exe)} 关了，重新打开后会自动接上，这期间大家听不到。</span></div>}
          {b.error && <div className="mt-1.5 flex items-start gap-1.5 px-1 text-[11.5px] text-rose-deep"><TriangleAlert size={13} className="mt-px shrink-0" /><span className="flex-1">{b.error}</span><button aria-label="知道了" onClick={clearBgmError}><X size={13} /></button></div>}
          <button type="button" disabled={!b.on && !b.starting} onClick={() => void stopBgm()}
            className="mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-[11px] bg-rose text-[13px] font-bold text-white hover:brightness-105 disabled:bg-black/[0.05] disabled:font-semibold disabled:text-faint">
            {b.on || b.starting ? '停止播放' : '点上面的软件开始播放'}
          </button>
        </>
      )}
    </Pop>
  )
}

/** 来源软件的图标：28px 小方块里放 20px 的真实图标（选中时方块变成浅玫红，和「更多」面板一致）；
 *  拿不到图标（或图片坏了）就在同样大小的位置画一个首字母色块 */
function AppIcon({ src, name, sel }: { src: BgmSource; name: string; sel: boolean }) {
  const [broken, setBroken] = useState<string | null>(null)
  const icon = src.icon && src.icon !== broken ? src.icon : null
  return (
    <span className={cx('grid size-7 shrink-0 place-items-center rounded-[9px] transition-colors', sel ? 'bg-rose-soft' : 'bg-black/[0.05]')}>
      {icon ? <img src={icon} alt="" draggable={false} onError={() => setBroken(icon)} className="size-5 select-none" />
        : <span className="grid size-5 place-items-center rounded-[6px] text-[11px] leading-none font-bold" style={{ background: tintFor(src.exe.toLowerCase()), color: '#3b3330' }}>{[...name][0]?.toUpperCase()}</span>}
    </span>
  )
}

/** 正在出声：三根跳动的小竖条 */
function Bars() {
  return (
    <span className="flex h-3 shrink-0 items-end gap-[2px]" aria-label="正在出声">
      {[0, 1, 2].map((i) => <i key={i} className="bgm-bar w-[2px] rounded-full bg-mint" style={{ animationDelay: `${i * 0.18}s` }} />)}
    </span>
  )
}
