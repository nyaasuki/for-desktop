import { useEffect, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { CalendarDays, Check, Clock, MessageCircle, UserPlus } from 'lucide-react'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { useNav } from '../lib/nav'
import { Markdown } from '../lib/markdown'
import { UserBadges } from '../lib/badges'
import { activityOf } from '../lib/games'
import { ActivityCard } from '../lib/games/ui'
import { useVoice } from '../lib/voice/voice'
import { Avatar, cx, presenceColor, presenceText, tintFor, type Presence } from '../ui'

/*
  资料卡：点头像或名字弹出（原型的 ProfileCard）。
  横幅用对方的资料背景图，没有就用头像底色 + 粉色点阵。
  下面是名字、徽章、状态、正在玩、简介、身份组、加入时间，以及发消息 / 加好友。
*/

const day = (d?: Date) => (d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-') : '')

export function ProfileCard({ userId, serverId, close }: { userId: string; serverId?: string; close?: () => void }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const v = useVoice()
  const d = useSnapshot(() => {
    const u = c.users.get(userId)
    if (!u) return null
    const m = serverId ? c.serverMembers.getByKey({ server: serverId, user: userId }) : undefined
    return {
      id: u.id, name: m?.nickname ?? u.displayName, username: u.username, disc: u.discriminator,
      avatar: m?.avatar ? m.avatarURL : u.avatar ? u.avatarURL : undefined,
      presence: (u.online ? u.presence : 'Invisible') as Presence, status: u.statusMessage() ?? undefined,
      activity: activityOf(u), badges: u.customBadges, rel: u.relationship, bot: !!u.bot, me: u.id === c.user?.id,
      colour: m?.roleColour ?? undefined,
      roles: m ? m.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined })).reverse() : [],
      joined: m?.joinedAt, created: (() => { try { return u.createdAt } catch { return undefined } })(),
    }
  }, [userId, serverId])

  // 简介和背景图要单独拉
  const [profile, setProfile] = useState<{ content?: string; banner?: string } | null>(null)
  useEffect(() => {
    let dead = false
    c.users.get(userId)?.fetchProfile().then((p) => { if (!dead) setProfile({ content: p.content, banner: p.bannerURL }) }).catch(() => { if (!dead) setProfile({}) })
    return () => { dead = true }
  }, [c, userId])

  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (!d) return null
  const run = async (f: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await f() } catch (e) { setErr(errorText(e)) } finally { setBusy(false) } }
  const message = () => run(async () => { const dm = await c.users.get(userId)!.openDM(); close?.(); nav.openDm(dm.id) })
  const addFriend = () => run(() => c.users.get(userId)!.addFriend())
  const solid = d.colour && !d.colour.includes('gradient') ? d.colour : undefined

  return (
    <div className="w-[320px] overflow-hidden rounded-[24px]">
      <div className="relative h-[92px] bg-cover bg-center" style={profile?.banner ? { backgroundImage: `url("${profile.banner}")` } : { background: tintFor(d.id) }}>
        {!profile?.banner && <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" />}
        {!d.me && !d.bot && (
          <div className="absolute top-3 right-3 flex gap-1.5">
            {d.rel === 'None' && <BannerKey label="加好友" disabled={busy} onClick={addFriend}><UserPlus size={15} /></BannerKey>}
            {d.rel === 'Incoming' && <BannerKey label="接受好友请求" disabled={busy} onClick={addFriend}><Check size={15} className="text-mint" /></BannerKey>}
            {d.rel === 'Outgoing' && <BannerKey label="已发送好友请求" disabled><Clock size={15} /></BannerKey>}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <div className="-mt-10 mb-2 w-fit rounded-full bg-[#fbfaf8] p-1">
          <Avatar id={d.id} name={d.name} src={d.avatar} size={72} speaking={v.speaking.includes(d.id)} />
        </div>
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate text-[19px] leading-6 font-bold" style={solid ? { color: solid } : undefined}>{d.name}</span>
          <UserBadges ids={d.badges} size={18} />
          {d.bot && <span className="rounded-md bg-[#dfe8f7] px-1.5 font-mono text-[10px] font-bold text-[#3a64a8]">BOT</span>}
        </div>
        <div className="font-mono text-[11.5px] text-faint">{d.username}#{d.disc}{d.rel === 'Friend' && ' · 好友'}</div>
        <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-sub">
          <span className="size-2 shrink-0 rounded-full" style={{ background: presenceColor[d.presence] }} />{presenceText[d.presence]}
          {d.status && <span className="truncate text-faint">· {d.status}</span>}
        </div>

        {d.activity && <div className="mt-3"><ActivityCard a={d.activity} /></div>}

        {profile?.content && (
          <Section title="简介">
            <div className="max-h-40 overflow-y-auto text-[13px] leading-relaxed text-sub"><Markdown text={profile.content} /></div>
          </Section>
        )}
        {d.roles.length > 0 && (
          <Section title="身份组">
            <div className="flex flex-wrap gap-1.5">
              {d.roles.map((r) => (
                <span key={r.id} className="flex items-center gap-1.5 rounded-lg bg-white px-2 py-1 text-[12px] font-semibold text-sub ring-1 ring-[#e6e3de]">
                  <span className="size-2 rounded-full" style={{ background: r.colour ?? '#8a847e' }} />{r.name}
                </span>
              ))}
            </div>
          </Section>
        )}
        <Section title={d.joined ? '加入服务器' : '注册时间'}>
          <div className="flex items-center gap-2 font-mono text-[12px] text-sub"><CalendarDays size={13} className="text-faint" />{day(d.joined ?? d.created)}</div>
        </Section>

        {err && <div className="mt-3 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
        {!d.me && (
          <button onClick={message} disabled={busy}
            className="well mt-4 flex h-10 w-full items-center gap-2 rounded-[12px] px-3 text-left text-[13px] text-faint transition-colors hover:text-ink disabled:opacity-60">
            <MessageCircle size={15} />给 @{d.name} 发消息
          </button>
        )}
      </div>
    </div>
  )
}

function BannerKey({ label, children, ...rest }: { label: string; children: ReactNode; disabled?: boolean; onClick?: () => void }) {
  return (
    <button {...rest} aria-label={label} title={label}
      className="grid size-8 place-items-center rounded-[10px] bg-white/70 text-sub backdrop-blur transition-colors hover:bg-white hover:text-ink disabled:cursor-default disabled:hover:bg-white/70">
      {children}
    </button>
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

/** 包住头像或名字，点了弹出资料卡 */
export function ProfilePopover({ userId, serverId, side = 'right', children, className }: {
  userId: string; serverId?: string; side?: 'left' | 'right' | 'top' | 'bottom'; children: ReactNode; className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={cx('cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-rose/40', className ?? 'shrink-0 rounded-full')}>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side={side} align="start" sideOffset={12} collisionPadding={12} className="z-50">
          <Popover.Popup className="raised origin-[var(--transform-origin)] rounded-[24px] outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <ProfileCard userId={userId} serverId={serverId} close={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
