import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Popover } from '@base-ui/react/popover'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { BellDot, Check, CheckSquare, CircleCheck, CircleX, Copy, Fingerprint, Forward, Link2, NotebookPen, Pencil, Pin, PinOff, Reply, SmilePlus, Trash2, Flag } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { Avatar, Key, cx } from '../../ui'
import { useSnapshot } from '../../lib/solid'
import { plain } from '../../lib/markdown'
import { isTouch, useTouch } from '../../lib/layout'
import { useLongPress } from '../../lib/longpress'
import { Sheet, SheetRow } from '../../components/Sheet'
import { EmojiPicker, type Picked } from './EmojiPicker'
import { useChat } from './context'
import { openReport } from '../Report'
import { startSelect, useSelecting } from './select'
import { openForward } from './Forward'
import { useBackClose } from '../../lib/backstack'

/* 消息上的操作：右键菜单、鼠标悬停时右上角的小工具条、行内编辑、删除确认 */

export type Perms = {
  /** canReact：能自己挑表情回应（有回应权限，且机器人没设「只许点预设」）；canTapReaction：能点消息下面已有的回应 */
  mine: boolean; canReply: boolean; canReact: boolean; canTapReaction: boolean; canDelete: boolean; canPin: boolean
  /** 论坛帖子里：发帖人和能管理消息的人能把一条回复标为答案（mark），已经是答案的能取消（unmark） */
  answer?: 'mark' | 'unmark'
}

const QUICK = ['👍', '❤️', '😂', '🎉', '👀']
const item = 'flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-ink outline-none select-none transition-colors data-highlighted:bg-rose-soft data-highlighted:text-rose-deep'

function useActions(id: string) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const m = () => c.messages.get(id)
  return {
    react: (pick: string) => {
      const x = m(); if (!x) return
      // ❤ 和 ❤️ 只差一个变体选择符（FE0F）：已有的回应（含机器人预设）里有同一个表情就用它，不另开一格
      const bare = (e: string) => e.replace(/\uFE0F/g, '')
      const keys = [...(x.interactions?.reactions ?? []), ...x.reactions.keys()]
      const emoji = keys.includes(pick) ? pick : keys.find((k) => bare(k) === bare(pick)) ?? pick
      const mine = x.reactions.get(emoji)?.has(c.user?.id ?? ''); (mine ? x.unreact(emoji) : x.react(emoji)).catch(() => {})
    },
    reply: () => chat.reply(id),
    edit: () => chat.setEditing(id),
    copyText: () => navigator.clipboard.writeText(m()?.content ?? ''),
    copyLink: () => { const x = m(); if (x) navigator.clipboard.writeText(x.url ?? x.path) },
    copyId: () => navigator.clipboard.writeText(id),
    pinned: () => !!m()?.pinned,
    /** 帖子：标为答案 / 取消答案 */
    toggleAnswer: (on: boolean) => { void m()?.channel?.editPost(on ? { answer: id } : { remove_answer: true }).catch(() => {}) },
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
  const touch = useTouch()
  const selecting = useSelecting(chat.channelId)
  const [sheet, setSheet] = useState(false)
  // 手指设备：长按出底部面板（多选时不弹，点一下就是选）
  const press = useLongPress((el) => { if (!el.closest('video, audio, input, textarea')) setSheet(true) }, touch && !selecting)
  if (touch) {
    return (
      <>
        <div {...press} className="select-none [-webkit-touch-callout:none]">{children}</div>
        <PressSheet id={id} perms={perms} open={sheet} onClose={() => setSheet(false)} onDelete={() => onDelete(false)} />
      </>
    )
  }
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal className="relative z-50">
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
            {perms.answer === 'mark' && <ContextMenu.Item className={item} onClick={() => a.toggleAnswer(true)}><CircleCheck size={15} />标为答案</ContextMenu.Item>}
            {perms.answer === 'unmark' && <ContextMenu.Item className={item} onClick={() => a.toggleAnswer(false)}><CircleX size={15} />取消答案</ContextMenu.Item>}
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

/** 手机长按消息弹出的底部面板：上面是这条消息，然后常用表情、四个大按钮、其余操作 */
function PressSheet({ id, perms, open, onClose, onDelete }: { id: string; perms: Perms; open: boolean; onClose: () => void; onDelete: () => void }) {
  const a = useActions(id)
  const chat = useChat()
  const { client } = useClient()
  const c = client!
  const m = useSnapshot(() => {
    const x = c.messages.get(id)
    return x ? { name: x.username ?? '未知用户', uid: x.authorId ?? id, avatar: x.customAvatarURL, at: x.createdAt, text: plain(x.content ?? '', c, chat.serverId) || (x.attachments?.length ? '[附件]' : '') } : null
  }, [id])
  const [emoji, setEmoji] = useState(false)
  const [copied, setCopied] = useState('')
  // 先关面板再做事；复制类的在面板上闪一下「已复制」再关
  const run = (f: () => unknown) => () => { onClose(); void f() }
  const copy = (what: string, f: () => unknown) => () => { void f(); setCopied(what); setTimeout(() => { setCopied(''); onClose() }, 600) }
  const tile = (icon: ReactNode, label: string, onClick: () => void) => (
    <button key={label} onClick={onClick} className="flex h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[16px] bg-card text-[12.5px] text-sub ring-1 ring-black/[0.05] active:bg-rose-soft">
      <span className="grid size-6 place-items-center text-ink">{icon}</span><span className="max-w-full truncate px-1">{label}</span>
    </button>
  )
  const notes = a.inNotes()
  return (
    <>
      <Sheet open={open && !emoji} onClose={onClose} label="消息操作">
        {m && (
          <div className="mx-4 flex items-start gap-2.5 rounded-[14px] bg-black/[0.035] px-3 py-2">
            <Avatar id={m.uid} name={m.name} src={m.avatar} size={28} />
            <div className="min-w-0 flex-1 text-[13.5px] leading-snug">
              <div className="flex items-baseline gap-1.5"><b className="min-w-0 truncate font-bold">{m.name}</b><span className="shrink-0 font-mono text-[10.5px] text-faint">{m.at.toTimeString().slice(0, 5)}</span></div>
              <div className="line-clamp-2 break-words text-sub">{m.text}</div>
            </div>
          </div>
        )}
        {perms.canReact && (
          <div className="mt-2.5 flex justify-between px-4 [&>*]:shrink-0 max-[340px]:[&>*:nth-child(6)]:hidden">
            {SHEET_QUICK.map((e) => <button key={e} onClick={run(() => a.react(e))} aria-label={'回应 ' + e} className="grid size-11 place-items-center rounded-full bg-card text-[22px] leading-none ring-1 ring-black/[0.05] active:scale-110">{e}</button>)}
            <button onClick={() => setEmoji(true)} aria-label="更多表情" className="grid size-11 place-items-center rounded-full bg-card text-sub ring-1 ring-black/[0.05]"><SmilePlus size={20} /></button>
          </div>
        )}
        <div className="mt-2.5 flex gap-2 px-4">
          {perms.canReply && tile(<Reply size={20} />, '回复', run(a.reply))}
          {tile(<Forward size={20} />, '转发', run(() => openForward(id)))}
          {tile(copied === 'text' ? <Check size={20} className="text-mint" /> : <Copy size={20} />, copied === 'text' ? '已复制' : '复制文字', copy('text', a.copyText))}
          {!notes && tile(<NotebookPen size={20} />, '存到笔记', run(a.saveToNotes))}
        </div>
        <div className="mt-1.5">
          {perms.answer === 'mark' && <SheetRow icon={<CircleCheck size={20} />} onClick={run(() => a.toggleAnswer(true))}>标为答案</SheetRow>}
          {perms.answer === 'unmark' && <SheetRow icon={<CircleX size={20} />} onClick={run(() => a.toggleAnswer(false))}>取消答案</SheetRow>}
          {perms.mine && <SheetRow icon={<Pencil size={20} />} onClick={run(a.edit)}>编辑消息</SheetRow>}
          {perms.canPin && (a.pinned()
            ? <SheetRow icon={<PinOff size={20} />} onClick={run(a.togglePin)}>取消置顶</SheetRow>
            : <SheetRow icon={<Pin size={20} />} onClick={run(a.togglePin)}>置顶消息</SheetRow>)}
          {!notes && <SheetRow icon={<BellDot size={20} />} onClick={run(a.markUnread)}>从这里标为未读</SheetRow>}
          <SheetRow icon={copied === 'link' ? <Check size={20} className="text-mint" /> : <Link2 size={20} />} onClick={copy('link', a.copyLink)}>{copied === 'link' ? '已复制链接' : '复制消息链接'}</SheetRow>
          {perms.canDelete && perms.canPin && <SheetRow icon={<CheckSquare size={20} />} onClick={run(() => startSelect(chat.channelId, id))}>选择多条消息</SheetRow>}
          {!perms.mine && !notes && <SheetRow icon={<Flag size={20} />} onClick={run(() => openReport({ type: 'Message', id }))}>举报消息</SheetRow>}
          {perms.canDelete && <SheetRow icon={<Trash2 size={20} />} danger onClick={run(onDelete)}>删除消息</SheetRow>}
        </div>
      </Sheet>
      <Sheet open={open && emoji} onClose={() => { setEmoji(false); onClose() }} label="选择回应表情">
        <div className="px-3"><EmojiPicker full autoFocus={false} serverId={chat.serverId} onPick={(p: Picked) => { a.react(p.kind === 'unicode' ? p.char : p.id); setEmoji(false); onClose() }} /></div>
      </Sheet>
    </>
  )
}
const SHEET_QUICK = ['👍', '❤️', '😂', '🎉', '😮', '👀']

/** 悬停工具条：回应、回复、编辑、删除（按住 Shift 点删除不弹确认） */
/** 公告卡片：回应那一排最后常驻一个「加表情」小格子（和悬停工具条里的是同一个表情面板） */
export function AddReaction({ id }: { id: string }) {
  const a = useActions(id)
  const chat = useChat()
  const [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={
        <button type="button" aria-label="添加回应" title="添加回应"
          className={cx('grid h-7 w-8 place-items-center rounded-[10px] text-faint ring-1 ring-black/[0.06] ring-inset transition-colors hover:bg-card hover:text-sub', open && 'bg-card text-sub')}>
          <SmilePlus size={16} />
        </button>} />
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} collisionPadding={8} className="z-50">
          <Popover.Popup className="raised origin-[var(--transform-origin)] rounded-[22px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <EmojiPicker serverId={chat.serverId} onPick={(p: Picked, keep) => { a.react(p.kind === 'unicode' ? p.char : p.id); if (!keep) setOpen(false) }} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** inside：公告卡片里用，工具条收在卡片里面的右上角，不顶出卡片边；表情交给卡片底下常驻的小格子 */
export function HoverBar({ id, perms, onDelete, inside = false }: { id: string; perms: Perms; onDelete: (skipConfirm: boolean) => void; inside?: boolean }) {
  const a = useActions(id)
  const chat = useChat()
  const [open, setOpen] = useState(false)
  // 一个键都没有就不画（只读频道里、机器人设了只许点预设的消息：不然剩个空壳小圆点）
  if (!(perms.canReact && !inside) && !perms.canReply && !perms.mine && !perms.canDelete) return null
  return (
    <div className={cx('raised absolute z-10 flex gap-0.5 rounded-[13px] p-1 transition-all duration-150', inside ? 'top-3 right-3' : '-top-3.5 right-4',
      open ? 'opacity-100' : 'pointer-events-none translate-y-1 opacity-0 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100')}>
      {perms.canReact && !inside && (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger render={<Key label="添加回应" size={28}><SmilePlus size={16} /></Key>} />
          <Popover.Portal>
            <Popover.Positioner side="left" align="start" sideOffset={8} className="z-50">
              <Popover.Popup className="raised origin-[var(--transform-origin)] rounded-[22px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
                <EmojiPicker serverId={chat.serverId} onPick={(p: Picked, keep) => { a.react(p.kind === 'unicode' ? p.char : p.id); if (!keep) setOpen(false) }} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
      {perms.canReply && <Key label="回复" size={28} onClick={a.reply}><Reply size={16} /></Key>}
      {perms.mine && <Key label="编辑" size={28} onClick={a.edit}><Pencil size={16} /></Key>}
      {perms.canDelete && (
        <span onClickCapture={(e) => { e.stopPropagation(); onDelete(e.shiftKey) }}>
          <Key label="删除（按住 Shift 不用确认）" size={28} className="hover:!bg-rose-soft hover:!text-rose-deep"><Trash2 size={16} /></Key>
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
  const touch = useTouch()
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
            // 手指输入回车换行，点下面的「保存」；接了键盘可以 Ctrl + 回车
            if (e.key === 'Enter' && !e.shiftKey && (!touch || e.ctrlKey || e.metaKey)) { e.preventDefault(); save() }
            if (e.key === 'Escape') { e.preventDefault(); done() }
          }}
          enterKeyHint={touch ? 'enter' : 'done'}
          className={cx('w-full resize-none bg-transparent leading-relaxed outline-none', touch ? 'text-[16px]' : 'text-[14.5px]')} />
      </div>
      {touch ? (
        <div className="mt-1.5 flex items-center justify-end gap-2">
          {err && <span className="mr-auto min-w-0 text-[12.5px] text-rose-deep">{err}</span>}
          <button onClick={done} className="h-10 rounded-[12px] px-4 text-[14px] font-semibold text-sub active:bg-black/[0.05]">取消</button>
          <button onClick={save} onMouseDown={(e) => e.preventDefault()} className="h-10 rounded-[12px] bg-rose px-5 text-[14px] font-semibold text-white">保存</button>
        </div>
      ) : (
      <div className="mt-1 font-mono text-[11px] text-faint">
        {err ? <span className="text-rose-deep">{err}</span> : <>Esc <button className="text-link hover:underline" onClick={done}>取消</button> · 回车 <button className="text-link hover:underline" onClick={save}>保存</button></>}
      </div>
      )}
    </div>
  )
}

/** 删除确认 */
export function DeleteDialog({ open, setOpen, onConfirm, preview }: { open: boolean; setOpen: (v: boolean) => void; onConfirm: () => void; preview: ReactNode }) {
  // 手机上返回键关掉弹窗
  useBackClose(open, () => setOpen(false))
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-veil/25 backdrop-blur-[2px] transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <AlertDialog.Popup className="raised dlg-center z-50 w-[440px] max-w-[calc(100%-24px)] rounded-[24px] p-5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <AlertDialog.Title className="text-[17px] font-bold">删除这条消息？</AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-[13px] text-sub">删了就找不回来了。{isTouch() ? '' : '下次可以按住 Shift 点删除，跳过这一步。'}</AlertDialog.Description>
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
