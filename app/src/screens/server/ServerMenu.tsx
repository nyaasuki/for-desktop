import { Suspense, lazy, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Bell, BellOff, CheckCheck, Copy, FolderPlus, LogOut, Plus, Settings2, Sparkles, UserPlus } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import { Confirm, CreateCategory, CreateChannel, InviteDialog, copyText } from './dialogs'
import { canOpenSettings, type ServerPage } from './perms'
import { useOnce } from '../../lib/lazy'
import { muteUntil, serverFlag, serverLevel, serverMuted, setLevel, setMute, setServerFlag, untilText, type Level, type ServerFlag } from '../../lib/notifyPrefs'
import { isPhone, usePhone } from '../../lib/layout'
import { Sheet, SheetRow } from '../../components/Sheet'
import { Switch } from '../../components/form'

const SelfRolesDialog = lazy(() => import('./Onboarding').then((m) => ({ default: m.SelfRolesDialog })))
const ServerSettings = lazy(() => import('./ServerSettings').then((m) => ({ default: m.ServerSettings })))

/* 点频道栏顶部的服务器卡片弹出的菜单：邀请、服务器设置、建频道、建分类、标为已读、通知级别、静音、离开（按时间静音在服务器图标的右键菜单里） */

const item = 'flex h-9 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[13.5px] outline-none transition-colors'

export function ServerMenu({ serverId, children, tall }: { serverId: string; children: ReactNode; tall?: boolean }) {
  const { client } = useClient()
  const c = client!
  const p = useSnapshot(() => {
    const s = c.servers.get(serverId)
    return {
      name: s?.name ?? '',
      owner: s?.ownerId === c.user?.id,
      invite: !!s?.channels.some((ch) => ch.havePermission('InviteOthers')),
      channels: !!s?.havePermission('ManageChannel'),
      settings: !!s && canOpenSettings(s),
      // 有可自领的身份组，或者开了新成员引导，才有「频道和身份组」
      selfRoles: !!s && (s.selfAssignableRoles.length > 0 || !!s.onboarding?.enabled),
      level: serverLevel(serverId), muted: serverMuted(serverId), until: muteUntil('server', serverId),
      flags: { everyone: serverFlag(serverId, 'everyone'), roles: serverFlag(serverId, 'roles'), hideMuted: serverFlag(serverId, 'hideMuted') } as Record<ServerFlag, boolean>,
    }
  }, [serverId])
  const [dlg, setDlg] = useState<'' | 'invite' | 'channel' | 'category' | 'leave' | 'settings' | 'roles'>('')
  const settingsMounted = useOnce(dlg === 'settings')
  const rolesMounted = useOnce(dlg === 'roles')
  const [page, setPage] = useState<ServerPage>('overview')
  const set = (k: typeof dlg) => (v: boolean) => setDlg(v ? k : '')
  const settings = (pg: ServerPage) => { setPage(pg); setDlg('settings') }
  const phone = usePhone()
  const [sheet, setSheet] = useState(false)
  const info = useSnapshot(() => { const sv = c.servers.get(serverId); return { icon: sv?.iconURL, count: sv?.channels.filter((ch) => ch.havePermission('ViewChannel')).length } }, [serverId])
  const pick = (f: () => void) => () => { setSheet(false); f() }

  const dialogs = (
    <>
      <InviteDialog serverId={serverId} open={dlg === 'invite'} setOpen={set('invite')} />
      <CreateChannel serverId={serverId} open={dlg === 'channel'} setOpen={set('channel')} />
      <CreateCategory serverId={serverId} open={dlg === 'category'} setOpen={set('category')} />
      <Confirm open={dlg === 'leave'} setOpen={set('leave')} title={`离开「${p.name}」？`} desc="离开后要别人重新邀请才能回来。" action="离开"
        onConfirm={() => c.servers.get(serverId)!.delete()} />
      {rolesMounted && <Suspense fallback={null}><SelfRolesDialog serverId={serverId} open={dlg === 'roles'} setOpen={set('roles')} /></Suspense>}
      {settingsMounted && <Suspense fallback={null}><ServerSettings serverId={serverId} open={dlg === 'settings'} setOpen={set('settings')} page={page} setPage={setPage} /></Suspense>}
    </>
  )

  // 手机：从底部升起的面板。上面三个大格子（邀请、全部已读、静音），下面一行一项；服务器设置第一版手机上不做，只放一行提示
  if (phone) return (
    <>
      <button onClick={() => setSheet(true)} className={cx('raised relative w-full', tall ? 'h-[124px]' : 'h-[76px]', 'shrink-0 overflow-hidden rounded-[20px] px-4 text-left outline-none')}>{children}</button>
      <Sheet open={sheet} onClose={() => setSheet(false)} label={p.name || '服务器'}>
        <div className="flex items-center gap-3 px-5 pb-3">
          <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[15px] bg-rose-soft text-[18px] font-bold text-rose-deep">
            {info.icon ? <img src={info.icon} alt="" className="size-full object-cover" /> : [...p.name][0]}
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[17px] font-bold">{p.name}</div>
            {info.count != null && <div className="mt-0.5 font-mono text-[12px] text-faint">{info.count} 个频道</div>}
          </div>
        </div>
        <div className={cx('grid gap-2 px-4 pb-2', p.invite ? 'grid-cols-3' : 'grid-cols-2')}>
          {[
            p.invite && { k: 'invite', icon: <UserPlus size={22} />, label: '邀请好友', on: pick(() => setDlg('invite')), rose: true },
            { k: 'ack', icon: <CheckCheck size={22} />, label: '全部已读', on: pick(() => { c.servers.get(serverId)?.ack().catch(() => {}) }) },
            { k: 'mute', icon: p.muted ? <Bell size={22} /> : <BellOff size={22} />, label: p.muted ? '取消静音' : '静音', on: () => setMute('server', serverId, !p.muted) },
          ].filter((x) => !!x).map((x) => (
            <button key={x.k} onClick={x.on} className={cx('well flex h-[76px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[16px] px-1 text-[13px]', x.rose ? 'text-rose-deep' : 'text-ink')}>
              <span className={x.rose ? '' : 'text-sub'}>{x.icon}</span><span className="max-w-full truncate">{x.label}</span>
            </button>
          ))}
        </div>
        {p.muted && p.until && <div className="px-5 pb-1 font-mono text-[12px] text-faint">{untilText(p.until)}</div>}
        <div className="px-5 pt-2 pb-1.5 text-[12.5px] text-faint">通知</div>
        <div role="radiogroup" aria-label="服务器通知" className="well mx-4 mb-1 flex gap-0.5 rounded-[13px] p-[3px]">
          {([['all', '全部'], ['mention', '@ 我'], ['none', '不通知']] as [Level, string][]).map(([v, label]) => (
            <button key={v} role="radio" aria-checked={p.level === v} onClick={() => setLevel('server', serverId, v)}
              className={cx('h-10 flex-1 rounded-[10px] text-[14px] font-semibold transition-colors', p.level === v ? 'bg-paper text-rose-deep shadow-[0_1px_3px_rgb(60_50_40/.2)]' : 'text-faint')}>{label}</button>
          ))}
        </div>
        {([['everyone', '屏蔽 @所有人 和 @在线'], ['roles', '屏蔽身份组提及'], ['hideMuted', '隐藏静音的频道']] as [ServerFlag, string][]).map(([k, label]) => (
          <div key={k} className="flex min-h-12 items-center gap-3 px-5">
            <span className="min-w-0 flex-1 text-[15px]">{label}</span>
            <Switch on={p.flags[k]} set={(x) => setServerFlag(serverId, k, x)} label={label} />
          </div>
        ))}
        <div className="mx-5 my-1 h-px bg-line" />
        {p.selfRoles && <SheetRow icon={<Sparkles size={20} />} onClick={pick(() => setDlg('roles'))}>频道和身份组</SheetRow>}
        {p.channels && <SheetRow icon={<Plus size={20} />} onClick={pick(() => setDlg('channel'))}>创建频道</SheetRow>}
        {p.channels && <SheetRow icon={<FolderPlus size={20} />} onClick={pick(() => setDlg('category'))}>创建分类</SheetRow>}
        {/* 服务器设置（身份组权限表、频道权限这些）手机上第一版不做，告诉管理员去电脑上改 */}
        {p.settings && (
          <div className="flex h-12 w-full items-center gap-3.5 px-5 text-[15px] text-faint">
            <span className="grid size-6 shrink-0 place-items-center"><Settings2 size={20} /></span>
            <span className="min-w-0 flex-1 truncate">服务器设置</span>
            <span className="shrink-0 text-[12.5px]">请到电脑上操作</span>
          </div>
        )}
        <SheetRow icon={<Copy size={20} />} onClick={pick(() => copyText(serverId))}>复制服务器 ID</SheetRow>
        {!p.owner && <SheetRow icon={<LogOut size={20} />} danger onClick={pick(() => setDlg('leave'))}>离开服务器</SheetRow>}
      </Sheet>
      {dialogs}
    </>
  )

  return (
    <>
      <Popover.Root>
        <Popover.Trigger className={cx('raised relative w-full', tall ? 'h-[124px]' : 'h-[76px]', ' shrink-0 overflow-hidden rounded-[20px] px-4 text-left outline-none data-[popup-open]:[&_.chev]:rotate-180')}>
          {children}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={8} className="z-50">
            <Popover.Popup className="raised w-[228px] origin-[var(--transform-origin)] rounded-[18px] p-1.5 outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
              {p.invite && <Popover.Close onClick={() => setDlg('invite')} className={cx(item, 'text-rose-deep hover:bg-rose-soft')}><UserPlus size={16} />邀请好友</Popover.Close>}
              {p.selfRoles && <Popover.Close onClick={() => setDlg('roles')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Sparkles size={16} className="text-faint" />频道和身份组</Popover.Close>}
              {p.settings && !isPhone() && <Popover.Close onClick={() => settings('overview')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Settings2 size={16} className="text-faint" />服务器设置</Popover.Close>}
              {p.channels && <>
                <Popover.Close onClick={() => setDlg('channel')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Plus size={16} className="text-faint" />创建频道</Popover.Close>
                <Popover.Close onClick={() => setDlg('category')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><FolderPlus size={16} className="text-faint" />创建分类</Popover.Close>
              </>}
              <Popover.Close onClick={() => { c.servers.get(serverId)?.ack().catch(() => {}) }} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><CheckCheck size={16} className="text-faint" />全部标为已读</Popover.Close>
              <div className="my-1 h-px bg-line" />
              <div className="px-2.5 pt-1 pb-1.5 font-mono text-[10.5px] text-faint">通知</div>
              <div role="radiogroup" aria-label="服务器通知" className="well mx-1 mb-1 flex gap-0.5 rounded-[11px] p-[3px]">
                {([['all', '全部'], ['mention', '@ 我'], ['none', '不通知']] as [Level, string][]).map(([v, label]) => (
                  <button key={v} role="radio" aria-checked={p.level === v} onClick={() => setLevel('server', serverId, v)}
                    className={cx('h-7 flex-1 rounded-[8px] text-[12px] font-semibold transition-colors', p.level === v ? 'bg-paper text-rose-deep shadow-[0_1px_3px_rgb(60_50_40/.2)]' : 'text-faint hover:text-ink')}>{label}</button>
                ))}
              </div>
              <Popover.Close onClick={() => setMute('server', serverId, !p.muted)} className={cx(item, 'text-ink hover:bg-black/[0.04]')}>
                {p.muted ? <Bell size={16} className="text-faint" /> : <BellOff size={16} className="text-faint" />}
                {p.muted ? <span className="flex min-w-0 flex-col leading-tight">取消静音<span className="truncate font-mono text-[10.5px] text-faint">{untilText(p.until)}</span></span> : '静音服务器'}
              </Popover.Close>
              {([['everyone', '屏蔽 @所有人 和 @在线', '不算提到我，不弹通知'], ['roles', '屏蔽身份组提及', '@ 我的身份组不算提到我'], ['hideMuted', '隐藏静音的频道', '自己静音的频道不显示']] as [ServerFlag, string, string][]).map(([k, label, hint]) => (
                <button key={k} role="switch" aria-checked={p.flags[k]} onClick={() => setServerFlag(serverId, k, !p.flags[k])} title={hint}
                  className={cx(item, 'text-ink hover:bg-black/[0.04]')}>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{label}</span>
                  <span className={cx('relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors', p.flags[k] ? 'bg-rose' : 'bg-dim')}>
                    <span className={cx('absolute top-[2px] size-[14px] rounded-full bg-white shadow transition-[left]', p.flags[k] ? 'left-[14px]' : 'left-[2px]')} />
                  </span>
                </button>
              ))}
              {!p.owner && <>
                <div className="my-1 h-px bg-line" />
                <Popover.Close onClick={() => setDlg('leave')} className={cx(item, 'text-rose-deep hover:bg-rose-soft')}><LogOut size={16} />离开服务器</Popover.Close>
              </>}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {dialogs}
    </>
  )
}
