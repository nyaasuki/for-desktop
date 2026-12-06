import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPointerEvent } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { ImagePlay, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { cx } from '../ui'

/*
  上传图片前的裁剪窗口：头像、服务器图标、服务器横幅、个人资料背景都用这一个，按各自的比例裁。
  哪里都能 await cropImage(file, 'avatar')：裁好了给新文件，取消了给 null。窗口只在 Shell 里挂一个（CropHost）。
  拖动挪位置，滑块或滚轮缩放。输出 WebP（透明背景保留），按用处给到合适的尺寸。
  GIF：画到画布上就不动了，所以先问：原样上传（保留动画，服务器显示时自己居中裁）还是裁成静态图。
*/

export type CropKind = 'avatar' | 'icon' | 'banner' | 'background'

const KINDS: Record<CropKind, { title: string; aspect: number; out: number; round: boolean; frame: number; free?: boolean }> = {
  avatar: { title: '裁剪头像', aspect: 1, out: 512, round: true, frame: 280 },
  icon: { title: '裁剪图标', aspect: 1, out: 512, round: false, frame: 280 },
  // 服务器横幅：各处显示的比例都不一样（频道列表顶上的卡片约 16:9，设置和引导里是宽条），显示时都会居中铺满，
  // 所以默认按原图的比例，不裁掉东西；想专门对齐频道列表的卡片可以切到 16:9
  banner: { title: '调整服务器横幅', aspect: 16 / 9, out: 1600, round: false, frame: 440, free: true },
  // 个人资料背景：资料卡顶上那一条，大约 3:1
  background: { title: '裁剪资料背景', aspect: 3, out: 1200, round: false, frame: 460 },
}

type Job = { file: File; kind: CropKind; done: (f: File | null) => void }
let job: Job | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

/** 打开裁剪窗口。前一个还没关就当它取消了 */
export function cropImage(file: File, kind: CropKind): Promise<File | null> {
  job?.done(null)
  return new Promise((done) => {
    job = { file, kind, done: (f) => { if (job?.done === wrapped) { job = null; emit() } done(f) } }
    const wrapped = job.done
    emit()
  })
}

// 太大的图不往裁剪窗口里放：解码一张超大图会吃掉很多内存，界面会卡住
const MAX_BYTES = 40 << 20
const MAX_PIXELS = 50_000_000

const isGif = (f: File) => f.type === 'image/gif' || /\.gif$/i.test(f.name)

export function CropHost() {
  const j = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => job)
  // 主界面卸掉（退出登录、会话失效）时还开着的裁剪当作取消，不留到下次登录
  useEffect(() => () => { job?.done(null) }, [])
  return (
    <Dialog.Root open={!!j} onOpenChange={(o) => { if (!o) j?.done(null) }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[80] bg-scrim/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="raised fixed top-1/2 left-1/2 z-[80] -translate-x-1/2 -translate-y-1/2 rounded-[26px] p-5 outline-none transition-[scale,opacity] duration-200 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          {j && <Cropper key={j.file.name + j.file.size + j.file.lastModified} job={j} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Cropper({ job: j }: { job: Job }) {
  const k = KINDS[j.kind]
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [whole, setWhole] = useState(!!k.free)
  // 按原图比例时，太窄太高的图还是要裁一点（横幅总不能是竖的）
  const aspect = whole && size ? Math.min(5, Math.max(1, size.w / size.h)) : k.aspect
  const fw = Math.round(Math.min(k.frame, 260 * aspect))
  const fh = Math.round(fw / aspect)
  const tooBig = j.file.size > MAX_BYTES
  // 在 effect 里建、在它的清理里收（开发模式会把 effect 跑两遍，建在 state 里的会被提前收掉）
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (tooBig) return
    const u = URL.createObjectURL(j.file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [j.file, tooBig])
  const img = useRef<HTMLImageElement | null>(null)
  const [bad, setBad] = useState<string | null>(tooBig ? '图片太大了（超过 40 MB），换一张小一点的' : null)
  const [gifAsk, setGifAsk] = useState(isGif(j.file) && !tooBig)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [busy, setBusy] = useState(false)

  const base = size ? Math.max(fw / size.w, fh / size.h) : 1
  const scale = base * zoom
  // 图片始终盖满框：中心最多挪到边对齐
  const clampPos = (p: { x: number; y: number }, s = scale) => {
    if (!size) return p
    const mx = Math.max(0, (size.w * s - fw) / 2), my = Math.max(0, (size.h * s - fh) / 2)
    return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) }
  }
  const setZoomTo = (z: number) => {
    const nz = Math.min(4, Math.max(1, z))
    setZoom(nz)
    setPos((p) => clampPos({ x: (p.x * nz) / zoom, y: (p.y * nz) / zoom }, base * nz))
  }

  const drag = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !size) return
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const start = { x: e.clientX, y: e.clientY, p: pos }
    const move = (ev: PointerEvent) => setPos(clampPos({ x: start.p.x + ev.clientX - start.x, y: start.p.y + ev.clientY - start.y }))
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const apply = async () => {
    if (!size || !img.current) return
    setBusy(true)
    try {
      const file = await render(img.current, size)
      if (file) j.done(file)
      else setBad('这张图片处理不了，换一张试试')
    } catch {
      setBad('这张图片处理不了，换一张试试')
    } finally {
      setBusy(false)
    }
  }
  const render = async (source: HTMLImageElement, size: { w: number; h: number }) => {
    // 框在原图上的位置（原图像素）
    const sw = fw / scale, sh = fh / scale
    const sx = size.w / 2 - pos.x / scale - sw / 2
    const sy = size.h / 2 - pos.y / scale - sh / 2
    // 不放大：原图比目标小就按原图的像素出
    const ow = Math.max(16, Math.round(Math.min(k.out, sw)))
    const oh = Math.max(16, Math.round(ow / aspect))
    const canvas = document.createElement('canvas')
    canvas.width = ow; canvas.height = oh
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, ow, oh)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.92))
    if (!blob) return null
    const name = j.file.name.replace(/\.[^.]+$/, '') + '.webp'
    return new File([blob], name, { type: 'image/webp' })
  }

  if (gifAsk) {
    return (
      <div className="w-[380px]">
        <Dialog.Title className="text-[17px] font-bold">这是一张动图</Dialog.Title>
        <div className="mt-3 flex items-center gap-3">
          <img src={url ?? undefined} alt="" className={cx('size-20 shrink-0 object-cover', k.round ? 'rounded-full' : 'rounded-[14px]')} />
          <p className="text-[13px] leading-relaxed text-sub">裁剪会把它变成静态图。想保留动画就原样上传，显示的时候会居中裁成合适的形状。</p>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={() => setGifAsk(false)} className="h-9 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]">裁剪成静态图</button>
          <button onClick={() => j.done(j.file)} className="flex h-9 items-center gap-1.5 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105"><ImagePlay size={15} />原样上传</button>
        </div>
      </div>
    )
  }

  return (
    <div style={{ width: Math.max(fw + 48, 340) }}>
      <div className="flex items-center">
        <Dialog.Title className="flex-1 text-[17px] font-bold">{k.title}</Dialog.Title>
        {k.free
          ? <span className="well flex rounded-[10px] p-0.5 text-[12px] font-semibold">
              {([[true, '原图比例'], [false, '16:9']] as const).map(([v, label]) => (
                <button key={label} onClick={() => { setWhole(v); setZoom(1); setPos({ x: 0, y: 0 }) }} aria-pressed={whole === v}
                  className={cx('h-7 rounded-[8px] px-2.5', whole === v ? 'raised text-ink' : 'text-faint hover:text-sub')}>{label}</button>
              ))}
            </span>
          : <span className="font-mono text-[11px] text-faint">{k.aspect === 1 ? '1:1' : k.aspect > 2 ? '3:1' : '16:9'} · 拖动调整位置</span>}
      </div>
      <div className="well relative mx-auto mt-4 grid place-items-center overflow-hidden rounded-[18px]" style={{ height: fh + 48 }}
        onWheel={(e) => setZoomTo(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}>
        <div onPointerDown={drag} className="relative cursor-grab touch-none active:cursor-grabbing" style={{ width: fw, height: fh }}>
          {url && <img ref={img} src={url} alt="" draggable={false}
            onLoad={(e) => {
              const w = e.currentTarget.naturalWidth, h = e.currentTarget.naturalHeight
              if (w * h > MAX_PIXELS) { setBad('图片尺寸太大了，换一张小一点的'); return }
              setSize({ w, h })
            }} onError={() => setBad('这张图片打不开，换一张试试')}
            className="pointer-events-none absolute top-1/2 left-1/2 max-w-none select-none"
            style={size ? { width: size.w * scale, height: size.h * scale, transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px))` } : { opacity: 0 }} />}
          {/* 框外变暗，框边一圈白线 */}
          <div className={cx('pointer-events-none absolute inset-0 shadow-[0_0_0_999px_rgb(0_0_0/.45)] ring-2 ring-white/90', k.round ? 'rounded-full' : j.kind === 'icon' ? 'rounded-[22%]' : 'rounded-[10px]')} />
        </div>
        {bad && <div className="absolute inset-0 grid place-items-center px-6 text-center text-[13px] font-semibold text-rose-deep">{bad}</div>}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button onClick={() => setZoomTo(zoom / 1.2)} aria-label="缩小" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><ZoomOut size={16} /></button>
        <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZoomTo(Number(e.target.value))} aria-label="缩放" className="crop-range h-1.5 flex-1 cursor-pointer" />
        <button onClick={() => setZoomTo(zoom * 1.2)} aria-label="放大" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><ZoomIn size={16} /></button>
        <button onClick={() => { setZoom(1); setPos({ x: 0, y: 0 }) }} aria-label="重置" title="重置" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><RotateCcw size={15} /></button>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Dialog.Close className="h-9 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]">取消</Dialog.Close>
        <button disabled={!size || busy || !!bad} onClick={() => void apply()} className="h-9 rounded-[11px] bg-rose px-5 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50">{busy ? '请稍等…' : '使用'}</button>
      </div>
    </div>
  )
}
