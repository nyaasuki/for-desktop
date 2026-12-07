import { useEffect, useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Clock, Crown, Settings2, UserMinus, UserPlus } from 'lucide-react'
import { MemberMenu, timeoutText } from '../server/MemberMenu'
import { AddMembers, GroupSettings } from './Group'
import { Confirm } from '../server/dialogs'
import { menuItem, menuPopup } from '../server/NotifyMenu'
import { motion } from 'motion/react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { Avatar, Label, cx, soft, type Presence } from '../../ui'
import { nameStyle } from './Message'
import { UserBadges } from '../../lib/badges'
import { ProfilePopover } from '../Profile'
import { activityOf, type Activity } from '../../lib/games'
import { ActivityLine } from '../../lib/games/ui'

/*
  右侧成员列表。服务器：先按「单独显示」的身份组分组，其余在线的放「在线」，离线的放最后。
  服务器成员右键可以管理（server/MemberMenu）。
  群聊：上面是添加成员、群设置，列出群成员（群主有皇冠），群主可以右键把人移出群。私信不显示这一栏。
*/

type Row = { id: string; name: string; avatar?: string; presence: Presence; colour?: string; status?: string; bot: boolean; activity?: Activity; badges: string[]; timeout?: Date }
type Group = { key: string; title: string; rows: Row[] }

/** full：手机上占满整页（外面套 PhonePage） */
export function Members({ serverId, channelId, full }: { serverId?: string; channelId: string; full?: boolean }) {
  const { client } = useClient()
  const c = client!

  // 第一次打开这个服务器的成员栏时拉一次全部成员；之后靠 WebSocket 事件同步
  // 重连后（同步标记已被清掉）再拉一次，断线期间错过的状态、正在玩靠这份快照补回来
  useEffect(() => {
    if (!serverId) return
    const sync = () => { c.servers.get(serverId)?.syncMembers().catch(() => {}) }
    sync()
    c.on('ready', sync)
    return () => { c.off('ready', sync) }
  }, [c, serverId])

  const groups = useSnapshot((): Group[] => {
    const toRow = (u: NonNullable<ReturnType<typeof c.users.get>>, nick?: string, avatar?: string, colour?: string | null): Row => ({
      id: u.id, name: nick ?? u.displayName, avatar: avatar ?? (u.avatar ? u.avatarURL : undefined),
      presence: (u.online ? u.presence : 'Invisible') as Presence, colour: colour ?? undefined, status: u.statusMessage(() => '') || undefined, bot: !!u.bot,
      activity: activityOf(u), badges: u.customBadges,
    })
    const byName = (a: Row, b: Row) => a.name.localeCompare(b.name, 'zh-CN')

    if (!serverId) {
      const ch = c.channels.get(channelId)
      const rows = (ch?.recipients ?? []).map((u) => toRow(u)).sort(byName)
      return [
        { key: 'on', title: '在线', rows: rows.filter((r) => r.presence !== 'Invisible') },
        { key: 'off', title: '离线', rows: rows.filter((r) => r.presence === 'Invisible') },
      ].filter((g) => g.rows.length)
    }

    const server = c.servers.get(serverId)
    if (!server) return []
    const hoisted = new Map<string, Group>()
    for (const r of [...server.orderedRoles].filter((r) => r.hoist)) hoisted.set(r.id, { key: r.id, title: r.name, rows: [] })
    const online: Row[] = []
    const offline: Row[] = []
    for (const m of c.serverMembers.filter((m) => m.id.server === serverId)) {
      const u = m.user
      if (!u) continue
      const row = { ...toRow(u, m.nickname, m.avatar ? m.avatarURL : undefined, m.roleColour), timeout: m.timeout && m.timeout > new Date() ? m.timeout : undefined }
      if (row.presence === 'Invisible') { offline.push(row); continue }
      const h = m.hoistedRole
      if (h && hoisted.has(h.id)) hoisted.get(h.id)!.rows.push(row)
      else online.push(row)
    }
    return [...hoisted.values(), { key: 'on', title: '在线', rows: online }, { key: 'off', title: '离线', rows: offline }]
      .map((g) => ({ ...g, rows: g.rows.sort(byName) }))
      .filter((g) => g.rows.length)
  }, [serverId, channelId])

  const group = useSnapshot(() => {
    const ch = serverId ? undefined : c.channels.get(channelId)
    return ch?.type === 'Group' ? { owner: ch.ownerId, me: c.user?.id, invite: ch.havePermission('InviteOthers'), manage: ch.havePermission('ManageChannel') } : null
  }, [serverId, channelId])
  const [dlg, setDlg] = useState<'' | 'add' | 'settings'>('')
  const [kick, setKick] = useState<{ id: string; name: string } | null>(null)
  const kickable = (id: string) => !!group && group.owner === group.me && id !== group.me
  const row = (id: string, name: string, el: ReactNode) => serverId ? <MemberMenu key={id} serverId={serverId} userId={id}>{el}</MemberMenu> : !kickable(id) ? el : (
    <ContextMenu.Root key={id}>
      <ContextMenu.Trigger render={<div />}>{el}</ContextMenu.Trigger>
      <ContextMenu.Portal className="relative z-50">
        <ContextMenu.Positioner className="z-50 outline-none">
          <ContextMenu.Popup className={menuPopup}>
            <div className="truncate px-2.5 pt-1 pb-1.5 font-mono text-[11px] text-faint">{name}</div>
            <ContextMenu.Item onClick={() => setKick({ id, name })} className={cx(menuItem, 'text-rose-deep')}><UserMinus size={15} />移出群聊</ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )

  return (
    <motion.aside aria-label="成员" initial={full ? false : { width: 0, opacity: 0 }} animate={{ width: full ? '100%' : 236, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={soft} className={cx('shrink-0 overflow-hidden', full && 'min-h-0 flex-1')}>
      <div className={cx('h-full overflow-y-auto px-3 pt-3 pb-4', full ? 'w-full' : 'w-[236px]')}>
        {group && (group.invite || group.manage) && (
          <div className="mb-3 flex gap-1.5">
            {group.invite && <button onClick={() => setDlg('add')} className="raised flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[12px] text-[12.5px] font-semibold text-rose-deep"><UserPlus size={15} />添加成员</button>}
            {group.manage && <button onClick={() => setDlg('settings')} aria-label="群设置" title="群设置" className="raised grid size-9 shrink-0 place-items-center rounded-[12px] text-sub hover:text-ink"><Settings2 size={16} /></button>}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.key} className="mb-2">
            <Label right={<span className="font-mono text-[11px] text-faint">{String(g.rows.length).padStart(2, '0')}</span>}>{g.title}</Label>
            {g.rows.slice(0, 300).map((r) => row(r.id, r.name,
              <ProfilePopover key={r.id} userId={r.id} serverId={serverId} side="left" className={cx('flex h-12 w-full items-center gap-3 rounded-2xl px-2 text-left transition-colors hover:bg-black/[0.04] data-[popup-open]:bg-black/[0.05]', r.presence === 'Invisible' && 'opacity-55')}>
                <Avatar id={r.id} name={r.name} src={r.avatar} size={32} presence={r.presence} />
                <div className="min-w-0 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 truncate text-[13.5px] font-semibold" style={nameStyle(r.colour)}>{r.name}</span>
                    <UserBadges ids={r.badges} size={14} />
                    {r.timeout && <span title={timeoutText(r.timeout)} className="shrink-0 text-rose"><Clock size={12} /></span>}
                    {group?.owner === r.id && <span title="群主" className="shrink-0 text-[#d4a017]"><Crown size={13} /></span>}
                    {r.bot && <span className="rounded-md bg-blue-soft px-1 font-mono text-[9.5px] font-bold text-blue">BOT</span>}
                  </div>
                  {r.activity ? <ActivityLine a={r.activity} className="text-[11.5px] text-sub" />
                    : r.status && <div className="truncate text-[11.5px] text-faint">{r.status}</div>}
                </div>
              </ProfilePopover>,
            ))}
          </div>
        ))}
      </div>
      {group && <>
        <AddMembers channelId={channelId} open={dlg === 'add'} setOpen={(v) => setDlg(v ? 'add' : '')} />
        <GroupSettings channelId={channelId} open={dlg === 'settings'} setOpen={(v) => setDlg(v ? 'settings' : '')} />
        <Confirm open={!!kick} setOpen={(v) => { if (!v) setKick(null) }} title={`把 ${kick?.name ?? ''} 移出群聊？`} desc="对方要被重新拉进来才能回来。" action="移出"
          onConfirm={() => c.channels.get(channelId)!.removeMember(kick!.id)} />
      </>}
    </motion.aside>
  )
}
