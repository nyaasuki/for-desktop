import { useEffect, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Bookmark, Check, MessageCircle, MoreHorizontal, Plus, Search, Settings, UserPlus, Users, X } from 'lucide-react'
import { dms, guests, pendingFriends, people, voiceRooms, type Person } from './data'
import { Avatar, GameIcon, Key, Label, Live, Roll, clock, cx, nameInk, played, soft, spring } from './ui'

/*
  私信主页：服务器栏最上面的气泡进入。
  左栏：好友入口、已保存的消息、私信会话列表；
  中间：好友列表（在线 / 全部 / 待处理 / 添加好友）；
  右栏：「正在进行」——谁在玩游戏、哪个语音频道有人。
*/

const statusText = { online: '在线', idle: '离开', dnd: '请勿打扰', offline: '离线' } as const

export function HomePanel({ view, setView, unread, openSettings, speaking }: {
  view: string; setView: (v: string) => void; unread: Record<string, number>; openSettings: () => void; speaking: Set<string>
}) {
  const nav = [{ id: 'friends', label: '好友', icon: Users, badge: pendingFriends.filter((f) => f.incoming).length }, { id: 'saved', label: '已保存的消息', icon: Bookmark, badge: 0 }]
  return (
    <aside className="flex w-[252px] shrink-0 flex-col gap-3 px-3 pt-2 pb-3">
      <div className="raised flex h-[76px] shrink-0 items-center rounded-[20px] px-3">
        <div className="well flex h-11 w-full items-center gap-2 rounded-[14px] px-3 text-[13px] text-faint"><Search size={15} />找人或开始对话</div>
      </div>
      <div className="-mx-1 flex-1 overflow-y-auto px-1">
        <LayoutGroup id="home-nav">
          {nav.map((n) => (
            <button key={n.id} onClick={() => setView(n.id)}
              className={cx('relative mt-1 flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors', view === n.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
              {view === n.id && <motion.div layoutId="home-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
              <n.icon size={17} className={cx('relative', view === n.id ? 'text-rose' : 'text-faint')} />
              <span className="relative flex-1 text-left">{n.label}</span>
              {n.badge > 0 && <span className="relative rounded-md bg-rose px-1.5 font-mono text-[11px] font-bold text-white">{n.badge}</span>}
            </button>
          ))}
          <div className="mt-3"><Label right={<button aria-label="新建私信" className="text-faint hover:text-rose"><Plus size={14} /></button>}>私信</Label></div>
          {dms.map((d) => {
            const p = people[d.with]
            const n = unread[d.id] ?? 0
            const on = view === d.id
            return (
              <button key={d.id} onClick={() => setView(d.id)}
                className={cx('relative mt-1 flex h-[52px] w-full items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors', !on && 'hover:bg-white/45')}>
                {on && <motion.div layoutId="home-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                <span className="relative"><Avatar p={p} size={34} speaking={speaking.has(p.id)} /></span>
                <span className="relative min-w-0 flex-1 leading-tight">
                  <span className="flex items-baseline gap-2">
                    <span className={cx('truncate text-[13.5px]', on || n ? 'font-semibold text-ink' : 'text-sub')}>{p.name}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-faint">{d.time}</span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <span className={cx('truncate text-[12px]', n ? 'text-sub' : 'text-faint')}>{d.last}</span>
                    {n > 0 && <span className="ml-auto shrink-0 rounded-md bg-rose-soft px-1.5 font-mono text-[10.5px] font-bold text-rose-deep"><Roll value={n} /></span>}
                  </span>
                </span>
              </button>
            )
          })}
        </LayoutGroup>
      </div>
      <div className="flex shrink-0 items-center gap-2.5 px-1">
        <Avatar p={people.me} size={34} />
        <div className="flex-1 leading-tight">
          <div className="text-[13.5px] font-semibold">岛风</div>
          <div className="font-mono text-[10.5px] text-faint">#0721 · 在线</div>
        </div>
        <Key label="设置" onClick={openSettings}><Settings size={17} /></Key>
      </div>
    </aside>
  )
}

function FriendRow({ p, onMessage, children }: { p: Person; onMessage?: () => void; children?: React.ReactNode }) {
  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -16, transition: { duration: 0.18 } }} transition={soft}
      className="group flex h-[60px] items-center gap-3 rounded-2xl px-3 transition-colors hover:bg-white/60">
      <Avatar p={p} size={38} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="text-[14px] font-semibold" style={{ color: nameInk[p.id] }}>{p.name}</div>
        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-faint">
          {p.game ? <><GameIcon id={p.game.id} size={13} />正在玩 <b className="font-semibold text-sub">{p.game.name}</b></> : p.activity ?? statusText[p.status]}
        </div>
      </div>
      {children ?? (
        <div className="flex gap-1 opacity-70 transition-opacity group-hover:opacity-100">
          <Key label="发消息" onClick={onMessage}><MessageCircle size={16} /></Key>
          <Key label="更多"><MoreHorizontal size={16} /></Key>
        </div>
      )}
    </motion.div>
  )
}

export function FriendsPage({ openDm }: { openDm: (id: string) => void }) {
  const [tab, setTab] = useState('online')
  const [pending, setPending] = useState(pendingFriends)
  const [add, setAdd] = useState('')
  const [sent, setSent] = useState(false)
  const friends = ['yuki', 'shigure', 'yuudachi', 'hibiki', 'ikazuchi'].map((id) => people[id])
  const list = tab === 'online' ? friends.filter((f) => f.status !== 'offline') : friends
  const tabs = [{ v: 'online', label: '在线' }, { v: 'all', label: '全部' }, { v: 'pending', label: '待处理', n: pending.filter((p) => p.incoming).length }, { v: 'add', label: '添加好友' }]
  return (
    <main className="flex min-w-0 flex-1 flex-col py-2">
      <div className="raised flex min-h-0 flex-1 flex-col rounded-[26px]">
        <header className="flex h-16 shrink-0 items-center gap-3 px-6">
          <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose"><Users size={18} /></div>
          <div className="text-[16px] font-bold">好友</div>
          <span className="mx-1 h-5 w-px bg-[#e3e0db]" />
          <LayoutGroup id="friend-tabs">
            <div className="flex gap-1">
              {tabs.map((t) => (
                <button key={t.v} onClick={() => setTab(t.v)}
                  className={cx('relative flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold transition-colors',
                    t.v === 'add' ? (tab === 'add' ? 'text-white' : 'text-rose-deep hover:bg-rose-soft') : tab === t.v ? 'text-rose-deep' : 'text-sub hover:text-ink')}>
                  {tab === t.v && <motion.span layoutId="ftab" transition={spring} className={cx('absolute inset-0 rounded-[10px]', t.v === 'add' ? 'bg-rose' : 'bg-rose-soft')} />}
                  <span className="relative">{t.label}</span>
                  {!!t.n && <span className="relative rounded bg-rose px-1 font-mono text-[10px] text-white">{t.n}</span>}
                </button>
              ))}
            </div>
          </LayoutGroup>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <AnimatePresence mode="wait">
            <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
              {tab === 'add' ? (
                <div className="px-2 pt-2">
                  <div className="text-[15px] font-bold">添加好友</div>
                  <div className="mt-1 text-[13px] text-faint">输入对方的用户名和编号，比如 <span className="font-mono text-sub">yuudachi#4421</span></div>
                  <form onSubmit={(e) => { e.preventDefault(); if (add.trim()) setSent(true) }} className="well mt-4 flex h-14 items-center gap-2 rounded-[16px] pr-2 pl-4 focus-within:shadow-[0_0_0_2px_#f0b7c6]">
                    <UserPlus size={17} className="text-faint" />
                    <input value={add} onChange={(e) => { setAdd(e.target.value); setSent(false) }} placeholder="用户名#0000" className="h-full flex-1 bg-transparent font-mono text-[14px] outline-none placeholder:text-faint" />
                    <motion.button whileTap={{ scale: 0.96 }} className={cx('h-10 rounded-[12px] px-4 text-[13px] font-semibold', add.trim() ? 'bg-rose text-white' : 'bg-[#e6e3de] text-faint')}>发送好友请求</motion.button>
                  </form>
                  <AnimatePresence>
                    {sent && <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-2.5 flex items-center gap-1.5 text-[13px] font-semibold text-mint"><Check size={15} />已发送给 {add}</motion.div>}
                  </AnimatePresence>
                </div>
              ) : tab === 'pending' ? (
                <>
                  <div className="px-3 pt-1 pb-2 font-mono text-[11px] tracking-wider text-faint">待处理 — {pending.length}</div>
                  <AnimatePresence initial={false}>
                    {pending.map((f) => (
                      <FriendRow key={f.id} p={guests[f.id]}>
                        <span className="mr-2 font-mono text-[11px] text-faint">{f.incoming ? '请求加你为好友' : '已发送请求'}</span>
                        <div className="flex gap-1">
                          {f.incoming && <Key label="接受" onClick={() => setPending((ps) => ps.filter((x) => x.id !== f.id))}><Check size={16} className="text-mint" /></Key>}
                          <Key label={f.incoming ? '拒绝' : '取消'} onClick={() => setPending((ps) => ps.filter((x) => x.id !== f.id))}><X size={16} /></Key>
                        </div>
                      </FriendRow>
                    ))}
                  </AnimatePresence>
                  {pending.length === 0 && <div className="lcd mt-2 grid h-40 place-items-center rounded-[20px] font-mono text-[12px] text-faint">没有待处理的请求</div>}
                </>
              ) : (
                <>
                  <div className="well mx-2 mb-3 flex h-10 items-center gap-2 rounded-[12px] px-3 text-[13px] text-faint"><Search size={15} />搜索好友</div>
                  <div className="px-3 pb-1 font-mono text-[11px] tracking-wider text-faint">{tab === 'online' ? '在线' : '全部好友'} — {list.length}</div>
                  {list.map((p) => <FriendRow key={p.id} p={p} onMessage={() => openDm('dm-' + p.id)} />)}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </main>
  )
}

/** 右栏：正在进行 */
export function ActiveNow({ joinVoice }: { joinVoice: (id: string) => void }) {
  const [t0] = useState(Date.now())
  const [nowMs, setNowMs] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 1000); return () => clearInterval(t) }, [])
  const gamers = Object.values(people).filter((p) => p.game)
  const room = voiceRooms['v-radio']
  return (
    <aside className="w-[268px] shrink-0 overflow-y-auto px-3 pt-3">
      <Label>正在进行</Label>
      <div className="mt-1 space-y-2.5">
        {gamers.map((p) => (
          <motion.div key={p.id} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={soft} className="raised rounded-[18px] p-3">
            <div className="flex items-center gap-2.5">
              <Avatar p={p} size={30} />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="text-[13px] font-semibold" style={{ color: nameInk[p.id] }}>{p.name}</div>
                <div className="truncate text-[11.5px] text-faint">{p.game!.name}</div>
              </div>
              {p.id === 'yuki' && <Live />}
            </div>
            <div className="lcd mt-2.5 flex items-center gap-2.5 rounded-[12px] p-2">
              <GameIcon id={p.game!.id} size={34} />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[12.5px] font-bold">{p.game!.name}</div>
                <div className="mt-0.5 font-mono text-[10.5px] text-sub tabular-nums">已玩 {played(p.game!.ago + (nowMs - t0) / 1000)}</div>
              </div>
            </div>
          </motion.div>
        ))}
        <motion.div initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ ...soft, delay: 0.08 }} className="raised rounded-[18px] p-3">
          <div className="text-[13px] font-semibold">摸鱼电台</div>
          <div className="font-mono text-[10.5px] text-faint">岛风的小窝 · {room.ppl.length} 人 · {clock(room.ago * 1000 + nowMs - t0)}</div>
          <div className="mt-2.5 flex items-center">
            {room.ppl.map((id, i) => <span key={id} className={cx('rounded-full ring-2 ring-[#fbfaf8]', i > 0 && '-ml-1.5')}><Avatar p={guests[id]} size={26} /></span>)}
            <motion.button whileTap={{ scale: 0.96 }} onClick={() => joinVoice('v-radio')} className="ml-auto h-8 rounded-[10px] bg-rose-soft px-3 text-[12.5px] font-semibold text-rose-deep hover:bg-[#f8d5de]">加入</motion.button>
          </div>
        </motion.div>
      </div>
    </aside>
  )
}
