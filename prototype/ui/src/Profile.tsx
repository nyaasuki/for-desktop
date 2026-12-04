import { useEffect, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { CalendarDays, MessageCircle, MoreHorizontal, Tv, UserPlus } from 'lucide-react'
import type { Person } from './data'
import { Avatar, GameIcon, Live, clock, nameInk, tint } from './ui'
import { UserBadges } from './Badges'

/*
  成员资料卡：点成员列表里的人弹出。
  横幅用这个人的头像色 + 粉色点阵，下面是状态、正在玩的游戏（桌面端检测到的）、角色和加入时间。
*/

const statusText = { online: '在线', idle: '离开', dnd: '请勿打扰', offline: '离线' } as const
const statusDot = { online: '#3aa57a', idle: '#d99a2b', dnd: '#e0567a', offline: '#b5b0aa' } as const
const tag = (id: string) => String([...id].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) % 9000 + 1000)
const roles: Record<string, string[]> = { me: ['管理员', '舰长'], yuki: ['舰长', '主播'], shigure: ['驱逐舰'], yuudachi: ['驱逐舰', '夜战'], hibiki: ['驱逐舰'], ikazuchi: ['驱逐舰'] }
const joined: Record<string, string> = { me: '2024-03-18', yuki: '2024-03-18', shigure: '2024-05-02', yuudachi: '2024-07-21', hibiki: '2025-01-09', ikazuchi: '2025-01-09' }

export function ProfileCard({ p, speaking }: { p: Person; speaking: boolean }) {
  const [t0] = useState(Date.now())
  const [nowMs, setNowMs] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 1000); return () => clearInterval(t) }, [])
  const ink = nameInk[p.id] ?? '#2f2c2a'
  return (
    <div className="w-full min-w-[300px] overflow-hidden rounded-[24px]">
      <div className="relative h-[92px]" style={{ background: tint[p.id] }}>
        <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" />
        {p.id !== 'me' && (
          <div className="absolute top-3 right-3 flex gap-1.5">
            <span className="grid size-8 place-items-center rounded-[10px] bg-white/70 text-sub backdrop-blur"><UserPlus size={15} /></span>
            <span className="grid size-8 place-items-center rounded-[10px] bg-white/70 text-sub backdrop-blur"><MoreHorizontal size={15} /></span>
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <div className="-mt-10 mb-2 w-fit rounded-full p-1" style={{ background: '#fbfaf8' }}>
          <Avatar p={p} size={72} speaking={speaking} />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[19px] leading-6 font-bold" style={{ color: ink }}>{p.name}</span>
          <UserBadges id={p.id} size={18} />
          <span className="font-mono text-[11.5px] leading-none text-faint">#{tag(p.id)}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-sub">
          <span className="size-2 rounded-full" style={{ background: statusDot[p.status] }} />{statusText[p.status]}
          {p.activity && !p.game && <span className="truncate text-faint">· {p.activity}</span>}
        </div>

        {p.game && (
          <div className="lcd mt-3 rounded-[16px] p-3">
            <div className="mb-2 flex items-center justify-between font-mono text-[10.5px] tracking-wider text-faint">
              <span>正在玩</span>
              {p.id === 'yuki' && <Live />}
            </div>
            <div className="flex items-center gap-3">
              <GameIcon id={p.game.id} size={46} />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[14px] font-bold">{p.game.name}</div>
                <div className="mt-1 font-mono text-[11.5px] text-sub tabular-nums">已玩 {clock(p.game.ago * 1000 + nowMs - t0)}</div>
              </div>
            </div>
            {p.id === 'yuki' && (
              <button className="mt-3 flex h-8 w-full items-center justify-center gap-2 rounded-[10px] bg-rose-soft text-[12.5px] font-semibold text-rose-deep hover:bg-[#f8d5de]">
                <Tv size={14} />观看直播
              </button>
            )}
          </div>
        )}

        <Section title="角色">
          <div className="flex flex-wrap gap-1.5">
            {(roles[p.id] ?? []).map((r, i) => (
              <span key={r} className="flex items-center gap-1.5 rounded-lg bg-white px-2 py-1 text-[12px] font-semibold text-sub ring-1 ring-[#e6e3de]">
                <span className="size-2 rounded-full" style={{ background: i === 0 ? '#e0567a' : '#8a847e' }} />{r}
              </span>
            ))}
          </div>
        </Section>
        <Section title="加入时间">
          <div className="flex items-center gap-2 font-mono text-[12px] text-sub"><CalendarDays size={13} className="text-faint" />{joined[p.id] ?? '2025-06-01'}</div>
        </Section>

        {p.id !== 'me' && (
          <div className="well mt-4 flex h-10 items-center gap-2 rounded-[12px] px-3 text-[13px] text-faint">
            <MessageCircle size={15} />给 @{p.name} 发消息
          </div>
        )}
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3.5">
      <div className="mb-1.5 font-mono text-[10.5px] tracking-wider text-faint">{title}</div>
      {children}
    </div>
  )
}

/** 包住任意一个按钮，点了弹出资料卡 */
export function ProfilePopover({ p, speaking, children, className }: { p: Person; speaking: boolean; children: ReactNode; className?: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger className={className}>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="left" align="start" sideOffset={12} collisionPadding={12}>
          <Popover.Popup className="raised origin-[var(--transform-origin)] rounded-[24px] outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <ProfileCard p={p} speaking={speaking} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
