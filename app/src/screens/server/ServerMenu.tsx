import { Suspense, lazy, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Bell, BellOff, CheckCheck, FolderPlus, LogOut, Plus, Settings2, Sparkles, UserPlus } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import { Confirm, CreateCategory, CreateChannel, InviteDialog } from './dialogs'
import { canOpenSettings, type ServerPage } from './perms'
import { useOnce } from '../../lib/lazy'
import { muteUntil, serverFlag, serverLevel, serverMuted, setLevel, setMute, setServerFlag, untilText, type Level, type ServerFlag } from '../../lib/notifyPrefs'
import { isPhone } from '../../lib/layout'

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
      <InviteDialog serverId={serverId} open={dlg === 'invite'} setOpen={set('invite')} />
      <CreateChannel serverId={serverId} open={dlg === 'channel'} setOpen={set('channel')} />
      <CreateCategory serverId={serverId} open={dlg === 'category'} setOpen={set('category')} />
      <Confirm open={dlg === 'leave'} setOpen={set('leave')} title={`离开「${p.name}」？`} desc="离开后要别人重新邀请才能回来。" action="离开"
        onConfirm={() => c.servers.get(serverId)!.delete()} />
      {rolesMounted && <Suspense fallback={null}><SelfRolesDialog serverId={serverId} open={dlg === 'roles'} setOpen={set('roles')} /></Suspense>}
      {settingsMounted && <Suspense fallback={null}><ServerSettings serverId={serverId} open={dlg === 'settings'} setOpen={set('settings')} page={page} setPage={setPage} /></Suspense>}
    </>
  )
}
