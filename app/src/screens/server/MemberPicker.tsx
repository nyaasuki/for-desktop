import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Search } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { Avatar, cx } from '../../ui'

export type MemberLite = { id: string; name: string; username: string; avatar?: string; bot: boolean }

/** 服务器成员（本地缓存可能不全，打开选择器时会去服务器拉一遍） */
export function useServerMembers(serverId: string, on = true): MemberLite[] {
  const { client } = useClient()
  const c = client!
  useEffect(() => { if (on) c.servers.get(serverId)?.syncMembers().catch(() => {}) }, [on, serverId, c])
  return useSnapshot(() => c.serverMembers.filter((m) => m.id.server === serverId).flatMap((m): MemberLite[] => {
    const u = m.user
    return u ? [{ id: u.id, name: m.nickname ?? u.displayName, username: u.username, avatar: m.avatar ? m.avatarURL : u.avatar ? u.avatarURL : undefined, bot: !!u.bot }] : []
  }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')), [serverId])
}

/** 「添加成员」：搜名字或用户名，点一下选中。exclude 里的不列出 */
export function MemberPicker({ serverId, exclude, onPick, trigger }: { serverId: string; exclude: string[]; onPick: (id: string) => void; trigger: ReactElement }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const all = useServerMembers(serverId, open)
  const list = useMemo(() => {
    const l = q.trim().toLowerCase()
    return all.filter((m) => !exclude.includes(m.id) && (!l || m.name.toLowerCase().includes(l) || m.username.toLowerCase().includes(l))).slice(0, 50)
  }, [all, exclude, q])
  return (
    <Popover.Root open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ('') }}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-[70]">
          <Popover.Popup className="raised flex max-h-[min(360px,60vh)] w-[280px] flex-col rounded-[18px] p-1.5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <label className="well mb-1 flex h-9 shrink-0 items-center gap-2 rounded-[12px] px-2.5">
              <Search size={14} className="shrink-0 text-faint" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜名字或用户名" aria-label="搜成员"
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint" />
            </label>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {!list.length && <div className="px-2.5 py-3 text-[12.5px] text-faint">{all.length ? '没有找到' : '加载成员中…'}</div>}
              {list.map((m) => (
                <button key={m.id} onClick={() => { onPick(m.id); setOpen(false); setQ('') }}
                  className={cx('flex h-10 w-full items-center gap-2.5 rounded-[12px] px-2.5 text-left text-[13px] text-ink hover:bg-rose-soft hover:text-rose-deep')}>
                  <Avatar id={m.id} name={m.name} src={m.avatar} size={24} />
                  <span className="min-w-0 flex-1 truncate font-semibold">{m.name}</span>
                  {m.bot ? <span className="shrink-0 rounded-md bg-blue-soft px-1.5 font-mono text-[10px] font-bold text-blue">BOT</span>
                    : <span className="max-w-[40%] shrink-0 truncate font-mono text-[11px] text-faint">@{m.username}</span>}
                </button>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
