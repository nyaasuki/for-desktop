import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, FolderOpen, Minimize2, RotateCw, SquareArrowOutUpRight, X } from 'lucide-react'
import type { Client } from '../../stoat'
import { useClient } from '../../lib/client'
import { cancelDownload, clearDownload, openDownload, revealDownload, startDownload, useDownload } from '../../lib/downloads'
import { humanSize } from '../../lib/upload'
import { isTauri, openExternal } from '../../lib/native'
import { Key, cx } from '../../ui'
import { useBackClose } from '../../lib/backstack'
import { usePhone } from '../../lib/layout'

/* 附件下载按钮、下载进度、看大图。下载在客户端里完成，不再跳浏览器。 */

export type DlFile = { id: string; name: string; url: string; size: string }

/** 进度圈：点一下取消 */
function Ring({ value, onCancel }: { value?: number; onCancel: () => void }) {
  const r = 11
  const len = 2 * Math.PI * r
  return (
    <button aria-label="取消下载" onClick={onCancel} className="group/ring relative grid size-8 place-items-center rounded-[10px] text-rose hover:bg-black/[0.05]">
      <svg viewBox="0 0 28 28" className={cx('absolute size-7 -rotate-90', value === undefined && 'animate-spin')}>
        <circle cx="14" cy="14" r={r} fill="none" stroke="currentColor" strokeOpacity=".18" strokeWidth="2.5" />
        <circle cx="14" cy="14" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
          strokeDasharray={len} strokeDashoffset={len * (1 - (value ?? 0.25))} className="transition-[stroke-dashoffset] duration-200" />
      </svg>
      <X size={12} className="opacity-0 transition-opacity group-hover/ring:opacity-100" />
    </button>
  )
}

/** 文件附件那一行右边的按钮，加上名字下面那行小字 */
export function useDownloadUi(f: DlFile) {
  const d = useDownload(f.id)
  const sub =
    d?.state === 'running' ? <span className="text-rose-deep">{humanSize(d.received)}{d.total ? ` / ${humanSize(d.total)}` : ''}</span>
    : d?.state === 'done' ? <span className="text-mint">已保存到「下载」</span>
    : d?.state === 'error' ? <span className="text-rose-deep">{d.message}</span>
    : f.size
  const buttons =
    d?.state === 'running' ? <Ring value={d.total ? d.received / d.total : undefined} onCancel={() => cancelDownload(f.id)} />
    : d?.state === 'done' ? (
      <span className="flex gap-0.5">
        <Key label="打开" size={32} onClick={() => openDownload(f.id, d.path)}><SquareArrowOutUpRight size={15} /></Key>
        <Key label="在文件夹中显示" size={32} onClick={() => revealDownload(f.id, d.path)}><FolderOpen size={16} /></Key>
      </span>
    )
    : d?.state === 'error' ? <Key label="重新下载" size={32} onClick={() => { clearDownload(f.id); startDownload(f.id, f.url, f.name) }}><RotateCw size={16} /></Key>
    : <Key label="下载" size={32} onClick={() => startDownload(f.id, f.url, f.name)}><Download size={16} /></Key>
  return { sub, buttons, busy: !!d }
}

/** 看大图里的一张：DlFile 加上尺寸 */
export type ViewImage = DlFile & { w?: number; h?: number }

/** 同一个频道里已经加载的图片（按时间），看大图时左右翻 */
function channelImages(c: Client | null, mid?: string): ViewImage[] {
  const ch = mid ? c?.messages.get(mid)?.channelId : undefined
  if (!c || !ch) return []
  return c.messages.filter((m) => m.channelId === ch).sort((a, b) => (a.id < b.id ? -1 : 1)).flatMap((m) => (m.attachments ?? [])
    .filter((f) => (f.metadata as { type: string }).type === 'Image' && !f.isSpoiler)
    .map((f) => {
      const md = f.metadata as { width?: number; height?: number }
      return { id: f.id, name: f.filename ?? '图片', url: f.originalUrl, size: f.humanReadableSize.replace('Unknown size', ''), w: md.width, h: md.height }
    }))
}

/** 把图片放进剪贴板：剪贴板只收 PNG，先画到 canvas 上转一下。
    Safari 要求在点按的那一刻就调用剪贴板，所以先把「以后给图」的 Promise 交给 ClipboardItem，再去下载、转换。
    用 async：浏览器没有 ClipboardItem / clipboard.write 时同步抛的错也变成失败的 Promise，界面能提示（write 仍在点按当下同步调用） */
async function copyImage(url: string) {
  const png = (async () => {
    const blob = await (await fetch(url)).blob()
    const src = URL.createObjectURL(blob)
    const im = new Image()
    im.src = src
    try { await im.decode() } finally { setTimeout(() => URL.revokeObjectURL(src), 1000) }
    const cv = document.createElement('canvas')
    cv.width = im.naturalWidth; cv.height = im.naturalHeight
    cv.getContext('2d')!.drawImage(im, 0, 0)
    return new Promise<Blob>((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('转换失败'))), 'image/png'))
  })()
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

const MAX_ZOOM = 8

/*
  看大图：点图片打开，Esc 或点空白处关掉。
  - 滚轮缩放（以鼠标位置为中心），双击放大 / 还原，放大后按住拖动
  - ← → 翻同一个频道里的其他图片，+ - 缩放，0 还原
  - 复制图片、下载、用浏览器打开
*/
type ViewerProps = { f: DlFile; open: boolean; setOpen: (v: boolean) => void; w?: number; h?: number; mid?: string }

export function ImageViewer(props: ViewerProps) {
  return usePhone() ? <PhoneImageViewer {...props} /> : <DeskImageViewer {...props} />
}

/** 打开那一刻拍个快照：同一个频道里已经加载的图片，找不到就只有这一张 */
function useGallery(open: boolean, f: DlFile, w?: number, h?: number, mid?: string) {
  const { client } = useClient()
  return useMemo(() => {
    if (!open) return []
    const list = channelImages(client, mid)
    return list.some((x) => x.id === f.id) ? list : [{ ...f, w, h }]
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
}

function DeskImageViewer({ f, open, setOpen, w, h, mid }: ViewerProps) {
  // 打开那一刻拍个快照就够了，不用一直跟着新消息变
  const gallery = useGallery(open, f, w, h, mid)
  // 手机上返回键关掉看图
  useBackClose(open, () => setOpen(false))
  const [idx, setIdx] = useState(0)
  useEffect(() => { if (open) setIdx(Math.max(0, gallery.findIndex((x) => x.id === f.id))) }, [open, gallery, f.id])
  const cur = gallery[idx] ?? { ...f, w, h }
  const ui = useDownloadUi(cur)
  const [loaded, setLoaded] = useState(false)
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 })
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('')
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null)
  useEffect(() => { setLoaded(false); setZ({ s: 1, x: 0, y: 0 }); setCopied('') }, [cur.id])

  const zoomAt = (next: number, mx?: number, my?: number) => setZ((o) => {
    const s = Math.min(MAX_ZOOM, Math.max(1, next))
    if (s === 1) return { s: 1, x: 0, y: 0 }
    const r = img.current?.getBoundingClientRect()
    if (!r || mx === undefined || my === undefined) return { ...o, s }
    // 鼠标下面那一点放大后还在鼠标下面
    const cx0 = r.left + r.width / 2 - o.x, cy0 = r.top + r.height / 2 - o.y
    const qx = (mx - cx0 - o.x) / o.s, qy = (my - cy0 - o.y) / o.s
    return { s, x: mx - cx0 - s * qx, y: my - cy0 - s * qy }
  })
  const go = (d: number) => { if (gallery.length > 1) setIdx((i) => (i + d + gallery.length) % gallery.length) }

  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1) }
      else if (e.key === '+' || e.key === '=') setZ((o) => ({ ...o, s: Math.min(MAX_ZOOM, o.s * 1.25) }))
      else if (e.key === '-') setZ((o) => (o.s / 1.25 <= 1 ? { s: 1, x: 0, y: 0 } : { ...o, s: o.s / 1.25 }))
      else if (e.key === '0') setZ({ s: 1, x: 0, y: 0 })
    }
    // 捕获阶段：弹窗里的按钮拿着焦点时方向键也归这里
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const copy = () => copyImage(cur.url).then(() => setCopied('ok'), () => setCopied('fail')).finally(() => setTimeout(() => setCopied(''), 1500))
  const close = (e: React.MouseEvent) => { if (e.target === e.currentTarget && !drag.current?.moved) setOpen(false) }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-veil/70 backdrop-blur-[3px] transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup aria-label="看大图" className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 overflow-hidden p-10 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0"
          onClick={close}
          onWheel={(e) => zoomAt(z.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY)}>
          <Dialog.Title className="sr-only">{cur.name}</Dialog.Title>
          {/* 加载中先撑出点阵方块的大小，点阵居中、文件名那条排在它下面 */}
          <div className={cx('relative grid min-h-0 place-items-center', !loaded && 'min-h-40 min-w-40')} onClick={close}>
            {!loaded && <div className="dots-ink dots-on-dark absolute inset-0 m-auto size-40 animate-pulse rounded-[18px]" />}
            <img ref={img} key={cur.id} src={cur.url} alt={cur.name} draggable={false} onLoad={() => setLoaded(true)} width={cur.w} height={cur.h}
              onDoubleClick={(e) => (z.s > 1 ? setZ({ s: 1, x: 0, y: 0 }) : zoomAt(2.5, e.clientX, e.clientY))}
              onPointerDown={(e) => {
                if (z.s <= 1 || e.button !== 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                drag.current = { px: e.clientX, py: e.clientY, x: z.x, y: z.y, moved: false }
              }}
              onPointerMove={(e) => {
                const d = drag.current
                if (!d) return
                if (Math.hypot(e.clientX - d.px, e.clientY - d.py) > 3) d.moved = true
                setZ((o) => ({ ...o, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }))
              }}
              onPointerUp={() => { setTimeout(() => { drag.current = null }, 0) }}
              style={{ transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})`, transition: drag.current ? 'none' : 'transform 120ms ease-out, opacity 200ms' }}
              className={cx('h-auto max-h-[calc(100vh-150px)] w-auto max-w-[calc(100vw-80px)] rounded-[14px] object-contain shadow-[0_20px_60px_rgb(0_0_0/.35)] select-none', loaded ? 'opacity-100' : 'opacity-0',
                z.s > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in')} />
          </div>
          {gallery.length > 1 && <>
            <button aria-label="上一张（←）" onClick={() => go(-1)} className="raised absolute top-1/2 left-4 grid size-11 -translate-y-1/2 place-items-center rounded-full text-sub hover:text-ink"><ChevronLeft size={20} /></button>
            <button aria-label="下一张（→）" onClick={() => go(1)} className="raised absolute top-1/2 right-4 grid size-11 -translate-y-1/2 place-items-center rounded-full text-sub hover:text-ink"><ChevronRight size={20} /></button>
          </>}
          <div className="raised relative z-10 flex max-w-[min(640px,calc(100vw-80px))] items-center gap-3 rounded-[16px] py-1.5 pr-1.5 pl-4">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13.5px] font-semibold">{cur.name}</div>
              <div className="font-mono text-[11px] text-faint">{gallery.length > 1 && <span className="mr-2 text-sub">{idx + 1} / {gallery.length}</span>}{z.s > 1 && <span className="mr-2 text-rose-deep">{Math.round(z.s * 100)}%</span>}{ui.sub}</div>
            </div>
            {z.s > 1 && <Key label="还原（0）" size={32} onClick={() => setZ({ s: 1, x: 0, y: 0 })}><Minimize2 size={15} /></Key>}
            <Key label={copied === 'ok' ? '已复制' : copied === 'fail' ? '复制失败' : '复制图片'} size={32} onClick={copy}>{copied === 'ok' ? <Check size={16} className="text-mint" /> : <Copy size={16} />}</Key>
            {ui.buttons}
            {!isTauri ? null : <Key label="用浏览器打开" size={32} onClick={() => openExternal(cur.url)}><ExternalLink size={15} /></Key>}
            <Dialog.Close render={<Key label="关闭（Esc）" size={32}><X size={16} /></Key>} />
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/*
  手机上看大图：黑底占满整屏。
  - 双指捏合放大（以两指中间为中心），双击放大 / 还原，放大后单指拖动
  - 没放大时左右划换同一个频道里的上一张、下一张；往下划关掉（背景跟着变淡）
  - 点一下图片收起 / 显示上下两条（名字、张数、复制、下载）
  返回键、左上角 × 都能关。窄浏览器窗口用鼠标时也是这个界面：滚轮缩放、← → 翻图、+ - 0 缩放。
  「界面大小」不是 100% 时网页端用 CSS zoom，手指坐标是屏幕像素，先除以 zoom 再用（和 lib/layout.ts 的 --app-h 一样）。
*/
type Pt = { x: number; y: number }
type Gesture = {
  pts: Map<number, Pt>
  mode: 'idle' | 'pending' | 'pan' | 'pinch' | 'swipeX' | 'swipeY'
  start: Pt; base: { s: number; x: number; y: number }
  dist: number; q: Pt
}
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
const zoomOf = () => parseFloat(document.documentElement.style.zoom || '1') || 1
/** 事件坐标换成页面里的像素（除掉「界面大小」的 CSS zoom） */
const at = (e: { clientX: number; clientY: number }) => { const f = zoomOf(); return { x: e.clientX / f, y: e.clientY / f } }
const mid2 = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

function PhoneImageViewer({ f, open, setOpen, w, h, mid }: ViewerProps) {
  const gallery = useGallery(open, f, w, h, mid)
  useBackClose(open, () => setOpen(false))
  const [idx, setIdx] = useState(0)
  useEffect(() => { if (open) setIdx(Math.max(0, gallery.findIndex((x) => x.id === f.id))) }, [open, gallery, f.id])
  const cur = gallery[idx] ?? { ...f, w, h }
  const d = useDownload(cur.id)
  const [loaded, setLoaded] = useState(false)
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 })
  const [off, setOff] = useState<Pt | null>(null) // 没放大时手指拖着的偏移（左右换图、往下关）
  const [bars, setBars] = useState(true)
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('')
  const box = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const g = useRef<Gesture>({ pts: new Map(), mode: 'idle', start: { x: 0, y: 0 }, base: { s: 1, x: 0, y: 0 }, dist: 0, q: { x: 0, y: 0 } })
  const zr = useRef(z)
  zr.current = z
  const lastTap = useRef<{ t: number; p: Pt } | null>(null)
  const tapTimer = useRef(0)
  useEffect(() => { setLoaded(false); setZ({ s: 1, x: 0, y: 0 }); setOff(null); setCopied('') }, [cur.id])
  // 每次打开都从头来：上次往下划关掉留下的偏移、放大、收起的上下条都不带过来
  useEffect(() => {
    if (!open) return
    setZ({ s: 1, x: 0, y: 0 }); setOff(null); setBars(true); setCopied('')
    g.current = { pts: new Map(), mode: 'idle', start: { x: 0, y: 0 }, base: { s: 1, x: 0, y: 0 }, dist: 0, q: { x: 0, y: 0 } }
    lastTap.current = null; clearTimeout(tapTimer.current)
  }, [open])
  useEffect(() => () => clearTimeout(tapTimer.current), [])

  // 整个看图层铺满屏幕（左上角就是页面原点），中心就是宽高的一半；用页面像素（不受 zoom 影响）
  const center = () => { const b = box.current!; return { x: b.clientWidth / 2, y: b.clientHeight / 2 } }
  // 放大后拖过头了拉回来：图片边不离开屏幕边（图比屏幕小的那一边居中）
  const clamp = (t: { s: number; x: number; y: number }) => {
    const el = img.current, b = box.current
    if (!el || !b || t.s <= 1) return { s: 1, x: 0, y: 0 }
    const mx = Math.max(0, (el.offsetWidth * t.s - b.clientWidth) / 2), my = Math.max(0, (el.offsetHeight * t.s - b.clientHeight) / 2)
    return { s: t.s, x: Math.max(-mx, Math.min(mx, t.x)), y: Math.max(-my, Math.min(my, t.y)) }
  }
  const go = (dir: number) => { if (gallery.length > 1) setIdx((i) => (i + dir + gallery.length) % gallery.length) }
  const zoomTo = (s: number, p: Pt) => {
    const c = center(), o = zr.current
    const q = { x: (p.x - c.x - o.x) / o.s, y: (p.y - c.y - o.y) / o.s }
    setZ(clamp({ s, x: p.x - c.x - s * q.x, y: p.y - c.y - s * q.y }))
  }

  const down = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const st = g.current
    st.pts.set(e.pointerId, at(e))
    if (st.pts.size === 2) {
      const [a, b] = [...st.pts.values()]
      const m = mid2(a, b), c = center(), o = zr.current
      st.mode = 'pinch'; st.dist = dist(a, b); st.base = { ...o }
      st.q = { x: (m.x - c.x - o.x) / o.s, y: (m.y - c.y - o.y) / o.s }
      setOff(null)
    } else if (st.pts.size === 1) {
      st.mode = 'pending'; st.start = at(e); st.base = { ...zr.current }
    }
  }
  const move = (e: React.PointerEvent) => {
    const st = g.current
    if (!st.pts.has(e.pointerId)) return
    const p = at(e)
    st.pts.set(e.pointerId, p)
    if (st.mode === 'pinch' && st.pts.size >= 2) {
      const [a, b] = [...st.pts.values()]
      const s = Math.min(MAX_ZOOM, Math.max(0.8, st.base.s * dist(a, b) / st.dist))
      const m = mid2(a, b), c = center()
      setZ({ s, x: m.x - c.x - s * st.q.x, y: m.y - c.y - s * st.q.y })
      return
    }
    const dx = p.x - st.start.x, dy = p.y - st.start.y
    if (st.mode === 'pending' && Math.hypot(dx, dy) > 8) {
      st.mode = zr.current.s > 1 ? 'pan' : Math.abs(dx) > Math.abs(dy) ? (gallery.length > 1 ? 'swipeX' : 'idle') : dy > 0 ? 'swipeY' : 'idle'
    }
    if (st.mode === 'pan') setZ({ ...st.base, x: st.base.x + dx, y: st.base.y + dy })
    else if (st.mode === 'swipeX') setOff({ x: dx, y: 0 })
    else if (st.mode === 'swipeY') setOff({ x: 0, y: Math.max(0, dy) })
  }
  const up = (e: React.PointerEvent) => {
    const st = g.current
    if (!st.pts.delete(e.pointerId)) return
    const pe = at(e), dx = pe.x - st.start.x, dy = pe.y - st.start.y
    if (st.mode === 'pinch') {
      // 松开一根手指：剩下那根接着拖，不跳
      if (st.pts.size === 1) { const [p] = [...st.pts.values()]; st.mode = 'pan'; st.start = p; st.base = { ...zr.current } }
      else { st.mode = 'idle'; setZ((o) => clamp(o.s < 1.05 ? { s: 1, x: 0, y: 0 } : o)) }
      return
    }
    if (st.pts.size) return
    const mode = st.mode
    st.mode = 'idle'
    if (mode === 'pan') setZ((o) => clamp(o))
    else if (mode === 'swipeX') { setOff(null); if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1) }
    else if (mode === 'swipeY') { if (dy > 110) setOpen(false); else setOff(null) }
    else if (mode === 'pending') {
      const p = pe, now = performance.now(), last = lastTap.current
      if (last && now - last.t < 300 && dist(last.p, p) < 30) {
        // 双击：放大到 2.5 倍 / 还原
        clearTimeout(tapTimer.current); lastTap.current = null
        if (zr.current.s > 1) setZ({ s: 1, x: 0, y: 0 }); else zoomTo(2.5, p)
      } else {
        lastTap.current = { t: now, p }
        clearTimeout(tapTimer.current)
        tapTimer.current = window.setTimeout(() => setBars((b) => !b), 300)
      }
    }
  }

  // 窄窗口里用鼠标、接了键盘的平板：滚轮缩放（以鼠标为中心），← → 翻图，+ - 0 缩放
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1) }
      else if (e.key === '+' || e.key === '=') setZ((o) => clamp({ ...o, s: Math.min(MAX_ZOOM, o.s * 1.25) }))
      else if (e.key === '-') setZ((o) => (o.s / 1.25 <= 1 ? { s: 1, x: 0, y: 0 } : clamp({ ...o, s: o.s / 1.25 })))
      else if (e.key === '0') setZ({ s: 1, x: 0, y: 0 })
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const wheel = (e: React.WheelEvent) => {
    const s = Math.min(MAX_ZOOM, Math.max(1, zr.current.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2)))
    if (s === 1) setZ({ s: 1, x: 0, y: 0 }); else zoomTo(s, at(e))
  }

  const copy = () => copyImage(cur.url).then(() => setCopied('ok'), () => setCopied('fail')).finally(() => setTimeout(() => setCopied(''), 1800))
  const fade = off ? Math.min(0.7, off.y / 400) : 0
  const moving = g.current.mode !== 'idle' && g.current.mode !== 'pending'
  const sub = d?.state === 'running' ? `${humanSize(d.received)}${d.total ? ` / ${humanSize(d.total)}` : ''}` : d?.state === 'done' ? '已保存' : d?.state === 'error' ? d.message : cur.size
  const key = 'grid size-11 shrink-0 place-items-center rounded-full text-white/90 outline-none active:bg-white/15'

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Popup aria-label="看大图" data-phone-ui className="fixed inset-x-0 top-0 z-[60] h-[var(--app-h,100dvh)] overflow-hidden outline-none transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0"
          style={{ background: `rgb(0 0 0 / ${1 - fade})` }}>
          <Dialog.Title className="sr-only">{cur.name}</Dialog.Title>
          <div ref={box} className="absolute inset-0 flex touch-none items-center justify-center select-none"
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
            {/* 加载中：和电脑版一样的点阵闪烁，按图片比例占位，加载完图片原地淡入 */}
            {!loaded && <div className="dots-ink dots-on-dark absolute animate-pulse rounded-[14px]"
              style={cur.w && cur.h ? { aspectRatio: `${cur.w} / ${cur.h}`, width: `min(${cur.w}px, 100%, calc(var(--app-h, 100dvh) * ${(cur.w / cur.h).toFixed(4)}))` } : { width: 160, height: 160 }} />}
            <img ref={img} key={cur.id} src={cur.url} alt={cur.name} draggable={false} onLoad={() => setLoaded(true)} width={cur.w} height={cur.h}
              style={{
                transform: `translate(${z.x + (off?.x ?? 0)}px, ${z.y + (off?.y ?? 0)}px) scale(${z.s * (1 - fade * 0.4)})`,
                transition: moving ? 'none' : 'transform 160ms ease-out, opacity 200ms',
              }}
              className={cx('pointer-events-none h-auto max-h-full w-auto max-w-full object-contain', loaded ? 'opacity-100' : 'opacity-0')} />
          </div>

          <div className={cx('safe-x absolute inset-x-0 top-0 bg-gradient-to-b from-black/60 to-transparent pt-[env(safe-area-inset-top)] transition-opacity duration-150', bars && !off ? 'opacity-100' : 'pointer-events-none opacity-0')}>
            <div className="flex h-14 items-center gap-1 px-1.5">
              <Dialog.Close aria-label="关闭" className={key}><X size={24} /></Dialog.Close>
              <div className="min-w-0 flex-1 leading-tight text-white">
                <div className="truncate text-[15px] font-semibold">{cur.name}</div>
                <div className="truncate font-mono text-[11.5px] text-white/60">{gallery.length > 1 && <span className="mr-2">{idx + 1} / {gallery.length}</span>}{z.s > 1 && <span className="mr-2">{Math.round(z.s * 100)}%</span>}{sub}</div>
              </div>
            </div>
          </div>

          <div className={cx('safe-x absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent pb-[env(safe-area-inset-bottom)] transition-opacity duration-150', bars && !off ? 'opacity-100' : 'pointer-events-none opacity-0')}>
            {copied && <div role="status" className="mx-auto w-fit max-w-[calc(100%-32px)] rounded-[12px] bg-black/60 px-3 py-1 text-center text-[13px] text-white">{copied === 'ok' ? '图片已复制' : '这个浏览器复制不了图片，点下载保存'}</div>}
            <div className="flex h-16 items-center justify-center gap-6">
              <button aria-label={copied === 'ok' ? '已复制' : copied === 'fail' ? '复制失败' : '复制图片'} onClick={copy} className={key}>{copied === 'ok' ? <Check size={22} className="text-mint" /> : copied === 'fail' ? <X size={22} className="text-rose" /> : <Copy size={22} />}</button>
              {d?.state === 'running'
                ? <button aria-label="取消下载" onClick={() => cancelDownload(cur.id)} className={key}><X size={22} /></button>
                : <button aria-label={d?.state === 'error' ? '重新下载' : '下载'} onClick={() => { clearDownload(cur.id); startDownload(cur.id, cur.url, cur.name) }} className={key}>{d?.state === 'error' ? <RotateCw size={22} /> : <Download size={22} />}</button>}
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
