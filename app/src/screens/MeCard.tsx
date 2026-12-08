import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Award, Check, ChevronRight, IdCard, LogOut, Pencil, Plus } from 'lucide-react'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { UserBadges } from '../lib/badges'
import { activityOf } from '../lib/games'
import { ActivityCard, ActivityLine } from '../lib/games/ui'
import { DURATIONS, presenceUntil, setPresence as savePresence, untilText } from '../lib/presence'
import { Avatar, RingAvatar, StatusIcon, cx, presenceText, tintFor, type Presence } from '../ui'

/*
  左下角自己的卡片：点头像弹出，样子参考 Discord 的个人卡片（去掉付费的东西）。
  横幅、头像、状态气泡（点了直接改）、名字和徽章、正在玩；
  下面是在线状态（右边弹出选择）、徽章、编辑个人资料、复制用户 ID、退出登录。设置在旁边的齿轮里，这里不再放。
*/

/** 自己的状态用的叫法：Invisible 对自己是「隐身」，别人看到的是「离线」 */
export const myPresence = (p: Presence) => (p === 'Invisible' ? '隐身' : presenceText[p])

export const PRESENCES: { p: Presence; desc?: string }[] = [
  { p: 'Online' },
  { p: 'Idle', desc: '看起来不在电脑前' },
  { p: 'Focus', desc: '忙到没时间陪兄弟' },
  { p: 'Busy', desc: '消失の他' },
  { p: 'Invisible', desc: '你看不到我' },
]

export function MeCard({ openSettings }: { openSettings: (page: string) => void }) {
  const { client, logout } = useClient()
  const c = client!
  const me = useSnapshot(() => {
    const u = c.user
    return u ? {
      id: u.id, name: u.displayName, username: u.username, disc: u.discriminator, pronouns: u.pronouns ?? '',
      avatar: u.avatar ? u.avatarURL : undefined, presence: (u.presence ?? 'Online') as Presence, status: u.status?.text ?? '',
      activity: activityOf(u), badges: u.customBadges,
    } : null
  })
  const until = useSnapshot(() => (me ? presenceUntil(me.presence) : undefined), [me?.presence])
  const [open, setOpen] = useState(false)
  if (!me) return null
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[14px] px-1 py-1 text-left outline-none hover:bg-paper/45 data-[popup-open]:bg-paper/60">
        <Avatar id={me.id} name={me.name} src={me.avatar} size={34} presence={me.presence} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13.5px] font-semibold">{me.name}</div>
          {me.activity ? <ActivityLine a={me.activity} className="font-mono text-[10.5px] text-sub" />
            : <div className="truncate font-mono text-[10.5px] text-faint">{me.status || `#${me.disc} · ${myPresence(me.presence)}`}</div>}
        </div>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} collisionPadding={10} className="z-40">
          <Popover.Popup className="raised w-[300px] origin-[var(--transform-origin)] overflow-hidden rounded-[24px] outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <Card me={me} until={until} openPage={(page) => { setOpen(false); openSettings(page) }} logout={() => { setOpen(false); logout() }} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

type Me = {
  id: string; name: string; username: string; disc: string; pronouns: string; avatar?: string; presence: Presence; status: string
  activity: ReturnType<typeof activityOf>; badges: string[] | undefined
}

function Card({ me, until, openPage, logout }: { me: Me; until?: number; openPage: (page: string) => void; logout: () => void }) {
  const editProfile = () => openPage('account')
  const { client } = useClient()
  const c = client!
  const [banner, setBanner] = useState<string | undefined>()
  useEffect(() => {
    let dead = false
    c.user?.fetchProfile().then((p) => { if (!dead) setBanner(p.bannerURL) }).catch(() => {})
    return () => { dead = true }
  }, [c])
  const [err, setErr] = useState('')
  // 被服务器限流、正在等着自动再发：还要等几秒（0 = 没在等）
  const [wait, setWait] = useState(0)
  const run = async (f: () => Promise<unknown>) => { setErr(''); try { await f(); return true } catch (e) { setErr(errorText(e)); return false } }
  const setPresence = (p: Presence, ms?: number) => run(() => savePresence(c, p, ms, (w) => setWait(Math.ceil(w / 1000))))
  const setStatus = (text: string) => run(() => c.user!.edit((text ? { status: { text, presence: me.presence } } : { remove: ['StatusText'] }) as never))

  const [copied, setCopied] = useState(false)
  const copyId = () => { void navigator.clipboard?.writeText(me.id); setCopied(true); setTimeout(() => setCopied(false), 1400) }

  return (
    <>
      <div className="relative h-[86px] bg-cover bg-center" style={banner ? { backgroundImage: `url("${banner}")` } : { background: tintFor(me.id) }}>
        {!banner && <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" />}
      </div>
      <div className="px-3.5 pb-3.5">
        <div className="flex items-start gap-2">
          <button onClick={editProfile} aria-label="编辑个人资料" title="编辑个人资料" className="relative -mt-10 shrink-0 rounded-full outline-none">
            <RingAvatar id={me.id} name={me.name} src={me.avatar} size={72} presence={me.presence} />
          </button>
          <StatusBubble text={me.status} save={setStatus} />
        </div>
        <div className="mt-2 flex items-center gap-2 px-0.5">
          <span className="min-w-0 truncate text-[18px] leading-6 font-bold">{me.name}</span>
          <UserBadges ids={me.badges} size={17} />
        </div>
        <div className="truncate px-0.5 font-mono text-[11.5px] leading-[18px] text-faint">{me.username}#{me.disc}{me.pronouns && <span className="font-sans"> · {me.pronouns}</span>}</div>

        {me.activity && <div className="mt-3"><ActivityCard a={me.activity} /></div>}

        <Group>
          <PresencePicker value={me.presence} until={until} set={setPresence} />
          <Item icon={<Award size={16} />} onClick={() => openPage('badges')}>徽章</Item>
          <Item icon={<Pencil size={16} />} onClick={editProfile}>编辑个人资料</Item>
        </Group>
        <Group>
          <Item icon={copied ? <Check size={16} className="text-mint" /> : <IdCard size={16} />} onClick={copyId}>{copied ? '已复制用户 ID' : '复制用户 ID'}</Item>
          <Item icon={<LogOut size={16} />} onClick={logout} danger>退出登录</Item>
        </Group>
        {err ? <div className="mt-2 px-1 text-[12px] font-semibold text-rose-deep">{err}</div>
          : wait > 0 && <div className="mt-2 truncate px-1 text-[12px] text-faint">改得有点快，{wait} 秒后自动提交</div>}
      </div>
    </>
  )
}

/** 头像旁边的状态气泡：有状态显示文字，没有显示「+」；点了原地改，回车保存，清空就是去掉 */
export function StatusBubble({ text, save }: { text: string; save: (t: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(text)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (editing) { setDraft(text); requestAnimationFrame(() => { input.current?.focus(); input.current?.select() }) } }, [editing]) // eslint-disable-line react-hooks/exhaustive-deps
  const done = async () => {
    const t = draft.trim()
    if (t === text) { setEditing(false); return }
    setBusy(true)
    if (await save(t)) setEditing(false)
    setBusy(false)
  }
  // 手指设备上气泡至少 40 高、字大一点，好点（16 号字的输入框 iPhone 不会放大页面）
  const bubble = 'relative -mt-4 min-w-0 rounded-[14px] bg-card px-3 py-1.5 text-[12.5px] shadow-[0_2px_10px_-4px_rgb(60_50_40/.35)] ring-1 ring-edge pointer-coarse:flex pointer-coarse:min-h-10 pointer-coarse:items-center pointer-coarse:text-[14px]'
  const tail = <><i className="absolute -left-1 bottom-0 size-2.5 rounded-full bg-card ring-1 ring-edge" /><i className="absolute -left-3 -bottom-1.5 size-1.5 rounded-full bg-card ring-1 ring-edge" /></>
  if (editing) {
    return (
      <div className={cx(bubble, 'flex-1')}>
        {tail}
        <input ref={input} autoFocus value={draft} maxLength={128} disabled={busy} placeholder="想说点什么？"
          onChange={(e) => setDraft(e.target.value)} onBlur={done}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void done() } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(false) } }}
          className="relative w-full bg-transparent text-ink outline-none placeholder:text-faint" />
      </div>
    )
  }
  return (
    <button onClick={() => setEditing(true)} title={text ? '改状态' : '设置状态'} className={cx(bubble, 'max-w-[170px] text-left hover:ring-rose-line pointer-coarse:max-w-[200px]', !text && 'text-faint')}>
      {tail}
      <span className="relative line-clamp-2 break-words">{text || <span className="flex items-center gap-1"><Plus size={13} />设置状态</span>}</span>
    </button>
  )
}

function Group({ children }: { children: ReactNode }) {
  return <div className="well mt-3 rounded-[16px] p-1">{children}</div>
}

function Item({ icon, children, onClick, danger, after }: { icon: ReactNode; children: ReactNode; onClick?: () => void; danger?: boolean; after?: ReactNode }) {
  return (
    <button onClick={onClick}
      className={cx('flex h-10 w-full items-center gap-2.5 rounded-[12px] px-2.5 text-left text-[13.5px] outline-none transition-colors',
        danger ? 'text-rose-deep hover:bg-rose-soft' : 'text-sub hover:bg-black/[0.05] hover:text-ink')}>
      <span className={cx('grid w-4 place-items-center', !danger && 'text-faint')}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {after}
    </button>
  )
}

/** 在线状态：鼠标移上去或点一下，右边弹出五种状态；除了在线，每种右边再弹出持续时间（点这一行本身就是永久） */
function PresencePicker({ value, until, set }: { value: Presence; until?: number; set: (p: Presence, ms?: number) => Promise<boolean> }) {
  const [open, setOpen] = useState(false)
  const pick = async (p: Presence, ms?: number) => { if (await set(p, ms)) setOpen(false) }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger openOnHover delay={120} closeDelay={160}
        className="flex h-10 w-full items-center gap-2.5 rounded-[12px] px-2.5 text-left text-[13.5px] text-ink outline-none transition-colors hover:bg-black/[0.05] data-[popup-open]:bg-black/[0.05]">
        <span className="grid size-4 shrink-0 place-items-center"><StatusIcon p={value} size={12} /></span>
        <span className="min-w-0 flex-1 truncate">{myPresence(value)}</span>
        {until && <span className="shrink-0 font-mono text-[11px] text-faint">到 {untilText(until)}</span>}
        <ChevronRight size={16} className="shrink-0 text-faint" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="right" align="center" sideOffset={14} collisionPadding={10} className="z-50">
          <Popover.Popup className="raised flex w-[264px] origin-[var(--transform-origin)] flex-col gap-1 rounded-[18px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            {PRESENCES.map(({ p, desc }) => {
              const row = (
                <>
                  <span className="grid size-4 shrink-0 place-items-center"><StatusIcon p={p} size={12} /></span>
                  <span className="min-w-0 flex-1 leading-[18px]">
                    <span className="block truncate text-[13.5px] font-semibold text-ink">{myPresence(p)}</span>
                    {value === p && until ? <span className="mt-0.5 block truncate text-[11.5px] text-rose-deep">{untilText(until)} 变回在线</span>
                      : desc && <span className="mt-0.5 block truncate text-[11.5px] text-faint">{desc}</span>}
                  </span>
                  {value === p && <Check size={14} className="shrink-0 text-rose" />}
                </>
              )
              const rowClass = cx('flex min-h-11 w-full items-center gap-3 rounded-[11px] px-3 py-2 text-left outline-none transition-colors hover:bg-black/[0.06] focus-visible:bg-black/[0.06]', value === p && 'bg-black/[0.035]')
              if (p === 'Online') return (
                <div key={p} className="contents">
                  <button onClick={() => void pick(p)} className={rowClass}>{row}</button>
                  <div className="mx-3 h-px shrink-0 bg-edge" />
                </div>
              )
              return <DurationPicker key={p} className={rowClass} current={value === p} until={value === p ? until : undefined} pick={(ms) => void pick(p, ms)}>{row}</DurationPicker>
            })}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** 某个状态那一行：右边弹出持续时间。点这一行本身 = 永久 */
function DurationPicker({ className, current, until, pick, children }: { className: string; current: boolean; until?: number; pick: (ms?: number) => void; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger openOnHover delay={80} closeDelay={140} onClick={(e) => { e.preventDefault(); pick() }}
        className={cx(className, 'group data-[popup-open]:bg-black/[0.06]')}>
        {children}
        <ChevronRight size={16} className="shrink-0 text-faint group-hover:text-ink group-data-[popup-open]:text-ink" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="right" align="start" alignOffset={-8} sideOffset={10} collisionPadding={10} className="z-50">
          <Popover.Popup className="raised flex w-[172px] origin-[var(--transform-origin)] flex-col gap-0.5 rounded-[16px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            {DURATIONS.map((d) => (
              <button key={d.ms} onClick={() => pick(d.ms)} className={durationItem}><span className="min-w-0 flex-1 truncate">{d.label}</span></button>
            ))}
            <div className="mx-3 my-1 h-px shrink-0 bg-edge" />
            <button onClick={() => pick()} className={durationItem}>
              <span className="min-w-0 flex-1 truncate">永久</span>
              {current && !until && <Check size={14} className="shrink-0 text-rose" />}
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

const durationItem = 'flex h-9 w-full shrink-0 items-center gap-2 rounded-[10px] px-3 text-left text-[13px] font-semibold text-ink outline-none transition-colors hover:bg-black/[0.06] focus-visible:bg-black/[0.06]'
