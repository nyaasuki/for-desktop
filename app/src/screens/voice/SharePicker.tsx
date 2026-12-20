import { useEffect, useState, useSyncExternalStore } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Reorder } from 'motion/react'
import { AppWindow, Check, Gauge, GripVertical, Layers, Monitor, Volume2, VolumeX, X } from 'lucide-react'
import { Seg, Switch } from '../../components/form'
import { getSettings, type ShareChainEntry, type ShareQuality } from '../../lib/settings'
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
  /** 认「同一个窗口」用（窗口才有）：程序完整路径（小写）、窗口类名 */
  exe?: string
  cls?: string
}

/**
  多窗口顺序切换里的一项。认窗口靠 exe + cls（标题只在同一个程序有好几个窗口时用来挑），不靠句柄：
  窗口关了再开句柄会变。id 是现在开着的那个窗口；没有 id = 上次用过、现在没开着（开了会自动接上）
*/
export type ChainEntry = ShareChainEntry & { id?: string }
let keys = 0
/** 顺序列表里每一项的 key（拖动排序用）：不用窗口编号，句柄会被系统重复用，和记着的旧项撞上 */
const newKey = () => `c${Date.now().toString(36)}${(keys++).toString(36)}`
export const CHAIN_MAX = 6

/** chain：多窗口顺序切换，排在前面的优先；这时 source 是开始时先共享的那个（最靠前、开着的） */
export type ShareChoice = { source: ShareSource; quality: ShareQuality; audio: boolean; chain?: ChainEntry[] }
type Tab = 'window' | 'screen' | 'chain'

const QUALITY: { v: ShareQuality; label: string }[] = [
  { v: 'low', label: '720p' },
  { v: 'high', label: '1080p' },
  { v: 'text', label: '原画·5FPS' },
]

export function SharePickerView({ sources, quality, audio, audioSupported = true, onPick, onCancel, initialTab = 'window', initialId, initialChain }: {
  sources: ShareSource[] | null
  quality: ShareQuality
  audio: boolean
  audioSupported?: boolean
  onPick: (c: ShareChoice) => void
  onCancel: () => void
  initialTab?: Tab
  initialId?: string
  /** 上次的顺序（设置里记着的） */
  initialChain?: ChainEntry[]
}) {
  const [tab, setTab] = useState<Tab>(initialTab)
  const [saved, setChain] = useState<ChainEntry[]>(initialChain ?? [])
  const [sel, setSel] = useState<string | undefined>(initialId)
  const [q, setQ] = useState(quality)
  const [a, setA] = useState(audio)
  const multi = tab === 'chain'
  const list = (sources ?? []).filter((s) => s.kind === (multi ? 'window' : tab))
  // 记着的每一项对上现在开着的窗口：原来那个还在就是它，不然找同程序、同类名的（标题一样的优先），一个窗口只给一项
  const chain = bindChain(saved, sources)
  const order = (id: string) => chain.findIndex((e) => e.id === id) + 1
  const toggle = (s: ShareSource) => {
    if (order(s.id)) setChain(chain.filter((e) => e.id !== s.id))
    else if (chain.length < CHAIN_MAX) setChain([...chain, { key: newKey(), id: s.id, exe: s.exe ?? '', cls: s.cls ?? '', title: s.title, app: s.app, icon: s.icon }])
  }
  // 开始时先共享的：最靠前、开着的那个
  const first = chain.find((e) => e.id)
  const firstSource = sources?.find((s) => s.id === first?.id)
  const picked = multi ? (chain.length >= 2 ? firstSource : undefined) : sources?.find((s) => s.id === sel)
  const windows = sources?.filter((s) => s.kind === 'window').length ?? 0
  const screens = sources?.filter((s) => s.kind === 'screen').length ?? 0
  useEffect(() => { if (sel && !sources?.some((s) => s.id === sel)) setSel(undefined) }, [sources, sel])
  const start = (s = picked) => { if (s) onPick({ source: s, quality: q, audio: a && audioSupported, ...(multi ? { chain } : {}) }) }
  const audioDesc = !audioSupported ? '这台电脑的系统版本太旧，抓不到声音（需要 Windows 10 21H2 以上）'
    : multi ? '只发正在共享的那个程序的声音，换窗口时声音跟着换'
    : picked?.kind === 'window' ? <>只发出「<span className="font-semibold text-sub">{picked.app || picked.title}</span>」的声音</>
    : picked?.kind === 'screen' ? '发出电脑上的所有声音，不包括语音里别人的声音'
    : '共享窗口时只发这个程序的声音，共享屏幕时发电脑上的所有声音'

  return (
    <div className="flex max-h-[min(640px,90vh)] w-[680px] max-w-[calc(100vw-48px)] flex-col">
      <div className="flex shrink-0 items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-[17px] font-bold">共享屏幕</div>
          <div className="mt-1 text-[13px] text-sub">{multi ? '选几个窗口排好顺序，前面的关了自动换下一个' : '选一个窗口或整个屏幕，语音里的人就能看到'}</div>
        </div>
        <Seg<Tab> id="share-tab" value={tab} set={setTab} options={[
          { v: 'window', label: <><AppWindow size={14} /><Count text="窗口" n={windows} /></> },
          { v: 'screen', label: <><Monitor size={14} /><Count text="整个屏幕" n={screens} /></> },
          { v: 'chain', label: <><Layers size={14} />多窗口</> },
        ]} />
      </div>

      {multi ? (
        // 左边两列窗口（点一下加进顺序 / 再点一下拿掉），右边是顺序；两边各自滚动
        <div className="mt-4 flex min-h-[180px] gap-3">
          <div className="-ml-2.5 min-w-0 flex-1 overflow-y-auto px-0.5 py-1">
            {sources === null ? (
              <div className="grid grid-cols-2 gap-3">{Array.from({ length: 4 }, (_, i) => <Tile key={i} />)}</div>
            ) : list.length === 0 ? (
              <div className="grid h-[180px] place-items-center text-[13px] text-faint">没有可以共享的窗口</div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {list.map((s) => <Tile key={s.id} s={s} on={!!order(s.id)} n={order(s.id)} dim={!order(s.id) && chain.length >= CHAIN_MAX} onClick={() => toggle(s)} />)}
              </div>
            )}
          </div>
          <ChainList chain={chain} set={setChain} />
        </div>
      ) : (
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
      )}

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
        {multi && <div className="min-w-0 flex-1 truncate text-[12.5px] text-faint">
          {chain.length === 0 ? '点窗口，把它们按顺序加进来'
            : chain.length === 1 ? '再选一个，至少要 2 个窗口'
            : !first ? '选的窗口都没开着，先打开一个'
            : <>开始后先共享「<span className="font-semibold text-sub">{first.app || first.title}</span>」</>}
        </div>}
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
function Tile({ s, on, n, dim, onClick, onDouble }: { s?: ShareSource; on?: boolean; n?: number; dim?: boolean; onClick?: () => void; onDouble?: () => void }) {

  return (
    <button type="button" disabled={!s} onClick={onClick} onDoubleClick={onDouble} title={s?.title}
      className={cx('group relative min-w-0 rounded-[16px] p-2 text-left transition-[background,box-shadow,opacity] duration-150', dim && 'opacity-45',
        on ? 'bg-rose-soft shadow-[0_0_0_2px_var(--color-rose)]' : 'hover:bg-black/[0.04]')}>
      <div className="relative aspect-video overflow-hidden rounded-[10px] bg-shade/[0.06] shadow-[0_0_0_1px_var(--color-edge)]">
        {s?.thumb ? <img src={s.thumb} alt="" draggable={false} className="size-full object-contain" />
          : <div className="lcd absolute inset-0 animate-pulse" />}
        {on && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-rose text-white shadow-[0_1px_3px_rgb(0_0_0/.3)]">{n ? <span className="font-mono text-[11px] leading-none font-bold [text-box:trim-both_cap_alphabetic]">{n}</span> : <Check size={12} strokeWidth={3} />}</span>}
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

/**
  窗口类名去掉每次启动都会变的部分（和 Rust 的 chain::cls_key 一样）：
  WPF 是「HwndWrapper[程序名;;随机串]」，只比「;;」前面；WinForms 是「WindowsForms10.Window.8.app.0.随机串_r8_ad1」，只比「.app.」前面
*/
function clsKey(cls: string) {
  if (cls.startsWith('HwndWrapper[')) return cls.slice(12).split(';;')[0]
  const i = cls.startsWith('WindowsForms10.') ? cls.indexOf('.app.') : -1
  return i >= 0 ? cls.slice(0, i) : cls
}

/** 记着的顺序对上现在开着的窗口（开始共享以后同样的规则在 Rust 里跑，见方案文档「怎么认同一个窗口」） */
export function bindChain(saved: ChainEntry[], sources: ShareSource[] | null): ChainEntry[] {
  if (!sources) return saved
  const wins = sources.filter((s) => s.kind === 'window')
  const used = new Set<string>()
  // 先让原来那个窗口还在的占住自己的窗口，再给剩下的找
  const out = saved.map((e) => (e.id && wins.some((w) => w.id === e.id) ? (used.add(e.id), e) : { ...e, id: undefined }))
  /*
    记着的项只自动对上「同程序、同类名、标题也一样」的窗口；对不上就显示「还没打开」，记着的标题也不改。
    不然记着的「EdgeTest」会被绑到从没选过的另一个 Edge 窗口上，一点开始就把它共享出去（本机实测发现的）
  */
  return out.map((e) => {
    if (e.id || !e.exe) return e
    const hit = wins.find((w) => !used.has(w.id) && w.exe === e.exe && clsKey(w.cls ?? '') === clsKey(e.cls) && w.title === e.title)
    if (!hit) return e
    used.add(hit.id)
    return { ...e, id: hit.id, icon: hit.icon ?? e.icon }
  })
}

/** 右边的顺序：上面的优先。拖动换顺序（键盘：Alt + ↑ / ↓），× 拿掉 */
function ChainList({ chain, set }: { chain: ChainEntry[]; set: (c: ChainEntry[]) => void }) {
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= chain.length) return
    const next = [...chain]
    ;[next[i], next[j]] = [next[j], next[i]]
    set(next)
  }
  const [scrolled, setScrolled] = useState(false)
  return (
    <div className="well flex w-[248px] shrink-0 flex-col rounded-[16px] p-2">
      <div className="flex h-7 shrink-0 items-center justify-between px-1.5">
        <span className="text-[13px] font-bold">切换顺序</span>
        <span className={cx('font-mono text-[11px]', chain.length >= CHAIN_MAX ? 'font-semibold text-rose-deep' : 'text-faint')}>{chain.length}/{CHAIN_MAX}</span>
      </div>
      {/*
        每一项是带描边和投影的小卡片：滚动区要比卡片大一圈（左右 8、上 4、下 16，用负外边距抵掉，位置不变），
        不然描边和投影会被滚动区的边裁掉。排不下要滚动时，上下边缘渐隐，看得出下面还有
      */}
      <div onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
        className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-4"
        style={{ maskImage: `linear-gradient(to bottom, ${scrolled ? 'transparent' : '#000'} 0, #000 12px, #000 calc(100% - 14px), transparent 100%)` }}>
        {chain.length === 0 ? (
          <div className="grid h-full min-h-[96px] place-items-center rounded-[11px] border border-dashed border-dim px-4 text-center text-[12px] leading-[1.6] text-faint">点左边的窗口<br />按点的先后排在这里</div>
        ) : (
          <Reorder.Group as="div" axis="y" values={chain} onReorder={set} className="flex flex-col gap-1.5">
            {chain.map((e, i) => (
              <Reorder.Item as="div" key={e.key} value={e} tabIndex={0} whileDrag={{ scale: 1.03, boxShadow: '0 0 0 1.5px var(--color-rose), 0 10px 24px -8px rgb(0 0 0 / 0.35)' }} style={{ position: 'relative' }} title={e.id ? e.title : '现在没开着，打开以后会自动接上'}
                onKeyDown={(ev) => { if (ev.altKey && ev.key === 'ArrowUp') { ev.preventDefault(); move(i, -1) } else if (ev.altKey && ev.key === 'ArrowDown') { ev.preventDefault(); move(i, 1) } }}
                className="raised flex h-11 cursor-grab items-center gap-2 rounded-[11px] pr-1.5 pl-1 active:cursor-grabbing">
                <span className="grid h-6 w-4 shrink-0 place-items-center text-faint"><GripVertical size={14} /></span>
                <span className={cx('grid size-5 shrink-0 place-items-center rounded-full font-mono text-[11px] leading-none font-bold', e.id ? 'bg-rose text-white' : 'bg-dim text-sub')}>{i + 1}</span>
                {e.icon ? <img src={e.icon} alt="" draggable={false} className={cx('size-4 shrink-0', !e.id && 'opacity-50 grayscale')} />
                  : <span className="grid size-4 shrink-0 place-items-center text-sub"><AppWindow size={14} /></span>}
                <span className="min-w-0 flex-1">
                  <span className={cx('block truncate text-[12.5px] leading-[16px] font-semibold', !e.id && 'text-sub')}>{e.app || e.title}</span>
                  <span className="block truncate text-[11px] leading-[14px] text-faint">{e.id ? e.title : '还没打开'}</span>
                </span>
                <button type="button" aria-label={'拿掉 ' + (e.app || e.title)} onClick={() => set(chain.filter((x) => x !== e))}
                  className="grid size-6 shrink-0 place-items-center rounded-full text-faint hover:bg-black/[0.06] hover:text-ink"><X size={14} /></button>
              </Reorder.Item>
            ))}
          </Reorder.Group>
        )}
      </div>
      <div className="shrink-0 px-1.5 pb-0.5 text-[11.5px] leading-[1.55] text-faint">上面的优先：关了换下一个，重新打开再切回来（等 3 秒，免得来回闪）。</div>
    </div>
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
            initialTab={s.shareTab} initialChain={s.shareChain}
            onPick={(c) => answerPicker(c)} onCancel={() => answerPicker(null)} />}
          {err && <div className="mt-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
