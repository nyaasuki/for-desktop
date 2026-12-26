import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Menu } from '@base-ui/react/menu'
import { Ban, Check, MessageCircle, MoreHorizontal, Search, UserMinus, UserPlus, Users, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { useNav } from '../../lib/nav'
import { UserBadges } from '../../lib/badges'
import { activityOf, type Activity } from '../../lib/games'
import { ActivityLine } from '../../lib/games/ui'
import { Avatar, Key, cx, presenceText, soft, spring, type Presence } from '../../ui'
import { ProfilePopover } from '../Profile'
import { usePhone } from '../../lib/layout'
import { isWeb } from '../../lib/native'

/*
  私信主页的「好友」：在线 / 全部 / 待处理 / 已屏蔽 / 添加好友。
  好友关系来自 Ready 里的 users（relationship 字段），之后靠 UserRelationship 事件更新。
*/

type Rel = 'Friend' | 'Incoming' | 'Outgoing' | 'Blocked'
export type FriendRowData = {
  id: string; name: string; username: string; disc: string; avatar?: string; presence: Presence
  status?: string; activity?: Activity; badges: string[]; rel: Rel
}

/** 和自己有关系的人（好友、请求、屏蔽），给好友页和「正在进行」用 */
export function useRelations(): FriendRowData[] {
  const { client } = useClient()
  const c = client!
  return useSnapshot(() => c.users
    .filter((u) => ['Friend', 'Incoming', 'Outgoing', 'Blocked'].includes(u.relationship))
    .map((u) => ({
      id: u.id, name: u.displayName, username: u.username, disc: u.discriminator, avatar: u.avatar ? u.avatarURL : undefined,
      presence: (u.online ? u.presence : 'Invisible') as Presence, status: u.statusMessage(() => '') || undefined,
      activity: activityOf(u), badges: u.customBadges, rel: u.relationship as Rel,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')))
}

type Tab = 'online' | 'all' | 'pending' | 'blocked' | 'add'

/** 桌面版打开软件后第一次进好友页：总是「在线」（固定的首页）；之后再进来，有人加我就先看「待处理」。
 *  网页端不会在启动时落到好友页，照旧（有请求先「待处理」） */
let startup = !isWeb

export function FriendsPage() {
  const { client } = useClient()
  const phone = usePhone()
  const c = client!
  const nav = useNav()
  const rel = useRelations()
  const [tab, setTab] = useState<Tab>(() => (!startup && rel.some((r) => r.rel === 'Incoming') ? 'pending' : 'online'))
  // 放在 effect 里关：开发时 StrictMode 会把上面的初始化跑两遍
  useEffect(() => { startup = false }, [])
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')

  const friends = rel.filter((r) => r.rel === 'Friend')
  const pending = rel.filter((r) => r.rel === 'Incoming' || r.rel === 'Outgoing').sort((a, b) => (a.rel === b.rel ? 0 : a.rel === 'Incoming' ? -1 : 1))
  const blocked = rel.filter((r) => r.rel === 'Blocked')
  const incoming = pending.filter((r) => r.rel === 'Incoming').length
  const match = (r: FriendRowData) => !q.trim() || (r.name + ' ' + r.username).toLowerCase().includes(q.trim().toLowerCase())
  const list = tab === 'online' ? friends.filter((r) => r.presence !== 'Invisible') : tab === 'all' ? friends : tab === 'pending' ? pending : blocked

  const run = async (f: () => Promise<unknown>) => { setErr(''); try { await f() } catch (e) { setErr(errorText(e)) } }
  const user = (id: string) => c.users.get(id)!
  const message = (id: string) => run(async () => { const dm = await user(id).openDM(); nav.openDm(dm.id) })

  const tabs: { v: Tab; label: string; n?: number }[] = [
    { v: 'online', label: '在线' }, { v: 'all', label: '全部' }, { v: 'pending', label: '待处理', n: incoming },
    ...(blocked.length ? [{ v: 'blocked' as const, label: '已屏蔽' }] : []), { v: 'add', label: '添加好友' },
  ]
  const title = { online: '在线', all: '全部好友', pending: '待处理', blocked: '已屏蔽', add: '' }[tab]

  return (
    <main className={cx('flex min-h-0 min-w-0 flex-1 flex-col', !phone && 'py-2')}>
      <div className={cx('flex min-h-0 flex-1 flex-col', !phone && 'raised rounded-[26px]')}>
        {/* 手机：外面已经有「好友」页头，这里只留一排标签，放不下就横着滑。电脑上鼠标不好横着滑，放不下就折成两排 */}
        <header className={cx('flex shrink-0 items-center gap-3', phone ? 'h-14 overflow-x-auto px-3 [scrollbar-width:none]' : 'min-h-16 px-6 py-2 narrow:gap-1.5 narrow:px-3')}>
          {!phone && <>
            {/* 平板竖屏、窄窗口：图标收起，标题不换行 */}
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-rose-soft text-rose narrow:hidden"><Users size={18} /></div>
            <div className="shrink-0 text-[16px] font-bold whitespace-nowrap">好友</div>
            <span className="mx-1 h-5 w-px shrink-0 bg-edge" />
          </>}
          <LayoutGroup id="friend-tabs">
            <div className={cx('flex gap-1', phone ? 'shrink-0' : 'min-w-0 flex-wrap')}>
              {tabs.map((t) => (
                <button key={t.v} onClick={() => { setTab(t.v); setErr('') }}
                  className={cx('relative flex shrink-0 items-center gap-1.5 rounded-[10px] px-3 font-semibold whitespace-nowrap transition-colors', phone ? 'h-10 text-[14px]' : 'h-8 text-[13px] narrow:px-2.5',
                    t.v === 'add' ? (tab === 'add' ? 'text-white' : 'text-rose-deep hover:bg-rose-soft') : tab === t.v ? 'text-rose-deep' : 'text-sub hover:text-ink')}>
                  {tab === t.v && <motion.span layoutId="ftab" transition={spring} className={cx('absolute inset-0 rounded-[10px]', t.v === 'add' ? 'bg-rose' : 'bg-rose-soft')} />}
                  <span className="relative">{t.label}</span>
                  {!!t.n && <span className="relative rounded bg-rose px-1 font-mono text-[10px] text-white">{t.n}</span>}
                </button>
              ))}
            </div>
          </LayoutGroup>
        </header>
        {/* 上边让出 1 像素：滚动框会把搜索框顶上的描边裁掉 */}
        <div className="-mt-px min-h-0 flex-1 overflow-y-auto px-4 pt-px pb-4">
          <AnimatePresence mode="wait">
            <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
              {tab === 'add' ? <AddFriend /> : (
                <>
                  {(tab === 'online' || tab === 'all') && (
                    <label className="well mx-2 mb-3 flex h-10 items-center gap-2 rounded-[12px] px-3 text-[13px] text-faint focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]">
                      <Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索好友" className="h-full flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
                    </label>
                  )}
                  {err && <div className="mx-3 mb-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
                  <div className="px-3 pb-1 font-mono text-[11px] tracking-wider text-faint">{title} — {list.filter(match).length}</div>
                  <AnimatePresence initial={false}>
                    {list.filter(match).map((r) => (
                      <FriendRow key={r.id} r={r}>
                        {r.rel === 'Friend' ? (
                          <div className="flex gap-1 opacity-70 transition-opacity group-hover:opacity-100">
                            <Key label="发消息" onClick={() => message(r.id)}><MessageCircle size={16} /></Key>
                            <FriendMenu name={r.name} onRemove={() => run(() => user(r.id).removeFriend())} onBlock={() => run(() => user(r.id).blockUser())} />
                          </div>
                        ) : r.rel === 'Blocked' ? (
                          <button onClick={() => run(() => user(r.id).unblockUser())} className="well h-8 shrink-0 rounded-[10px] px-3 text-[12.5px] font-semibold whitespace-nowrap text-sub hover:text-ink">解除屏蔽</button>
                        ) : (
                          <>
                            {/* 一行放不下时先收起这句，留住对方的名字；右边有没有「接受」键也能分清是谁发的 */}
                            <span className={cx('mr-2 shrink-0 font-mono text-[11px] whitespace-nowrap text-faint', r.rel === 'Incoming' ? '@max-w340:hidden' : '@max-w300:hidden')}>{r.rel === 'Incoming' ? '请求加你为好友' : '已发送请求'}</span>
                            <div className="flex gap-1">
                              {r.rel === 'Incoming' && <Key label="接受" onClick={() => run(() => user(r.id).addFriend())}><Check size={16} className="text-mint" /></Key>}
                              <Key label={r.rel === 'Incoming' ? '拒绝' : '取消请求'} onClick={() => run(() => user(r.id).removeFriend())}><X size={16} /></Key>
                            </div>
                          </>
                        )}
                      </FriendRow>
                    ))}
                  </AnimatePresence>
                  {list.filter(match).length === 0 && (
                    <div className="lcd mx-2 mt-2 grid h-40 place-items-center rounded-[20px] font-mono text-[12px] text-faint">
                      {q.trim() ? '没有找到' : tab === 'online' ? '现在没有好友在线' : tab === 'all' ? '还没有好友，去「添加好友」加一个吧' : tab === 'pending' ? '没有待处理的请求' : '没有屏蔽的人'}
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </main>
  )
}

function FriendRow({ r, children }: { r: FriendRowData; children: ReactNode }) {
  return (
    <motion.div layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -16, transition: { duration: 0.18 } }} transition={soft}
      className="group @container flex h-[60px] items-center gap-3 rounded-2xl px-3 transition-colors hover:bg-paper/60">
      <ProfilePopover userId={r.id} side="right"><Avatar id={r.id} name={r.name} src={r.avatar} size={38} presence={r.rel === 'Friend' ? r.presence : undefined} /></ProfilePopover>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 truncate text-[14px] font-semibold">{r.name}</span>
          <UserBadges ids={r.badges} size={14} />
          {/* 只用名字和徽章剩下的地方，放不下就截短，不挤名字、不伸到右边的按键下面 */}
          <span className="hidden min-w-0 flex-1 truncate font-mono text-[11px] text-faint group-hover:block">{r.username}#{r.disc}</span>
        </div>
        <div className="mt-0.5 truncate text-[12px] text-faint">
          {r.rel !== 'Friend' ? `${r.username}#${r.disc}` : r.activity ? <ActivityLine a={r.activity} className="text-sub" /> : r.status ?? presenceText[r.presence]}
        </div>
      </div>
      {children}
    </motion.div>
  )
}

const item = 'flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] outline-none select-none data-highlighted:bg-rose-soft data-highlighted:text-rose-deep'

function FriendMenu({ name, onRemove, onBlock }: { name: string; onRemove: () => void; onBlock: () => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger render={<Key label="更多"><MoreHorizontal size={16} /></Key>} />
      <Menu.Portal className="relative z-50">
        <Menu.Positioner className="z-50 outline-none" align="end" sideOffset={6}>
          <Menu.Popup className="raised w-48 origin-[var(--transform-origin)] rounded-[16px] p-1.5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <Menu.Item onClick={onRemove} className={item}><UserMinus size={15} />删除好友</Menu.Item>
            <Menu.Item onClick={onBlock} className={cx(item, 'text-rose-deep')}><Ban size={15} className="shrink-0" /><span className="min-w-0 truncate">屏蔽 {name}</span></Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

function AddFriend() {
  const { client } = useClient()
  const c = client!
  const [v, setV] = useState('')
  const [state, setState] = useState<{ ok?: string; err?: string; busy?: boolean }>({})
  const valid = /^.+#\d{4}$/.test(v.trim())
  const send = async () => {
    const name = v.trim()
    if (!valid || state.busy) return
    setState({ busy: true })
    try {
      const requestedAt = performance.now()
      const u = await c.api.post('/users/friend', { username: name })
      c.users.getOrCreate(u._id, u, requestedAt)
      setState({ ok: u.relationship === 'Friend' ? `你和 ${name} 已经是好友了` : `已发送给 ${name}` })
      setV('')
    } catch (e) { setState({ err: errorText(e) }) }
  }
  return (
    <div className="px-2 pt-2">
      <div className="text-[15px] font-bold">添加好友</div>
      <div className="mt-1 text-[13px] text-faint">输入对方的用户名和编号，比如 <span className="font-mono text-sub">yukikaze#1001</span>。编号在对方的资料卡上能看到。</div>
      <form onSubmit={(e) => { e.preventDefault(); void send() }} className="well mt-4 flex h-14 items-center gap-2 rounded-[16px] pr-2 pl-4 focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]">
        <UserPlus size={17} className="text-faint" />
        <input autoFocus value={v} onChange={(e) => { setV(e.target.value); setState({}) }} placeholder="用户名#0000" aria-label="用户名和编号"
          className="h-full min-w-0 flex-1 bg-transparent font-mono text-[14px] outline-none placeholder:text-faint" />
        <motion.button whileTap={{ scale: 0.96 }} disabled={!valid || state.busy}
          className={cx('h-10 shrink-0 rounded-[12px] px-4 text-[13px] font-semibold transition-colors', valid ? 'bg-rose text-white' : 'bg-edge text-faint')}>
          {state.busy ? '发送中…' : '发送好友请求'}
        </motion.button>
      </form>
      <AnimatePresence mode="wait">
        {state.ok && <motion.div key="ok" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-2.5 flex items-center gap-1.5 text-[13px] font-semibold text-mint"><Check size={15} />{state.ok}</motion.div>}
        {state.err && <motion.div key="err" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-2.5 text-[13px] font-semibold text-rose-deep">{state.err}</motion.div>}
        {!state.ok && !state.err && v.trim() && !valid && <motion.div key="hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-2.5 font-mono text-[12px] text-faint">别忘了 # 后面的 4 位编号</motion.div>}
      </AnimatePresence>
    </div>
  )
}

/** 待处理（别人发来的）好友请求数，给左栏的角标用 */
export function useIncomingCount() {
  const { client } = useClient()
  const c = client!
  return useSnapshot(() => c.users.filter((u) => u.relationship === 'Incoming').length)
}

