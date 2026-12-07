import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Pin, PinOff, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { plain } from '../../lib/markdown'
import { useSnapshot } from '../../lib/solid'
import { Avatar, cx, soft } from '../../ui'
import { useChat } from './context'
import { dayLabel } from './Message'
import type { Message } from '../../stoat'
import { useTouch } from '../../lib/layout'

/*
  右边的置顶消息面板（标题栏的图钉）：列出这个频道置顶的消息，新的在上面，点一条跳过去。
  有「管理消息」权限的可以在这里直接取消置顶。别人置顶 / 取消置顶时（会有一条系统消息）自动刷新。
*/

/** full：手机上占满整页（外面套 PhonePage），不做宽度动画 */
export function PinsPanel({ onClose, full }: { onClose: () => void; full?: boolean }) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const [ids, setIds] = useState<string[] | null>(null)
  const [err, setErr] = useState('')
  const [lost, setLost] = useState('')
  const touch = useTouch()
  const canPin = useSnapshot(() => !!c.channels.get(chat.channelId)?.havePermission('ManageMessages'), [chat.channelId])

  const load = useCallback(async () => {
    try {
      const { messages } = await c.channels.get(chat.channelId)!.searchWithUsers({ pinned: true, limit: 100, sort: 'Latest' })
      setIds(messages.map((m) => m.id).sort((a, b) => b.localeCompare(a)))
      setErr('')
    } catch (e) { setErr(errorText(e)); setIds([]) }
  }, [c, chat.channelId])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const onMsg = (m: Message) => {
      const t = (m.systemMessage as { type?: string } | undefined)?.type
      if (m.channelId === chat.channelId && (t === 'message_pinned' || t === 'message_unpinned')) void load()
    }
    c.on('messageCreate', onMsg)
    return () => { c.off('messageCreate', onMsg) }
  }, [c, chat.channelId, load])

  // 本地取消置顶后马上从列表里拿掉
  const list = useSnapshot(() => (ids ?? []).flatMap((id) => {
    const m = c.messages.get(id)
    if (!m || !m.pinned) return []
    return [{
      id, uid: m.authorId ?? id, name: m.username ?? '未知用户', at: m.createdAt,
      avatar: m.author?.avatar || m.masquerade?.avatar ? m.avatarURL : undefined,
      text: plain(m.content ?? '', c, chat.serverId) || (m.attachments?.length ? '[图片或文件]' : ''),
    }]
  }), [ids])

  const open = async (id: string) => {
    setLost('')
    if (!(await chat.jumpTo(id))) setLost(id)
    // 手机上跳过去以后把这一页关掉，才看得到那条消息
    else if (full) onClose()
  }

  return (
    <motion.aside aria-label="置顶消息" initial={full ? false : { width: 0, opacity: 0 }} animate={{ width: full ? '100%' : 320, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={soft} className={cx('shrink-0 overflow-hidden', full && 'h-full')}>
      <div className={cx('flex h-full flex-col', full ? 'w-full' : 'w-[320px] py-2 pl-1')}>
        <div className={cx('flex min-h-0 flex-1 flex-col', full ? 'bg-surface pt-[env(safe-area-inset-top)]' : 'raised rounded-[26px]')}>
          <header className="flex h-16 shrink-0 items-center gap-2.5 px-5">
            <span className="grid size-8 place-items-center rounded-[10px] bg-rose-soft text-rose"><Pin size={16} /></span>
            <span className="text-[15px] font-bold">置顶消息</span>
            {ids && <span className="font-mono text-[11px] text-faint">{list.length} 条</span>}
            <span className="flex-1" />
            <button aria-label="关闭置顶消息" onClick={onClose} className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><X size={18} /></button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {err && <div className="mx-2 rounded-xl bg-rose-soft px-3 py-2 text-[12.5px] text-rose-deep">{err}</div>}
            {!ids && <div className="px-4 pt-6 text-center text-[12.5px] text-faint">加载中…</div>}
            {ids && !list.length && !err && (
              <div className="px-6 pt-8 text-center text-[12.5px] leading-relaxed text-faint">
                <Pin size={22} className="mx-auto mb-2 opacity-60" />这个频道还没有置顶消息。<br />{canPin ? (touch ? '长按一条消息选「置顶消息」。' : '右键一条消息选「置顶消息」。') : '有「管理消息」权限的人可以置顶。'}
              </div>
            )}
            <AnimatePresence initial={false}>
              {list.map((h) => (
                <motion.div key={h.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="group relative">
                  <button onClick={() => open(h.id)} className="flex w-full gap-2.5 rounded-[14px] px-2.5 py-2 text-left hover:bg-paper/70">
                    <Avatar id={h.uid} name={h.name} src={h.avatar} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-1.5"><span className="truncate text-[12.5px] font-bold">{h.name}</span>
                        <span className="shrink-0 font-mono text-[10.5px] text-faint">{dayLabel(h.at, true)}{h.at.toTimeString().slice(0, 5)}</span></div>
                      <div className="mt-0.5 line-clamp-4 text-[12.5px] leading-relaxed break-words text-sub">{h.text}</div>
                      {lost === h.id && <div className="mt-1 text-[11.5px] text-rose-deep">消息太早了，往上翻翻看</div>}
                    </div>
                  </button>
                  {canPin && (
                    <button aria-label="取消置顶" title="取消置顶" onClick={() => c.messages.get(h.id)?.unpin().catch((e) => setErr(errorText(e)))}
                      className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-[9px] bg-card text-faint opacity-0 shadow-[0_1px_3px_rgb(60_50_40/.15)] transition-opacity group-hover:opacity-100 hover:text-rose-deep focus-visible:opacity-100">
                      <PinOff size={14} />
                    </button>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </motion.aside>
  )
}
