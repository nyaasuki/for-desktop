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

/** 把图片放进剪贴板：剪贴板只收 PNG，先画到 canvas 上转一下 */
async function copyImage(url: string) {
  const blob = await (await fetch(url)).blob()
  const src = URL.createObjectURL(blob)
  const im = new Image()
  im.src = src
  try { await im.decode() } finally { setTimeout(() => URL.revokeObjectURL(src), 1000) }
  const cv = document.createElement('canvas')
  cv.width = im.naturalWidth; cv.height = im.naturalHeight
  cv.getContext('2d')!.drawImage(im, 0, 0)
  const png = await new Promise<Blob>((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('转换失败'))), 'image/png'))
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

const MAX_ZOOM = 8

/*
  看大图：点图片打开，Esc 或点空白处关掉。
  - 滚轮缩放（以鼠标位置为中心），双击放大 / 还原，放大后按住拖动
  - ← → 翻同一个频道里的其他图片，+ - 缩放，0 还原
  - 复制图片、下载、用浏览器打开
*/
export function ImageViewer({ f, open, setOpen, w, h, mid }: { f: DlFile; open: boolean; setOpen: (v: boolean) => void; w?: number; h?: number; mid?: string }) {
  const { client } = useClient()
  // 打开那一刻拍个快照就够了，不用一直跟着新消息变
  const gallery = useMemo(() => {
    if (!open) return []
    const list = channelImages(client, mid)
    return list.some((x) => x.id === f.id) ? list : [{ ...f, w, h }]
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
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
          <div className="relative grid min-h-0 place-items-center" onClick={close}>
            {!loaded && <div className="dots-ink absolute inset-0 m-auto size-40 animate-pulse rounded-[18px]" />}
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
