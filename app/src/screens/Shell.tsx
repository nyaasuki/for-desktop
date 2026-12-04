import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Popover } from '@base-ui/react/popover'
import { ChevronDown, Hash, LogOut, MessageCircle, Search, Volume2, WifiOff } from 'lucide-react'
import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { TitleBar } from '../components/TitleBar'
import { Avatar, Label, Roll, Tip, cx, presenceText, soft, spring, type Presence } from '../ui'

/*
  阶段 0 的主界面：服务器栏、频道列表、用户卡都读真实数据（stoat.js 实时同步）。
  中间的消息区先放占位，阶段 1 接上消息收发。
*/

const HOME = '@home'

export function Shell() {
  const { client, reconnecting, instance } = useClient()
  const c = client!
  const [server, setServer] = useState<string>(() => localStorage.getItem('stoat:last-server') ?? HOME)
  const [channel, setChannel] = useState<Record<string, string>>(() => JSON.parse(localStorage.getItem('stoat:last-channel') ?? '{}'))

  const servers = useSnapshot(() => c.servers.toList().map((s) => ({ id: s.id, name: s.name, icon: s.iconURL, unread: s.unread, mentions: s.mentions.length })))
  const dmMentions = useSnapshot(() => c.channels.filter((ch) => (ch.type === 'DirectMessage' || ch.type === 'Group') && ch.unread).length)

  // 选中的服务器被删了 / 被踢了就回主页
  useEffect(() => { if (server !== HOME && servers.length && !servers.some((s) => s.id === server)) setServer(HOME) }, [servers, server])
  useEffect(() => { localStorage.setItem('stoat:last-server', server) }, [server])
  useEffect(() => { localStorage.setItem('stoat:last-channel', JSON.stringify(channel)) }, [channel])

  return (
    <div className="flex h-full flex-col bg-body" onContextMenu={(e) => e.preventDefault()}>
      <TitleBar>
        <div className="flex items-center gap-3">
          <div className="well flex h-8 w-[min(420px,40vw)] items-center gap-2 rounded-[11px] px-3 text-[12.5px] text-faint">
            <Search size={14} />搜索频道、消息、成员<span className="ml-auto rounded-md bg-black/[0.05] px-1.5 font-mono text-[10.5px]">Ctrl K</span>
          </div>
          <AnimatePresence>
            {reconnecting && (
              <motion.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}
                className="flex items-center gap-1.5 rounded-[10px] bg-[#f6ead2] px-2.5 py-1 text-[12px] font-semibold text-[#8a5a12]">
                <WifiOff size={13} />连接断开，正在重连…
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </TitleBar>
      <div className="flex min-h-0 flex-1">
        <ServerRail servers={servers} active={server} setActive={setServer} homeBadge={dmMentions} />
        <div className="flex min-w-0 flex-1 rounded-tl-[26px] bg-shell pr-3">
          <aside className="flex w-[252px] shrink-0 flex-col gap-3 px-3 pt-2 pb-3">
            {server === HOME ? <DmList active={channel[HOME]} setActive={(id) => setChannel((m) => ({ ...m, [HOME]: id }))} />
              : <ChannelList serverId={server} active={channel[server]} setActive={(id) => setChannel((m) => ({ ...m, [server]: id }))} />}
            <UserCard />
          </aside>
          <Placeholder channelId={channel[server]} instance={instance} />
        </div>
      </div>
    </div>
  )
}

/* ---------- 服务器栏 ---------- */

function ServerRail({ servers, active, setActive, homeBadge }: {
  servers: { id: string; name: string; icon?: string; unread: boolean; mentions: number }[]; active: string; setActive: (id: string) => void; homeBadge: number
}) {
  const list = [{ id: HOME, name: '私信', icon: undefined, unread: false, mentions: homeBadge }, ...servers]
  return (
    <nav aria-label="服务器" className="flex w-[76px] shrink-0 flex-col items-center gap-2 overflow-y-auto pt-2 pb-3">
      <LayoutGroup id="rail">
        {list.map((s) => {
          const on = active === s.id
          return (
            <Tip key={s.id} label={s.name} side="right">
              <button aria-label={s.name} aria-current={on} onClick={() => setActive(s.id)} className="group relative grid w-[76px] place-items-center">
                {on && <motion.span layoutId="rail-pill" transition={spring} className="absolute left-0 h-8 w-1 rounded-r-full bg-rose" />}
                {!on && s.unread && <span className="absolute left-0 h-2 w-1 rounded-r-full bg-ink/40" />}
                <motion.div whileHover={{ scale: 1.06 }} transition={spring}
                  className={cx('grid size-11 place-items-center overflow-hidden rounded-[15px] text-[16px] font-bold ring-1 ring-black/[0.06] transition-[filter,opacity] duration-200',
                    !on && 'opacity-85 saturate-[.6] group-hover:opacity-100 group-hover:saturate-100',
                    !s.icon && (on ? 'bg-rose-soft text-rose-deep' : 'bg-card text-sub'))}>
                  {s.id === HOME ? <MessageCircle size={20} /> : s.icon ? <img src={s.icon} alt="" className="size-full object-cover" draggable={false} /> : [...s.name][0]}
                </motion.div>
                <AnimatePresence>
                  {s.mentions > 0 && (
                    <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring}
                      className="absolute top-[-4px] right-[12px] grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rose px-1 font-mono text-[10.5px] font-bold text-white ring-2 ring-body">
                      <Roll value={s.mentions} />
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
            </Tip>
          )
        })}
      </LayoutGroup>
    </nav>
  )
}

/* ---------- 频道列表 ---------- */

function ChannelList({ serverId, active, setActive }: { serverId: string; active?: string; setActive: (id: string) => void }) {
  const { client } = useClient()
  const c = client!
  const data = useSnapshot(() => {
    const s = c.servers.get(serverId)
    if (!s) return null
    return {
      name: s.name,
      banner: s.bannerURL,
      channels: s.channels.length,
      cats: s.orderedChannels.map((cat) => ({
        id: cat.id, title: cat.title,
        channels: cat.channels.filter(Boolean).map((ch) => ({
          id: ch.id, name: ch.name, voice: ch.isVoice, unread: ch.unread, mentions: ch.mentions?.size ?? 0, inVoice: ch.voiceParticipants.size,
        })),
      })),
    }
  }, [serverId])
  const [closed, setClosed] = useState<Record<string, boolean>>({})

  // 没选过频道就选第一个文字频道
  useEffect(() => {
    if (!data || (active && data.cats.some((k) => k.channels.some((ch) => ch.id === active)))) return
    const first = data.cats.flatMap((k) => k.channels).find((ch) => !ch.voice)
    if (first) setActive(first.id)
  }, [data, active, setActive])

  if (!data) return <div className="flex-1" />
  return (
    <>
      <div className="raised relative h-[76px] w-full shrink-0 overflow-hidden rounded-[20px] px-4">
        {data.banner ? <img src={data.banner} alt="" className="absolute inset-0 size-full object-cover opacity-30" /> : <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[60%] opacity-70" />}
        <div className="relative flex h-full flex-col justify-center">
          <div className="flex items-center gap-1 truncate text-[16px] font-bold">{data.name}<ChevronDown size={15} className="text-faint" /></div>
          <div className="mt-1 font-mono text-[11px] text-faint">{data.channels} 个频道</div>
        </div>
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <LayoutGroup id={'ch-' + serverId}>
          {data.cats.map((cat) => (
            <div key={cat.id} className="mb-2">
              {cat.id !== 'default' && (
                <button onClick={() => setClosed((m) => ({ ...m, [cat.id]: !m[cat.id] }))} className="w-full">
                  <Label right={<motion.span animate={{ rotate: closed[cat.id] ? -90 : 0 }} transition={spring} className="text-faint"><ChevronDown size={13} /></motion.span>}>{cat.title}</Label>
                </button>
              )}
              <AnimatePresence initial={false}>
                {!closed[cat.id] && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden px-0.5 pb-1">
                    {cat.channels.map((ch) => {
                      const on = active === ch.id
                      return (
                        <motion.button key={ch.id} whileTap={{ scale: 0.98 }} onClick={() => setActive(ch.id)}
                          className={cx('relative mt-1 flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
                            on || ch.unread ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                          {on && <motion.div layoutId="ch-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                          <span className={cx('relative', on ? 'text-rose' : 'text-faint')}>{ch.voice ? <Volume2 size={16} /> : <Hash size={16} />}</span>
                          <span className="relative min-w-0 flex-1 truncate text-left">{ch.name}</span>
                          {ch.inVoice > 0 && <span className="relative font-mono text-[11px] text-mint">{ch.inVoice} 人</span>}
                          {ch.mentions > 0 && <span className="relative rounded-md bg-rose-soft px-1.5 font-mono text-[11px] font-bold text-rose-deep"><Roll value={ch.mentions} /></span>}
                        </motion.button>
                      )
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </LayoutGroup>
      </div>
    </>
  )
}

/* ---------- 私信列表 ---------- */

function DmList({ active, setActive }: { active?: string; setActive: (id: string) => void }) {
  const { client } = useClient()
  const c = client!
  const dms = useSnapshot(() => c.channels
    .filter((ch) => (ch.type === 'DirectMessage' && ch.active) || ch.type === 'Group')
    .map((ch) => {
      const u = ch.type === 'DirectMessage' ? ch.recipient : undefined
      return {
        id: ch.id, name: u ? u.displayName : ch.name, uid: u?.id ?? ch.id, avatar: u?.avatar ? u.avatarURL : ch.iconURL,
        presence: u ? (u.presence as Presence) : undefined, unread: ch.unread, last: ch.lastMessageId ?? '',
      }
    })
    .sort((a, b) => (a.last < b.last ? 1 : -1)))
  return (
    <>
      <div className="raised flex h-[76px] shrink-0 items-center rounded-[20px] px-3">
        <div className="well flex h-11 w-full items-center gap-2 rounded-[14px] px-3 text-[13px] text-faint"><Search size={15} />找人或开始对话</div>
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <Label>私信</Label>
        {dms.length === 0 && <div className="px-2 py-6 text-center text-[12.5px] text-faint">还没有私信</div>}
        <LayoutGroup id="dms">
          {dms.map((d) => {
            const on = active === d.id
            return (
              <button key={d.id} onClick={() => setActive(d.id)} className={cx('relative mt-1 flex h-[48px] w-full items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors', !on && 'hover:bg-white/45')}>
                {on && <motion.div layoutId="dm-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                <span className="relative"><Avatar id={d.uid} name={d.name} src={d.avatar} size={32} presence={d.presence} /></span>
                <span className={cx('relative min-w-0 flex-1 truncate text-[13.5px]', on || d.unread ? 'font-semibold text-ink' : 'text-sub')}>{d.name}</span>
                {d.unread && <span className="relative size-2 rounded-full bg-rose" />}
              </button>
            )
          })}
        </LayoutGroup>
      </div>
    </>
  )
}

/* ---------- 用户卡 ---------- */

function UserCard() {
  const { client, logout } = useClient()
  const c = client!
  const me = useSnapshot(() => {
    const u = c.user
    return u ? { id: u.id, name: u.displayName, username: u.username, disc: u.discriminator, avatar: u.avatar ? u.avatarURL : undefined, presence: u.presence as Presence, status: u.statusMessage() } : null
  })
  if (!me) return null
  return (
    <Popover.Root>
      <Popover.Trigger className="flex shrink-0 items-center gap-2.5 rounded-[14px] px-1 py-1 text-left outline-none hover:bg-white/45 data-[popup-open]:bg-white/60">
        <Avatar id={me.id} name={me.name} src={me.avatar} size={34} presence={me.presence} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13.5px] font-semibold">{me.name}</div>
          <div className="truncate font-mono text-[10.5px] text-faint">{me.status ?? `#${me.disc} · ${presenceText[me.presence]}`}</div>
        </div>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8}>
          <Popover.Popup className="raised w-[236px] origin-[var(--transform-origin)] rounded-[18px] p-1.5 outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="px-2.5 pt-2 pb-2.5">
              <div className="text-[14px] font-bold">{me.name}</div>
              <div className="font-mono text-[11px] text-faint">{me.username}#{me.disc}</div>
            </div>
            <div className="my-1 h-px bg-[#ebe8e3]" />
            <Popover.Close onClick={() => logout()} className="flex h-9 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[13.5px] text-rose-deep outline-none hover:bg-rose-soft">
              <LogOut size={16} />退出登录
            </Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/* ---------- 中间占位 ---------- */

function Placeholder({ channelId, instance }: { channelId?: string; instance: string }) {
  const { client } = useClient()
  const c = client!
  const ch = useSnapshot(() => {
    const x = channelId ? c.channels.get(channelId) : undefined
    if (!x) return null
    const u = x.type === 'DirectMessage' ? x.recipient : undefined
    return { name: u ? u.displayName : x.name, topic: x.description, voice: x.isVoice && x.type === 'TextChannel', dm: !!u }
  }, [channelId])
  const host = useMemo(() => instance.replace(/^https?:\/\//, ''), [instance])
  return (
    <main className="flex min-w-0 flex-1 flex-col py-2">
      <div className="raised flex min-h-0 flex-1 flex-col rounded-[26px]">
        <header className="flex h-16 shrink-0 items-center gap-3 px-6">
          {ch && <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose">{ch.voice ? <Volume2 size={18} /> : ch.dm ? <MessageCircle size={18} /> : <Hash size={18} />}</div>}
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[16px] font-bold">{ch?.name ?? '没有选中频道'}</div>
            {ch?.topic && <div className="truncate text-[12px] text-faint">{ch.topic}</div>}
          </div>
        </header>
        <div className="grid min-h-0 flex-1 place-items-center p-6">
          <div className="lcd relative grid h-[240px] w-[min(520px,100%)] place-items-center overflow-hidden rounded-[22px]">
            <div className="dots-rose absolute inset-0 opacity-20" />
            <div className="relative text-center">
              <div className="font-mono text-[11px] tracking-wider text-faint">已连接 {host}</div>
              <div className="mt-2 text-[16px] font-bold">消息功能在下一阶段接上</div>
              <div className="mt-1 text-[12.5px] text-sub">这一版先确认登录、服务器和频道列表都对。</div>
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
