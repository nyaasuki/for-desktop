import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { ArrowUp, Ban, CalendarDays, Check, Clock, Smile, Tv, UserPlus } from 'lucide-react'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { useNav } from '../lib/nav'
import { Markdown, MentionMessage } from '../lib/markdown'
import { UserBadges } from '../lib/badges'
import { activityOf } from '../lib/games'
import { ActivityCard } from '../lib/games/ui'
import { joinVoice, useVoice } from '../lib/voice/voice'
import { requestWatch } from '../lib/voice/watch'
import { Avatar, Key, RingAvatar, StatusIcon, cx, presenceText, tintFor, type Presence } from '../ui'
import { UserPermission } from '../stoat/permissions/definitions'
import { ChatContext } from './chat/context'
import { EmojiPicker, type Picked } from './chat/EmojiPicker'
import { quickDm, quickDmNonce, sendNow } from './chat/outbox'
import { customEmojiIds } from '../lib/emoji'
import { usePhone } from '../lib/layout'
import { uiZoom } from '../lib/settings'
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
      canDm: !!(u.permission & UserPermission.SendMessage),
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

  // 共同好友、共同服务器（自己不拉）。顺带让客户端知道有没有共同服务器，私信框据此判断能不能发
  const [mutual, setMutual] = useState<{ users: string[]; servers: string[] } | null>(null)
  const [mutualDone, setMutualDone] = useState(false)
  useEffect(() => {
    let dead = false
    setMutualDone(false)
    const u = c.users.get(userId)
    if (!u || u.id === c.user?.id) return
    u.fetchMutual().then((r) => { if (!dead) setMutual({ users: r.users ?? [], servers: r.servers ?? [] }) }).catch(() => {}).finally(() => { if (!dead) setMutualDone(true) })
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
  const here = useContext(ChatContext)
  if (!d) return null
  const run = async (f: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await f() } catch (e) { setErr(errorText(e)) } finally { setBusy(false) } }
  // 已经在和这个人的私信里：下面就是输入框，卡片上不再放一个
  const inThisDm = (() => { const ch = here ? c.channels.get(here.channelId) : undefined; return ch?.type === 'DirectMessage' && ch.recipient?.id === userId })()
  const addFriend = () => run(() => c.users.get(userId)!.addFriend())
  const solid = d.colour && !d.colour.includes('gradient') ? d.colour : undefined

  return (
    <div className={cx('flex flex-col overflow-hidden', full ? 'max-h-[calc(var(--app-h,100dvh)*0.88-32px-env(safe-area-inset-bottom))] w-full' : 'max-h-[min(640px,calc(var(--available-height,100vh)/var(--ui-zoom,1)))] w-[320px] rounded-[24px]')}>
     <div className="min-h-0 flex-1 overflow-y-auto">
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
          }} className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-[11px] bg-rose-soft px-3 text-[13px] font-semibold text-rose-deep hover:bg-rose-hover disabled:opacity-50">
            <Tv size={15} className="shrink-0" /><span className="shrink-0">观看直播</span>{d.live.server && d.live.name && <span className="min-w-0 truncate font-normal opacity-75">· {d.live.name}</span>}
          </button>
        )}

        {profile?.content && (
          <Section title="简介">
            <div className={cx('overflow-y-auto leading-relaxed text-sub [overflow-wrap:anywhere]', full ? 'text-[14px]' : 'max-h-40 text-[13px]')}><MentionMessage.Provider value={'profile:' + userId}><Markdown text={profile.content} /></MentionMessage.Provider></div>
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
        {day(d.joined ?? d.created) && (
          <Section title={d.joined ? '加入服务器' : '注册时间'}>
            <div className="flex h-[18px] items-center gap-2 font-mono text-[12px] leading-[18px] text-sub"><CalendarDays size={14} className="shrink-0 text-faint" />{day(d.joined ?? d.created)}</div>
          </Section>
        )}

        {err && <div className="mt-3 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
      </div>
     </div>
      {/* 还没问到有没有共同服务器时先当能发（不先闪一下「加好友后才能私信」），服务器最后把关 */}
      {!d.me && !inThisDm && <QuickDm userId={userId} name={d.name} rel={d.rel} canDm={d.canDm || !mutualDone} serverId={serverId} close={close} full={full} />}
    </div>
  )
}

/*
  资料卡底部的私信框：打字回车直接发给对方，不用先跳到私信页。
  能发（好友、机器人）：输入框 + 表情；发出去以后留在原地，下面给一行「已发送 · 打开私信」。
  不能发：同一个位置说明原因，能解决的给个按钮（加好友、解除屏蔽）。
*/

function QuickDm({ userId, name, rel, canDm, serverId, close, full }: { userId: string; name: string; rel: string; canDm: boolean; serverId?: string; close?: () => void; full?: boolean }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const [text, setText] = useState(() => quickDm.text.get(userId) ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const maxLen = (() => { try { return c.limits?.message_length ?? 2000 } catch { return 2000 } })()
  useEffect(() => { if (text) quickDm.text.set(userId, text); else quickDm.text.delete(userId) }, [userId, text])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = Math.min(el.scrollHeight, 80) + 'px'
  }, [text])
  const pendingCaret = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current, pos = pendingCaret.current
    if (!el || pos === null) return
    pendingCaret.current = null
    el.focus(); el.setSelectionRange(pos, pos)
  }, [text])

  const act = async (f: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await f() } catch (e) { setErr(errorText(e)) } finally { setBusy(false) } }
  const ready = !!text.trim() && text.length <= maxLen && !busy
  // 表情面板里点过的自定义表情（名字 → id），发送时优先按它换，重名也不会换错
  const picked = useRef(new Map<string, string>())
  const send = async () => {
    if (!ready) return
    const content = customEmojiIds(c, text.trim(), serverId, picked.current)
    setErr(''); setBusy(true)
    try {
      const dm = await c.users.get(userId)!.openDM()
      const r = await sendNow(c, dm.id, { content }, quickDmNonce(userId))
      if (r.ok) {
        // 直接改模块里的记录：卡片可能已经关了（组件卸载后 setText 不生效），重开不能还留着这段字
        quickDm.nonce.delete(userId); quickDm.text.delete(userId)
        picked.current.clear()
        setText(''); setSentTo(dm.id)
      } else {
        quickDm.nonce.set(userId, r.nonce)
        setErr('没发出去：' + r.error)
      }
    } catch (e) {
      setErr('没发出去：' + errorText(e))
    } finally {
      setBusy(false)
      requestAnimationFrame(() => ref.current?.focus())
    }
  }
  const onEmoji = (p: Picked, keepOpen: boolean) => {
    const el = ref.current
    const a = el?.selectionStart ?? text.length, b = el?.selectionEnd ?? text.length
    const ins = p.kind === 'unicode' ? p.char : `:${p.name}:`
    if (p.kind !== 'unicode') picked.current.set(p.name, p.id)
    setText(text.slice(0, a) + ins + text.slice(b))
    pendingCaret.current = a + ins.length
    if (!keepOpen) setEmojiOpen(false)
  }

  const bar = 'well flex h-10 items-center gap-2 rounded-[12px] pr-1.5 pl-3 text-[13px] text-faint'
  const pill = 'h-7 shrink-0 rounded-[9px] bg-rose-soft px-2.5 text-[12.5px] font-semibold text-rose-deep hover:bg-rose-hover disabled:opacity-60'
  let body: ReactNode
  if (rel === 'Blocked') {
    body = <div className={bar}><Ban size={14} className="shrink-0" /><span className="min-w-0 flex-1 truncate">你屏蔽了对方</span><button disabled={busy} onClick={() => act(() => c.users.get(userId)!.unblockUser())} className={pill}>解除屏蔽</button></div>
  } else if (rel === 'BlockedOther') {
    body = <div className={bar}><Ban size={14} className="shrink-0" /><span className="min-w-0 flex-1 truncate">对方不接受你的私信</span></div>
  } else if (!canDm) {
    body = (
      <div className={bar}>
        <span className="min-w-0 flex-1 truncate">加好友后才能私信</span>
        {rel === 'Outgoing' ? <span className="flex h-7 shrink-0 items-center gap-1 px-1.5 text-[12.5px]"><Clock size={14} />已申请</span>
          : <button disabled={busy} onClick={() => act(() => c.users.get(userId)!.addFriend())} className={cx(pill, 'flex items-center gap-1')}>{rel === 'Incoming' ? <><Check size={14} />接受好友请求</> : <><UserPlus size={14} />加好友</>}</button>}
      </div>
    )
  } else {
    body = (
      <div ref={barRef} className={cx('well flex items-end gap-0.5 rounded-[12px] py-1.5 pr-1.5 pl-3 transition-shadow focus-within:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_4px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]', busy && 'opacity-70')}>
        <label className="relative flex min-w-0 flex-1"><span className="sr-only">私信 @{name}</span>
          {/* 提示文字自己画：名字很长时截断成一行（textarea 自带的 placeholder 会折行把框撑高） */}
          {!text && <span aria-hidden className={cx('pointer-events-none absolute inset-x-0 top-1 truncate leading-5 text-faint', full ? 'top-1.5 text-[15px]' : 'text-[13px]')}>私信 @{name}</span>}
          <textarea ref={ref} rows={1} value={text} readOnly={busy}
            onChange={(e) => { setText(e.target.value); if (err) quickDm.nonce.delete(userId); setErr(''); setSentTo(null) }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() }
            }}
            enterKeyHint="send"
            // 手机上字号 16：iOS 点进小于 16 的输入框会整页放大
            className={cx('max-h-20 flex-1 resize-none bg-transparent text-ink outline-none [scrollbar-width:none]!', full ? 'min-h-8 py-1.5 text-[16px] leading-5' : 'min-h-7 py-1 text-[13px] leading-5')} />
        </label>
        {text.length > maxLen * 0.9 && <span className={cx('self-center px-1 font-mono text-[11px]', text.length > maxLen ? 'text-rose-deep' : 'text-faint')}>{maxLen - text.length}</span>}
        {full ? (
          <>
            <Key label="表情" size={36} on={emojiOpen} tip={false} onClick={() => setEmojiOpen(true)} className="shrink-0 rounded-[10px]"><Smile size={20} /></Key>
            <Sheet open={emojiOpen} onClose={() => setEmojiOpen(false)} label="选择表情">
              <div className="px-3"><EmojiPicker full autoFocus={false} serverId={serverId} onPick={onEmoji} /></div>
            </Sheet>
          </>
        ) : (
        <Popover.Root open={emojiOpen} onOpenChange={setEmojiOpen}>
          <Popover.Trigger render={<Key label="表情" size={28} on={emojiOpen} tip={false} className="shrink-0 rounded-[9px]"><Smile size={16} /></Key>} />
          <Popover.Portal>
            {/* 贴在整条输入框上方（多行时不盖住字），不翻到下面去；放不下就把表情格子压矮，搜索框和分类始终看得到 */}
            <Popover.Positioner anchor={barRef} side="top" align="end" sideOffset={8} collisionPadding={12} collisionAvoidance={{ side: 'none' }} className="z-[60]">
              <Popover.Popup finalFocus={ref} className="raised flex max-h-[calc(var(--available-height)/var(--ui-zoom,1))] origin-[var(--transform-origin)] flex-col rounded-[22px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
                <EmojiPicker serverId={serverId} onPick={onEmoji} />
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
        )}
        {!!text.trim() && (full
          ? <Key label="发送" tone="rose" size={36} tip={false} disabled={!ready} onClick={() => void send()} onMouseDown={(e) => e.preventDefault()} className="shrink-0 rounded-[10px] disabled:opacity-50"><ArrowUp size={20} strokeWidth={2.4} /></Key>
          : <Key label="发送（回车）" tone="rose" size={28} tip={false} disabled={!ready} onClick={() => void send()} className="shrink-0 rounded-[9px] disabled:opacity-50"><ArrowUp size={16} strokeWidth={2.4} /></Key>)}
      </div>
    )
  }
  return (
    <div className="shrink-0 px-4 pt-3 pb-4 shadow-[0_-1px_0_var(--color-edge)]">
      {body}
      {err ? <div className="mt-2 px-1 text-[12px] leading-4 font-semibold text-rose-deep">{err}</div>
        : sentTo && (
          <div className="mt-2 flex items-center gap-1.5 px-1 text-[12px] leading-4 text-faint">
            <Check size={14} className="shrink-0 text-mint" />已发送
            <button onClick={() => { close?.(); nav.openDm(sentTo) }} className="ml-auto shrink-0 rounded font-semibold text-rose-deep hover:underline">打开私信</button>
          </div>
        )}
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
        <Popover.Positioner side={side} align="start" sideOffset={12 * uiZoom()} collisionPadding={12 * uiZoom()} className="z-50">
          <Popover.Popup className="raised origin-[var(--transform-origin)] rounded-[24px] outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <ProfileCard userId={userId} serverId={serverId} close={() => setOpen(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
