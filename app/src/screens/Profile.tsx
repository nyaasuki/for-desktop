import { useEffect, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { CalendarDays, Check, Clock, MessageCircle, Tv, UserPlus } from 'lucide-react'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { useNav } from '../lib/nav'
import { Markdown } from '../lib/markdown'
import { UserBadges } from '../lib/badges'
import { activityOf } from '../lib/games'
import { ActivityCard } from '../lib/games/ui'
import { joinVoice, useVoice } from '../lib/voice/voice'
import { requestWatch } from '../lib/voice/watch'
import { Avatar, RingAvatar, StatusIcon, cx, presenceText, tintFor, type Presence } from '../ui'
import { usePhone } from '../lib/layout'
import { Sheet } from '../components/Sheet'

/*
  资料卡：点头像或名字弹出（原型的 ProfileCard）。
  横幅用对方的资料背景图，没有就用头像底色 + 粉色点阵。
  下面是名字、徽章、状态、正在玩、简介、身份组、加入时间，以及发消息 / 加好友。
*/

const day = (d?: Date) => (d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-') : '')

export function ProfileCard({ userId, serverId, close, full }: { userId: string; serverId?: string; close?: () => void; full?: boolean }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const v = useVoice()
  const d = useSnapshot(() => {
    const u = c.users.get(userId)
    if (!u) return null
    const m = serverId ? c.serverMembers.getByKey({ server: serverId, user: userId }) : undefined
    return {
      id: u.id, name: m?.nickname ?? u.displayName, username: u.username, disc: u.discriminator, pronouns: m?.pronouns || u.pronouns || '',
      avatar: m?.avatar ? m.avatarURL : u.avatar ? u.avatarURL : undefined,
      presence: (u.online ? u.presence : 'Invisible') as Presence, status: u.statusMessage(() => '') || undefined,
      activity: activityOf(u), badges: u.customBadges, rel: u.relationship, bot: !!u.bot, me: u.id === c.user?.id,
      colour: m?.roleColour ?? undefined,
      roles: m ? m.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined })).reverse() : [],
      joined: m?.joinedAt, created: (() => { try { return u.createdAt } catch { return undefined } })(),
      // 正在哪个语音频道里共享屏幕（看得到的频道里找）
      live: (() => {
        const ch = c.channels.find((x) => [...(x.voiceParticipants?.values() ?? [])].some((p) => p.userId === userId && p.isScreensharing()))
        return ch ? { id: ch.id, server: ch.serverId || undefined, name: ch.name ?? '', canJoin: ch.havePermission('Connect') } : null
      })(),
    }
  }, [userId, serverId])

  // 简介和背景图要单独拉
  const [profile, setProfile] = useState<{ content?: string; banner?: string } | null>(null)
  useEffect(() => {
    let dead = false
    c.users.get(userId)?.fetchProfile().then((p) => { if (!dead) setProfile({ content: p.content, banner: p.bannerURL }) }).catch(() => { if (!dead) setProfile({}) })
    return () => { dead = true }
  }, [c, userId])

  // 共同好友、共同服务器（自己和机器人不拉）
  const [mutual, setMutual] = useState<{ users: string[]; servers: string[] } | null>(null)
  useEffect(() => {
    let dead = false
    const u = c.users.get(userId)
    if (!u || u.id === c.user?.id || u.bot) return
    u.fetchMutual().then((r) => { if (!dead) setMutual({ users: r.users ?? [], servers: r.servers ?? [] }) }).catch(() => {})
    return () => { dead = true }
  }, [c, userId])
  const mutuals = useSnapshot(() => ({
    users: (mutual?.users ?? []).map((id) => c.users.get(id)).filter((x) => !!x).map((x) => ({ id: x.id, name: x.displayName, avatar: x.avatar ? x.avatarURL : undefined })),
    servers: (mutual?.servers ?? []).map((id) => c.servers.get(id)).filter((x) => !!x).map((x) => ({ id: x.id, name: x.name, icon: x.iconURL })),
  }), [mutual])
  const openServer = (sid: string) => {
    const s = c.servers.get(sid)
    const first = s?.orderedChannels.flatMap((k) => k.channels).find((ch) => ch && !ch.isVoice && ch.havePermission('ViewChannel'))
    if (first) { close?.(); nav.openChannel(sid, first.id) }
  }

  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (!d) return null
  const run = async (f: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await f() } catch (e) { setErr(errorText(e)) } finally { setBusy(false) } }
  const message = () => run(async () => { const dm = await c.users.get(userId)!.openDM(); close?.(); nav.openDm(dm.id) })
  const addFriend = () => run(() => c.users.get(userId)!.addFriend())
  const solid = d.colour && !d.colour.includes('gradient') ? d.colour : undefined

  return (
    <div className={cx('overflow-hidden', full ? 'w-full' : 'w-[320px] rounded-[24px]')}>
      <div className="relative h-[92px] bg-cover bg-center" style={profile?.banner ? { backgroundImage: `url("${profile.banner}")` } : { background: tintFor(d.id) }}>
        {!profile?.banner && <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" />}
        {!d.me && !d.bot && (
          <div className="absolute top-3 right-3 flex gap-1.5">
            {d.rel === 'None' && <BannerKey label="加好友" disabled={busy} onClick={addFriend}><UserPlus size={16} /></BannerKey>}
            {d.rel === 'Incoming' && <BannerKey label="接受好友请求" disabled={busy} onClick={addFriend}><Check size={16} className="text-mint" /></BannerKey>}
            {d.rel === 'Outgoing' && <BannerKey label="已发送好友请求" disabled><Clock size={16} /></BannerKey>}
          </div>
        )}
      </div>
      <div className="px-4 pb-4">
        <div className="relative -mt-10 mb-2 w-fit">
          <RingAvatar id={d.id} name={d.name} src={d.avatar} size={72} presence={d.presence} speaking={v.speaking.includes(d.id)} />
        </div>
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate text-[19px] leading-6 font-bold" style={solid ? { color: solid } : undefined}>{d.name}</span>
          <UserBadges ids={d.badges} size={18} />
          {d.bot && <span className="rounded-md bg-blue-soft px-1.5 font-mono text-[10px] font-bold text-blue">BOT</span>}
        </div>
        <div className="truncate font-mono text-[11.5px] leading-[18px] text-faint">{d.username}#{d.disc}{d.pronouns && <span className="font-sans"> · {d.pronouns}</span>}{d.rel === 'Friend' && ' · 好友'}</div>
        <div className="mt-1 flex h-[18px] items-center gap-1.5 text-[12.5px] leading-[18px] text-sub">
          <span className="grid size-3 shrink-0 place-items-center"><StatusIcon p={d.presence} size={10} /></span><span className="shrink-0">{presenceText[d.presence]}</span>
          {d.status && <span className="min-w-0 truncate text-faint">· {d.status}</span>}
        </div>

        {d.activity && <div className="mt-3"><ActivityCard a={d.activity} /></div>}
        {d.live && !d.me && (
          <button disabled={!d.live.canJoin} title={d.live.canJoin ? undefined : '没有加入这个语音频道的权限'} onClick={() => {
            const live = d.live!
            if (!live.canJoin) return
            requestWatch(d.id)
            close?.()
            if (live.server) nav.openChannel(live.server, live.id, 'stage'); else nav.openDm(live.id)
            if (v.channelId !== live.id || v.status === 'idle') void joinVoice(c, live.id)
          }} className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-[11px] bg-rose-soft text-[13px] font-semibold text-rose-deep hover:bg-rose-hover disabled:opacity-50">
            <Tv size={15} />观看直播{d.live.server && d.live.name && <span className="font-normal opacity-75">· {d.live.name}</span>}
          </button>
        )}

        {profile?.content && (
          <Section title="简介">
            <div className={cx('overflow-y-auto leading-relaxed text-sub [overflow-wrap:anywhere]', full ? 'text-[14px]' : 'max-h-40 text-[13px]')}><Markdown text={profile.content} /></div>
          </Section>
        )}
        {d.roles.length > 0 && (
          <Section title="身份组">
            <div className="flex flex-wrap gap-1.5">
              {d.roles.map((r) => (
                <span key={r.id} className="flex items-center gap-1.5 rounded-lg bg-paper px-2 py-1 text-[12px] font-semibold text-sub ring-1 ring-edge">
                  <span className="size-2 rounded-full" style={{ background: r.colour ?? '#8a847e' }} />{r.name}
                </span>
              ))}
            </div>
          </Section>
        )}
        {mutuals.servers.length > 0 && (
          <Section title={`共同服务器 · ${mutuals.servers.length}`}>
            <div className="flex flex-wrap gap-1.5">
              {mutuals.servers.slice(0, 10).map((s) => (
                <button key={s.id} onClick={() => openServer(s.id)} title={s.name} aria-label={`去 ${s.name}`}
                  className="grid size-8 place-items-center overflow-hidden rounded-[10px] bg-card text-[12px] font-bold text-sub ring-1 ring-black/[0.06] hover:ring-rose">
                  {s.icon ? <img src={s.icon} alt="" className="size-full object-cover" /> : [...s.name][0]}
                </button>
              ))}
            </div>
          </Section>
        )}
        {mutuals.users.length > 0 && (
          <Section title={`共同好友 · ${mutuals.users.length}`}>
            <div className="flex flex-wrap items-center gap-1">
              {mutuals.users.slice(0, 10).map((u) => <span key={u.id} title={u.name}><Avatar id={u.id} name={u.name} src={u.avatar} size={26} /></span>)}
              {mutuals.users.length > 10 && <span className="ml-1 font-mono text-[11px] text-faint">+{mutuals.users.length - 10}</span>}
            </div>
          </Section>
        )}
        <Section title={d.joined ? '加入服务器' : '注册时间'}>
          <div className="flex h-[18px] items-center gap-2 font-mono text-[12px] leading-[18px] text-sub"><CalendarDays size={14} className="shrink-0 text-faint" />{day(d.joined ?? d.created)}</div>
        </Section>

        {err && <div className="mt-3 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
        {!d.me && (
          <button onClick={message} disabled={busy}
            className={cx('well mt-4 flex w-full items-center gap-2 rounded-[12px] px-3 text-left text-faint transition-colors hover:text-ink disabled:opacity-60', full ? 'h-12 text-[15px]' : 'h-10 text-[13px]')}>
            <MessageCircle size={16} className="shrink-0" /><span className="min-w-0 flex-1 truncate">给 @{d.name} 发消息</span>
          </button>
        )}
      </div>
    </div>
  )
}

function BannerKey({ label, children, ...rest }: { label: string; children: ReactNode; disabled?: boolean; onClick?: () => void }) {
  return (
    <button {...rest} aria-label={label} title={label}
      className="grid size-8 place-items-center rounded-[10px] bg-paper/70 text-sub backdrop-blur transition-colors hover:bg-paper hover:text-ink disabled:cursor-default disabled:hover:bg-paper/70">
      {children}
    </button>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3.5">
      <div className="mb-1.5 font-mono text-[10.5px] leading-4 tracking-wider text-faint">{title}</div>
      {children}
    </div>
  )
}

/** 包住头像或名字，点了弹出资料卡 */
export function ProfilePopover({ userId, serverId, side = 'right', children, className }: {
  userId: string; serverId?: string; side?: 'left' | 'right' | 'top' | 'bottom'; children: ReactNode; className?: string
}) {
  const [open, setOpen] = useState(false)
  const phone = usePhone()
  // 手机：资料卡从底部升起
  if (phone) return (
    <>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(true) }} className={cx('cursor-pointer outline-none', className ?? 'shrink-0 rounded-full')}>{children}</button>
      <Sheet open={open} onClose={() => setOpen(false)} label="资料卡">
        <ProfileCard full userId={userId} serverId={serverId} close={() => setOpen(false)} />
      </Sheet>
    </>
  )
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
