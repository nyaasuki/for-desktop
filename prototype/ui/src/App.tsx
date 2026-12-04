import { DotTwinkle } from './DotTwinkle'
import { UserBadges } from './Badges'
import { PermDialog, catPrivate, isPrivate, makePrivate, usePerms } from './Perms'
import { CreateDialog, LeaveDialog, NotifyDialog, SavedPage, toggleSaved, useSaved } from './Extras'
import { VoiceStage } from './VoiceStage'
import { ProfilePopover } from './Profile'
import { SettingsDialog } from './Settings'
import { Login } from './Login'
import { ActiveNow, FriendsPage, HomePanel } from './Home'
import { ProfileCard } from './Profile'
import { ServerHeader, ServerMenu, ServerSettings, type ServerPage } from './ServerSettings'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Tooltip } from '@base-ui/react/tooltip'
import { Dialog } from '@base-ui/react/dialog'
import {
  AtSign, Bell, Check, ChevronDown, Copy, Hash, Headphones, HeadphoneOff, Link2, MessageCircle, Mic, MicOff,
  Minus, MonitorUp, Paperclip, PhoneOff, Pin, Plus, Reply, Search, ArrowUp, Settings, Smile, SmilePlus,
  Square, Trash2, Users, Volume2, X, Pencil, PanelLeftOpen, PanelLeftClose, Bookmark, Lock, Settings2,
} from 'lucide-react'
import { categories, dms, initialMessages, people, person, serverIcons, servers, voiceRooms, type Msg, type Person, type Server } from './data'
import { Avatar, DotWave, GameIcon, Key, Label, Live, Roll, Tip, clock, cx, nameInk, now, played, scene, soft, spring } from './ui'

/* ---------- title bar ---------- */

function TitleBar({ onSearch, ping }: { onSearch: () => void; ping: number }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-3 pr-1 pl-5 select-none">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[17px] font-extrabold tracking-[0.18em] text-rose">STOAT</span>
      </div>
      <div className="flex flex-1 justify-center">
        <motion.button onClick={onSearch} whileTap={{ scale: 0.98 }} transition={spring}
          className="well flex h-8 w-[400px] items-center gap-2 rounded-xl px-3 text-[13px] text-faint">
          <Search size={15} />搜索频道、消息、成员
          <span className="ml-auto rounded-md bg-black/[0.05] px-1.5 font-mono text-[10.5px] text-sub">Ctrl K</span>
        </motion.button>
      </div>
      <div className="lcd flex h-7 items-center gap-2 rounded-lg px-2.5 font-mono text-[11px] text-rose-deep">
        <span className="size-1.5 rounded-full bg-mint" />
        <Roll value={ping} />ms
      </div>
      <div className="flex">
        {[{ l: '最小化', i: <Minus size={15} /> }, { l: '最大化', i: <Square size={12} /> }, { l: '关闭', i: <X size={16} />, c: 'hover:bg-rose hover:text-white' }].map((b) => (
          <button key={b.l} aria-label={b.l} className={cx('grid h-9 w-11 place-items-center rounded-lg text-faint transition-colors hover:bg-black/5 hover:text-ink', b.c)}>{b.i}</button>
        ))}
      </div>
    </div>
  )
}

/* ---------- server rail ---------- */

function ServerRail({ active, setActive, homeBadge, left }: { active: string; setActive: (id: string) => void; homeBadge: number; left: string[] }) {
  const [wide, setWide] = useState(false)
  const list: Server[] = [{ id: 'home', name: '私信', initial: '', mentions: homeBadge }, ...servers.filter((s) => !left.includes(s.id))]
  return (
    <motion.nav aria-label="服务器" animate={{ width: wide ? 208 : 76 }} transition={soft} className="relative flex shrink-0 flex-col gap-2 overflow-hidden pt-2 pb-3">
      <LayoutGroup id="rail">
        {list.map((s) => {
          const on = active === s.id
          const icon = serverIcons[s.id]
          const mentions = s.mentions ?? 0
          const unread = !!s.unread
          const face = (
            <div className="relative size-11 shrink-0">
              <motion.div whileHover={{ scale: 1.06 }} transition={spring}
                className={cx('grid size-full place-items-center overflow-hidden rounded-[15px] text-[16px] font-bold ring-1 ring-black/[0.06] transition-[filter,opacity] duration-200',
                  !on && 'opacity-85 saturate-[.6] group-hover:opacity-100 group-hover:saturate-100',
                  !icon && (on ? 'bg-rose-soft text-rose-deep' : 'bg-card text-sub'))}>
                {s.id === 'home' ? <MessageCircle size={20} /> : icon ? <img src={icon} alt="" className="size-full object-cover" draggable={false} /> : s.initial}
              </motion.div>
              {mentions ? <span className="absolute -top-1.5 -right-1.5 grid size-[19px] place-items-center rounded-full bg-rose font-mono text-[10.5px] font-bold text-white ring-2 ring-body">{mentions}</span> : null}
            </div>
          )
          return (
            <div key={s.id} className="relative flex h-[52px] items-center pl-4">
              {on && <motion.div layoutId="rail-tab" transition={spring} className="absolute inset-y-0 right-0 left-2 rounded-l-[20px] bg-shell" />}
              {unread && !on && <span className="absolute left-1.5 size-1.5 rounded-full bg-rose" />}
              {wide ? (
                <button onClick={() => setActive(s.id)} className="group relative flex w-full items-center gap-3 pr-3 text-left">
                  {face}
                  <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={soft}
                    className={cx('truncate text-[14px]', on ? 'font-semibold text-ink' : unread || mentions ? 'font-semibold text-ink' : 'text-sub')}>{s.name}</motion.span>
                </button>
              ) : (
                <Tip label={s.name} side="right">
                  <button aria-label={s.name} onClick={() => setActive(s.id)} className="group relative">{face}</button>
                </Tip>
              )}
            </div>
          )
        })}
      </LayoutGroup>
      <div className="flex h-[52px] items-center gap-3 pl-4">
        <Tip label="添加服务器" side="right">
          <motion.button aria-label="添加服务器" whileHover={{ rotate: 90 }} whileTap={{ scale: 0.9 }} transition={spring}
            className="grid size-11 shrink-0 place-items-center rounded-[15px] border-[1.5px] border-dashed border-[#c9c5bf] text-faint hover:text-rose">
            <Plus size={20} />
          </motion.button>
        </Tip>
        {wide && <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-[13.5px] whitespace-nowrap text-faint">添加服务器</motion.span>}
      </div>
      <div className="flex-1" />
      <div className="pl-4">
        <Key label={wide ? '收起侧栏' : '展开侧栏，显示服务器名'} side="right" onClick={() => setWide(!wide)} size={44}>
          {wide ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
        </Key>
      </div>
    </motion.nav>
  )
}

/* ---------- voice channels ---------- */

function VoiceRow({ id, speaking, muted, deaf, live }: { id: string; speaking: boolean; muted: boolean; deaf?: boolean; live?: boolean }) {
  const p = person(id)
  return (
    <motion.div layout="position" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 32 }} exit={{ opacity: 0, height: 0 }} transition={soft}
      className="flex items-center gap-2.5 rounded-[10px] px-2.5 text-[13px]">
      <Avatar p={p} size={22} speaking={speaking} />
      <span className={cx('flex-1 truncate transition-colors', speaking ? 'text-ink' : 'text-sub')}>{p.name}</span>
      {id === 'me' && (muted || deaf) && (
        <span className="flex items-center gap-1.5 text-rose">
          {muted && <span title="已静音"><MicOff size={13} /></span>}
          {deaf && <span title="已关闭声音"><HeadphoneOff size={13} /></span>}
        </span>
      )}
      {live && <Live />}
    </motion.div>
  )
}

/** 没加入的频道：只显示头像，不显示说话特效 */
function AvatarStack({ ids }: { ids: string[] }) {
  return (
    <span className="flex items-center">
      {ids.slice(0, 3).map((id, i) => (
        <span key={id} className={cx('relative rounded-full ring-2 ring-shell', i > 0 && '-ml-1.5')}>
          <Avatar p={person(id)} size={20} />
        </span>
      ))}
      {ids.length > 3 && <span className="relative -ml-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-[#e4e1dc] px-1.5 font-mono text-[10px] font-semibold text-sub ring-2 ring-shell">+{ids.length - 3}</span>}
    </span>
  )
}

/**
 * 语音频道：
 * - 自己在的频道是一张浮起的卡片（切换频道时卡片会滑过去）
 * - 别人的频道收成一行 + 头像堆叠；点开是平的浅框，最多列 5 人，可以加入；不显示说话特效
 * - 没人的频道是普通一行，点一下直接加入
 */
function VoiceChannel(props: {
  name: string; mine: boolean; ppl: string[]; start: number; now: number; speaking: Set<string>; muted: boolean; deaf: boolean
  sharing: boolean; stage: boolean; onOpen: () => void
  open: boolean; onToggle: () => void; onJoin: () => void
}) {
  const { mine, ppl, open } = props
  const [all, setAll] = useState(false)
  useEffect(() => { if (!open) setAll(false) }, [open])
  const busy = ppl.length > 0
  const shown = all ? ppl : ppl.slice(0, 5)
  const meta = <span className="font-mono text-[11px] text-faint tabular-nums">{ppl.length} 人 · {clock(props.now - props.start)}</span>
  return (
    <div className={cx('relative mt-1', mine && 'pb-1.5')}>
      {mine && <motion.div layoutId="voice-card" transition={spring} className="raised absolute inset-0 rounded-[14px]" />}
      <motion.button whileTap={{ scale: 0.98 }} onClick={mine ? props.onOpen : busy ? props.onToggle : props.onJoin}
        className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
          mine ? 'font-semibold text-ink' : busy ? 'text-ink hover:bg-white/50' : 'text-sub hover:text-ink')}>
        <span className={mine ? 'text-rose' : 'text-faint'}><Volume2 size={16} /></span>
        <span className="flex-1 text-left">{props.name}</span>
        {mine && <span className={cx('font-mono text-[10.5px] transition-colors', props.stage ? 'text-rose-deep' : 'text-faint')}>{props.stage ? '通话中' : '打开'}</span>}
        <AnimatePresence initial={false}>
          {!mine && busy && !open && (
            <motion.span key="stack" initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 6 }} transition={soft}>
              <AvatarStack ids={ppl} />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
      {mine && (
        <div className="relative px-1">
          <div className="-mt-1.5 pb-1 pl-[38px]">{meta}</div>
          <AnimatePresence initial={false}>
            {ppl.map((id) => <VoiceRow key={id} id={id} speaking={props.speaking.has(id)} muted={props.muted} deaf={props.deaf} live={id === 'yuki' || (id === 'me' && props.sharing)} />)}
          </AnimatePresence>
        </div>
      )}
      <AnimatePresence initial={false}>
        {!mine && busy && open && (
          <motion.div key="flat" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
            <div className="mt-0.5 mb-1.5 ml-[22px] rounded-xl bg-white/30 p-1 ring-1 ring-[#e1ddd8] ring-inset">
              <div className="px-2.5 pt-1 pb-0.5">{meta}</div>
              <AnimatePresence initial={false}>
                {shown.map((id) => <VoiceRow key={id} id={id} speaking={false} muted={props.muted} live={id === 'yuki'} />)}
              </AnimatePresence>
              {!all && ppl.length > 5 && (
                <button onClick={() => setAll(true)} className="flex h-7 w-full items-center rounded-lg px-2.5 font-mono text-[11.5px] text-rose-deep hover:bg-rose/[0.08]">+ 还有 {ppl.length - 5} 人</button>
              )}
              <motion.button whileTap={{ scale: 0.97 }} onClick={props.onJoin}
                className="mt-1 flex h-7 w-full items-center justify-center rounded-[9px] bg-rose-soft text-[12px] font-semibold text-rose-deep hover:bg-[#f8d5de]">加入</motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ---------- channels ---------- */

function ChannelPanel(props: {
  channel: string; setChannel: (id: string) => void; unread: Record<string, number>
  voice: string | null; joinVoice: (id: string) => void; leaveVoice: () => void
  muted: boolean; setMuted: (v: boolean) => void; deaf: boolean; setDeaf: (v: boolean) => void; speaking: Set<string>
  starts: Record<string, number>; markStart: (id: string) => void; openStage: () => void; stage: boolean
  sharing: boolean; setSharing: (v: boolean) => void; openSettings: () => void; openServer: (p: ServerPage) => void
  serverName: string; onAction: (a: 'channel' | 'category' | 'notify' | 'leave') => void
  onPerms: (t: { type: 'channel' | 'category'; id: string }) => void
}) {
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const perms = usePerms()
  const [openVoice, setOpenVoice] = useState<Record<string, boolean>>({})
  const [nowMs, setNowMs] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 1000); return () => clearInterval(t) }, [])
  const join = (id: string) => {
    if (!voiceRooms[id].ppl.length) props.markStart(id)
    setOpenVoice((o) => ({ ...o, [id]: false })); props.joinVoice(id)
  }
  const voiceName = categories.flatMap((c) => c.channels).find((c) => c.id === props.voice)?.name
  const voiceCount = props.voice ? voiceRooms[props.voice].ppl.length + 1 : 0
  return (
    <aside className="flex w-[252px] shrink-0 flex-col gap-3 px-3 pt-2 pb-3">
      <ServerMenu onOpen={props.openServer} onAction={props.onAction}><ServerHeader name={props.serverName} /></ServerMenu>

      <div className="-mx-1 flex-1 overflow-y-auto px-1">
        <LayoutGroup id="channels">
          {categories.map((cat) => (
            <div key={cat.id} className="mb-2">
              <div role="button" tabIndex={0} onClick={() => setClosed((c) => ({ ...c, [cat.id]: !c[cat.id] }))} className="group/cat w-full cursor-pointer">
                <Label right={<span className="flex items-center gap-1">
                  <Tip label="分类权限"><span role="button" aria-label={`${cat.name} 分类权限`} onClick={(e) => { e.stopPropagation(); props.onPerms({ type: 'category', id: cat.id }) }}
                    className="grid size-5 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover/cat:opacity-100 hover:bg-black/[0.06] hover:text-ink"><Settings2 size={12} /></span></Tip>
                  <motion.span animate={{ rotate: closed[cat.id] ? -90 : 0 }} transition={spring} className="text-faint"><ChevronDown size={13} /></motion.span>
                </span>}><span className="flex items-center gap-1">{catPrivate(cat.id, perms) && <Lock size={10} />}{cat.name}</span></Label>
              </div>
              <AnimatePresence initial={false}>
                {!closed[cat.id] && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden px-0.5 pb-1">
                    {cat.channels.map((ch) => {
                      if (ch.kind === 'voice') {
                        const mine = props.voice === ch.id
                        return <VoiceChannel key={ch.id} name={ch.name} mine={mine} ppl={mine ? ['me', ...voiceRooms[ch.id].ppl] : voiceRooms[ch.id].ppl}
                          start={props.starts[ch.id]} now={nowMs} sharing={props.sharing} stage={props.stage} onOpen={props.openStage} speaking={props.speaking} muted={props.muted} deaf={props.deaf}
                          open={!!openVoice[ch.id]} onToggle={() => setOpenVoice((o) => ({ ...o, [ch.id]: !o[ch.id] }))} onJoin={() => join(ch.id)} />
                      }
                      const on = props.channel === ch.id
                      const n = props.unread[ch.id] ?? 0
                      return (
                        <div key={ch.id}>
                          <motion.button whileTap={{ scale: 0.98 }} onClick={() => props.setChannel(ch.id)}
                            className={cx('group/ch relative mt-1 flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
                              on ? 'font-semibold text-ink' : n ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                            {props.channel === ch.id && <motion.div layoutId="ch-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                            <span className={cx('relative', on ? 'text-rose' : 'text-faint')}><Hash size={16} /></span>
                            <span className="relative flex flex-1 items-center gap-1.5 text-left">{ch.name}{isPrivate(ch.id, perms) && <Lock size={11} className="text-faint" />}</span>
                            <span role="button" aria-label={`${ch.name} 频道权限`} onClick={(e) => { e.stopPropagation(); props.onPerms({ type: 'channel', id: ch.id }) }}
                              className="relative grid size-6 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover/ch:opacity-100 hover:bg-black/[0.06] hover:text-ink"><Settings2 size={13} /></span>
                            <AnimatePresence>
                              {n > 0 && (
                                <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring}
                                  className="relative rounded-md bg-rose-soft px-1.5 font-mono text-[11px] font-bold text-rose-deep"><Roll value={n} /></motion.span>
                              )}
                            </AnimatePresence>
                          </motion.button>
                        </div>
                      )
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </LayoutGroup>
      </div>

      {/* 语音设备卡 */}
      <AnimatePresence>
        {props.voice && (
          <motion.div initial={{ opacity: 0, y: 20, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, y: 20, height: 0 }} transition={soft} className="shrink-0">
            <div className="raised rounded-[20px] p-2.5">
              <div className="lcd rounded-[14px] px-3 py-2.5">
                <div className="mb-2 flex items-center justify-between font-mono text-[10.5px]">
                  <span className="flex items-center gap-1.5 text-mint"><span className="size-1.5 animate-pulse rounded-full bg-mint" />已连接</span>
                  <span className="text-faint">DFN · 48kHz</span>
                </div>
                <DotWave live={!props.muted && props.speaking.size > 0} />
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-[13px] font-semibold">{voiceName}</span>
                  <span className="font-mono text-[18px] leading-none font-bold text-rose"><Roll value={voiceCount} /><span className="text-[11px]">人</span></span>
                </div>
              </div>
              <div className="mt-2.5 flex justify-between gap-1.5">
                <Key label={props.muted ? '取消静音' : '静音'} on={props.muted} led={props.muted} onClick={() => props.setMuted(!props.muted)} size={36}>
                  {props.muted ? <MicOff size={17} /> : <Mic size={17} />}
                </Key>
                <Key label={props.deaf ? '开启声音' : '关闭声音'} on={props.deaf} led={props.deaf} onClick={() => props.setDeaf(!props.deaf)} size={36}>
                  {props.deaf ? <HeadphoneOff size={17} /> : <Headphones size={17} />}
                </Key>
                <Key label={props.sharing ? '停止共享' : '共享屏幕'} on={props.sharing} led={props.sharing} onClick={() => props.setSharing(!props.sharing)} size={36}><MonitorUp size={17} /></Key>
                <Key label="断开" tone="rose" onClick={props.leaveVoice} size={36}><PhoneOff size={17} /></Key>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex shrink-0 items-center gap-2.5 px-1">
        <Avatar p={people.me} size={34} speaking={props.speaking.has('me')} />
        <div className="flex-1 leading-tight">
          <div className="text-[13.5px] font-semibold">岛风</div>
          <div className="font-mono text-[10.5px] text-faint">#0721 · 在线</div>
        </div>
        <Key label="设置" onClick={props.openSettings}><motion.span whileHover={{ rotate: 90 }} transition={spring} className="inline-flex"><Settings size={17} /></motion.span></Key>
      </div>
    </aside>
  )
}

/* ---------- messages ---------- */

const item = 'flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-ink outline-none select-none transition-colors data-highlighted:bg-rose-soft data-highlighted:text-rose-deep'

function MessageMenu({ children, onReply, onDelete, onReact, mine, saved, onSave }: { children: ReactNode; onReply: () => void; onDelete: () => void; onReact: (e: string) => void; mine: boolean; saved: boolean; onSave: () => void }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="outline-none">
          <ContextMenu.Popup className="raised w-56 origin-[var(--transform-origin)] rounded-[18px] p-2 outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.25)] data-starting-style:scale-[0.85] data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="well mb-2 flex justify-between rounded-[13px] p-1">
              {['👍', '❤️', '😂', '🎉', '👀'].map((e) => (
                <ContextMenu.Item key={e} onClick={() => onReact(e)} className="grid size-8 place-items-center rounded-[10px] text-[17px] outline-none transition-transform duration-150 data-highlighted:scale-125">{e}</ContextMenu.Item>
              ))}
            </div>
            <ContextMenu.Item className={item} onClick={onReply}><Reply size={15} />回复</ContextMenu.Item>
            {mine && <ContextMenu.Item className={item}><Pencil size={15} />编辑</ContextMenu.Item>}
            <ContextMenu.Item className={item}><Copy size={15} />复制文字</ContextMenu.Item>
            <ContextMenu.Item className={item} onClick={onSave}><Bookmark size={15} className={saved ? 'fill-current' : ''} />{saved ? '取消保存' : '保存消息'}</ContextMenu.Item>
            <ContextMenu.Item className={item}><Pin size={15} />置顶消息</ContextMenu.Item>
            <ContextMenu.Item className={item}><Link2 size={15} />复制消息链接</ContextMenu.Item>
            <ContextMenu.Separator className="mx-2 my-1.5 h-px bg-[#dcd9d4]" />
            <ContextMenu.Item className={cx(item, 'text-rose-deep data-highlighted:bg-rose data-highlighted:text-white')} onClick={onDelete}><Trash2 size={15} />删除消息</ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function Reaction({ r, onToggle }: { r: { emoji: string; count: number; mine?: boolean }; onToggle: () => void }) {
  return (
    <motion.button layout onClick={onToggle} whileTap={{ scale: 0.9 }} transition={spring}
      className={cx('flex h-7 items-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] transition-[background,box-shadow]', r.mine ? 'pressed text-rose-deep ring-1 ring-rose/40' : 'bg-card text-sub ring-1 ring-black/[0.06] hover:ring-black/15')}>
      <span>{r.emoji}</span>
      <Roll value={r.count} className="font-mono text-[11.5px] font-bold" />
    </motion.button>
  )
}

/** 图片：加载中点阵滚动 + 扫光 + 百分比，加载完淡入 */
function ImageCard({ label, seed }: { label: string; seed: string }) {
  const [pct, setPct] = useState(0)
  const [run, setRun] = useState(0)
  const done = pct >= 100
  useEffect(() => {
    setPct(0)
    let v = 0
    const t = setInterval(() => {
      v = Math.min(100, v + 1.5 + Math.random() * 4)
      setPct(Math.round(v))
      if (v >= 100) clearInterval(t)
    }, 120)
    return () => clearInterval(t)
  }, [run])
  return (
    <motion.div whileHover={{ y: -2 }} transition={soft} className="raised group/img relative mt-2 h-[176px] w-[312px] overflow-hidden rounded-[18px]">
      <AnimatePresence>
        {!done && (
          <motion.div key="loading" className="absolute inset-0" exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
            <DotTwinkle className="absolute inset-0 size-full" />
          </motion.div>
        )}
      </AnimatePresence>
      {done && (
        <motion.img src={scene(seed)} alt={label} draggable={false} className="absolute inset-0 size-full object-cover"
          initial={{ opacity: 0, scale: 1.04, filter: 'blur(8px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }} />
      )}
      <div className="absolute inset-x-3 bottom-3 flex items-center justify-between">
        <span className="lcd rounded-lg px-2 py-1 font-mono text-[10.5px] text-sub">
          {done ? <>IMG · {label}</> : <>加载中 <span className="inline-block w-[3ch] text-right text-rose-deep tabular-nums">{pct}%</span></>}
        </span>
        {done && (
          <button onClick={() => setRun((r) => r + 1)} className="rounded-lg bg-white/85 px-2 py-1 font-mono text-[10.5px] text-sub opacity-0 transition-opacity group-hover/img:opacity-100">重新加载</button>
        )}
      </div>
      {!done && <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/[0.04]"><motion.div className="h-full bg-rose" animate={{ width: pct + '%' }} transition={{ ease: 'easeOut', duration: 0.15 }} /></div>}
    </motion.div>
  )
}

function MessageRow({ m, onReact, onReply, onDelete, where, channel }: { m: Msg; onReact: (emoji: string) => void; onReply: () => void; onDelete: () => void; where: string; channel: string }) {
  const p = people[m.author]
  const isSaved = useSaved().some((s) => s.msg.id === m.id)
  const save = () => toggleSaved(m, where, channel)
  const reduce = useReducedMotion()
  return (
    <motion.div layout="position" initial={reduce ? false : { opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)', transition: { duration: 0.2 } }} transition={spring}>
      <MessageMenu onReply={onReply} onDelete={onDelete} onReact={onReact} mine={m.author === 'me'} saved={isSaved} onSave={save}>
        <div className="group relative flex gap-3.5 rounded-2xl px-4 py-2.5 transition-colors hover:bg-white/45">
          <Avatar p={p} size={38} />
          <div className="min-w-0 flex-1">
            {m.reply && <div className="mb-1 flex items-center gap-1.5 text-[12px] text-faint"><Reply size={12} className="-scale-x-100" />{m.reply}</div>}
            <div className="flex h-5 items-center gap-2">
              <span className="text-[14px] leading-5 font-bold" style={{ color: nameInk[m.author] ?? '#2f2c2a' }}>{p.name}</span>
              <UserBadges id={m.author} />
              <span className="font-mono text-[10.5px] leading-none text-faint">{m.time}</span>
              {isSaved && <Bookmark size={12} className="fill-rose text-rose" />}
            </div>
            {m.text && <div className="mt-0.5 text-[14.5px] leading-relaxed text-[#3a3633]"><RichText text={m.text} /></div>}
            {m.code && <pre className="lcd mt-2 max-w-xl rounded-xl px-3.5 py-2.5 font-mono text-[12px] text-rose-deep">{m.code}</pre>}
            {m.image && <ImageCard label={m.image} seed={m.id} />}
            {m.reactions && m.reactions.length > 0 && (
              <motion.div layout className="mt-2 flex flex-wrap gap-1.5">
                {m.reactions.map((r) => <Reaction key={r.emoji} r={r} onToggle={() => onReact(r.emoji)} />)}
              </motion.div>
            )}
          </div>
          <div className="raised pointer-events-none absolute -top-3.5 right-4 flex translate-y-1 gap-1 rounded-[13px] p-1 opacity-0 transition-all duration-200 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100">
            <Key label="添加回应" size={28} onClick={() => onReact('👍')}><SmilePlus size={15} /></Key>
            <Key label="回复" size={28} onClick={onReply}><Reply size={15} /></Key>
            <Key label={isSaved ? '取消保存' : '保存'} size={28} on={isSaved} onClick={save}><Bookmark size={15} className={isSaved ? 'fill-current' : ''} /></Key>
            <Key label="置顶" size={28}><Pin size={15} /></Key>
          </div>
        </div>
      </MessageMenu>
    </motion.div>
  )
}

function Typing({ who }: { who: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="flex h-6 items-center gap-2 px-6 text-[12.5px] text-faint">
      <span className="flex gap-[3px]">
        {[0, 1, 2].map((i) => <motion.i key={i} className="block size-[4px] rounded-full bg-rose" animate={{ opacity: [0.25, 1, 0.25] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}
      </span>
      <b className="font-semibold text-sub">{who}</b>正在输入…
    </motion.div>
  )
}

/* ---------- chat ---------- */

function Segmented({ value, set, options }: { value: string; set: (v: string) => void; options: string[] }) {
  return (
    <div className="well flex rounded-[13px] p-1">
      {options.map((o) => (
        <button key={o} onClick={() => set(o)} className={cx('relative h-7 px-3.5 text-[12.5px] font-semibold transition-colors', value === o ? 'text-ink' : 'text-faint hover:text-sub')}>
          {value === o && <motion.div layoutId="seg" transition={spring} className="raised absolute inset-0 rounded-[10px]" />}
          <span className="relative">{o}</span>
        </button>
      ))}
    </div>
  )
}

/* ---------- emoji panel ---------- */

const emojiSets: { k: string; label: string; list: string[] }[] = [
  { k: 'recent', label: '常用', list: ['👍', '😆', '🔥', '🎮', '👌', '😭', '🥳', '❤️', '😎', '🤔', '🙏', '✨'] },
  { k: 'face', label: '表情', list: ['😀', '😃', '😄', '😁', '😆', '🥹', '😅', '😂', '🤣', '😊', '😇', '🙂', '😉', '😌', '😍', '🥰', '😘', '😋', '😛', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🥸', '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '😣', '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰', '😥', '😓', '🤗', '🤭', '🫡', '🤫', '🫠', '😴'] },
  { k: 'hand', label: '手势', list: ['👍', '👎', '👌', '🤌', '✌️', '🤞', '🫰', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇', '☝️', '👋', '🤚', '🖐️', '✋', '👏', '🙌', '🫶', '👐', '🤝', '🙏', '💪'] },
  { k: 'thing', label: '物品', list: ['🎮', '🕹️', '🎧', '🎤', '📷', '💻', '⌨️', '🖱️', '📱', '🔋', '💡', '🔥', '✨', '⭐', '🌙', '☕', '🍜', '🍰', '🍺', '🎉', '🎁', '🏆', '⚓', '🚢'] },
]

function EmojiPanel({ onPick, onClose }: { onPick: (e: string) => void; onClose: () => void }) {
  const [k, setK] = useState('recent')
  const [hover, setHover] = useState('👍')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('[aria-label="表情"]')) onClose() }
    window.addEventListener('mousedown', off); return () => window.removeEventListener('mousedown', off)
  }, [onClose])
  const set = emojiSets.find((s) => s.k === k)!
  return (
    <motion.div ref={ref} initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.97 }} transition={{ duration: 0.16 }}
      className="raised absolute right-4 bottom-full z-10 mb-2 w-[352px] origin-bottom-right rounded-[22px] p-2">
      <div className="well mb-2 flex h-9 items-center gap-2 rounded-[11px] px-3 text-[12.5px] text-faint"><Search size={14} />搜索表情</div>
      <LayoutGroup id="emoji-tabs">
        <div className="mb-1.5 flex gap-1 px-0.5">
          {emojiSets.map((s) => (
            <button key={s.k} onMouseDown={(e) => e.preventDefault()} onClick={() => setK(s.k)} className={cx('relative h-7 rounded-[9px] px-2.5 text-[12px] font-semibold', k === s.k ? 'text-rose-deep' : 'text-sub hover:text-ink')}>
              {k === s.k && <motion.span layoutId="emoji-tab" transition={spring} className="absolute inset-0 rounded-[9px] bg-rose-soft" />}
              <span className="relative">{s.label}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>
      <div className="grid h-[200px] grid-cols-8 content-start gap-0.5 overflow-y-auto">
        {set.list.map((e, i) => (
          <motion.button key={k + i} onMouseDown={(ev) => ev.preventDefault()} onClick={() => onPick(e)} onMouseEnter={() => setHover(e)} whileHover={{ scale: 1.2 }} whileTap={{ scale: 0.9 }} transition={spring}
            className="grid size-10 place-items-center rounded-[10px] text-[22px] hover:bg-rose-soft/60">{e}</motion.button>
        ))}
      </div>
      <div className="lcd mt-2 flex h-10 items-center gap-2.5 rounded-[12px] px-3">
        <span className="text-[20px]">{hover}</span>
        <span className="font-mono text-[11px] text-faint">点一下插入 · 输入框里按 Esc 关闭</span>
      </div>
    </motion.div>
  )
}

/** 消息正文：@提及 显示成樱粉小标签 */
function RichText({ text }: { text: string }) {
  return <>{text.split(/(@\S+)/).map((part, i) => part.startsWith('@') ? <span key={i} className="rounded-md bg-rose-soft px-1 font-semibold text-rose-deep">{part}</span> : part)}</>
}

function Chat(props: { channelId: string; messages: Msg[]; setMessages: (fn: (m: Msg[]) => Msg[]) => void; showMembers: boolean; setShowMembers: (v: boolean) => void; typing: string | null; dm?: Person; onNotify?: (target: string) => void }) {
  const ch = categories.flatMap((c) => c.channels).find((c) => c.id === props.channelId)
  const dm = props.dm
  const title = dm ? dm.name : ch!.name
  const topic = dm ? (dm.game ? `正在玩 ${dm.game.name}` : dm.activity ?? '') : ch!.topic
  const [panel, setPanel] = useState(false)
  const [files, setFiles] = useState<{ name: string; size: string }[]>([])
  const [drag, setDrag] = useState(0)
  const [mSel, setMSel] = useState(0)

  const [text, setText] = useState('')
  const [tab, setTab] = useState('消息')
  const [replyTo, setReplyTo] = useState<Msg | null>(null)
  const mention = /(^|\s)@(\S*)$/.exec(text)
  const mList = mention ? [{ id: 'all', name: '所有人', initial: '@' }, ...Object.values(people).filter((p) => p.id !== 'me')].filter((p) => p.name.includes(mention[2])).slice(0, 6) : []
  useEffect(() => setMSel(0), [mention?.[2]])
  const pickMention = (name: string) => { setText((t) => t.replace(/@(\S*)$/, '@' + name + ' ')); inputRef.current?.focus() }
  useEffect(() => { setPanel(false); setFiles([]); setReplyTo(null) }, [props.channelId])
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }) }, [props.messages.length, props.typing])

  const send = () => {
    const t = text.trim(); if (!t && !files.length) return
    props.setMessages((ms) => [...ms, { id: crypto.randomUUID(), author: 'me', time: now(), text: t, image: files[0]?.name, reply: replyTo ? `${people[replyTo.author].name}：${replyTo.text.slice(0, 14)}…` : undefined }])
    setText(''); setReplyTo(null); setFiles([]); setPanel(false)
  }
  const react = (id: string, emoji: string) => props.setMessages((ms) => ms.map((m) => {
    if (m.id !== id) return m
    const rs = [...(m.reactions ?? [])]; const i = rs.findIndex((r) => r.emoji === emoji)
    if (i < 0) rs.push({ emoji, count: 1, mine: true }); else rs[i] = { ...rs[i], mine: !rs[i].mine, count: rs[i].count + (rs[i].mine ? -1 : 1) }
    return { ...m, reactions: rs.filter((r) => r.count > 0) }
  }))

  return (
    <main className="flex min-w-0 flex-1 flex-col py-2"
      onDragEnter={(e) => { e.preventDefault(); setDrag((d) => d + 1) }} onDragLeave={() => setDrag((d) => Math.max(0, d - 1))}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); setDrag(0); const f = [...e.dataTransfer.files].map((x) => ({ name: x.name, size: (x.size / 1048576).toFixed(1) + ' MB' })); setFiles((fs) => [...fs, ...(f.length ? f : [{ name: '拖进来的文件.png', size: '1.2 MB' }])]) }}>
      <div className="raised relative flex min-h-0 flex-1 flex-col rounded-[26px]">
        <AnimatePresence>
          {drag > 0 && (
            <motion.div key="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
              className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-[26px] bg-[#fbfaf8]/85 backdrop-blur-[3px]">
              <motion.div initial={{ scale: 0.94 }} animate={{ scale: 1 }} transition={spring} className="relative grid h-[220px] w-[360px] place-items-center overflow-hidden rounded-[26px] border-2 border-dashed border-rose/60">
                <div className="dots-rose absolute inset-0 opacity-25" />
                <div className="relative text-center">
                  <motion.div animate={{ y: [0, -6, 0] }} transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }} className="mx-auto grid size-14 place-items-center rounded-[18px] bg-rose text-white"><Paperclip size={24} /></motion.div>
                  <div className="mt-3 text-[16px] font-bold">松手上传</div>
                  <div className="mt-1 text-[12.5px] text-sub">发送到 {dm ? '@' + dm.name : '#' + title}</div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
        <header className="flex h-16 shrink-0 items-center gap-3 px-6">
          {dm ? <Avatar p={dm} size={36} /> : <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose"><Hash size={18} /></div>}
          <AnimatePresence mode="wait">
            <motion.div key={props.channelId} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }} className="leading-tight">
              <div className="text-[16px] font-bold">{title}</div>
              <div className="text-[12px] text-faint">{topic}</div>
            </motion.div>
          </AnimatePresence>
          <div className="flex-1" />
          <Segmented value={tab} set={setTab} options={['消息', '文件', '置顶']} />
          <Key label="通知设置" side="bottom" onClick={() => props.onNotify?.(dm ? '@' + title : '#' + title)}><Bell size={16} /></Key>
          <Key label={props.showMembers ? '隐藏成员' : '显示成员'} side="bottom" on={props.showMembers} onClick={() => props.setShowMembers(!props.showMembers)}><Users size={16} /></Key>
        </header>
        
        <div ref={listRef} className="flex flex-1 flex-col overflow-y-auto px-2 pb-2 [mask-image:linear-gradient(180deg,transparent,#000_28px)]">
          <div className="flex-1" />
          <AnimatePresence mode="wait">
            <motion.div key={props.channelId} initial={{ opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -18 }} transition={{ duration: 0.2 }}>
              <div className="relative mx-4 mt-5 mb-3 overflow-hidden rounded-[20px] px-5 py-5">
                <div className="dots-ink fade-l absolute inset-0" />
                <div className="relative">
                  {dm ? (
                    <>
                      <Avatar p={dm} size={64} />
                      <div className="mt-3 text-[26px] leading-none font-extrabold tracking-tight" style={{ color: nameInk[dm.id] }}>{dm.name}</div>
                      <div className="mt-2 text-[13px] text-sub">这是你和 {dm.name} 私信的开始。</div>
                    </>
                  ) : (
                    <>
                      <div className="text-[34px] leading-none font-extrabold tracking-tight text-rose">#{title}</div>
                      <div className="mt-2 text-[13px] text-sub">频道从这里开始。右键消息试试新菜单，Ctrl K 快速跳转。</div>
                    </>
                  )}
                </div>
              </div>
              <div className="px-4"><Label>今天</Label></div>
              <AnimatePresence initial={false}>
                {props.messages.map((m) => (
                  <MessageRow key={m.id} m={m} where={dm ? '@' + dm.name : title} channel={props.channelId} onReact={(e) => react(m.id, e)} onReply={() => { setReplyTo(m); inputRef.current?.focus() }}
                    onDelete={() => props.setMessages((ms) => ms.filter((x) => x.id !== m.id))} />
                ))}
              </AnimatePresence>
            </motion.div>
          </AnimatePresence>
        </div>

        <AnimatePresence>{props.typing && <Typing who={props.typing} />}</AnimatePresence>

        <div className="relative px-4 pt-1 pb-4">
          <AnimatePresence>
            {mList.length > 0 && (
              <motion.div key="mention" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.14 }}
                className="raised absolute bottom-full left-4 z-10 mb-2 w-[300px] rounded-[18px] p-1.5">
                <div className="px-2.5 pt-1 pb-1.5 font-mono text-[10.5px] tracking-wider text-faint">提及成员 · ↑↓ 选择 · Tab 确认</div>
                {mList.map((p, i) => (
                  <button key={p.id} onMouseDown={(e) => { e.preventDefault(); pickMention(p.name) }} onMouseEnter={() => setMSel(i)}
                    className={cx('flex h-10 w-full items-center gap-2.5 rounded-[12px] px-2.5 text-left text-[13.5px]', i === mSel ? 'bg-rose-soft text-rose-deep' : 'text-ink')}>
                    {p.id === 'all' ? <span className="grid size-7 place-items-center rounded-full bg-rose text-[13px] font-bold text-white">@</span> : <Avatar p={people[p.id]} size={28} />}
                    <span className="flex-1 font-semibold">{p.name}</span>
                    <span className="font-mono text-[11px] text-faint">{p.id === 'all' ? '通知频道里所有人' : '@' + p.id}</span>
                  </button>
                ))}
              </motion.div>
            )}
            {panel && <EmojiPanel key="emoji" onPick={(e) => { setText((t) => t + e); inputRef.current?.focus() }} onClose={() => setPanel(false)} />}
          </AnimatePresence>
          <motion.div layout transition={soft} className="well overflow-hidden rounded-[18px] transition-shadow focus-within:shadow-[0_0_0_1.5px_#e0567a,0_0_0_5px_rgb(224_86_122/.12)]">
            <AnimatePresence initial={false}>
              {replyTo && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft}>
                  <div className="flex items-center gap-2 px-4 pt-2.5 text-[12.5px] text-faint">
                    <Reply size={13} />回复 <b className="font-semibold text-sub">{people[replyTo.author].name}</b><span className="truncate">{replyTo.text}</span>
                    <button aria-label="取消回复" onClick={() => setReplyTo(null)} className="ml-auto rounded p-0.5 hover:bg-black/5"><X size={14} /></button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            <AnimatePresence initial={false}>
              {files.length > 0 && (
                <motion.div key="files" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft}>
                  <div className="flex flex-wrap gap-2 px-3 pt-3">
                    {files.map((f, i) => (
                      <motion.div key={f.name + i} layout initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="raised flex items-center gap-2.5 rounded-[14px] py-2 pr-2 pl-2.5">
                        <img src={scene(f.name)} alt="" className="size-10 rounded-[9px] object-cover" />
                        <div className="leading-tight"><div className="max-w-[180px] truncate text-[12.5px] font-semibold">{f.name}</div><div className="font-mono text-[10.5px] text-faint">{f.size}</div></div>
                        <button aria-label="移除" onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))} className="grid size-6 place-items-center rounded-md text-faint hover:bg-black/5 hover:text-ink"><X size={14} /></button>
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="flex min-h-[52px] items-center gap-1.5 px-2">
              <Key label="上传文件（也可以直接拖进来）" size={34} onClick={() => setFiles((fs) => [...fs, { name: `截图_${fs.length + 1}.png`, size: '2.4 MB' }])}><Paperclip size={16} /></Key>
              <label className="flex flex-1"><span className="sr-only">消息</span>
                <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (mList.length) {
                      if (e.key === 'ArrowDown') { e.preventDefault(); setMSel((i) => (i + 1) % mList.length); return }
                      if (e.key === 'ArrowUp') { e.preventDefault(); setMSel((i) => (i - 1 + mList.length) % mList.length); return }
                      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(mList[mSel].name); return }
                    }
                    if (e.key === 'Escape') setPanel(false)
                    if (e.key === 'Enter') send()
                  }}
                  placeholder={dm ? `给 @${dm.name} 发消息` : `给 #${title} 发消息`} className="h-[52px] flex-1 bg-transparent px-2 text-[14.5px] outline-none placeholder:text-faint" />
              </label>
              <Key label="提及" size={34} onClick={() => { setText((t) => t + (t && !t.endsWith(' ') ? ' ' : '') + '@'); inputRef.current?.focus() }}><AtSign size={16} /></Key>
              <Key label="表情" size={34} on={panel} onClick={() => setPanel(!panel)}><Smile size={16} /></Key>
              <motion.div animate={{ scale: text.trim() || files.length ? 1 : 0.85, opacity: text.trim() || files.length ? 1 : 0.45 }} transition={spring}>
                <Key label="发送" tone="rose" size={36} onClick={send}><ArrowUp size={18} strokeWidth={2.4} /></Key>
              </motion.div>
            </div>
          </motion.div>
        </div>
      </div>
    </main>
  )
}

/* ---------- members ---------- */

function Members({ speaking }: { speaking: Set<string> }) {
  const [t0] = useState(Date.now())
  const [nowMs, setNowMs] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 15000); return () => clearInterval(t) }, [])
  const groups = [{ t: '管理员', ids: ['me'] }, { t: '在线', ids: ['yuki', 'shigure', 'yuudachi'] }, { t: '离线', ids: ['hibiki', 'ikazuchi'] }]
  return (
    <motion.aside aria-label="成员" initial={{ width: 0, opacity: 0 }} animate={{ width: 236, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={soft} className="shrink-0 overflow-hidden">
      <div className="w-[236px] px-3 pt-3">
        {groups.map((g) => (
          <div key={g.t} className="mb-2">
            <Label right={<span className="font-mono text-[11px] text-faint">{String(g.ids.length).padStart(2, '0')}</span>}>{g.t}</Label>
            {g.ids.map((id, i) => {
              const p = people[id]
              return (
                <motion.div key={id} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ ...soft, delay: 0.05 * i }}>
                <ProfilePopover p={p} speaking={speaking.has(id)}
                  className={cx('flex h-12 w-full items-center gap-3 rounded-2xl px-2 text-left transition-[background,box-shadow] outline-none hover:bg-black/[0.04] data-[popup-open]:bg-rose-soft/60', p.status === 'offline' && 'opacity-55')}>
                  <Avatar p={p} size={32} speaking={speaking.has(id)} />
                  <div className="min-w-0 leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-semibold" style={{ color: nameInk[id] }}>{p.name}</span>
                      <UserBadges id={id} size={14} />
                    </div>
                    {p.game ? (
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-faint" title={`正在玩 ${p.game.name}`}>
                        <GameIcon id={p.game.id} size={14} />
                        <span className="truncate">正在玩 <span className="font-semibold text-sub">{p.game.name}</span></span>
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums">{played(p.game.ago + (nowMs - t0) / 1000)}</span>
                      </div>
                    ) : p.activity && <div className="truncate text-[11.5px] text-faint">{p.activity}</div>}
                  </div>
                </ProfilePopover>
                </motion.div>
              )
            })}
          </div>
        ))}
      </div>
    </motion.aside>
  )
}

/* ---------- palette ---------- */

function Palette({ open, setOpen, go }: { open: boolean; setOpen: (v: boolean) => void; go: (id: string) => void }) {
  const [q, setQ] = useState(''); const [sel, setSel] = useState(0)
  const items = useMemo(() => {
    const chs = categories.flatMap((c) => c.channels).map((c) => ({ id: c.id, label: c.name, sub: '岛风的小窝', kind: c.kind as string }))
    const ps = Object.values(people).map((p) => ({ id: 'p:' + p.id, label: p.name, sub: '成员', kind: 'person' }))
    return [...chs, ...ps].filter((i) => !q || i.label.includes(q))
  }, [q])
  useEffect(() => { setSel(0) }, [q]); useEffect(() => { if (!open) setQ('') }, [open])
  const pick = (id: string) => { if (!id.startsWith('p:')) go(id); setOpen(false) }
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#d9d6d1]/50 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="raised fixed top-[16%] left-1/2 w-[560px] -translate-x-1/2 rounded-[24px] p-2.5 transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">快速跳转</Dialog.Title>
          <div className="well flex items-center gap-3 rounded-[16px] px-4">
            <Search size={18} className="text-faint" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="跳转到频道或成员…"
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)) }
                if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
                if (e.key === 'Enter' && items[sel]) pick(items[sel].id)
              }} className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
            <span className="rounded-md bg-black/[0.05] px-1.5 font-mono text-[10.5px] text-sub">Esc</span>
          </div>
          <div className="mt-2 max-h-80 overflow-y-auto px-0.5 pb-0.5">
            {items.length === 0 && <div className="py-10 text-center font-mono text-[12px] text-faint">NO MATCH · 没有找到</div>}
            {items.map((it, i) => (
              <button key={it.id} onMouseEnter={() => setSel(i)} onClick={() => pick(it.id)} className="relative mt-1 flex h-11 w-full items-center gap-3 rounded-[14px] px-3.5 text-left text-[14px]">
                {sel === i && <motion.div layoutId="pal" transition={spring} className="raised absolute inset-0 rounded-[14px]" />}
                <span className={cx('relative', sel === i ? 'text-rose' : 'text-faint')}>{it.kind === 'voice' ? <Volume2 size={16} /> : it.kind === 'person' ? <AtSign size={16} /> : <Hash size={16} />}</span>
                <span className="relative font-medium">{it.label}</span>
                <span className="relative ml-auto text-[12px] text-faint">{it.sub}</span>
                {sel === i && <motion.span initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} className="relative font-mono text-[10.5px] text-rose">↵</motion.span>}
              </button>
            ))}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/* ---------- native toast preview ---------- */

function NativeToast({ show, onOpen, onClose }: { show: boolean; onOpen: () => void; onClose: () => void }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div initial={{ x: 400, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 400, opacity: 0 }} transition={soft}
          className="fixed right-5 bottom-5 z-50 w-[360px] rounded-[10px] bg-[#f3f3f3] p-3.5 text-[#1b1b1b] shadow-[0_12px_40px_rgb(0_0_0/.22)] ring-1 ring-black/10" style={{ fontFamily: "'Segoe UI','Microsoft YaHei UI',sans-serif" }}>
          <div className="mb-2 flex items-center gap-2 text-[12px] text-black/60">
            <span className="font-mono text-[13px] font-extrabold text-rose">S</span>Stoat
            <span className="ml-auto text-[10.5px] text-black/40">Windows 系统通知预览</span>
            <button aria-label="关闭通知" onClick={onClose} className="rounded p-0.5 hover:bg-black/5"><X size={13} /></button>
          </div>
          <button onClick={onOpen} className="flex w-full gap-3 text-left">
            <Avatar p={people.yuudachi} size={40} />
            <div><div className="text-[13.5px] font-semibold">夕立 · #截图分享</div><div className="text-[13px] text-black/70">刚拍到的，快来看！</div></div>
          </button>
          <div className="mt-3 flex gap-2">
            <button onClick={onOpen} className="h-8 flex-1 rounded-md bg-black/5 text-[12.5px] hover:bg-black/10">查看</button>
            <button onClick={onClose} className="h-8 flex-1 rounded-md bg-black/5 text-[12.5px] hover:bg-black/10"><Check size={13} className="mr-1 inline" />标为已读</button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/* ---------- app ---------- */

export default function App() {
  const [server, setServer] = useState('nest')
  const [channel, setChannel] = useState('general')
  const [msgs, setMsgs] = useState(initialMessages)
  const [unread, setUnread] = useState<Record<string, number>>({ shots: 1 })
  const [voice, setVoice] = useState<string | null>('v-game')
  const [muted, setMuted] = useState(false)
  const [deaf, setDeaf] = useState(false)
  const [showMembers, setShowMembers] = useState(true)
  const [palette, setPalette] = useState(false)
  const [typing, setTyping] = useState<string | null>(null)
  const [toast, setToast] = useState(false)
  const [speaking, setSpeaking] = useState<Set<string>>(new Set(['yuki']))
  const [ping, setPing] = useState(32)
  const [authed, setAuthed] = useState(false)
  const [home, setHome] = useState('friends')
  const [srvOpen, setSrvOpen] = useState(false)
  const [create, setCreate] = useState<'channel' | 'category' | null>(null)
  const [notify, setNotify] = useState<string | null>(null)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [left, setLeft] = useState<string[]>([])
  const [permT, setPermT] = useState<{ type: 'channel' | 'category'; id: string } | null>(null)
  const [, setVer] = useState(0)
  const serverName = servers.find((s) => s.id === server)?.name ?? ''
  const onAction = (a: 'channel' | 'category' | 'notify' | 'leave') => a === 'notify' ? setNotify(serverName) : a === 'leave' ? setLeaveOpen(true) : setCreate(a)
  const onCreate = ({ kind, name, cat, priv, roles }: { kind: 'text' | 'voice' | 'category'; name: string; cat: string; priv: boolean; roles: string[] }) => {
    const id = 'c' + Date.now()
    if (priv) makePrivate(kind === 'category' ? 'category' : 'channel', id, roles)
    if (kind === 'category') categories.push({ id, name, channels: [] })
    else {
      const c = categories.find((x) => x.name === cat) ?? categories[1]
      c.channels.push({ id, name, kind, topic: kind === 'text' ? '新建的频道' : undefined })
      if (kind === 'voice') voiceRooms[id] = { ppl: [], ago: 0 }
      else { setMsgs((m) => ({ ...m, [id]: [] })); goChannel(id) }
    }
    setVer((v) => v + 1)
  }
  const [srvPage, setSrvPage] = useState<ServerPage>('overview')
  const [dmUnread, setDmUnread] = useState<Record<string, number>>(() => Object.fromEntries(dms.map((d) => [d.id, d.unread ?? 0])))
  const openHome = (v: string) => { setHome(v); setDmUnread((u) => ({ ...u, [v]: 0 })) }
  const dmPerson = home.startsWith('dm-') ? people[home.slice(3)] : undefined
  const [stage, setStage] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [settings, setSettings] = useState(false)
  const [starts, setStarts] = useState(() => Object.fromEntries(Object.entries(voiceRooms).map(([id, r]) => [id, Date.now() - r.ago * 1000])))

  const goChannel = (id: string) => { setChannel(id); setStage(false); setUnread((u) => ({ ...u, [id]: 0 })); setToast(false) }
  const leave = () => { setVoice(null); setStage(false); setSharing(false) }
  const voiceName = categories.flatMap((c) => c.channels).find((c) => c.id === voice)?.name ?? ''

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p) }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); setSettings(true) }
    }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    const t = setInterval(() => {
      const s = new Set<string>()
      if (Math.random() > 0.4) s.add('yuki'); if (Math.random() > 0.6) s.add('shigure'); if (voice && !muted && !deaf && Math.random() > 0.65) s.add('me')
      for (const id of ['inazuma', 'kongou', 'akatsuki', 'haruna', 'mutsuki', 'yayoi', 'satsuki']) if (Math.random() > 0.75) s.add(id)
      setSpeaking(s); setPing(28 + Math.round(Math.random() * 9))
    }, 1500)
    return () => clearInterval(t)
  }, [voice, muted, deaf])
  useEffect(() => {
    const a = setTimeout(() => setTyping('时雨'), 2500)
    const b = setTimeout(() => { setTyping(null); setMsgs((m) => ({ ...m, general: [...m.general, { id: 'g-live', author: 'shigure', time: now(), text: '今晚九点老地方集合，记得开降噪 😆', reactions: [{ emoji: '👌', count: 1 }] }] })) }, 5200)
    const c = setTimeout(() => {
      setMsgs((m) => ({ ...m, shots: [...m.shots, { id: 's-live', author: 'yuudachi', time: now(), text: '刚拍到的，快来看！', image: '3840×2160' }] }))
      setUnread((u) => ({ ...u, shots: (u.shots ?? 0) + 1 })); setToast(true)
    }, 9000)
    const d = setTimeout(() => setToast(false), 17000)
    return () => [a, b, c, d].forEach(clearTimeout)
  }, [])

  if (!authed) return <Login onDone={() => setAuthed(true)} />
  return (
    <Tooltip.Provider delay={300}>
      <motion.div className="h-full p-2.5" onContextMenu={(e) => e.preventDefault()}
        initial={{ opacity: 0, scale: 0.985, filter: 'blur(6px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}>
        <div className="flex h-full flex-col overflow-hidden rounded-[30px] bg-body shadow-[0_20px_60px_-20px_rgb(60_50_40/.45),inset_0_1px_0_rgb(255_255_255/.7)] ring-1 ring-black/5">
          <TitleBar onSearch={() => setPalette(true)} ping={ping} />
          <div className="flex min-h-0 flex-1">
            <ServerRail active={server} setActive={setServer} left={left} homeBadge={Object.values(dmUnread).reduce((a, b) => a + b, 0)} />
            <div className="flex min-w-0 flex-1 rounded-tl-[26px] bg-shell pr-3">
              {server === 'home' ? (
                <>
                  <HomePanel view={home} setView={openHome} unread={dmUnread} openSettings={() => setSettings(true)} speaking={speaking} />
                  {dmPerson ? (
                    <Chat channelId={home} dm={dmPerson} messages={msgs[home] ?? []} setMessages={(fn) => setMsgs((m) => ({ ...m, [home]: fn(m[home] ?? []) }))}
                      showMembers={showMembers} setShowMembers={setShowMembers} typing={null} onNotify={setNotify} />
                  ) : home === 'saved' ? <SavedPage go={(id) => { setServer('nest'); goChannel(id) }} /> : <FriendsPage openDm={openHome} />}
                  {dmPerson ? (
                    <AnimatePresence initial={false}>
                      {showMembers && (
                        <motion.aside key="pc" initial={{ width: 0, opacity: 0 }} animate={{ width: 316, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={soft} className="shrink-0 overflow-hidden">
                          <div className="w-[316px] py-2 pl-3"><div className="raised overflow-hidden rounded-[24px]"><ProfileCard p={dmPerson} speaking={speaking.has(dmPerson.id)} /></div></div>
                        </motion.aside>
                      )}
                    </AnimatePresence>
                  ) : <ActiveNow joinVoice={(id) => { setVoice(id); setServer('nest'); setStage(true) }} />}
                </>
              ) : (
                <>
              <ChannelPanel channel={stage ? '' : channel} setChannel={goChannel} unread={unread} voice={voice} joinVoice={(id) => { setVoice(id); setStage(true) }} leaveVoice={leave}
                muted={muted} setMuted={setMuted} deaf={deaf} setDeaf={setDeaf} speaking={speaking}
                starts={starts} markStart={(id) => setStarts((s) => ({ ...s, [id]: Date.now() }))} openStage={() => setStage(true)} stage={stage}
                sharing={sharing} setSharing={setSharing} openSettings={() => setSettings(true)} openServer={(p) => { setSrvPage(p); setSrvOpen(true) }}
                serverName={serverName} onAction={onAction} onPerms={setPermT} />
              {stage && voice ? (
                <VoiceStage name={voiceName} ppl={['me', ...voiceRooms[voice].ppl]} start={starts[voice]} speaking={speaking}
                  muted={muted} setMuted={setMuted} deaf={deaf} setDeaf={setDeaf} sharing={sharing} setSharing={setSharing}
                  onLeave={leave} onChat={() => setStage(false)} showMembers={showMembers} setShowMembers={setShowMembers} />
              ) : (
                <Chat channelId={channel} messages={msgs[channel] ?? []} setMessages={(fn) => setMsgs((m) => ({ ...m, [channel]: fn(m[channel] ?? []) }))}
                  showMembers={showMembers} setShowMembers={setShowMembers} typing={channel === 'general' ? typing : null} onNotify={setNotify} />
              )}
              <AnimatePresence initial={false}>{showMembers && <Members key="m" speaking={speaking} />}</AnimatePresence>
                </>
              )}
            </div>
          </div>
        </div>
      </motion.div>
      <Palette open={palette} setOpen={setPalette} go={goChannel} />
      <PermDialog target={permT} setTarget={setPermT} />
      <CreateDialog open={!!create} setOpen={(v) => !v && setCreate(null)} mode={create ?? 'channel'} onCreate={onCreate} />
      <NotifyDialog open={!!notify} setOpen={(v) => !v && setNotify(null)} target={notify ?? ''} />
      <LeaveDialog open={leaveOpen} setOpen={setLeaveOpen} name={serverName} owner={server === 'nest'} onLeave={() => { setLeft((l) => [...l, server]); setServer('home') }} />
      <ServerSettings open={srvOpen} setOpen={setSrvOpen} page={srvPage} setPage={setSrvPage} />
      <SettingsDialog open={settings} setOpen={setSettings} onLogout={() => { setSettings(false); setAuthed(false) }} />
      <NativeToast show={toast} onOpen={() => goChannel('shots')} onClose={() => setToast(false)} />
    </Tooltip.Provider>
  )
}
