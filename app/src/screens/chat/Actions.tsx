import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Popover } from '@base-ui/react/popover'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { BellDot, CheckSquare, Copy, Fingerprint, Forward, Link2, NotebookPen, Pencil, Pin, PinOff, Reply, SmilePlus, Trash2, Flag } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { cx } from '../../ui'
import { Key } from '../../ui'
import { EmojiPicker, type Picked } from './EmojiPicker'
import { useChat } from './context'
import { openReport } from '../Report'
import { startSelect } from './select'
import { openForward } from './Forward'

/* 消息上的操作：右键菜单、鼠标悬停时右上角的小工具条、行内编辑、删除确认 */

export type Perms = { mine: boolean; canReply: boolean; canReact: boolean; canDelete: boolean; canPin: boolean }

const QUICK = ['👍', '❤️', '😂', '🎉', '👀']
const item = 'flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-ink outline-none select-none transition-colors data-highlighted:bg-rose-soft data-highlighted:text-rose-deep'

function useActions(id: string) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const m = () => c.messages.get(id)
  return {
    react: (emoji: string) => { const x = m(); if (!x) return; const mine = x.reactions.get(emoji)?.has(c.user?.id ?? ''); (mine ? x.unreact(emoji) : x.react(emoji)).catch(() => {}) },
    reply: () => chat.reply(id),
    edit: () => chat.setEditing(id),
    copyText: () => navigator.clipboard.writeText(m()?.content ?? ''),
    copyLink: () => { const x = m(); if (x) navigator.clipboard.writeText(x.url ?? x.path) },
    copyId: () => navigator.clipboard.writeText(id),
    pinned: () => !!m()?.pinned,
    inNotes: () => m()?.channel?.type === 'SavedMessages',
    /** 从这条开始标为未读：已读位置挪到它前一条（跳过下一次自动标已读，不然看着它就又已读了） */
    markUnread: () => {
      const x = m(); const ch = x?.channel; if (!x || !ch) return
      const before = c.messages.filter((y) => y.channelId === ch.id && y.id < id).reduce<string | undefined>((a, y) => (!a || y.id > a ? y.id : a), undefined)
      void ch.ack(before ?? '0'.repeat(26), true, false, true)
    },
    /** 存到笔记：把文字、附件链接和原消息链接发到自己的笔记频道 */
    saveToNotes: async () => {
      const x = m(); if (!x) return
      const notes = c.channels.find((ch) => ch.type === 'SavedMessages') ?? await c.user!.openDM()
      const where = x.channel?.type === 'DirectMessage' ? '私信' : x.channel?.type === 'Group' ? x.channel.name ?? '群聊' : '#' + (x.channel?.name ?? '')
      const files = (x.attachments ?? []).map((f) => f.originalUrl).filter(Boolean)
      const body = [x.content?.trim(), ...files].filter(Boolean).join('\n')
      await notes.sendMessage({ content: `${body}\n\n— ${x.username ?? '有人'} · [${where}](${x.url ?? ''})`.slice(0, 2000) }).catch(() => {})
    },
    /** 置顶 / 取消置顶；服务器回 MessageUpdate 之前先在本地改掉，图钉马上出现 */
    togglePin: () => {
      const x = m(); if (!x) return
      const was = x.pinned
      c.messages.updateUnderlyingObject(id, 'pinned', !was)
      ;(was ? x.unpin() : x.pin()).catch(() => c.messages.updateUnderlyingObject(id, 'pinned', was))
    },
  }
}

export function MessageMenu({ id, perms, children, onDelete }: { id: string; perms: Perms; children: ReactNode; onDelete: (skipConfirm: boolean) => void }) {
  const a = useActions(id)
  const chat = useChat()
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50 outline-none">
          <ContextMenu.Popup className="raised w-56 origin-[var(--transform-origin)] rounded-[18px] p-2 outline-none transition-[scale,opacity] duration-150 ease-[cubic-bezier(.2,.9,.3,1.25)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            {perms.canReact && (
              <div className="well mb-2 flex justify-between rounded-[13px] p-1">
                {QUICK.map((e) => (
                  <ContextMenu.Item key={e} onClick={() => a.react(e)} aria-label={`回应 ${e}`} className="grid size-8 place-items-center rounded-[10px] text-[17px] outline-none transition-transform duration-150 data-highlighted:scale-125">{e}</ContextMenu.Item>
                ))}
              </div>
            )}
            {perms.canReply && <ContextMenu.Item className={item} onClick={a.reply}><Reply size={15} />回复</ContextMenu.Item>}
            {perms.mine && <ContextMenu.Item className={item} onClick={a.edit}><Pencil size={15} />编辑</ContextMenu.Item>}
            {perms.canPin && (a.pinned()
              ? <ContextMenu.Item className={item} onClick={a.togglePin}><PinOff size={15} />取消置顶</ContextMenu.Item>
              : <ContextMenu.Item className={item} onClick={a.togglePin}><Pin size={15} />置顶消息</ContextMenu.Item>)}
            <ContextMenu.Item className={item} onClick={() => openForward(id)}><Forward size={15} />转发</ContextMenu.Item>
            {!a.inNotes() && <ContextMenu.Item className={item} onClick={() => void a.saveToNotes()}><NotebookPen size={15} />存到笔记</ContextMenu.Item>}
            {!a.inNotes() && <ContextMenu.Item className={item} onClick={a.markUnread}><BellDot size={15} />从这里标为未读</ContextMenu.Item>}
            <ContextMenu.Item className={item} onClick={a.copyText}><Copy size={15} />复制文字</ContextMenu.Item>
            <ContextMenu.Item className={item} onClick={a.copyLink}><Link2 size={15} />复制消息链接</ContextMenu.Item>
            <ContextMenu.Item className={item} onClick={a.copyId}><Fingerprint size={15} />复制消息 ID</ContextMenu.Item>
            {!perms.mine && !a.inNotes() && <ContextMenu.Item className={item} onClick={() => openReport({ type: 'Message', id })}><Flag size={15} />举报消息</ContextMenu.Item>}
            {perms.canDelete && (
              <>
                <ContextMenu.Separator className="mx-2 my-1.5 h-px bg-edge" />
                {perms.canPin && <ContextMenu.Item className={item} onClick={() => startSelect(chat.channelId, id)}><CheckSquare size={15} />选择多条消息</ContextMenu.Item>}
                <ContextMenu.Item className={cx(item, 'text-rose-deep data-highlighted:bg-rose data-highlighted:text-white')} onClick={(e) => onDelete(e.shiftKey)}><Trash2 size={15} />删除消息</ContextMenu.Item>
              </>
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

/** 悬停工具条：回应、回复、编辑、删除（按住 Shift 点删除不弹确认） */
export function HoverBar({ id, perms, onDelete }: { id: string; perms: Perms; onDelete: (skipConfirm: boolean) => void }) {
  const a = useActions(id)
  const chat = useChat()
  const [open, setOpen] = useState(false)
  return (
    <div className={cx('raised absolute -top-3.5 right-4 z-10 flex gap-0.5 rounded-[13px] p-1 transition-all duration-150',
      open ? 'opacity-100' : 'pointer-events-none translate-y-1 opacity-0 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100')}>
      {perms.canReact && (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger render={<Key label="添加回应" size={28}><SmilePlus size={15} /></Key>} />
          <Popover.Portal>
            <Popover.Positioner side="left" align="start" sideOffset={8} className="z-50">
              <Popover.Popup className="raised origin-[var(--transform-origin)] rounded-[22px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
                <EmojiPicker serverId={chat.serverId} onPick={(p: Picked, keep) => { a.react(p.kind === 'unicode' ? p.char : p.id); if (!keep) setOpen(false) }} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
      {perms.canReply && <Key label="回复" size={28} onClick={a.reply}><Reply size={15} /></Key>}
      {perms.mine && <Key label="编辑" size={28} onClick={a.edit}><Pencil size={15} /></Key>}
      {perms.canDelete && (
        <span onClickCapture={(e) => { e.stopPropagation(); onDelete(e.shiftKey) }}>
          <Key label="删除（按住 Shift 不用确认）" size={28} className="hover:!bg-rose-soft hover:!text-rose-deep"><Trash2 size={15} /></Key>
        </span>
      )}
    </div>
  )
}

/** 行内编辑：回车保存，Esc 取消，内容清空再保存等于问你要不要删除 */
export function EditBox({ id, initial, onDeleteAsk }: { id: string; initial: string; onDeleteAsk: () => void }) {
  const { client } = useClient()
  const chat = useChat()
  const [text, setText] = useState(initial)
  const [err, setErr] = useState<string | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } }, [])
  useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = '0px'; el.style.height = el.scrollHeight + 'px' } }, [text])
  const done = () => { chat.setEditing(null); chat.focusComposer() }
  const save = async () => {
    const t = text.trim()
    if (!t) { onDeleteAsk(); return }
    if (t === initial.trim()) { done(); return }
    try { await client?.messages.get(id)?.edit({ content: t }); done() } catch (e) { setErr(errorText(e)) }
  }
  return (
    <div className="mt-1">
      <div className="well rounded-[14px] px-3 py-2 focus-within:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]">
        <textarea ref={ref} aria-label="编辑消息" value={text} onChange={(e) => setText(e.target.value)} rows={1}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save() }
            if (e.key === 'Escape') { e.preventDefault(); done() }
          }}
          className="w-full resize-none bg-transparent text-[14.5px] leading-relaxed outline-none" />
      </div>
      <div className="mt-1 font-mono text-[11px] text-faint">
        {err ? <span className="text-rose-deep">{err}</span> : <>Esc <button className="text-link hover:underline" onClick={done}>取消</button> · 回车 <button className="text-link hover:underline" onClick={save}>保存</button></>}
      </div>
    </div>
  )
}

/** 删除确认 */
export function DeleteDialog({ open, setOpen, onConfirm, preview }: { open: boolean; setOpen: (v: boolean) => void; onConfirm: () => void; preview: ReactNode }) {
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-veil/25 backdrop-blur-[2px] transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <AlertDialog.Popup className="raised fixed top-1/2 left-1/2 z-50 w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-[24px] p-5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <AlertDialog.Title className="text-[17px] font-bold">删除这条消息？</AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-[13px] text-sub">删了就找不回来了。下次可以按住 Shift 点删除，跳过这一步。</AlertDialog.Description>
          <div className="lcd mt-3 max-h-[160px] overflow-hidden rounded-[14px] px-3 py-2.5 text-[13.5px]">{preview}</div>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Close className="h-9 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]">取消</AlertDialog.Close>
            <button autoFocus onClick={() => { onConfirm(); setOpen(false) }} className="h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105">删除</button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
