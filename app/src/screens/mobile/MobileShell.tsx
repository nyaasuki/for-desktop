import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { AtSign, Award, Bell, Bot, Check, CheckCheck, ChevronLeft, ChevronRight, Download, Globe, Hash, Info, Laptop, LogOut, MessageCircle, MessagesSquare, Mic, Palette, Pencil, ShieldCheck, User } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { UserBadges } from '../../lib/badges'
import { openMessageLink } from '../../lib/invite'
import { useSettings } from '../../lib/settings'
import { Avatar, CapText, StatusIcon, cx, tintFor, type Presence } from '../../ui'
import { DURATIONS, presenceUntil, setPresence as savePresence, untilText } from '../../lib/presence'
import { PhonePage, PageHead } from '../../components/PhonePage'
import { Sheet } from '../../components/Sheet'
import { Mention, useMentionRows } from '../Inbox'
import { unreadCount } from '../../lib/unreadCount'
import { useNav } from '../../lib/nav'
import { PRESENCES, StatusBubble, myPresence } from '../MeCard'
import type { MobileTab } from '../../lib/route'
import { useInstallAction } from './Install'

/*
  手机布局的几块：底部标签栏、「提醒」标签、「我」标签、整页设置。
  列表页、聊天页怎么切换在 Shell 里（地址栏跟着变，见 lib/route.ts 的 mobilePath）。
*/

const SettingsBody = lazy(() => import('../Settings').then((m) => ({ default: m.SettingsBody })))

/* ---------- 底部标签栏 ---------- */

export function TabBar({ tab, setTab }: { tab: MobileTab; setTab: (t: MobileTab) => void }) {
  const { client } = useClient()
  const c = client!
  const mentions = useMentionRows().reduce((n, r) => n + r.ids.length, 0)
  const me = useSnapshot(() => { const u = c.user; return u ? { id: u.id, name: u.displayName, avatar: u.avatar ? u.avatarURL : undefined } : null })
  const item = (id: MobileTab, label: string, icon: ReactNode, badge?: number) => {
    const on = tab === id
    return (
      <button key={id} onClick={() => setTab(id)} aria-current={on ? 'page' : undefined} aria-label={badge ? `${label}（${badge} 条）` : label}
        className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-[3px] outline-none">
        <span className={cx('relative grid h-8 w-14 place-items-center rounded-full transition-colors', on ? 'bg-rose-soft text-rose-deep' : 'text-faint')}>
          {icon}
          {!!badge && <span className="absolute -top-1.5 left-[34px] flex h-5 min-w-5 items-center justify-center rounded-full bg-rose px-1.5 font-mono text-[11.5px] leading-none font-bold text-white ring-2 ring-[var(--color-surface)]"><CapText>{badge > 99 ? '99+' : badge}</CapText></span>}
        </span>
        <span className={cx('text-[11px] leading-none', on ? 'font-bold text-rose-deep' : 'text-faint')}>{label}</span>
      </button>
    )
  }
  return (
    <nav className="shrink-0 bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--color-edge)]">
      <div className="flex h-14 items-stretch px-2">
        {item('chats', '聊天', <MessagesSquare size={22} />)}
        {item('inbox', '提醒', <AtSign size={22} />, mentions)}
        {item('me', '我', me
          ? <span className={cx('grid size-6 place-items-center rounded-full', tab === 'me' && 'ring-2 ring-rose')}><Avatar id={me.id} name={me.name} src={me.avatar} size={20} /></span>
          : <User size={22} />)}
      </div>
    </nav>
  )
}

/* ---------- 提醒：没看的 @ 我 ---------- */

export function MobileInbox() {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const rows = useMentionRows()
  const total = rows.reduce((n, r) => n + r.ids.length, 0)
  const [seg, setSeg] = useState<'mention' | 'unread'>('mention')
  const unread = useUnreadRows()
  const readAll = () => (seg === 'mention' ? rows.map((r) => r.cid) : unread.map((r) => r.id)).forEach((id) => c.channels.get(id)?.ack())
  const any = seg === 'mention' ? total > 0 : unread.length > 0
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-shell">
      <PageHead title="提醒"
        right={any && <button onClick={readAll} className="flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] px-3 text-[13.5px] font-semibold text-sub active:bg-black/[0.05]"><CheckCheck size={18} />全部已读</button>} />
      <div role="tablist" aria-label="提醒" className="well mx-3 mb-2.5 flex shrink-0 gap-0.5 rounded-[14px] p-[3px]">
        {([['mention', '提到我的', total], ['unread', '未读频道', unread.length]] as const).map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={seg === k} onClick={() => setSeg(k)}
            className={cx('flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[11px] text-[14px] font-semibold transition-colors', seg === k ? 'bg-paper text-rose-deep shadow-[0_1px_3px_rgb(60_50_40/.2)]' : 'text-faint')}>
            <span className="truncate">{label}</span>
            {n > 0 && <span className={cx('flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[11px] leading-none', seg === k ? 'bg-rose text-white' : 'bg-black/[0.06] text-sub')}>{n > 99 ? '99+' : n}</span>}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {seg === 'unread' ? (
          !unread.length ? <div className="lcd mt-2 rounded-[18px] px-4 py-10 text-center text-[14px] text-faint">没有未读的频道</div> : (
            <section className="raised rounded-[18px] p-1.5">
              {unread.map((r) => (
                <button key={r.id} onClick={() => (r.sid ? nav.openChannel(r.sid, r.id, 'chat') : nav.openDm(r.id))} className="flex h-14 w-full items-center gap-3 rounded-[14px] px-2.5 text-left active:bg-black/[0.04]">
                  <span className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-rose-soft text-rose">{r.sid ? <Hash size={18} /> : <MessageCircle size={18} />}</span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-[15px] font-semibold">{r.name}</span>
                    <span className="block truncate text-[12.5px] text-faint">{r.where}</span>
                  </span>
                  {r.count > 0 && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-rose px-1.5 font-mono text-[11px] leading-none font-bold text-white"><CapText>{r.count > 99 ? '99+' : r.count}</CapText></span>}
                </button>
              ))}
            </section>
          )
        ) : !rows.length ? (
          <div className="lcd mt-2 rounded-[18px] px-4 py-10 text-center text-[14px] text-faint">没有没看的 @ 你的消息</div>
        ) : rows.map((r) => (
          <section key={r.cid} className="raised mb-2.5 rounded-[18px] p-1.5">
            <div className="flex items-center gap-1.5 px-2.5 pt-1 text-[12.5px] text-faint">
              {r.dm ? <MessageCircle size={14} className="shrink-0" /> : <Hash size={14} className="shrink-0" />}
              <span className="min-w-0 truncate font-semibold text-sub">{r.dm ? r.where : r.where.slice(1)}</span>
              {r.server && <span className="min-w-0 truncate">· {r.server}</span>}
              <span className="flex-1" />
              <button onClick={() => c.channels.get(r.cid)?.ack()} aria-label={`${r.where} 标为已读`} className="h-10 shrink-0 rounded-[10px] px-2 font-semibold active:bg-black/[0.05]">标为已读</button>
            </div>
            {r.ids.slice(0, 20).map((id) => <Mention key={id} big cid={r.cid} id={id} onOpen={() => openMessageLink({ sid: r.sid, cid: r.cid, mid: id })} />)}
            {r.ids.length > 20 && <div className="px-3 py-1.5 text-[12.5px] text-faint">还有 {r.ids.length - 20} 条，进频道看</div>}
          </section>
        ))}
      </div>
    </div>
  )
}

/** 有未读的频道和私信（静音的不算），按服务器名字排，私信、群聊在一起 */
function useUnreadRows() {
  const { client } = useClient()
  const c = client!
  return useSnapshot(() => {
    const out: { id: string; sid?: string; name: string; where: string; count: number }[] = []
    for (const ch of c.channels.values()) {
      if (!ch.unread || ch.muted || ch.isPost) continue
      if (ch.type === 'DirectMessage' ? !ch.active : ch.type !== 'Group' && !ch.havePermission('ViewChannel')) continue
      if (ch.type === 'SavedMessages') continue
      const dm = ch.type === 'DirectMessage' || ch.type === 'Group'
      out.push({ id: ch.id, sid: dm ? undefined : ch.serverId, name: ch.type === 'DirectMessage' ? (ch.recipient?.displayName ?? '私信') : ch.name ?? '', where: dm ? (ch.type === 'Group' ? '群聊' : '私信') : ch.server?.name ?? '', count: ch.isForum ? 0 : unreadCount(ch) })
    }
    return out.sort((a, b) => a.where.localeCompare(b.where, 'zh-CN'))
  })
}

/* ---------- 我 ---------- */

// 手机上能打开的设置页（快捷键在触屏上用不到，不列）
const ITEMS: { id: string; label: string; icon: ReactNode }[][] = [
  [
    { id: 'account', label: '我的账号', icon: <User size={20} /> },
    { id: 'badges', label: '徽章', icon: <Award size={20} /> },
    { id: 'security', label: '账号安全', icon: <ShieldCheck size={20} /> },
    { id: 'sessions', label: '登录设备', icon: <Laptop size={20} /> },
    { id: 'bots', label: '我的机器人', icon: <Bot size={20} /> },
  ],
  [
    { id: 'voice', label: '语音和视频', icon: <Mic size={20} /> },
    { id: 'notify', label: '通知', icon: <Bell size={20} /> },
    { id: 'look', label: '外观', icon: <Palette size={20} /> },
    { id: 'lang', label: '语言', icon: <Globe size={20} /> },
  ],
  [{ id: 'about', label: '关于', icon: <Info size={20} /> }],
]
const LABEL: Record<string, string> = Object.fromEntries(ITEMS.flat().map((i) => [i.id, i.label]))
LABEL.keys = '快捷键'

function Group({ children }: { children: ReactNode }) {
  return <div className="raised mb-3 overflow-hidden rounded-[20px] [&>*+*]:shadow-[inset_0_1px_0_var(--color-line)]">{children}</div>
}
function Item({ icon, label, right, danger, onClick }: { icon: ReactNode; label: string; right?: ReactNode; danger?: boolean; onClick?: () => void }) {
  return (
    <button onClick={onClick} className={cx('flex h-[52px] w-full items-center gap-3.5 px-4 text-left text-[15px] outline-none active:bg-black/[0.04]', danger ? 'text-rose-deep' : 'text-ink')}>
      <span className={cx('grid size-6 shrink-0 place-items-center', danger ? 'text-rose-deep' : 'text-sub')}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {right ?? (!danger && <ChevronRight size={18} className="shrink-0 text-faint" />)}
    </button>
  )
}

export function MobileMe({ openPage }: { openPage: (page: string) => void }) {
  const { client, logout } = useClient()
  const c = client!
  const { theme } = useSettings()
  const me = useSnapshot(() => {
    const u = c.user
    return u ? {
      id: u.id, name: u.displayName, username: u.username, disc: u.discriminator,
      avatar: u.avatar ? u.avatarURL : undefined, presence: (u.presence ?? 'Online') as Presence, status: u.status?.text ?? '', badges: u.customBadges,
    } : null
  })
  const [banner, setBanner] = useState<string>()
  useEffect(() => {
    let dead = false
    c.user?.fetchProfile().then((p) => { if (!dead) setBanner(p.bannerURL) }).catch(() => {})
    return () => { dead = true }
  }, [c])
  const [presenceOpen, setPresenceOpen] = useState(false)
  const [durFor, setDurFor] = useState<Presence | null>(null)
  const until = useSnapshot(() => (me ? presenceUntil(me.presence) : undefined), [me?.presence])
  const [err, setErr] = useState('')
  // 被服务器限流、正在等着自动再发：还要等几秒（0 = 没在等）
  const [wait, setWait] = useState(0)
  const inst = useInstallAction()
  const run = async (f: () => Promise<unknown>) => { setErr(''); try { await f(); return true } catch (e) { setErr(errorText(e)); return false } }
  if (!me) return null
  const pick = async (p: Presence, ms?: number) => { if (await run(() => savePresence(c, p, ms, (w) => setWait(Math.ceil(w / 1000))))) { setPresenceOpen(false); setDurFor(null) } }
  const setStatus = (text: string) => run(() => c.user!.edit((text ? { status: { text, presence: me.presence } } : { remove: ['StatusText'] }) as never))
  const look = theme === 'dark' ? '深色' : theme === 'light' ? '浅色' : '跟随系统'

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-shell px-3 pt-[calc(env(safe-area-inset-top)+12px)] pb-1">
      <div className="raised relative mb-3 overflow-hidden rounded-[24px]">
        <div className="relative h-[72px] bg-cover bg-center" style={banner ? { backgroundImage: `url("${banner}")` } : { background: tintFor(me.id) }}>
          {!banner && <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" />}
        </div>
        <div className="px-4 pb-3.5">
          <div className="flex items-start gap-2">
            <button onClick={() => openPage('account')} aria-label="编辑个人资料" className="relative -mt-9 shrink-0 rounded-full bg-surface p-1 outline-none">
              <Avatar id={me.id} name={me.name} src={me.avatar} size={64} presence={me.presence} />
            </button>
            <StatusBubble text={me.status} save={setStatus} />
          </div>
          <div className="mt-2 flex items-center gap-2"><span className="min-w-0 truncate text-[19px] leading-7 font-bold">{me.name}</span><UserBadges ids={me.badges} size={18} /></div>
          <div className="truncate font-mono text-[12px] text-faint">{me.username}#{me.disc}</div>
        </div>
      </div>
      {err && <div className="mb-3 px-2 text-[13px] font-semibold text-rose-deep">{err}</div>}
      <Group>
        <Item icon={<StatusIcon p={me.presence} size={14} />} label="在线状态" onClick={() => { setErr(''); setPresenceOpen(true) }}
          right={<span className="flex shrink-0 items-center gap-1 text-[14px] text-sub">{until ? `到 ${untilText(until)}` : myPresence(me.presence)}<ChevronRight size={18} className="text-faint" /></span>} />
        <Item icon={<Pencil size={20} />} label="编辑个人资料" onClick={() => openPage('account')} />
      </Group>
      {ITEMS.map((g, i) => (
        <Group key={i}>
          {/* 最后一组（关于）前面放「装到主屏幕」：已经装好、或者浏览器不支持就不出现 */}
          {i === ITEMS.length - 1 && inst.can && <Item icon={<Download size={20} />} label="装到主屏幕" onClick={inst.run} />}
          {g.map((it) => (
            <Item key={it.id} icon={it.icon} label={it.label} onClick={() => openPage(it.id)}
              right={it.id === 'look' ? <span className="flex shrink-0 items-center gap-1 text-[14px] text-sub">{look}<ChevronRight size={18} className="text-faint" /></span> : undefined} />
          ))}
        </Group>
      ))}
      <Group><Item icon={<LogOut size={20} />} label="退出登录" danger onClick={logout} /></Group>
      {inst.sheet}

      <Sheet open={presenceOpen} onClose={() => { setPresenceOpen(false); setDurFor(null) }} label="在线状态">
        {durFor ? (
          <>
            <div className="flex items-center gap-1 px-2 pb-2">
              <button onClick={() => setDurFor(null)} aria-label="返回" className="grid size-10 shrink-0 place-items-center rounded-full text-sub outline-none active:bg-black/[0.06]"><ChevronLeft size={22} /></button>
              <span className="grid size-6 shrink-0 place-items-center"><StatusIcon p={durFor} size={14} /></span>
              <span className="min-w-0 truncate text-[17px] font-bold">{myPresence(durFor)}多久？</span>
            </div>
            {[...DURATIONS, { label: '一直保持，直到我改', ms: 0 }].map((d) => (
              <button key={d.label} onClick={() => void pick(durFor, d.ms || undefined)}
                className="mx-3 flex min-h-[48px] w-[calc(100%-24px)] items-center rounded-[14px] px-3 text-left text-[15px] outline-none active:bg-black/[0.05]">
                <span className="min-w-0 flex-1 truncate">{d.label}</span>
                {d.ms > 0 && <span className="shrink-0 font-mono text-[12px] text-faint">到 {untilText(Date.now() + d.ms)}</span>}
              </button>
            ))}
          </>
        ) : (
          <>
            <div className="px-5 pb-2 text-[17px] font-bold">在线状态</div>
            {PRESENCES.map(({ p, desc }) => (
              <button key={p} onClick={() => (p === 'Online' ? void pick(p) : setDurFor(p))}
                className={cx('mx-3 flex min-h-[52px] w-[calc(100%-24px)] items-center gap-3.5 rounded-[14px] px-3 py-1.5 text-left text-[15px] outline-none', me.presence === p && 'bg-rose-soft/60')}>
                <span className="grid size-6 shrink-0 place-items-center"><StatusIcon p={p} size={14} /></span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block font-semibold">{myPresence(p)}</span>
                  {me.presence === p && until ? <span className="block truncate text-[12px] text-rose-deep">{untilText(until)} 变回在线</span>
                    : desc && <span className="block truncate text-[12px] text-faint">{desc}</span>}
                </span>
                {me.presence === p && <Check size={20} className="shrink-0 text-rose-deep" />}
                {p !== 'Online' && <ChevronRight size={18} className="shrink-0 text-faint" />}
              </button>
            ))}
          </>
        )}
        {/* 面板盖住了下面的报错，在面板里也说一声 */}
        {err ? <div className="mx-6 mt-2 mb-2 text-[13px] font-semibold text-rose-deep">{err}</div>
          : wait > 0 && <div className="mx-6 mt-2 mb-2 truncate text-[13px] text-faint">改得有点快，{wait} 秒后自动提交</div>}
      </Sheet>
    </div>
  )
}

/** 手机上的一页设置：从右边滑进来，返回键退回「我」 */
export function MobileSettings({ page, onClose }: { page?: string; onClose: () => void }) {
  // 关的时候内容留着，滑出去的动画里不变空
  const [shown, setShown] = useState(page)
  useEffect(() => { if (page) setShown(page) }, [page])
  return (
    <PhonePage open={!!page} onClose={onClose} title={shown ? LABEL[shown] ?? '设置' : '设置'} className="bg-shell">
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]">
        {shown && <Suspense fallback={null}><SettingsBody page={shown} /></Suspense>}
      </div>
    </PhonePage>
  )
}
