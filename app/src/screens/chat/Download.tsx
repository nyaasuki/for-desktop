import { useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Download, ExternalLink, FolderOpen, RotateCw, SquareArrowOutUpRight, X } from 'lucide-react'
import { cancelDownload, clearDownload, openDownload, revealDownload, startDownload, useDownload } from '../../lib/downloads'
import { humanSize } from '../../lib/upload'
import { isTauri, openExternal } from '../../lib/native'
import { Key, cx } from '../../ui'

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
    : d?.state === 'error' ? <Key label="重新下载" size={32} onClick={() => { clearDownload(f.id); startDownload(f.id, f.url, f.name) }}><RotateCw size={15} /></Key>
    : <Key label="下载" size={32} onClick={() => startDownload(f.id, f.url, f.name)}><Download size={16} /></Key>
  return { sub, buttons, busy: !!d }
}

/** 看大图：点图片打开，Esc 或点空白处关掉 */
export function ImageViewer({ f, open, setOpen, w, h }: { f: DlFile; open: boolean; setOpen: (v: boolean) => void; w?: number; h?: number }) {
  const ui = useDownloadUi(f)
  const [loaded, setLoaded] = useState(false)
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-[#2f2c2a]/70 backdrop-blur-[3px] transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 p-10 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false) }}>
          <Dialog.Title className="sr-only">{f.name}</Dialog.Title>
          <div className="relative grid min-h-0 place-items-center" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false) }}>
            {!loaded && <div className="dots-ink absolute inset-0 m-auto size-40 animate-pulse rounded-[18px]" />}
            <img src={f.url} alt={f.name} draggable={false} onLoad={() => setLoaded(true)} width={w} height={h}
              className={cx('max-h-[calc(100vh-150px)] max-w-[calc(100vw-80px)] rounded-[14px] object-contain shadow-[0_20px_60px_rgb(0_0_0/.35)] transition-opacity duration-200', loaded ? 'opacity-100' : 'opacity-0')} />
          </div>
          <div className="raised flex max-w-[min(560px,calc(100vw-80px))] items-center gap-3 rounded-[16px] py-1.5 pr-1.5 pl-4">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13.5px] font-semibold">{f.name}</div>
              <div className="font-mono text-[11px] text-faint">{ui.sub}</div>
            </div>
            {ui.buttons}
            {!isTauri ? null : <Key label="用浏览器打开" size={32} onClick={() => openExternal(f.url)}><ExternalLink size={15} /></Key>}
            <Dialog.Close render={<span />}><Key label="关闭（Esc）" size={32}><X size={16} /></Key></Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
