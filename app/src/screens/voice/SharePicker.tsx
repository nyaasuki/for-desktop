import { useEffect, useState, useSyncExternalStore } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { AppWindow, Check, Gauge, Monitor, Volume2, VolumeX } from 'lucide-react'
import { Seg, Switch } from '../../components/form'
import { getSettings, type ShareQuality } from '../../lib/settings'
import { answerPicker, listSources, loadThumbs, pickerOpen, subscribePicker } from '../../lib/voice/nativeShare'
import { nativeSystemAudioSupported } from '../../lib/voice/sysaudio'
import { backdrop, popup } from '../server/dialogs'
import { cx } from '../../ui'

/*
  我们自己的「共享屏幕」选择窗（代替 WebView2 自带的「选择要与 http://tauri.localhost 共享的内容」）。
  两个分页：窗口、整个屏幕；每项一张缩略图 + 程序图标 + 标题。下面是清晰度和「同时共享声音」。
  双击一项直接开始。缩略图由 Rust 截（share_sources），到得慢的先显示点阵占位。
*/

export type ShareSource = {
  /** 交回给 share_start 的编号（window:句柄 / screen:序号） */
  id: string
  kind: 'window' | 'screen'
  /** 窗口标题，或「屏幕 1」 */
  title: string
  /** 程序名（窗口才有），比如 Chrome */
  app?: string
  /** 程序图标 data URL（窗口才有） */
  icon?: string
  /** 缩略图 data URL；还没截好就是空 */
  thumb?: string
  width: number
  height: number
  primary?: boolean
}

export type ShareChoice = { source: ShareSource; quality: ShareQuality; audio: boolean }

const QUALITY: { v: ShareQuality; label: string }[] = [
  { v: 'low', label: '720p' },
  { v: 'high', label: '1080p' },
  { v: 'text', label: '原画 · 看文字' },
]

export function SharePickerView({ sources, quality, audio, audioSupported = true, onPick, onCancel, initialTab = 'window', initialId }: {
  sources: ShareSource[] | null
  quality: ShareQuality
  audio: boolean
  audioSupported?: boolean
  onPick: (c: ShareChoice) => void
  onCancel: () => void
  initialTab?: 'window' | 'screen'
  initialId?: string
}) {
  const [tab, setTab] = useState<'window' | 'screen'>(initialTab)
  const [sel, setSel] = useState<string | undefined>(initialId)
  const [q, setQ] = useState(quality)
  const [a, setA] = useState(audio)
  const list = (sources ?? []).filter((s) => s.kind === tab)
  const picked = sources?.find((s) => s.id === sel)
  const windows = sources?.filter((s) => s.kind === 'window').length ?? 0
  const screens = sources?.filter((s) => s.kind === 'screen').length ?? 0
  useEffect(() => { if (sel && !sources?.some((s) => s.id === sel)) setSel(undefined) }, [sources, sel])
  const start = (s = picked) => { if (s) onPick({ source: s, quality: q, audio: a && audioSupported }) }
  const audioDesc = !audioSupported ? '这台电脑的系统版本太旧，抓不到声音（需要 Windows 10 21H2 以上）'
    : picked?.kind === 'window' ? <>只发出「<span className="font-semibold text-sub">{picked.app || picked.title}</span>」的声音</>
    : picked?.kind === 'screen' ? '发出电脑上的所有声音，不包括语音里别人的声音'
    : '共享窗口时只发这个程序的声音，共享屏幕时发电脑上的所有声音'

  return (
    <div className="flex max-h-[min(640px,90vh)] w-[680px] max-w-[calc(100vw-48px)] flex-col">
      <div className="flex shrink-0 items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-[17px] font-bold">共享屏幕</div>
          <div className="mt-1 text-[13px] text-sub">选一个窗口或整个屏幕，语音里的人就能看到</div>
        </div>
        <Seg<'window' | 'screen'> id="share-tab" value={tab} set={setTab} options={[
          { v: 'window', label: <><AppWindow size={14} /><Count text="窗口" n={windows} /></> },
          { v: 'screen', label: <><Monitor size={14} /><Count text="整个屏幕" n={screens} /></> },
        ]} />
      </div>

      <div className="-mx-2.5 mt-4 min-h-[180px] overflow-y-auto px-0.5 py-1">
        {sources === null ? (
          <div className="grid grid-cols-3 gap-3">{Array.from({ length: 6 }, (_, i) => <Tile key={i} />)}</div>
        ) : list.length === 0 ? (
          <div className="grid h-[180px] place-items-center text-[13px] text-faint">{tab === 'window' ? '没有可以共享的窗口' : '没有找到屏幕'}</div>
        ) : (
          <div className={cx('grid gap-3', tab === 'screen' && list.length <= 2 ? 'grid-cols-2' : 'grid-cols-3')}>
            {list.map((s) => <Tile key={s.id} s={s} on={s.id === sel} onClick={() => setSel(s.id)} onDouble={() => start(s)} />)}
          </div>
        )}
      </div>

      <div className="well mt-4 shrink-0 rounded-[16px] px-4 py-1">
        <div className="flex items-center gap-4 py-2.5">
          <div className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-black/[0.04] text-sub"><Gauge size={16} /></div>
          <div className="min-w-0 flex-1 text-[13.5px] font-semibold">清晰度</div>
          <Seg<ShareQuality> id="share-q" value={q} set={setQ} options={QUALITY} />
        </div>
        <div className="h-px bg-line" />
        <div className="flex items-center gap-4 py-2.5">
          <div className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-black/[0.04] text-sub">{a && audioSupported ? <Volume2 size={16} /> : <VolumeX size={16} />}</div>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold">同时共享声音</div>
            <div className="mt-0.5 truncate text-[12px] text-faint">{audioDesc}</div>
          </div>
          <Switch label="同时共享声音" on={a && audioSupported} set={setA} disabled={!audioSupported} />
        </div>
      </div>

      <div className="mt-4 flex shrink-0 items-center justify-end gap-2">
        <button onClick={onCancel} className="h-9 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]">取消</button>
        <button disabled={!picked} onClick={() => start()} className="h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50">开始共享</button>
      </div>
    </div>
  )
}

/** 分页上的「窗口 7」：数字小一号，和文字按基线对齐 */
function Count({ text, n }: { text: string; n: number }) {
  return <span className="flex items-baseline gap-1.5">{text}<span className="font-mono text-[11px] opacity-60">{n}</span></span>
}

/** 一个来源：缩略图 + 图标 + 标题。没有 s 时是加载中的占位 */
function Tile({ s, on, onClick, onDouble }: { s?: ShareSource; on?: boolean; onClick?: () => void; onDouble?: () => void }) {

  return (
    <button type="button" disabled={!s} onClick={onClick} onDoubleClick={onDouble} title={s?.title}
      className={cx('group relative min-w-0 rounded-[16px] p-2 text-left transition-[background,box-shadow] duration-150',
        on ? 'bg-rose-soft shadow-[0_0_0_2px_var(--color-rose)]' : 'hover:bg-black/[0.04]')}>
      <div className="relative aspect-video overflow-hidden rounded-[10px] bg-shade/[0.06] shadow-[0_0_0_1px_var(--color-edge)]">
        {s?.thumb ? <img src={s.thumb} alt="" draggable={false} className="size-full object-contain" />
          : <div className="lcd absolute inset-0 animate-pulse" />}
        {on && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-rose text-white shadow-[0_1px_3px_rgb(0_0_0/.3)]"><Check size={12} strokeWidth={3} /></span>}
      </div>
      <div className="mt-2 flex h-5 min-w-0 items-center gap-2 px-0.5">
        {!s ? <span className="h-3 w-2/3 rounded-full bg-black/[0.06]" />
          : s.kind === 'screen' ? <span className="grid size-4 shrink-0 place-items-center text-sub"><Monitor size={14} /></span>
          : s.icon ? <img src={s.icon} alt="" className="size-4 shrink-0" />
          : <span className="grid size-4 shrink-0 place-items-center text-sub"><AppWindow size={14} /></span>}
        {/* 标题和右边的小字按基线对齐，不是按中线 */}
        {s && <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className={cx('min-w-0 flex-1 truncate text-[12.5px] font-semibold', on ? 'text-rose-deep' : 'text-ink')}>{s.title}</span>
          {s.kind === 'screen' && <span className="shrink-0 text-[11px] text-faint">{s.primary && '主屏幕 · '}<span className="font-mono text-[10.5px]">{s.width}×{s.height}</span></span>}
        </span>}
      </div>
    </button>
  )
}

/** 挂在 Shell 里：voice.ts 调 chooseShare() 时打开，选好或取消后关掉 */
export function SharePickerHost() {
  const open = useSyncExternalStore(subscribePicker, pickerOpen)
  const [sources, setSources] = useState<ShareSource[] | null>(null)
  const [err, setErr] = useState('')
  const [audioOk, setAudioOk] = useState(true)
  useEffect(() => {
    if (!open) return
    setSources(null); setErr('')
    let stop = () => {}
    let dead = false
    nativeSystemAudioSupported().then((ok) => { if (!dead) setAudioOk(ok) })
    listSources().then((list) => {
      if (dead) return
      setSources(list)
      stop = loadThumbs(list.map((x) => x.id), (id, data) => setSources((cur) => cur?.map((x) => (x.id === id ? { ...x, thumb: data } : x)) ?? cur))
    }).catch((e) => { if (!dead) { setSources([]); setErr('列不出窗口和屏幕：' + String((e as Error)?.message ?? e)) } })
    return () => { dead = true; stop() }
  }, [open])
  const s = getSettings()
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) answerPicker(null) }}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className={popup} aria-label="共享屏幕">
          {open && <SharePickerView sources={sources} quality={s.shareQuality} audio={s.shareAudio} audioSupported={audioOk}
            onPick={(c) => answerPicker(c)} onCancel={() => answerPicker(null)} />}
          {err && <div className="mt-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
