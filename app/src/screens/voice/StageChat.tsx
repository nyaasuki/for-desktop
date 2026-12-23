import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { MessageCircle } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { unreadCount } from '../../lib/unreadCount'
import type { Message } from '../../stoat'
import { Avatar, Key, Roll, spring } from '../../ui'

/*
  语音页右上角的「文字聊天」按钮。语音频道里有人发了文字消息、你还没看：
  按钮展开成粉色胶囊「N 条新消息」，外面一圈呼吸光；每来一条就晃一下，
  下面冒出一个气泡显示是谁说了什么（5 秒后收起）。点按钮或气泡都打开聊天。
*/

type Preview = { id: string; uid: string; name: string; avatar?: string; text: string }

export function StageChat({ channelId, onChat }: { channelId: string; onChat: () => void }) {
  const { client } = useClient()
  const c = client!
  const unread = useSnapshot(() => { const ch = c.channels.get(channelId); return ch ? ch.unread && !ch.muted : false }, [channelId])
  const count = useSnapshot(() => { const ch = c.channels.get(channelId); return ch ? unreadCount(ch) : 0 }, [channelId])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [bump, setBump] = useState(0)

  useEffect(() => {
    const on = (m: Message) => {
      if (m.channelId !== channelId || m.authorId === c.user?.id || m.systemMessage) return
      const text = m.content?.trim() || (m.attachments?.length ? '[图片 / 文件]' : '')
      if (!text) return
      setPreview({ id: m.id, uid: m.authorId ?? m.id, name: m.username ?? '有人', avatar: m.customAvatarURL, text })
      setBump((n) => n + 1)
    }
    c.on('messageCreate', on)
    return () => { c.off('messageCreate', on) }
  }, [c, channelId])
  useEffect(() => { if (!preview) return; const t = setTimeout(() => setPreview(null), 5000); return () => clearTimeout(t) }, [preview])
  useEffect(() => { if (!unread) setPreview(null) }, [unread])

  const open = () => { setPreview(null); onChat() }

  return (
    <div className="relative">
      <AnimatePresence initial={false} mode="popLayout">
        {unread ? (
          <motion.button key="pill" layout onClick={open} aria-label="有新消息，打开文字聊天"
            initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={spring}
            className="relative flex h-[34px] items-center gap-1.5 rounded-full bg-rose pr-3.5 pl-3 text-[12.5px] font-semibold text-white shadow-[0_6px_18px_-6px_var(--color-rose)]">
            {/* 呼吸光圈 */}
            <span className="pointer-events-none absolute inset-0 animate-[stage-ping_1.8s_ease-out_infinite] rounded-full ring-2 ring-rose" />
            <motion.span key={bump} initial={{ rotate: 0 }} animate={{ rotate: [0, -16, 12, -8, 4, 0], scale: [1, 1.18, 1] }} transition={{ duration: 0.6 }} className="grid">
              <MessageCircle size={16} />
            </motion.span>
            {count > 0 ? <span className="font-mono tabular-nums"><Roll value={Math.min(count, 99)} />{count > 99 && '+'} 条新消息</span> : <span>新消息</span>}
          </motion.button>
        ) : (
          <motion.span key="key" layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }} transition={spring} className="grid">
            <Key label="文字聊天" side="bottom" onClick={onChat}><MessageCircle size={16} /></Key>
          </motion.span>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {preview && (
          // 外层和聊天键一样宽：小三角按它居中，正对着键；卡片右边和键对齐
          <motion.div key={preview.id}
            initial={{ opacity: 0, y: -8, scale: 0.92 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.96 }} transition={spring}
            className="absolute inset-x-0 top-full z-20 mt-2.5 origin-top-right">
            <button onClick={open} className="raised absolute top-0 right-0 flex w-[264px] items-start gap-2.5 rounded-[16px] p-3 text-left">
              <Avatar id={preview.uid} name={preview.name} src={preview.avatar} size={30} />
              <span className="relative min-w-0 flex-1 leading-snug">
                <span className="block truncate text-[12.5px] font-semibold text-ink">{preview.name}</span>
                <span className="line-clamp-2 text-[12.5px] text-sub">{preview.text}</span>
              </span>
            </button>
            {/* 盖在卡片上边沿：底色和卡片一样，只有朝上的两条边描一圈卡片的边线 */}
            <i className="pointer-events-none absolute -top-[5px] left-1/2 -ml-[5px] size-2.5 rotate-45 rounded-tl-[3px] bg-surface shadow-[-1px_-1px_0_0_var(--color-edge)]" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
