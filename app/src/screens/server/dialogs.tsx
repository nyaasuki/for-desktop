import { useEffect, useState, type ReactNode } from 'react'
import { Select } from '../../components/Select'
import { keepOpenForSheet } from '../../components/Sheet'
import { Dialog } from '@base-ui/react/dialog'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { usePhone } from '../../lib/layout'
import { Check, Copy, Hash, Lock, Megaphone, MessagesSquare, Plus, ShieldAlert, Volume2, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { useNav } from '../../lib/nav'
import { Tip, cx } from '../../ui'
import { moveChannel } from './channelDrag'
import { RolePicker } from './RolePicker'
import { categorySet, setPendingCat, zero, type OvSet } from './catperms'
import { hasPerm, withPerm } from './perms'
import { Switch } from '../../components/form'
import { useBackClose } from '../../lib/backstack'
import { newTagId } from '../../lib/forum'
import type { ForumTag } from '../../stoat'

/** 「加入服务器」里的「自己创建」：暂不开放 */
const CREATE_OPEN = false

/* 服务器管理用到的小弹窗：确认、表单、建频道、建分类、邀请、创建或加入服务器 */

export const popup = 'raised fixed top-1/2 left-1/2 z-[60] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 rounded-[24px] p-5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0'
export const backdrop = 'fixed inset-0 z-[60] bg-veil/20 backdrop-blur-[2px] transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0'
export const input = 'well h-10 w-full rounded-[12px] px-3 text-[14px] outline-none focus:shadow-[0_0_0_2px_var(--color-rose-line)]'
const cancel = 'h-9 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]'
const primary = 'h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50'

/** 跑一个异步操作，带忙碌状态和中文错误 */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setErr('')
    try { await f(); return true } catch (e) { setErr(errorText(e)); return false } finally { setBusy(false) }
  }
  return { busy, err, setErr, run }
}

/** 确认危险操作（删除、离开、踢出、封禁） */
export function Confirm({ open, setOpen, title, desc, action, danger = true, disabled, onConfirm, children }: {
  open: boolean; setOpen: (v: boolean) => void; title: string; desc?: ReactNode; action: string; danger?: boolean; disabled?: boolean
  onConfirm: () => Promise<unknown>; children?: ReactNode
}) {
  const { busy, err, setErr, run } = useAction()
  useEffect(() => { if (open) setErr('') }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // 手机上返回键关掉弹窗
  useBackClose(open, () => setOpen(false))
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={backdrop} />
        <AlertDialog.Popup className={cx(popup, 'w-[440px]')}>
          <AlertDialog.Title className="text-[17px] font-bold [overflow-wrap:anywhere]">{title}</AlertDialog.Title>
          {desc && <AlertDialog.Description className="mt-1 text-[13px] leading-relaxed text-sub">{desc}</AlertDialog.Description>}
          {children}
          {err && <div className="mt-3 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Close className={cancel}>取消</AlertDialog.Close>
            <button autoFocus={!children} disabled={busy || disabled} onClick={async () => { if (await run(onConfirm)) setOpen(false) }}
              className={danger ? primary : primary.replace('bg-rose', 'bg-ink')}>{busy ? '请稍等…' : action}</button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

/** 一个标题 + 表单 + 取消/确定 的弹窗 */
export function FormDialog({ open, setOpen, title, desc, action, disabled, onSubmit, children, width = 440 }: {
  open: boolean; setOpen: (v: boolean) => void; title: string; desc?: ReactNode; action: string; disabled?: boolean
  onSubmit: () => Promise<unknown>; children: ReactNode; width?: number
}) {
  const { busy, err, setErr, run } = useAction()
  useEffect(() => { if (open) setErr('') }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  // 手机上返回键关掉弹窗
  useBackClose(open, () => setOpen(false))
  return (
    // 表单里可能有下拉框：手机上下拉是叠在弹窗上面的底部面板，点它不算点了弹窗外面
    <Dialog.Root open={open} onOpenChange={keepOpenForSheet(setOpen)}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        {/* 内容多（比如身份组很多）时中间滚动，按钮始终在窗口里 */}
        <Dialog.Popup className={cx(popup, 'flex max-h-[90vh] flex-col')} style={{ width }}>
          <Dialog.Title className="shrink-0 text-[17px] font-bold [overflow-wrap:anywhere]">{title}</Dialog.Title>
          {desc && <Dialog.Description className="mt-1 shrink-0 text-[13px] leading-relaxed text-sub">{desc}</Dialog.Description>}
          <form className="mt-4 flex min-h-0 flex-col" onSubmit={async (e) => { e.preventDefault(); if (!disabled && !busy && await run(onSubmit)) setOpen(false) }}>
            <div className="-mx-1 min-h-0 overflow-y-auto px-1">{children}</div>
            {err && <div className="mt-3 shrink-0 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
            <div className="mt-5 flex shrink-0 justify-end gap-2">
              <Dialog.Close type="button" className={cancel}>取消</Dialog.Close>
              <button type="submit" disabled={disabled || busy} className={primary}>{busy ? '请稍等…' : action}</button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1.5 block text-[13px] font-semibold text-sub">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-faint">{hint}</span>}
    </label>
  )
}

/* ---------- 建频道 / 建分类 ---------- */

/** 「私密」开关 + 选身份组；有管理权限的人才显示 */
function PrivateBox({ serverId, cat, priv, setPriv, roles, setRoles }: { serverId: string; cat?: boolean; priv: boolean; setPriv: (v: boolean) => void; roles: string[]; setRoles: (v: string[]) => void }) {
  const { client } = useClient()
  const c = client!
  const list = useSnapshot(() => c.servers.get(serverId)?.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined, srvView: hasPerm(Number(r.permissions?.a ?? 0), 'ViewChannel') })) ?? [], [serverId])
  // 服务器设置里「查看频道」是允许的身份组，私密挡不住（服务端先算频道 @所有人、再算服务器身份组）
  const piercing = list.filter((r) => r.srvView && !roles.includes(r.id))
  // 手机上没有频道权限窗口（长按面板里不放）
  const phone = usePhone()
  return (
    <div className="well mt-1 rounded-[14px] p-3">
      <div className="flex items-center gap-2.5">
        <Lock size={16} className={priv ? 'text-rose' : 'text-faint'} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block text-[13.5px] font-semibold">{cat ? '私密分类' : '私密频道'}</span>
          <span className="mt-0.5 block text-[11.5px] text-faint">{priv ? '选哪些身份组能看到，服主始终能看到' : cat ? '里面的频道默认跟着分类的权限走' : '只有选中的身份组能看到'}</span>
        </span>
        <Switch on={priv} set={setPriv} label={cat ? '私密分类' : '私密频道'} />
      </div>
      {priv && <div className="mt-3"><RolePicker roles={list} value={roles} toggle={(id, on) => setRoles(on ? [...roles, id] : roles.filter((x) => x !== id))} /></div>}
      {priv && piercing.length > 0 && (
        <div className="mt-2.5 flex items-start gap-2 text-[12px] leading-relaxed text-warn">
          <ShieldAlert size={14} className="mt-[3px] shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">「{piercing.map((r) => r.name).join('、')}」在服务器设置里「查看频道」是允许，私密挡不住，建好后照样能看到。不想让{piercing.length > 1 ? '它们' : '它'}看，建好后{phone ? '到电脑上' : ''}在频道权限里点「在这里挡住」。</span>
        </div>
      )}
    </div>
  )
}

/** 在一套覆盖上把「谁能看到」改成想要的：私密 = @所有人 拒绝查看，选中的身份组允许查看；不私密就只去掉 @所有人 的拒绝 */
function withVisibility(base: OvSet, priv: boolean, roles: string[], allRoles: string[]): OvSet {
  const out: OvSet = { ...base }
  const d = out.default ?? zero
  out.default = { a: withPerm(d.a, 'ViewChannel', false), d: withPerm(d.d, 'ViewChannel', priv) }
  if (priv) for (const r of allRoles) {
    const x = out[r] ?? zero
    const on = roles.includes(r)
    out[r] = { a: withPerm(x.a, 'ViewChannel', on), d: on ? withPerm(x.d, 'ViewChannel', false) : x.d }
  }
  return out
}

/**
 * 公告频道：@所有人 不能发消息，选中的身份组能发（别的身份组从分类继承来的「允许发消息」去掉）。
 * 服务端算权限时身份组自己在服务器里勾的「发送消息」排在频道的 @所有人 拒绝后面、会把它盖掉，
 * 所以没选中、服务器权限里又允许发消息的身份组（serverSend），在频道里也补一条拒绝。
 * 但同一个人有多个身份组时排名高（rank 数字小）的后算、说了算：补的拒绝如果排在某个选中的身份组上面，
 * 同时带这两个身份组的公告员就发不了。所以只给排在所有选中身份组下面的补（一个都没选时全补），
 * 排在上面的不补，界面上提示「带它的人也能发」（见 overRanked）。
 * manageable：自己能改的身份组（排名比自己低；服主全部能改），改不了的不写，不然整个频道建不出来
 */
function withAnnouncers(base: OvSet, roles: string[], allRoles: string[], serverSend: string[] = [], manageable: (id: string) => boolean = () => true, rankOf: Record<string, number> = {}): OvSet {
  const skip = new Set(overRanked(roles, serverSend, rankOf))
  const out: OvSet = { ...base }
  const d = out.default ?? zero
  out.default = { a: withPerm(d.a, 'SendMessage', false), d: withPerm(d.d, 'SendMessage', true) }
  for (const r of allRoles) {
    const x = out[r] ?? zero
    const on = roles.includes(r)
    if (!manageable(r)) continue
    const blockServer = !on && serverSend.includes(r) && !skip.has(r)
    if (!on && !hasPerm(x.a, 'SendMessage') && !blockServer) continue
    out[r] = { a: withPerm(x.a, 'SendMessage', on), d: on ? withPerm(x.d, 'SendMessage', false) : blockServer ? withPerm(x.d, 'SendMessage', true) : x.d }
  }
  return out
}

/** 没选中、服务器权限里允许发消息、排名又比某个选中身份组高的身份组：不能补拒绝，带它的人也能发 */
function overRanked(roles: string[], serverSend: string[], rankOf: Record<string, number>): string[] {
  if (!roles.length) return []
  const lowest = Math.max(...roles.map((r) => rankOf[r] ?? Infinity))
  return serverSend.filter((r) => !roles.includes(r) && (rankOf[r] ?? Infinity) < lowest)
}

type NewKind = 'Text' | 'Voice' | 'Ann' | 'Forum'

export function CreateChannel({ serverId, categoryId, open, setOpen }: { serverId: string; categoryId?: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const cats = useSnapshot(() => c.servers.get(serverId)?.orderedChannels.filter((k) => k.id !== 'default')
    .map((k) => ({ id: k.id, title: k.title, voice: k.channels.filter((x) => x?.isVoice).length, text: k.channels.filter((x) => x && !x.isVoice).length })) ?? [], [serverId])
  // 没指定分类时，放进同类频道最多的那个分类
  const guess = (t: NewKind) => [...cats].sort((a, b) => (t === 'Voice' ? b.voice - a.voice : b.text - a.text))[0]?.id ?? ''
  const [picked, setPicked] = useState(false)
  const [name, setName] = useState('')
  const [type, setType] = useState<NewKind>('Text')
  const [cat, setCat] = useState(categoryId ?? '')
  const canPerms = useSnapshot(() => !!c.servers.get(serverId)?.havePermission('ManagePermissions'), [serverId])
  const [priv, setPriv] = useState(false)
  const [roles, setRoles] = useState<string[]>([])
  const [senders, setSenders] = useState<string[]>([])
  const [tags, setTags] = useState<ForumTag[]>([])
  const roleList = useSnapshot(() => c.servers.get(serverId)?.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined })) ?? [], [serverId])
  // 只能给排名比自己低的身份组写权限（服主都能写）：排名不低于自己的在「谁能发公告」里置灰
  const myRank = useSnapshot(() => { const s = c.servers.get(serverId); return !s || s.ownerId === c.user?.id ? -Infinity : (s.member?.ranking ?? Infinity) }, [serverId])
  const rankOf = useSnapshot(() => Object.fromEntries(c.servers.get(serverId)?.orderedRoles.map((r) => [r.id, r.rank]) ?? []), [serverId])
  const manageable = (id: string) => (rankOf[id] ?? -Infinity) > myRank
  const locked = roleList.filter((r) => !manageable(r.id)).map((r) => r.id)
  // 排名比选中的身份组高、服务器里又允许发消息的：补不了拒绝，下面提示一句
  const serverSendIds = useSnapshot(() => c.servers.get(serverId)?.orderedRoles.filter((r) => hasPerm(Number(r.permissions.a), 'SendMessage')).map((r) => r.id) ?? [], [serverId])
  const over = overRanked(senders, serverSendIds, rankOf)
  const lowestPicked = [...senders].sort((a, b) => (rankOf[b] ?? 0) - (rankOf[a] ?? 0))[0]
  const nameOf = (id?: string) => (id ? `「${roleList.find((r) => r.id === id)?.name ?? '身份组'}」` : '')
  useEffect(() => { if (open) { setName(''); setType('Text'); setSenders([]); setTags([]); setPicked(!!categoryId); setCat(categoryId ?? guess('Text')) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!picked) setCat(guess(type)) }, [type]) // eslint-disable-line react-hooks/exhaustive-deps
  // 放进哪个分类，「私密」就先照那个分类的设置
  const catBase = (): OvSet => {
    const k = c.servers.get(serverId)?.orderedChannels.find((x) => x.id === cat)
    return k && cat ? categorySet(k.channels.filter(Boolean), cat) : {}
  }
  useEffect(() => {
    if (!open) return
    const b = catBase()
    setPriv(hasPerm(b.default?.d ?? 0, 'ViewChannel'))
    setRoles(Object.keys(b).filter((r) => r !== 'default' && hasPerm(b[r].a, 'ViewChannel')))
  }, [open, cat]) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    const s = c.servers.get(serverId)!
    const base = catBase()
    // 权限建频道时一起带上（服务端 PR 16 起支持）：频道一出现就是设好的样子，
    // 而且是按建频道的人在服务器里的权限检查，不是按他在新频道里的权限（不会被自己刚写的拒绝挡住）
    const all = s.orderedRoles.map((r) => r.id)
    const vis = canPerms ? withVisibility(base, priv, roles, all) : {}
    const serverSend = s.orderedRoles.filter((r) => hasPerm(Number(r.permissions.a), 'SendMessage')).map((r) => r.id)
    const want = canPerms && type === 'Ann' ? withAnnouncers(vis, senders, all, serverSend, manageable, rankOf) : vis
    const entries = Object.entries(want).filter(([, o]) => o.a || o.d)
    const def = entries.find(([r]) => r === 'default')?.[1]
    const rolePerms = Object.fromEntries(entries.filter(([r]) => r !== 'default').map(([r, o]) => [r, { allow: o.a, deny: o.d }]))
    // 不是服主：自己也加一条「能发消息」，不然自己建的公告频道自己发不了，也撤不掉那条拒绝
    const me = c.user?.id
    const selfSend = canPerms && type === 'Ann' && me && s.ownerId !== me ? { [me]: { allow: withPerm(0, 'SendMessage', true), deny: 0 } } : undefined
    const ch = await s.createChannel({
      type: type === 'Voice' ? 'Voice' : 'Text', name: name.trim(),
      ...(type === 'Ann' ? { announcement: true } : {}),
      ...(type === 'Forum' ? { forum: { tags } } : {}),
      ...(def ? { default_permissions: { allow: def.a, deny: def.d } } : {}),
      ...(Object.keys(rolePerms).length ? { role_permissions: rolePerms } : {}),
      ...(selfSend ? { user_permissions: selfSend } : {}),
    } as never)
    try {
      if (cat) {
        // 用服务器上原始的分类列表，看不到的频道也留在原处
        const raw = (s.categories ?? []).map((k) => ({ id: k.id, title: k.title, channels: [...k.channels] }))
        await s.edit({ categories: moveChannel(raw, ch.id, cat) })
      }
    } catch (e) {
      await ch.delete().catch(() => {})
      throw e
    }
    if (canPerms && cat) setPendingCat(cat, null)
    nav.openChannel(serverId, ch.id, type === 'Voice' ? 'stage' : 'chat')
  }
  // 分类有权限设置、自己又不能管理权限：建出来的频道带不上分类的权限（比如私密分类里建出一个公开频道），不让建
  const blocked = useSnapshot(() => !canPerms && !!cat && Object.keys(catBase()).length > 0, [cat, canPerms, serverId])
  return (
    <FormDialog open={open} setOpen={setOpen} title="创建频道" action="创建" disabled={!name.trim() || blocked} onSubmit={submit}>
      {/* 宽的时候两张一行（图标和名字一行，说明在下面）；手机上一张一行 */}
      <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {([['Text', '文字频道', '聊天、图片、文件', Hash], ['Voice', '语音频道', '说话、共享屏幕', Volume2], ['Ann', '公告频道', '管理员发，大家看', Megaphone], ['Forum', '论坛频道', '发帖讨论，每帖单独回复', MessagesSquare]] as const).map(([v, t, d, Icon]) => (
          <button key={v} type="button" onClick={() => setType(v)} aria-pressed={type === v}
            className={cx('flex min-w-0 items-center gap-2.5 rounded-[14px] p-3 text-left ring-1 transition-colors sm:flex-col sm:items-start sm:gap-1.5', type === v ? 'bg-rose-soft ring-rose-line' : 'ring-edge hover:bg-black/[0.03]')}>
            <span className="flex min-w-0 items-center gap-2"><Icon size={18} className={cx('shrink-0', type === v ? 'text-rose' : 'text-faint')} /><span className="truncate text-[13.5px] leading-tight font-semibold">{t}</span></span>
            <span className="min-w-0 text-[11.5px] leading-tight text-faint">{d}</span>
          </button>
        ))}
      </div>
      <Field label="频道名称"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder={type === 'Text' ? '闲聊' : type === 'Ann' ? '公告' : type === 'Forum' ? '求助与反馈' : '开黑语音'} className={input} /></Field>
      {cats.length > 0 && (
        <Field label="放在哪个分类">
          <Select label="放在哪个分类" value={cat} onChange={(v) => { setCat(v); setPicked(true) }} className="w-full"
            options={[{ value: '', label: '不放进分类' }, ...cats.map((k) => ({ value: k.id, label: k.title }))]} />
        </Field>
      )}
      {type === 'Ann' && (canPerms ? (
        <div className="well mb-2 rounded-[14px] p-3">
          <div className="flex items-center gap-2.5">
            <Megaphone size={16} className="text-rose" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-[13.5px] font-semibold">谁能发公告</span>
              <span className="mt-0.5 block text-[11.5px] text-faint">{myRank === -Infinity ? '没选中的人只能看和点表情，服主始终能发' : '没选中的人只能看和点表情；你自己和服主始终能发'}</span>
            </span>
          </div>
          <div className="mt-3"><RolePicker roles={roleList} value={senders} locked={locked} lockedTip="排名不比你低，你改不了它的权限" toggle={(id, on) => setSenders(on ? [...senders, id] : senders.filter((x) => x !== id))} /></div>
          {over.length > 0 && (
            <div className="mt-2.5 text-[12px] leading-relaxed text-faint">
              {over.map((id) => nameOf(id)).join('、')}在服务器权限里允许发消息，排名又比{nameOf(lowestPicked)}高，带{over.length > 1 ? '这些身份组' : '它'}的人也能发。
            </div>
          )}
        </div>
      ) : (
        <div className="mb-2 text-[12.5px] leading-relaxed text-faint">你没有「管理权限」，建好后大家还是都能发言。想只让管理员发，要找有权限的人在「频道权限」里设置。</div>
      ))}
      {type === 'Forum' && <TagAdder tags={tags} setTags={setTags} />}
      {canPerms && <PrivateBox serverId={serverId} priv={priv} setPriv={setPriv} roles={roles} setRoles={setRoles} />}
      {blocked && <div className="mb-1 text-[12.5px] leading-relaxed text-rose-deep">这个分类设了权限，你没有「管理权限」，建出来的频道带不上这些设置。换个分类，或者找管理员建。</div>}
    </FormDialog>
  )
}

/** 建论坛时顺手加几个帖子标签（可以以后在论坛设置里再加、改 emoji、设成只有管理员能加） */
function TagAdder({ tags, setTags }: { tags: ForumTag[]; setTags: (t: ForumTag[]) => void }) {
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const add = () => {
    const name = text.trim().slice(0, 20)
    if (name && tags.length < 20 && !tags.some((t) => t.name === name)) setTags([...tags, { id: newTagId(tags.map((t) => t.id)), name }])
    setText('')
  }
  return (
    <div className="mb-3">
      <div className="mb-1.5 text-[13px] font-semibold text-sub">帖子标签<span className="ml-1.5 font-normal text-faint">可以以后再加</span></div>
      <div className="flex flex-wrap gap-1.5">
        {tags.map((t) => (
          <span key={t.id} className="flex h-8 max-w-[190px] items-center gap-1 rounded-[10px] bg-black/[0.04] pr-1 pl-2.5 text-[12.5px] font-semibold text-sub">
            <span className="truncate">{t.name}</span>
            <button type="button" aria-label={`去掉 ${t.name}`} onClick={() => setTags(tags.filter((x) => x.id !== t.id))} className="grid size-6 shrink-0 place-items-center rounded-md text-faint hover:bg-black/[0.06] hover:text-ink"><X size={13} /></button>
          </span>
        ))}
        {tags.length < 20 && (adding ? (
          <input autoFocus value={text} maxLength={20} placeholder="标签名，回车加上" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); add() } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAdding(false); setText('') } }}
            onBlur={() => { add(); setAdding(false) }}
            className="well h-8 w-40 rounded-[10px] px-2.5 text-[12.5px] outline-none focus:shadow-[0_0_0_2px_var(--color-rose-line)]" />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="well flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[12.5px] font-semibold text-sub hover:text-ink"><Plus size={13} />标签</button>
        ))}
      </div>
    </div>
  )
}

const newId = () => Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 8).toUpperCase()

export function CreateCategory({ serverId, open, setOpen }: { serverId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const [name, setName] = useState('')
  const canPerms = useSnapshot(() => !!c.servers.get(serverId)?.havePermission('ManagePermissions'), [serverId])
  const [priv, setPriv] = useState(false)
  const [roles, setRoles] = useState<string[]>([])
  useEffect(() => { if (open) { setName(''); setPriv(false); setRoles([]) } }, [open])
  const submit = async () => {
    const s = c.servers.get(serverId)!
    const id = newId()
    await s.edit({ categories: [...(s.categories ?? []), { id, title: name.trim(), channels: [] }] })
    // 分类还没有频道，私密设置先存在本机，之后建进来的频道照着用
    if (priv) setPendingCat(id, withVisibility({}, true, roles, s.orderedRoles.map((r) => r.id)))
  }
  return (
    <FormDialog open={open} setOpen={setOpen} title="创建分类" desc="分类用来把频道分组，可以折叠。" action="创建" disabled={!name.trim()} onSubmit={submit}>
      <Field label="分类名称"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="聊天" className={input} /></Field>
      {canPerms && <PrivateBox serverId={serverId} cat priv={priv} setPriv={setPriv} roles={roles} setRoles={setRoles} />}
    </FormDialog>
  )
}

/* ---------- 邀请 ---------- */


export function copyText(t: string) {
  return navigator.clipboard?.writeText(t).catch(() => {})
}

export function InviteDialog({ serverId, open, setOpen }: { serverId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!open) return
    setCode(''); setErr(''); setCopied(false)
    const s = c.servers.get(serverId)
    // 邀请挂在一个能邀请的文字频道上（优先系统消息频道之外的第一个）
    const ch = s?.channels.find((x) => !x.isVoice && x.havePermission('InviteOthers')) ?? s?.channels.find((x) => x.havePermission('InviteOthers'))
    if (!ch) { setErr('你没有邀请别人的权限'); return }
    ch.createInvite().then((i) => setCode(i._id)).catch((e) => setErr(errorText(e)))
  }, [open, c, serverId])
  // 手机上返回键关掉弹窗
  useBackClose(open, () => setOpen(false))
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className={cx(popup, 'w-[420px]')}>
          <Dialog.Title className="text-[17px] font-bold">邀请好友</Dialog.Title>
          <Dialog.Description className="mt-1 text-[13px] text-sub">把邀请码发给对方，对方在「加入服务器」里输入就能进来。新邀请码永不过期、不限次数，可以在 服务器设置 → 邀请码 里删掉。</Dialog.Description>
          <div className="lcd mt-4 flex flex-col items-center gap-3 rounded-[18px] px-4 pt-5 pb-4">
            <div className="font-mono text-[10.5px] tracking-wider text-faint">邀请码</div>
            {code
              ? <div className="font-mono text-[30px] leading-none font-bold tracking-[0.22em] text-rose-deep select-all">{code}</div>
              : <div className="font-mono text-[13px] text-sub">{err || '正在生成…'}</div>}
            <button disabled={!code} onClick={() => { void copyText(code); setCopied(true); setTimeout(() => setCopied(false), 1400) }}
              className="mt-1 flex h-9 items-center gap-1.5 rounded-[11px] bg-rose px-4 text-[13px] font-semibold text-white disabled:opacity-50">
              {copied ? <><Check size={15} />已复制</> : <><Copy size={15} />复制邀请码</>}
            </button>
          </div>
          <div className="mt-4 flex justify-end"><Dialog.Close className={cancel}>完成</Dialog.Close></div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/* ---------- 创建或加入服务器 ---------- */

/** 从「https://xxx/invite/CODE」或直接的邀请码里取出邀请码 */
export const parseInvite = (v: string) => v.trim().replace(/\/+$/, '').split('/').pop() ?? ''

export function AddServer({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const [mode, setMode] = useState<'join' | 'create'>('join')
  const [v, setV] = useState('')
  const [preview, setPreview] = useState<{ name: string; members: number; channel: string } | null>(null)
  useEffect(() => { if (open) { setV(''); setPreview(null); setMode('join') } }, [open])
  // 输入邀请码后先看看是哪个服务器
  useEffect(() => {
    setPreview(null)
    const code = parseInvite(v)
    if (mode !== 'join' || code.length < 4) return
    const t = setTimeout(() => {
      c.api.get(`/invites/${code as ''}`).then((i) => {
        if (i.type === 'Server') setPreview({ name: i.server_name, members: i.member_count, channel: i.channel_name })
      }).catch(() => {})
    }, 400)
    return () => clearTimeout(t)
  }, [v, mode, c])
  const submit = async () => {
    if (mode === 'create') {
      const r = await c.api.post('/servers/create', { name: v.trim() })
      const s = c.servers.getOrCreate(r.server._id, r.server, true)
      for (const ch of r.channels) c.channels.getOrCreate(ch._id, ch)
      const first = r.channels[0]?._id
      if (first) nav.openChannel(s.id, first, 'chat')
      return
    }
    const r = await c.api.post(`/invites/${parseInvite(v) as ''}`)
    if (r.type !== 'Server') return
    for (const ch of r.channels) c.channels.getOrCreate(ch._id, ch)
    const s = c.servers.getOrCreate(r.server._id, r.server, true)
    const first = r.channels.find((x) => x.channel_type === 'TextChannel')?._id ?? r.channels[0]?._id
    if (first) nav.openChannel(s.id, first, 'chat')
  }
  return (
    <FormDialog open={open} setOpen={setOpen} title={mode === 'join' ? '加入服务器' : '创建服务器'} action={mode === 'join' ? '加入' : '创建'}
      desc={mode === 'join' ? '输入别人给你的邀请码（贴整条邀请链接也认得）。' : '起个名字，之后可以在服务器设置里改图标和简介。'}
      disabled={mode === 'join' ? parseInvite(v).length < 4 : !v.trim()} onSubmit={submit}>
      <div className="well mb-3 inline-flex gap-1 rounded-[13px] p-1">
        <button type="button" aria-pressed={mode === 'join'} onClick={() => { setMode('join'); setV('') }}
          className={cx('h-8 rounded-[10px] px-3 text-[13px] font-semibold', mode === 'join' ? 'raised text-rose-deep' : 'text-sub hover:text-ink')}>
          用邀请码加入
        </button>
        {/* 自己建服务器暂不开放：变灰、点不了；以后开放时把 CREATE_OPEN 改成 true */}
        {CREATE_OPEN ? (
          <button type="button" aria-pressed={mode === 'create'} onClick={() => { setMode('create'); setV('') }}
            className={cx('h-8 rounded-[10px] px-3 text-[13px] font-semibold', mode === 'create' ? 'raised text-rose-deep' : 'text-sub hover:text-ink')}>
            自己创建
          </button>
        ) : (
          <Tip label="暂未开放" side="bottom">
            <button type="button" aria-disabled tabIndex={-1} onClick={(e) => e.preventDefault()}
              className="flex h-8 cursor-not-allowed! items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold text-faint/60">
              <Lock size={12} />自己创建
            </button>
          </Tip>
        )}
      </div>
      {mode === 'join' ? (
        <Field label="邀请码" hint={preview ? <span className="font-semibold text-mint">{preview.name} · {preview.members} 位成员 · 进入 #{preview.channel}</span> : undefined}>
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="例如 K7Q2WN8D" spellCheck={false} className={cx(input, 'font-mono tracking-[0.12em]')} />
        </Field>
      ) : (
        <Field label="服务器名称"><input autoFocus value={v} onChange={(e) => setV(e.target.value)} maxLength={32} placeholder="岛风的小窝" className={input} /></Field>
      )}
    </FormDialog>
  )
}
