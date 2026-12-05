import { Suspense, lazy, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { CheckCheck, FolderPlus, LogOut, Plus, Settings2, UserPlus } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import { Confirm, CreateCategory, CreateChannel, InviteDialog } from './dialogs'
import { canOpenSettings, type ServerPage } from './perms'
import { useOnce } from '../../lib/lazy'

const ServerSettings = lazy(() => import('./ServerSettings').then((m) => ({ default: m.ServerSettings })))

/* 点频道栏顶部的服务器卡片弹出的菜单：邀请、服务器设置、建频道、建分类、标为已读、离开 */

const item = 'flex h-9 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[13.5px] outline-none transition-colors'

export function ServerMenu({ serverId, children }: { serverId: string; children: ReactNode }) {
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
    }
  }, [serverId])
  const [dlg, setDlg] = useState<'' | 'invite' | 'channel' | 'category' | 'leave' | 'settings'>('')
  const settingsMounted = useOnce(dlg === 'settings')
  const [page, setPage] = useState<ServerPage>('overview')
  const set = (k: typeof dlg) => (v: boolean) => setDlg(v ? k : '')
  const settings = (pg: ServerPage) => { setPage(pg); setDlg('settings') }

  return (
    <>
      <Popover.Root>
        <Popover.Trigger className="raised relative h-[76px] w-full shrink-0 overflow-hidden rounded-[20px] px-4 text-left outline-none data-[popup-open]:[&_.chev]:rotate-180">
          {children}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={8} className="z-50">
            <Popover.Popup className="raised w-[228px] origin-[var(--transform-origin)] rounded-[18px] p-1.5 outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
              {p.invite && <Popover.Close onClick={() => setDlg('invite')} className={cx(item, 'text-rose-deep hover:bg-rose-soft')}><UserPlus size={16} />邀请好友</Popover.Close>}
              {p.settings && <Popover.Close onClick={() => settings('overview')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Settings2 size={16} className="text-faint" />服务器设置</Popover.Close>}
              {p.channels && <>
                <Popover.Close onClick={() => setDlg('channel')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Plus size={16} className="text-faint" />创建频道</Popover.Close>
                <Popover.Close onClick={() => setDlg('category')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><FolderPlus size={16} className="text-faint" />创建分类</Popover.Close>
              </>}
              <Popover.Close onClick={() => { c.servers.get(serverId)?.ack().catch(() => {}) }} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><CheckCheck size={16} className="text-faint" />全部标为已读</Popover.Close>
              {!p.owner && <>
                <div className="my-1 h-px bg-[#ebe8e3]" />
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
      {settingsMounted && <Suspense fallback={null}><ServerSettings serverId={serverId} open={dlg === 'settings'} setOpen={set('settings')} page={page} setPage={setPage} /></Suspense>}
    </>
  )
}
