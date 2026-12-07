import { CheckCheck, ExternalLink, MessageCircle, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Avatar, cx } from '../../ui'

/* 通知卡片（通知窗口里一张一张叠着）：头像、谁 · 在哪、消息内容、「还有 N 条」，已读 / 打开，底部细线倒计时 */

export type ToastItem = {
  /** 频道 id：同一个频道的新消息合并到一张卡片上 */
  id: string
  /** 每来一条新消息加一，计时重新开始 */
  rev: number
  who: string
  /** 发消息的人（头像底色按它算） */
  authorId: string
  avatar?: string
  /** #频道 · 服务器，私信是空的 */
  where: string
  text: string
  /** 这张卡片之后又来了几条 */
  more: number
  at: number
}

export type ToastAction = 'open' | 'read' | 'close'

/** 卡片停留多久（鼠标放在通知窗口上时暂停） */
export const TOAST_MS = 6000

export function ToastCard({ t, paused, act }: { t: ToastItem; paused: boolean; act: (a: ToastAction) => void }) {
  // 剩余时间：暂停时冻结，来了新消息（rev 变了）重新开始
  const [left, setLeft] = useState(TOAST_MS)
  const startAt = useRef(0)
  const base = useRef(TOAST_MS)
  useEffect(() => { base.current = TOAST_MS; setLeft(TOAST_MS) }, [t.rev])
  useEffect(() => {
    if (paused) return
    startAt.current = performance.now()
    const from = base.current
    const timer = setTimeout(() => act('close'), from)
    return () => { clearTimeout(timer); base.current = Math.max(0, from - (performance.now() - startAt.current)); setLeft(base.current) }
  }, [paused, t.rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const when = timeText(t.at)
  return (
    <div role="alert" onClick={() => act('open')}
      className="raised relative w-[min(360px,calc(100vw-24px))] cursor-pointer overflow-hidden rounded-[18px] p-3 pr-3.5 select-none">
      <div className="flex gap-3">
        <div className="relative shrink-0 self-start">
          <Avatar id={t.authorId} name={t.who} src={t.avatar} size={40} />
          <span className="absolute -right-1 -bottom-1 grid size-[18px] place-items-center rounded-full bg-rose text-white ring-2 ring-[var(--color-card)]"><MessageCircle size={10} /></span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="max-w-[60%] shrink-0 truncate text-[13.5px] font-bold text-ink">{t.who}</span>
            <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{t.where}</span>
            <span className="shrink-0 font-mono text-[10.5px] text-faint">{when}</span>
            <button aria-label="关掉" onClick={(e) => { e.stopPropagation(); act('close') }}
              className="-mr-1 grid size-5 shrink-0 place-items-center rounded-md text-faint hover:bg-black/[0.05] hover:text-ink"><X size={12} /></button>
          </div>
          <div className="mt-0.5 line-clamp-2 text-[13px] leading-snug break-words text-text">{t.text || '[图片或文件]'}</div>
          {t.more > 0 && <div className="mt-1 font-mono text-[11px] font-semibold text-rose-deep">还有 {t.more > 99 ? '99+' : t.more} 条新消息</div>}
          <div className="mt-2 flex justify-end gap-2">
            <button onClick={(e) => { e.stopPropagation(); act('read') }}
              className="flex h-7 items-center gap-1.5 rounded-[10px] px-3 text-[12.5px] font-semibold text-sub ring-1 ring-edge hover:bg-black/[0.05] hover:text-ink"><CheckCheck size={14} />已读</button>
            <button onClick={(e) => { e.stopPropagation(); act('open') }}
              className="flex h-7 items-center gap-1.5 rounded-[10px] bg-rose px-3 text-[12.5px] font-bold text-white hover:brightness-105"><ExternalLink size={14} />打开</button>
          </div>
        </div>
      </div>
      {/* 倒计时细线：暂停时停在当前位置 */}
      <div key={`${t.rev}-${paused}`} className={cx('absolute bottom-0 left-0 h-[2px] bg-rose/60', !paused && 'toast-bar')}
        style={{ width: `${(left / TOAST_MS) * 100}%`, animationDuration: `${left}ms` }} />
    </div>
  )
}

function timeText(at: number) {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return '刚刚'
  return new Date(at).toTimeString().slice(0, 5)
}
