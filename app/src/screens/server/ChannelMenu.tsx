import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Camera, CheckCheck, Copy, Eye, Hash, LogIn, Megaphone, MessagesSquare, Pencil, PhoneOff, Plus, Shield, Trash2, Volume2, Webhook } from 'lucide-react'
import { joinVoice, leaveVoice, useVoice } from '../../lib/voice/voice'
import { useNav } from '../../lib/nav'
import { errorText, useClient } from '../../lib/client'
import { uploadFile } from '../../lib/upload'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import { Confirm, CreateChannel, Field, FormDialog, copyText, input } from './dialogs'
import { useOnce } from '../../lib/lazy'
import { Switch } from '../../components/form'
import { NotifyItems, NotifySheetRows, menuItem as item, menuPopup as popup } from './NotifyMenu'
import { LongPressSheet, SheetRow } from '../../components/Sheet'
import { usePhone } from '../../lib/layout'
import { cropImage, imageSize } from '../../components/Crop'

const ChannelPerms = lazy(() => import('./ChannelPerms').then((m) => ({ default: m.ChannelPerms })))
const CategoryPerms = lazy(() => import('./ChannelPerms').then((m) => ({ default: m.CategoryPerms })))
const Webhooks = lazy(() => import('./Webhooks').then((m) => ({ default: m.Webhooks })))

/* 频道和分类的右键菜单：标为已读、静音、通知设置、编辑、频道权限、删除；分类里可以直接建频道 */


export function ChannelMenu({ channelId, children }: { channelId: string; children: ReactNode }) {
  const { client } = useClient()
  const c = client!
  const ch = useSnapshot(() => {
    const x = c.channels.get(channelId)
    return x ? { name: x.name ?? '', desc: x.description ?? '', icon: x.icon ? x.iconURL : undefined, mature: !!x.mature, ann: x.isAnnouncement, forum: x.isForum, manage: x.havePermission('ManageChannel'), perms: x.havePermission('ManagePermissions'), hooks: !x.isVoice && x.type === 'TextChannel' && x.havePermission('ManageWebhooks'), voice: x.isVoice, server: x.serverId } : null
  }, [channelId])
  const [dlg, setDlg] = useState<'' | 'edit' | 'perms' | 'hooks' | 'delete'>('')
  const permsMounted = useOnce(dlg === 'perms')
  const v = useVoice()
  const nav = useNav()
  const inThis = v.channelId === channelId && v.status !== 'idle'
  const hooksMounted = useOnce(dlg === 'hooks')
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [mature, setMature] = useState(false)
  const [ann, setAnn] = useState(false)
  // 图标：选了新图片先只预览，点「保存」时才上传；icon === null 表示要去掉
  const [icon, setIcon] = useState<{ file: File; url: string } | null | undefined>(undefined)
  const [pct, setPct] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (dlg === 'edit' && ch) { setName(ch.name); setDesc(ch.desc); setMature(ch.mature); setAnn(ch.ann); setIcon(undefined) } }, [dlg]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (icon) URL.revokeObjectURL(icon.url) }, [icon])
  // 缩减版的长按面板只在手机布局用；触屏的电脑布局（iPad 横屏、Windows 平板）照旧用完整的右键菜单（长按也能打开）
  const touch = usePhone()
  if (!ch) return <>{children}</>
  const channel = () => c.channels.get(channelId)!
  return (
    <>
      {touch ? (
        // 手机、平板：长按出面板（频道权限、Webhook 这些复杂的页面先不放）
        <LongPressSheet label={(ch.voice || ch.ann || ch.forum ? '' : '# ') + ch.name} rows={(close) => <>
          {ch.voice && (inThis
            ? <SheetRow icon={<PhoneOff size={20} />} danger onClick={() => { leaveVoice(); close() }}>断开语音</SheetRow>
            : <SheetRow icon={<LogIn size={20} />} onClick={() => { void joinVoice(c, channelId); close() }}><span className="font-semibold text-rose-deep">加入语音</span></SheetRow>)}
          {ch.voice && ch.server && <SheetRow icon={<Eye size={20} />} onClick={() => { close(); nav.openChannel(ch.server!, channelId, 'stage') }}>查看频道</SheetRow>}
          <SheetRow icon={<CheckCheck size={20} />} onClick={() => { void channel().ack(); close() }}>标为已读</SheetRow>
          <NotifySheetRows kind="channel" id={channelId} serverId={ch.server} what="频道" ann={ch.ann} />
          <div className="mx-5 my-1 h-px bg-line" />
          <SheetRow icon={<Copy size={20} />} onClick={() => { copyText(channelId); close() }}>复制频道 ID</SheetRow>
          {ch.manage && <SheetRow icon={<Pencil size={20} />} onClick={() => { close(); setDlg('edit') }}>编辑频道</SheetRow>}
          {ch.manage && <SheetRow icon={<Trash2 size={20} />} danger onClick={() => { close(); setDlg('delete') }}>删除频道</SheetRow>}
        </>}>{children}</LongPressSheet>
      ) : (
      <ContextMenu.Root>
        <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
        <ContextMenu.Portal className="relative z-50">
          <ContextMenu.Positioner className="z-50 outline-none">
            <ContextMenu.Popup className={popup}>
              <div className="truncate px-2.5 pt-1 pb-1.5 font-mono text-[11px] text-faint">{ch.voice ? '🔊 ' : ch.ann || ch.forum ? '' : '# '}{ch.name}</div>
              {ch.voice && (inThis
                ? <ContextMenu.Item onClick={() => leaveVoice()} className={cx(item, 'text-rose-deep')}><PhoneOff size={15} />断开语音</ContextMenu.Item>
                : <ContextMenu.Item onClick={() => { void joinVoice(c, channelId) }} className={cx(item, 'font-semibold text-rose-deep')}><LogIn size={15} />加入语音</ContextMenu.Item>)}
              {ch.voice && ch.server && <ContextMenu.Item onClick={() => nav.openChannel(ch.server!, channelId, 'stage')} className={item}><Eye size={15} />查看频道</ContextMenu.Item>}
              <ContextMenu.Item onClick={() => channel().ack()} className={item}><CheckCheck size={15} />标为已读</ContextMenu.Item>
              <NotifyItems kind="channel" id={channelId} serverId={ch.server} what="频道" ann={ch.ann} />
              <ContextMenu.Item onClick={() => copyText(channelId)} className={item}><Copy size={15} />复制频道 ID</ContextMenu.Item>
              {(ch.manage || ch.perms || ch.hooks) && <div className="my-1 h-px bg-line" />}
              {ch.manage && <ContextMenu.Item onClick={() => setDlg('edit')} className={item}><Pencil size={15} />编辑频道</ContextMenu.Item>}
              {ch.perms && <ContextMenu.Item onClick={() => setDlg('perms')} className={item}><Shield size={15} />频道权限</ContextMenu.Item>}
              {ch.hooks && <ContextMenu.Item onClick={() => setDlg('hooks')} className={item}><Webhook size={15} />Webhook</ContextMenu.Item>}
              {ch.manage && <ContextMenu.Item onClick={() => setDlg('delete')} className={cx(item, 'text-rose-deep')}><Trash2 size={15} />删除频道</ContextMenu.Item>}
            </ContextMenu.Popup>
          </ContextMenu.Positioner>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      )}
      <FormDialog open={dlg === 'edit'} setOpen={(v) => setDlg(v ? 'edit' : '')} title="编辑频道" action="保存" disabled={!name.trim()}
        onSubmit={async () => {
          let id: string | undefined
          if (icon) {
            setPct(0)
            try { id = await uploadFile(c, icon.file, { tag: 'icons', onProgress: setPct }) } catch (e) { throw new Error('图标上传失败：' + errorText(e)) } finally { setPct(null) }
          }
          const remove = [...(desc.trim() ? [] : ['Description' as const]), ...(icon === null ? ['Icon' as const] : [])]
          await channel().edit({ name: name.trim(), ...(desc.trim() ? { description: desc } : {}), ...(id ? { icon: id } : {}), ...(remove.length ? { remove } : {}), ...(mature !== ch.mature ? { nsfw: mature } : {}), ...(ann !== ch.ann ? { announcement: ann } : {}) })
        }}>
        <div className="mb-3 flex items-center gap-3">
          {(() => {
            const shown = icon === null ? undefined : icon ? icon.url : ch.icon
            return (
              <button type="button" onClick={() => fileRef.current?.click()} aria-label="更换频道图标" className="group relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-[16px] bg-rose-soft text-rose ring-1 ring-black/5">
                {shown ? <img src={shown} alt="" className="size-full object-cover" /> : ch.voice ? <Volume2 size={22} /> : ch.forum ? <MessagesSquare size={22} /> : ann ? <Megaphone size={22} /> : <Hash size={22} />}
                <span className="absolute inset-0 grid place-items-center bg-shade/35 text-white opacity-0 transition-opacity group-hover:opacity-100">{pct !== null ? <span className="font-mono text-[11px]">{pct}%</span> : <Camera size={16} />}</span>
              </button>
            )
          })()}
          <div className="min-w-0 flex-1 text-[12px] leading-relaxed text-faint">
            频道图标，显示在频道列表和标题上，不设就用{ch.forum ? '对话框' : ann ? '喇叭' : ' #'}。推荐 {imageSize('icon')}。
            {(icon ? true : icon === undefined && !!ch.icon) && <button type="button" onClick={() => setIcon(ch.icon ? null : undefined)} className="ml-2 font-semibold text-faint hover:text-rose-deep">去掉图标</button>}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={async (e) => { const pick = e.target.files?.[0]; e.target.value = ''; const f = pick && await cropImage(pick, 'icon'); if (f) setIcon({ file: f, url: URL.createObjectURL(f) }); e.target.value = '' }} />
        </div>
        <Field label="频道名称"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} className={input} /></Field>
        <Field label="频道简介" hint="显示在频道标题下面，可以不填。">
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} maxLength={1024} className={cx(input, 'h-auto resize-none py-2 text-[13.5px] leading-relaxed')} />
        </Field>
        {!ch.voice && (
          <div className="mt-3 flex items-center gap-3 rounded-[12px] px-1">
            <div className="min-w-0 flex-1"><div className="text-[13.5px] font-semibold">成人内容</div><div className="text-[12px] text-faint">别人第一次进这个频道前要先确认已满 18 岁</div></div>
            <Switch label="成人内容" on={mature} set={setMature} />
          </div>
        )}
        {!ch.voice && !ch.forum && (
          <div className="mt-2 rounded-[12px] px-1">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1"><div className="text-[13.5px] font-semibold">公告频道</div><div className="text-[12px] text-faint">图标换成喇叭，新消息默认提醒所有人</div></div>
              <Switch label="公告频道" on={ann} set={setAnn} />
            </div>
            {ann && !ch.ann && (
              <div className="mt-2 text-[12px] leading-relaxed text-faint">
                谁能发言还是看频道权限：保存后右键频道 →「频道权限」，把成员的「发送消息」设成拒绝，只给发公告的身份组允许。
              </div>
            )}
            {!ann && ch.ann && (
              <div className="mt-2 text-[12px] leading-relaxed text-faint">
                关掉以后权限不会自动改回来：成员现在还是不能发言。想让大家都能聊，保存后右键频道 →「频道权限」，把成员的「发送消息」改回来。
              </div>
            )}
          </div>
        )}
      </FormDialog>
      {ch.perms && permsMounted && <Suspense fallback={null}><ChannelPerms channelId={channelId} open={dlg === 'perms'} setOpen={(v) => setDlg(v ? 'perms' : '')} /></Suspense>}
      {ch.hooks && hooksMounted && <Suspense fallback={null}><Webhooks channelId={channelId} open={dlg === 'hooks'} setOpen={(v) => setDlg(v ? 'hooks' : '')} /></Suspense>}
      <Confirm open={dlg === 'delete'} setOpen={(v) => setDlg(v ? 'delete' : '')} title={`删除「${ch.name}」？`} desc="频道里的消息都会被删除，找不回来。" action="删除"
        onConfirm={() => channel().delete()} />
    </>
  )
}

export function CategoryMenu({ serverId, categoryId, title, children }: { serverId: string; categoryId: string; title: string; children: ReactNode }) {
  const { client } = useClient()
  const c = client!
  const manage = useSnapshot(() => !!c.servers.get(serverId)?.havePermission('ManageChannel'), [serverId])
  const perms = useSnapshot(() => !!c.servers.get(serverId)?.havePermission('ManagePermissions'), [serverId])
  const [dlg, setDlg] = useState<'' | 'channel' | 'rename' | 'delete' | 'perms'>('')
  const permsMounted = useOnce(dlg === 'perms')
  const [name, setName] = useState(title)
  useEffect(() => { if (dlg === 'rename') setName(title) }, [dlg, title])
  // 手机上不管理分类
  const touch = usePhone()
  if (!manage || touch) return <>{children}</>
  const server = () => c.servers.get(serverId)!
  const cats = () => server().categories ?? []
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
        <ContextMenu.Portal className="relative z-50">
          <ContextMenu.Positioner className="z-50 outline-none">
            <ContextMenu.Popup className={popup}>
              <div className="truncate px-2.5 pt-1 pb-1.5 font-mono text-[11px] text-faint">{title}</div>
              <ContextMenu.Item onClick={() => setDlg('channel')} className={item}><Plus size={15} />在这里创建频道</ContextMenu.Item>
              <ContextMenu.Item onClick={() => setDlg('rename')} className={item}><Pencil size={15} />重命名分类</ContextMenu.Item>
              {perms && <ContextMenu.Item onClick={() => setDlg('perms')} className={item}><Shield size={15} />分类权限</ContextMenu.Item>}
              <ContextMenu.Item onClick={() => setDlg('delete')} className={cx(item, 'text-rose-deep')}><Trash2 size={15} />删除分类</ContextMenu.Item>
            </ContextMenu.Popup>
          </ContextMenu.Positioner>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <CreateChannel serverId={serverId} categoryId={categoryId} open={dlg === 'channel'} setOpen={(v) => setDlg(v ? 'channel' : '')} />
      {perms && permsMounted && <Suspense fallback={null}><CategoryPerms serverId={serverId} categoryId={categoryId} open={dlg === 'perms'} setOpen={(v) => setDlg(v ? 'perms' : '')} /></Suspense>}
      <FormDialog open={dlg === 'rename'} setOpen={(v) => setDlg(v ? 'rename' : '')} title="重命名分类" action="保存" disabled={!name.trim()}
        onSubmit={() => server().edit({ categories: cats().map((k) => (k.id === categoryId ? { ...k, title: name.trim() } : k)) })}>
        <Field label="分类名称"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} className={input} /></Field>
      </FormDialog>
      <Confirm open={dlg === 'delete'} setOpen={(v) => setDlg(v ? 'delete' : '')} title={`删除分类「${title}」？`} desc="只删分类，里面的频道会挪到最上面，不会被删除。" action="删除"
        onConfirm={() => server().edit({ categories: cats().filter((k) => k.id !== categoryId) })} />
    </>
  )
}
