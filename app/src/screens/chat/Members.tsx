import { useEffect } from 'react'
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
  群聊：列出群成员。私信不显示这一栏。
*/

type Row = { id: string; name: string; avatar?: string; presence: Presence; colour?: string; status?: string; bot: boolean; activity?: Activity; badges: string[] }
type Group = { key: string; title: string; rows: Row[] }

export function Members({ serverId, channelId }: { serverId?: string; channelId: string }) {
  const { client } = useClient()
  const c = client!

  // 第一次打开这个服务器的成员栏时拉一次全部成员；之后靠 WebSocket 事件同步
  useEffect(() => { if (serverId) c.servers.get(serverId)?.syncMembers().catch(() => {}) }, [c, serverId])

  const groups = useSnapshot((): Group[] => {
    const toRow = (u: NonNullable<ReturnType<typeof c.users.get>>, nick?: string, avatar?: string, colour?: string | null): Row => ({
      id: u.id, name: nick ?? u.displayName, avatar: avatar ?? (u.avatar ? u.avatarURL : undefined),
      presence: (u.online ? u.presence : 'Invisible') as Presence, colour: colour ?? undefined, status: u.statusMessage() ?? undefined, bot: !!u.bot,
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
      const row = toRow(u, m.nickname, m.avatar ? m.avatarURL : undefined, m.roleColour)
      if (row.presence === 'Invisible') { offline.push(row); continue }
      const h = m.hoistedRole
      if (h && hoisted.has(h.id)) hoisted.get(h.id)!.rows.push(row)
      else online.push(row)
    }
    return [...hoisted.values(), { key: 'on', title: '在线', rows: online }, { key: 'off', title: '离线', rows: offline }]
      .map((g) => ({ ...g, rows: g.rows.sort(byName) }))
      .filter((g) => g.rows.length)
  }, [serverId, channelId])

  return (
    <motion.aside aria-label="成员" initial={{ width: 0, opacity: 0 }} animate={{ width: 236, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={soft} className="shrink-0 overflow-hidden">
      <div className="h-full w-[236px] overflow-y-auto px-3 pt-3 pb-4">
        {groups.map((g) => (
          <div key={g.key} className="mb-2">
            <Label right={<span className="font-mono text-[11px] text-faint">{String(g.rows.length).padStart(2, '0')}</span>}>{g.title}</Label>
            {g.rows.slice(0, 300).map((r) => (
              <ProfilePopover key={r.id} userId={r.id} serverId={serverId} side="left" className={cx('flex h-12 w-full items-center gap-3 rounded-2xl px-2 text-left transition-colors hover:bg-black/[0.04] data-[popup-open]:bg-black/[0.05]', r.presence === 'Invisible' && 'opacity-55')}>
                <Avatar id={r.id} name={r.name} src={r.avatar} size={32} presence={r.presence} />
                <div className="min-w-0 leading-tight">
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 truncate text-[13.5px] font-semibold" style={nameStyle(r.colour)}>{r.name}</span>
                    <UserBadges ids={r.badges} size={14} />
                    {r.bot && <span className="rounded-md bg-[#dfe8f7] px-1 font-mono text-[9.5px] font-bold text-[#3a64a8]">BOT</span>}
                  </div>
                  {r.activity ? <ActivityLine a={r.activity} className="text-[11.5px] text-sub" />
                    : r.status && <div className="truncate text-[11.5px] text-faint">{r.status}</div>}
                </div>
              </ProfilePopover>
            ))}
          </div>
        ))}
      </div>
    </motion.aside>
  )
}
