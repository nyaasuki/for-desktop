import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Camera, Check, CheckCheck, LogOut, Copy, Search, Settings2, UserPlus, X, Flag } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useNav } from '../../lib/nav'
import { useSnapshot } from '../../lib/solid'
import { uploadFile } from '../../lib/upload'
import { Avatar, cx } from '../../ui'
import { Confirm, Field, FormDialog, copyText, input } from '../server/dialogs'
import { NotifyItems, NotifySheetRows, menuItem, menuPopup } from '../server/NotifyMenu'
import { LongPressSheet, SheetRow } from '../../components/Sheet'
import { usePhone } from '../../lib/layout'
import { useOnce } from '../../lib/lazy'
import { openReport } from '../Report'
import { cropImage, imageSize } from '../../components/Crop'

/*
  群聊管理：建群（从好友里挑人）、加人、群设置（名字、简介、图标）、退群。
  服务端规定：只能拉好友进群；加人要「邀请」权限；改群要「管理频道」；踢人只有群主能做（见 Members）。
*/

/** 群最多多少人（服务端默认 50，包括自己） */
const MAX = 50

/** 从好友里多选；exclude 是已经在群里的人 */
function FriendPicker({ exclude = [], picked, setPicked, max }: { exclude?: string[]; picked: string[]; setPicked: (v: string[]) => void; max: number }) {
  const { client } = useClient()
  const c = client!
  const [q, setQ] = useState('')
  const friends = useSnapshot(() => c.users.filter((u) => u.relationship === 'Friend')
    .map((u) => ({ id: u.id, name: u.displayName, username: u.username, avatar: u.avatar ? u.avatarURL : undefined }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')))
  const s = q.trim().toLowerCase()
  const shown = friends.filter((f) => !exclude.includes(f.id) && (!s || f.name.toLowerCase().includes(s) || f.username.toLowerCase().includes(s)))
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length >= max ? picked : [...picked, id])
  return (
    <div>
      <div className="well mb-2 flex h-10 items-center gap-2 rounded-[12px] px-3">
        <Search size={15} className="shrink-0 text-faint" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜好友" aria-label="搜好友" className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-faint" />
        <span className="shrink-0 font-mono text-[11px] text-faint">{picked.length}/{max}</span>
      </div>
      <div role="listbox" aria-multiselectable aria-label="好友" className="-mx-1 max-h-[260px] overflow-y-auto px-1">
        {shown.map((f) => {
          const on = picked.includes(f.id)
          return (
            <button key={f.id} type="button" role="option" aria-selected={on} onClick={() => toggle(f.id)}
              className={cx('flex h-11 w-full items-center gap-3 rounded-[12px] px-2 text-left transition-colors', on ? 'bg-rose-soft' : 'hover:bg-black/[0.04]')}>
              <Avatar id={f.id} name={f.name} src={f.avatar} size={30} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[13.5px] font-semibold">{f.name}</span>
                <span className="block truncate font-mono text-[11px] text-faint">{f.username}</span>
              </span>
              <span className={cx('grid size-5 shrink-0 place-items-center rounded-[6px] transition-colors', on ? 'bg-rose text-white' : 'well')}>{on && <Check size={13} strokeWidth={3} />}</span>
            </button>
          )
        })}
        {!shown.length && <div className="py-8 text-center text-[12.5px] text-faint">{friends.length ? '没有能加的好友了' : '还没有好友，先去「好友」里加人'}</div>}
      </div>
    </div>
  )
}

export function CreateGroup({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  useEffect(() => { if (open) { setName(''); setPicked([]) } }, [open])
  const fallback = () => [c.user?.displayName, ...picked.map((id) => c.users.get(id)?.displayName)].filter(Boolean).slice(0, 3).join('、')
  return (
    <FormDialog open={open} setOpen={setOpen} title="创建群聊" action={picked.length ? `创建（${picked.length + 1} 人）` : '创建'} width={460}
      desc="从好友里选人，之后还可以再拉人进来。" disabled={!picked.length}
      onSubmit={async () => { const ch = await c.channels.createGroup((name.trim() || fallback()).slice(0, 32), picked); nav.openDm(ch.id) }}>
      <Field label="群名称" hint="不填就用成员的名字"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder={fallback() || '群聊'} className={input} /></Field>
      <FriendPicker picked={picked} setPicked={setPicked} max={MAX - 1} />
    </FormDialog>
  )
}

export function AddMembers({ channelId, open, setOpen }: { channelId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const inGroup = useSnapshot(() => [...(c.channels.get(channelId)?.recipientIds ?? [])], [channelId])
  const [picked, setPicked] = useState<string[]>([])
  useEffect(() => { if (open) setPicked([]) }, [open])
  return (
    <FormDialog open={open} setOpen={setOpen} title="添加成员" action={picked.length ? `添加 ${picked.length} 人` : '添加'} width={460} disabled={!picked.length}
      onSubmit={async () => { const ch = c.channels.get(channelId)!; for (const id of picked) await ch.addMember(id) }}>
      <FriendPicker exclude={inGroup} picked={picked} setPicked={setPicked} max={Math.max(0, MAX - inGroup.length)} />
    </FormDialog>
  )
}

export function GroupSettings({ channelId, open, setOpen }: { channelId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const g = useSnapshot(() => { const ch = c.channels.get(channelId); return { name: ch?.name ?? '', desc: ch?.description ?? '', icon: ch?.iconURL } }, [channelId])
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [icon, setIcon] = useState<File | null>(null)
  const [preview, setPreview] = useState<string>()
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) { setName(g.name); setDesc(g.desc); setIcon(null); setPreview(undefined) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!icon) return; const u = URL.createObjectURL(icon); setPreview(u); return () => URL.revokeObjectURL(u) }, [icon])
  const save = async () => {
    const ch = c.channels.get(channelId)!
    const data: Record<string, unknown> = {}
    if (name.trim() !== g.name) data.name = name.trim()
    if (desc !== g.desc) { if (desc.trim()) data.description = desc; else data.remove = ['Description'] }
    if (icon) data.icon = await uploadFile(c, icon, { tag: 'icons' })
    if (Object.keys(data).length) await ch.edit(data as never)
  }
  return (
    <FormDialog open={open} setOpen={setOpen} title="群设置" action="保存" disabled={!name.trim()} onSubmit={save}>
      <div className="mb-4 flex items-center gap-4">
        <button type="button" onClick={() => file.current?.click()} aria-label="换群图标" className="group relative size-16 shrink-0 overflow-hidden rounded-[20px]">
          {preview ?? g.icon ? <img src={preview ?? g.icon} alt="" className="size-full object-cover" />
            : <span className="grid size-full place-items-center bg-rose-soft text-[22px] font-bold text-rose-deep">{[...(name || g.name || '群')][0]}</span>}
          <span className="absolute inset-0 grid place-items-center bg-shade/35 text-white opacity-0 transition-opacity group-hover:opacity-100"><Camera size={18} /></span>
        </button>
        <div className="text-[12.5px] leading-relaxed text-faint">点图标换一张图片<br />推荐 {imageSize('icon')} · PNG、JPG、GIF</div>
        <input ref={file} type="file" accept="image/*" hidden onChange={async (e) => { const pick = e.target.files?.[0]; e.target.value = ''; const f = pick && await cropImage(pick, 'icon'); if (f) setIcon(f) }} />
      </div>
      <Field label="群名称"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} className={input} /></Field>
      <Field label="群简介" hint="显示在标题下面，可以不填。">
        <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} maxLength={1024} className={cx(input, 'h-auto resize-none py-2 text-[13.5px] leading-relaxed')} />
      </Field>
    </FormDialog>
  )
}

export function LeaveGroup({ channelId, open, setOpen }: { channelId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const g = useSnapshot(() => { const ch = c.channels.get(channelId); return { name: ch?.name ?? '群聊', owner: ch?.ownerId === c.user?.id, count: ch?.recipientIds.size ?? 0 } }, [channelId])
  const [silent, setSilent] = useState(false)
  return (
    <Confirm open={open} setOpen={setOpen} title={`退出「${g.name}」？`} action="退出"
      desc={g.owner && g.count > 1 ? '你是群主，退出后群主会转给群里的其他人。要别人重新拉你才能回来。' : '要别人重新拉你才能回来。'}
      onConfirm={() => c.channels.get(channelId)!.delete(silent)}>
      <label className="mt-3 flex items-center gap-2 text-[13px] text-sub">
        <input type="checkbox" checked={silent} onChange={(e) => setSilent(e.target.checked)} className="accent-rose" />悄悄退出，不在群里发「离开了」
      </label>
    </Confirm>
  )
}

/** 私信、群聊列表的右键菜单：标为已读、静音、通知；群聊多了群设置、加人、退群；私信可以关掉 */
export function DmMenu({ channelId, name, children }: { channelId: string; name: string; children: ReactNode }) {
  const { client } = useClient()
  const c = client!
  const p = useSnapshot(() => {
    const ch = c.channels.get(channelId)
    return { group: ch?.type === 'Group', manage: !!ch?.havePermission('ManageChannel'), invite: !!ch?.havePermission('InviteOthers'), uid: ch?.recipient?.id }
  }, [channelId])
  const [dlg, setDlg] = useState<'' | 'settings' | 'add' | 'leave'>('')
  const mounted = useOnce(dlg !== '')
  const set = (k: typeof dlg) => (v: boolean) => setDlg(v ? k : '')
  // 缩减版的长按面板只在手机布局用；触屏的电脑布局（iPad 横屏、Windows 平板）照旧用完整的右键菜单（长按也能打开）
  const touch = usePhone()
  return (
    <>
      {touch ? (
        <LongPressSheet label={name} rows={(close) => <>
          <SheetRow icon={<CheckCheck size={20} />} onClick={() => { void c.channels.get(channelId)?.ack(); close() }}>标为已读</SheetRow>
          <NotifySheetRows kind="channel" id={channelId} what={p.group ? '群聊' : '对话'} />
          <div className="mx-5 my-1 h-px bg-line" />
          {p.group && p.invite && <SheetRow icon={<UserPlus size={20} />} onClick={() => { close(); setDlg('add') }}>添加成员</SheetRow>}
          {p.group && p.manage && <SheetRow icon={<Settings2 size={20} />} onClick={() => { close(); setDlg('settings') }}>群设置</SheetRow>}
          {!p.group && p.uid && <SheetRow icon={<Copy size={20} />} onClick={() => { copyText(p.uid!); close() }}>复制用户 ID</SheetRow>}
          {!p.group && p.uid && <SheetRow icon={<Flag size={20} />} onClick={() => { close(); openReport({ type: 'User', id: p.uid! }) }}>举报用户</SheetRow>}
          {p.group
            ? <SheetRow icon={<LogOut size={20} />} danger onClick={() => { close(); setDlg('leave') }}>退出群聊</SheetRow>
            : <SheetRow icon={<X size={20} />} onClick={() => { close(); c.channels.get(channelId)?.delete().catch(() => {}) }}>关闭私信</SheetRow>}
        </>}>{children}</LongPressSheet>
      ) : (
      <ContextMenu.Root>
        <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
        <ContextMenu.Portal className="relative z-50">
          <ContextMenu.Positioner className="z-50 outline-none">
            <ContextMenu.Popup className={menuPopup}>
              <div className="truncate px-2.5 pt-1 pb-1.5 font-mono text-[11px] text-faint">{name}</div>
              <ContextMenu.Item onClick={() => c.channels.get(channelId)?.ack()} className={menuItem}><CheckCheck size={15} />标为已读</ContextMenu.Item>
              <div className="my-1 h-px bg-line" />
              <NotifyItems kind="channel" id={channelId} what={p.group ? '群聊' : '对话'} />
              <div className="my-1 h-px bg-line" />
              {p.group && p.invite && <ContextMenu.Item onClick={() => setDlg('add')} className={menuItem}><UserPlus size={15} />添加成员</ContextMenu.Item>}
              {p.group && p.manage && <ContextMenu.Item onClick={() => setDlg('settings')} className={menuItem}><Settings2 size={15} />群设置</ContextMenu.Item>}
              {!p.group && p.uid && <ContextMenu.Item onClick={() => copyText(p.uid!)} className={menuItem}><Copy size={15} />复制用户 ID</ContextMenu.Item>}
              {!p.group && p.uid && <ContextMenu.Item onClick={() => openReport({ type: 'User', id: p.uid! })} className={menuItem}><Flag size={15} />举报用户</ContextMenu.Item>}
              {p.group
                ? <ContextMenu.Item onClick={() => setDlg('leave')} className={cx(menuItem, 'text-rose-deep')}><LogOut size={15} />退出群聊</ContextMenu.Item>
                : <ContextMenu.Item onClick={() => c.channels.get(channelId)?.delete().catch(() => {})} className={menuItem}><X size={15} />关闭私信</ContextMenu.Item>}
            </ContextMenu.Popup>
          </ContextMenu.Positioner>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      )}
      {p.group && mounted && <>
        <AddMembers channelId={channelId} open={dlg === 'add'} setOpen={set('add')} />
        <GroupSettings channelId={channelId} open={dlg === 'settings'} setOpen={set('settings')} />
        <LeaveGroup channelId={channelId} open={dlg === 'leave'} setOpen={set('leave')} />
      </>}
    </>
  )
}
