import { useEffect, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { AtSign, CheckCheck, Hash, MessageCircle } from 'lucide-react'
import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { plain } from '../lib/markdown'
import { openMessageLink } from '../lib/invite'
import { mentionIds } from '../lib/mentionCount'
import { Avatar, Roll, cx, usePixelSnap } from '../ui'

/*
  「提到我的」：标题栏上的 @ 按钮，数字是还没看的 @ 我（含 @ 我所在的身份组）。
  点开按频道列出来，每条显示谁、什么时候、说了什么；点一下跳过去，频道标题右边可以整个标为已读。
  数据来自服务器的未读记录（channelUnreads 的 mentions），不在缓存里的消息打开时去拉。
  通知级别设成「不通知」的频道不算。
*/

export type MentionRow = { cid: string; sid?: string; where: string; server?: string; dm: boolean; ids: string[] }

/** 还没看的 @ 我，按频道分组，最新的在前（手机「提醒」标签也用） */
export function useMentionRows() {
  const { client } = useClient()
  const c = client!
  return useSnapshot((): MentionRow[] => c.channels
    .map((ch) => ({ ch, ids: mentionIds(c, ch) }))
    .filter((x) => x.ids.length)
    .map(({ ch, ids }) => ({
      cid: ch.id, sid: ch.serverId || undefined,
      where: ch.type === 'DirectMessage' ? (ch.recipient?.displayName ?? '私信') : ch.type === 'Group' ? (ch.name ?? '群聊') : '#' + (ch.name ?? ''),
      server: ch.server?.name, dm: ch.type === 'DirectMessage' || ch.type === 'Group',
      ids: ids.sort().reverse(),
    }))
    .sort((a, b) => (a.ids[0] < b.ids[0] ? 1 : -1)))
}

export function Inbox() {
  const { client } = useClient()
  const c = client!
  const [open, setOpen] = useState(false)
  const rows = useMentionRows()
  const total = rows.reduce((n, r) => n + r.ids.length, 0)
  const snap = usePixelSnap<HTMLButtonElement>()

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger ref={snap} onDoubleClick={(e) => e.stopPropagation()} aria-label={total ? `提到我的（${total} 条没看）` : '提到我的'}
        className={cx('well relative grid h-8 w-10 shrink-0 place-items-center rounded-[11px] outline-none', total ? 'text-rose-deep' : 'text-faint hover:text-sub')}>
        <AtSign size={16} />
        {/* 16 高，宽按位数 16 / 20 / 24，离按钮右上各伸出 4；按钮 40×32、图标 16。这些都是 4 的倍数：125%、150%、175% 下角标和图标都落在整像素上
            （按钮本身由 usePixelSnap 用 left / top 挪到整像素，所以按钮要保持 relative）。数字用 Roll center 按大写字高上下正中（不认裁边的旧内核里偏上约 1 像素，顶上垫 1 像素补回来）。超过 99 显示「99+」，和频道列表、服务器栏一致 */}
        {total > 0 && <span style={{ width: total < 10 ? 16 : total < 100 ? 20 : 24 }}
          className="absolute -top-1 -right-1 grid h-4 place-items-center rounded-full bg-rose font-mono text-[10.5px] font-bold text-white not-supports-[text-box:trim-both_cap_alphabetic]:pt-px"><Roll value={total > 99 ? '99+' : total} center /></span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="center" sideOffset={8} className="z-50">
          <Popover.Popup className="raised flex max-h-[min(560px,calc(100vh-90px))] w-[400px] origin-[var(--transform-origin)] flex-col rounded-[20px] outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="flex items-center gap-2 px-4 pt-3.5 pb-2">
              <Popover.Title className="flex-1 text-[15px] font-bold">提到我的</Popover.Title>
              {total > 0 && <button onClick={() => rows.forEach((r) => c.channels.get(r.cid)?.ack())} className="flex items-center gap-1 text-[12px] font-semibold text-faint hover:text-ink"><CheckCheck size={14} />全部标为已读</button>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {!rows.length ? (
                <div className="lcd m-2 rounded-[14px] px-4 py-8 text-center text-[13px] text-faint">没有没看的 @ 你的消息</div>
              ) : rows.map((r) => (
                <div key={r.cid} className="mb-1.5">
                  <div className="flex items-center gap-1.5 px-2.5 pt-2 pb-1 text-[12px] text-faint">
                    {r.dm ? <MessageCircle size={13} className="shrink-0" /> : <Hash size={13} className="shrink-0" />}
                    {/* 用格子排：放得下就都写全，放不下时短的那个写全、长的省略，两个都长就各占一半 */}
                    <span className="grid min-w-0 flex-1 auto-cols-[minmax(0,auto)] grid-flow-col justify-start gap-1.5">
                      <span className="truncate font-semibold text-sub">{r.dm ? r.where : r.where.slice(1)}</span>
                      {r.server && <span className="truncate">· {r.server}</span>}
                    </span>
                    <button onClick={() => c.channels.get(r.cid)?.ack()} aria-label={`${r.where} 标为已读`} className="shrink-0 rounded-md whitespace-nowrap px-1.5 py-0.5 font-semibold hover:bg-black/[0.05] hover:text-ink">标为已读</button>
                  </div>
                  {r.ids.slice(0, 20).map((id) => (
                    <Mention key={id} cid={r.cid} id={id} onOpen={() => { setOpen(false); openMessageLink({ sid: r.sid, cid: r.cid, mid: id }) }} />
                  ))}
                  {r.ids.length > 20 && <div className="px-3 py-1 text-[12px] text-faint">还有 {r.ids.length - 20} 条，进频道看</div>}
                </div>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function Mention({ cid, id, onOpen, big }: { cid: string; id: string; onOpen: () => void; big?: boolean }) {
  const { client } = useClient()
  const c = client!
  const [missing, setMissing] = useState(false)
  const m = useSnapshot(() => {
    const x = c.messages.get(id)
    if (!x) return null
    const sid = x.channel?.serverId || undefined
    return { name: x.username ?? '有人', author: x.authorId ?? id, avatar: x.customAvatarURL, at: x.createdAt, text: plain(x.content ?? '', c, sid) || (x.attachments?.length ? '[图片或文件]' : '') }
  }, [id])
  useEffect(() => {
    if (m || missing) return
    c.channels.get(cid)?.fetchMessage(id).catch(() => setMissing(true))
  }, [m, missing, cid, id, c])
  return (
    <button onClick={onOpen} className={cx('flex w-full gap-2.5 rounded-[13px] px-2.5 text-left hover:bg-black/[0.04]', !m && 'items-center', big ? 'py-2.5' : 'py-2')}>
      {m ? <Avatar id={m.author} name={m.name} src={m.avatar} size={big ? 36 : 30} /> : <span className={cx('shrink-0 animate-pulse rounded-full bg-black/[0.06]', big ? 'size-9' : 'size-[30px]')} />}
      <div className="min-w-0 flex-1 leading-snug">
        <div className="flex items-baseline gap-2">
          <span className={cx('truncate font-bold', big ? 'text-[14.5px]' : 'text-[13px]')}>{m?.name ?? (missing ? '消息已删除' : '加载中…')}</span>
          {m && <span className="shrink-0 font-mono text-[10.5px] text-faint">{when(m.at)}</span>}
        </div>
        {m && <div className={cx('line-clamp-2 break-words', big ? 'text-[14px] text-text' : 'text-[12.5px] text-sub')}>{m.text}</div>}
      </div>
    </button>
  )
}

function when(d: Date) {
  const now = new Date()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.toDateString() === now.toDateString()) return hm
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return '昨天 ' + hm
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
}
