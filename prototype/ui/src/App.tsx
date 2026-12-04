import { DotTwinkle } from './DotTwinkle'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Tooltip } from '@base-ui/react/tooltip'
import { Dialog } from '@base-ui/react/dialog'
import {
  AtSign, Bell, Check, ChevronDown, Copy, Hash, Headphones, HeadphoneOff, Link2, MessageCircle, Mic, MicOff,
  Minus, MonitorUp, Paperclip, PhoneOff, Pin, Plus, Reply, Search, ArrowUp, Settings, Smile, SmilePlus,
  Square, Trash2, Users, Volume2, X, Pencil, PanelLeftOpen, PanelLeftClose,
} from 'lucide-react'
import { categories, initialMessages, people, person, serverIcons, servers, voiceRooms, type Msg, type Person, type Server } from './data'

const spring = { type: 'spring', stiffness: 500, damping: 34, mass: 0.8 } as const
const soft = { type: 'spring', stiffness: 280, damping: 30 } as const
const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ')
const now = () => new Date().toTimeString().slice(0, 5)

const tint: Record<string, string> = {
  me: '#f4b3c3', yuki: '#f3d29a', shigure: '#d6c6f2', yuudachi: '#acdcd5', hibiki: '#d8d5d0', ikazuchi: '#d8d5d0',
  inazuma: '#f7e0a8', akatsuki: '#d9c9e8', kongou: '#f0c4cf', haruna: '#c7e3c9', mutsuki: '#f3d9b5', kisaragi: '#e6cbe0',
  yayoi: '#cde0e8', uzuki: '#f1d1c5', satsuki: '#d6e2b8', nagatsuki: '#c9d8f2', fumizuki: '#f2c9b8', minazuki: '#d2e6df',
}
const nameInk: Record<string, string> = { me: '#b8325a', yuki: '#a4681a', shigure: '#7350b8', yuudachi: '#1f7f72' }

/* ---------- primitives ---------- */

function Tip({ label, side = 'top', children }: { label: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={<span className="inline-flex" />}>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={10}>
          <Tooltip.Popup className="raised origin-[var(--transform-origin)] rounded-xl px-3 py-1.5 text-[13px] font-semibold text-sub transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.3)] data-starting-style:scale-75 data-starting-style:opacity-0 data-ending-style:scale-90 data-ending-style:opacity-0">
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** 实体按键：按下有下沉感，激活时保持凹陷并亮起 LED */
function Key({ label, onClick, on, led, tone, size = 34, side, children, className }: {
  label: string; onClick?: () => void; on?: boolean; led?: boolean; tone?: 'rose'; size?: number; side?: 'top' | 'bottom' | 'right' | 'left'; children: ReactNode; className?: string
}) {
  return (
    <Tip label={label} side={side}>
      <motion.button
        aria-label={label}
        aria-pressed={on}
        onClick={onClick}
        whileTap={{ scale: 0.93 }}
        transition={spring}
        className={cx('relative grid place-items-center rounded-[11px] transition-[background,box-shadow,color] duration-150',
          on ? 'pressed text-rose-deep' : tone === 'rose' ? 'text-white hover:brightness-105' : 'text-sub hover:bg-black/[0.05] hover:text-ink', className)}
        style={{ width: size, height: size, ...(tone === 'rose' && !on ? { background: '#e0567a' } : {}) }}
      >
        {children}
        {led && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-rose" />}
      </motion.button>
    </Tip>
  )
}

function Avatar({ p, size = 36, speaking }: { p: Person; size?: number; speaking?: boolean }) {
  const dot = { online: '#3aa57a', idle: '#d99a2b', dnd: '#e0567a', offline: '#b5b0aa' }[p.status]
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <AnimatePresence>
        {speaking && (
          <motion.div key="ripple" className="pointer-events-none absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
            <span className="ripple" />
            <span className="ripple" style={{ animationDelay: '0.6s' }} />
            <span className="absolute -inset-[2px] rounded-full ring-[1.5px] ring-rose" />
          </motion.div>
        )}
      </AnimatePresence>
      <div className="relative grid size-full place-items-center rounded-full font-bold"
        style={{ background: tint[p.id], color: '#3b3330', fontSize: size * 0.42, opacity: p.status === 'offline' ? 0.55 : 1 }}>
        {p.initial}
      </div>
      {size >= 26 && <div className="absolute right-0 bottom-0 rounded-full" style={{ width: size * 0.28, height: size * 0.28, background: dot, boxShadow: '0 0 0 2px #eeece9' }} />}
    </div>
  )
}

/** 刻字式分组标题：文字 + 细线 */
function Label({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-1.5 py-1.5">
      <span className="text-[12px] font-semibold tracking-wide text-faint">{children}</span>
      <span className="h-px flex-1 bg-gradient-to-r from-[#d3d0cb] to-transparent" />
      {right}
    </div>
  )
}

/** 点阵波形 */
function DotWave({ live, cols = 26 }: { live: boolean; cols?: number }) {
  const [lv, setLv] = useState<number[]>(() => Array(cols).fill(0))
  useEffect(() => {
    if (!live) { setLv(Array(cols).fill(0)); return }
    const t = setInterval(() => setLv((p) => p.map((_, i) => {
      const base = Math.abs(Math.sin(Date.now() / 260 + i * 0.55)) * 3.2 + Math.random() * 2.2
      return Math.min(5, Math.round(base))
    })), 110)
    return () => clearInterval(t)
  }, [live, cols])
  return (
    <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${cols}, 3px)` }} aria-hidden="true">
      {Array.from({ length: 5 }).flatMap((_, r) => lv.map((v, c) => (
        <i key={r + '-' + c} className="block size-[3px] rounded-full transition-colors duration-100"
          style={{ background: 5 - r <= v ? (r < 2 ? '#e0567a' : '#e88aa3') : 'rgb(60 50 40 / .10)' }} />
      )))}
    </div>
  )
}

/** 数字翻滚 */
function Roll({ value, className }: { value: string | number; className?: string }) {
  return (
    <span className={cx('relative inline-flex h-[1.2em] overflow-hidden tabular-nums', className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={value} initial={{ y: '100%', opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: '-100%', opacity: 0 }} transition={spring}>{value}</motion.span>
      </AnimatePresence>
    </span>
  )
}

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

function ServerRail({ active, setActive }: { active: string; setActive: (id: string) => void }) {
  const [wide, setWide] = useState(false)
  const list: Server[] = [{ id: 'home', name: '私信', initial: '' }, ...servers]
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

const clock = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`
}

function Live() {
  return (
    <span className="inline-flex items-center gap-1 rounded-[5px] px-1 pt-[3px] pb-[2px] font-mono text-[9.5px] leading-none font-bold text-rose-deep ring-1 ring-[#f0b7c6]">
      <span className="size-[5px] animate-pulse rounded-full bg-rose" />LIVE
    </span>
  )
}

function VoiceRow({ id, speaking, muted, deaf }: { id: string; speaking: boolean; muted: boolean; deaf?: boolean }) {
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
      {id === 'yuki' && <Live />}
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
      <motion.button whileTap={mine ? undefined : { scale: 0.98 }} onClick={mine ? undefined : busy ? props.onToggle : props.onJoin}
        className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
          mine ? 'font-semibold text-ink' : busy ? 'text-ink hover:bg-white/50' : 'text-sub hover:text-ink')}>
        <span className={mine ? 'text-rose' : 'text-faint'}><Volume2 size={16} /></span>
        <span className="flex-1 text-left">{props.name}</span>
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
            {ppl.map((id) => <VoiceRow key={id} id={id} speaking={props.speaking.has(id)} muted={props.muted} deaf={props.deaf} />)}
          </AnimatePresence>
        </div>
      )}
      <AnimatePresence initial={false}>
        {!mine && busy && open && (
          <motion.div key="flat" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
            <div className="mt-0.5 mb-1.5 ml-[22px] rounded-xl bg-white/30 p-1 ring-1 ring-[#e1ddd8] ring-inset">
              <div className="px-2.5 pt-1 pb-0.5">{meta}</div>
              <AnimatePresence initial={false}>
                {shown.map((id) => <VoiceRow key={id} id={id} speaking={false} muted={props.muted} />)}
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
}) {
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const [openVoice, setOpenVoice] = useState<Record<string, boolean>>({})
  const [starts, setStarts] = useState(() => Object.fromEntries(Object.entries(voiceRooms).map(([id, r]) => [id, Date.now() - r.ago * 1000])))
  const [nowMs, setNowMs] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 1000); return () => clearInterval(t) }, [])
  const join = (id: string) => {
    if (!voiceRooms[id].ppl.length) setStarts((s) => ({ ...s, [id]: Date.now() }))
    setOpenVoice((o) => ({ ...o, [id]: false })); props.joinVoice(id)
  }
  const voiceName = categories.flatMap((c) => c.channels).find((c) => c.id === props.voice)?.name
  const voiceCount = props.voice ? voiceRooms[props.voice].ppl.length + 1 : 0
  return (
    <aside className="flex w-[252px] shrink-0 flex-col gap-3 px-3 pt-2 pb-3">
      <button className="raised relative h-[76px] shrink-0 overflow-hidden rounded-[20px] px-4 text-left">
        <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[60%] opacity-70" />
        <div className="relative flex h-full flex-col justify-center">
          <div className="flex items-center gap-1 text-[16px] font-bold">岛风的小窝<ChevronDown size={15} className="text-faint" /></div>
          <div className="mt-1 font-mono text-[11px] text-faint">6 成员 · <span className="text-mint">4 在线</span></div>
        </div>
      </button>

      <div className="-mx-1 flex-1 overflow-y-auto px-1">
        <LayoutGroup id="channels">
          {categories.map((cat) => (
            <div key={cat.id} className="mb-2">
              <button onClick={() => setClosed((c) => ({ ...c, [cat.id]: !c[cat.id] }))} className="w-full">
                <Label right={<motion.span animate={{ rotate: closed[cat.id] ? -90 : 0 }} transition={spring} className="text-faint"><ChevronDown size={13} /></motion.span>}>{cat.name}</Label>
              </button>
              <AnimatePresence initial={false}>
                {!closed[cat.id] && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden px-0.5 pb-1">
                    {cat.channels.map((ch) => {
                      if (ch.kind === 'voice') {
                        const mine = props.voice === ch.id
                        return <VoiceChannel key={ch.id} name={ch.name} mine={mine} ppl={mine ? ['me', ...voiceRooms[ch.id].ppl] : voiceRooms[ch.id].ppl}
                          start={starts[ch.id]} now={nowMs} speaking={props.speaking} muted={props.muted} deaf={props.deaf}
                          open={!!openVoice[ch.id]} onToggle={() => setOpenVoice((o) => ({ ...o, [ch.id]: !o[ch.id] }))} onJoin={() => join(ch.id)} />
                      }
                      const on = props.channel === ch.id
                      const n = props.unread[ch.id] ?? 0
                      return (
                        <div key={ch.id}>
                          <motion.button whileTap={{ scale: 0.98 }} onClick={() => props.setChannel(ch.id)}
                            className={cx('relative mt-1 flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
                              on ? 'font-semibold text-ink' : n ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                            {props.channel === ch.id && <motion.div layoutId="ch-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                            <span className={cx('relative', on ? 'text-rose' : 'text-faint')}><Hash size={16} /></span>
                            <span className="relative flex-1 text-left">{ch.name}</span>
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
                <Key label="共享屏幕" size={36}><MonitorUp size={17} /></Key>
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
        <Key label="设置"><motion.span whileHover={{ rotate: 90 }} transition={spring} className="inline-flex"><Settings size={17} /></motion.span></Key>
      </div>
    </aside>
  )
}

/* ---------- messages ---------- */

const item = 'flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-ink outline-none select-none transition-colors data-highlighted:bg-rose-soft data-highlighted:text-rose-deep'

function MessageMenu({ children, onReply, onDelete, onReact, mine }: { children: ReactNode; onReply: () => void; onDelete: () => void; onReact: (e: string) => void; mine: boolean }) {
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
const scenes = [
  ['#ffd1dc', '#f48fab', '#7cc6c9', '#5c8f5a'],
  ['#ffb86b', '#ff7a59', '#6b3f5f', '#4a2a44'],
  ['#bfe3f2', '#8fb8e8', '#5a7bb8', '#2f4a80'],
]
function scene(seed: string) {
  const [a, b, c, d] = scenes[[...seed].reduce((n, ch) => n + ch.charCodeAt(0), 0) % scenes.length]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><circle cx="226" cy="74" r="26" fill="#fff6e6" opacity=".9"/><path d="M0 128 60 86l46 30 58-52 70 58 38-24 48 32v50H0z" fill="${c}"/><path d="M0 150 74 118l58 22 64-28 64 26 60-18v60H0z" fill="${d}"/></svg>`
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}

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

function MessageRow({ m, onReact, onReply, onDelete }: { m: Msg; onReact: (emoji: string) => void; onReply: () => void; onDelete: () => void }) {
  const p = people[m.author]
  const reduce = useReducedMotion()
  return (
    <motion.div layout="position" initial={reduce ? false : { opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)', transition: { duration: 0.2 } }} transition={spring}>
      <MessageMenu onReply={onReply} onDelete={onDelete} onReact={onReact} mine={m.author === 'me'}>
        <div className="group relative flex gap-3.5 rounded-2xl px-4 py-2.5 transition-colors hover:bg-white/45">
          <Avatar p={p} size={38} />
          <div className="min-w-0 flex-1">
            {m.reply && <div className="mb-1 flex items-center gap-1.5 text-[12px] text-faint"><Reply size={12} className="-scale-x-100" />{m.reply}</div>}
            <div className="flex items-baseline gap-2">
              <span className="text-[14px] font-bold" style={{ color: nameInk[m.author] ?? '#2f2c2a' }}>{p.name}</span>
              {p.role && <span className="rounded-md bg-rose-soft px-1.5 text-[10.5px] font-semibold text-rose-deep">{p.role}</span>}
              <span className="font-mono text-[10.5px] text-faint">{m.time}</span>
            </div>
            <div className="mt-0.5 text-[14.5px] leading-relaxed text-[#3a3633]">{m.text}</div>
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

function Chat(props: { channelId: string; messages: Msg[]; setMessages: (fn: (m: Msg[]) => Msg[]) => void; showMembers: boolean; setShowMembers: (v: boolean) => void; typing: string | null }) {
  const ch = categories.flatMap((c) => c.channels).find((c) => c.id === props.channelId)!
  const [text, setText] = useState('')
  const [tab, setTab] = useState('消息')
  const [replyTo, setReplyTo] = useState<Msg | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }) }, [props.messages.length, props.typing])

  const send = () => {
    const t = text.trim(); if (!t) return
    props.setMessages((ms) => [...ms, { id: crypto.randomUUID(), author: 'me', time: now(), text: t, reply: replyTo ? `${people[replyTo.author].name}：${replyTo.text.slice(0, 14)}…` : undefined }])
    setText(''); setReplyTo(null)
  }
  const react = (id: string, emoji: string) => props.setMessages((ms) => ms.map((m) => {
    if (m.id !== id) return m
    const rs = [...(m.reactions ?? [])]; const i = rs.findIndex((r) => r.emoji === emoji)
    if (i < 0) rs.push({ emoji, count: 1, mine: true }); else rs[i] = { ...rs[i], mine: !rs[i].mine, count: rs[i].count + (rs[i].mine ? -1 : 1) }
    return { ...m, reactions: rs.filter((r) => r.count > 0) }
  }))

  return (
    <main className="flex min-w-0 flex-1 flex-col py-2">
      <div className="raised flex min-h-0 flex-1 flex-col rounded-[26px]">
        <header className="flex h-16 shrink-0 items-center gap-3 px-6">
          <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose"><Hash size={18} /></div>
          <AnimatePresence mode="wait">
            <motion.div key={ch.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }} className="leading-tight">
              <div className="text-[16px] font-bold">{ch.name}</div>
              <div className="text-[12px] text-faint">{ch.topic}</div>
            </motion.div>
          </AnimatePresence>
          <div className="flex-1" />
          <Segmented value={tab} set={setTab} options={['消息', '文件', '置顶']} />
          <Key label="通知设置" side="bottom"><Bell size={16} /></Key>
          <Key label={props.showMembers ? '隐藏成员' : '显示成员'} side="bottom" on={props.showMembers} onClick={() => props.setShowMembers(!props.showMembers)}><Users size={16} /></Key>
        </header>
        
        <div ref={listRef} className="flex flex-1 flex-col overflow-y-auto px-2 pb-2 [mask-image:linear-gradient(180deg,transparent,#000_28px)]">
          <div className="flex-1" />
          <AnimatePresence mode="wait">
            <motion.div key={ch.id} initial={{ opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -18 }} transition={{ duration: 0.2 }}>
              <div className="relative mx-4 mt-5 mb-3 overflow-hidden rounded-[20px] px-5 py-5">
                <div className="dots-ink fade-l absolute inset-0" />
                <div className="relative">
                  <div className="text-[34px] leading-none font-extrabold tracking-tight text-rose">#{ch.name}</div>
                  <div className="mt-2 text-[13px] text-sub">频道从这里开始。右键消息试试新菜单，Ctrl K 快速跳转。</div>
                </div>
              </div>
              <div className="px-4"><Label>今天</Label></div>
              <AnimatePresence initial={false}>
                {props.messages.map((m) => (
                  <MessageRow key={m.id} m={m} onReact={(e) => react(m.id, e)} onReply={() => { setReplyTo(m); inputRef.current?.focus() }}
                    onDelete={() => props.setMessages((ms) => ms.filter((x) => x.id !== m.id))} />
                ))}
              </AnimatePresence>
            </motion.div>
          </AnimatePresence>
        </div>

        <AnimatePresence>{props.typing && <Typing who={props.typing} />}</AnimatePresence>

        <div className="px-4 pt-1 pb-4">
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
            <div className="flex min-h-[52px] items-center gap-1.5 px-2">
              <Key label="上传文件" size={34}><Paperclip size={16} /></Key>
              <label className="flex flex-1"><span className="sr-only">消息</span>
                <input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send() }}
                  placeholder={`给 #${ch.name} 发消息`} className="h-[52px] flex-1 bg-transparent px-2 text-[14.5px] outline-none placeholder:text-faint" />
              </label>
              <Key label="提及" size={34}><AtSign size={16} /></Key>
              <Key label="表情" size={34}><Smile size={16} /></Key>
              <motion.div animate={{ scale: text.trim() ? 1 : 0.85, opacity: text.trim() ? 1 : 0.45 }} transition={spring}>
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

/** 游戏图标占位：真实客户端里用 Steam / 游戏库的图标 */
const gameArt: Record<string, [string, string]> = { elden: ['#d8b46a', '#6b5530'], stardew: ['#9fd17a', '#4f8ac9'] }
function GameIcon({ id, size = 16 }: { id: string; size?: number }) {
  const [a, b] = gameArt[id] ?? ['#d8d5d0', '#a7a19a']
  return (
    <span className="relative shrink-0 overflow-hidden rounded-[4px] ring-1 ring-black/5" style={{ width: size, height: size, background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <span className="dots-ink absolute inset-0 opacity-60" style={{ backgroundSize: '3px 3px' }} />
    </span>
  )
}
const played = (sec: number) => (sec < 3600 ? `${Math.floor(sec / 60)} 分` : `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`)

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
                <motion.button key={id} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ ...soft, delay: 0.05 * i }} whileTap={{ scale: 0.97 }}
                  className="flex h-12 w-full items-center gap-3 rounded-2xl px-2 text-left transition-[background,box-shadow] hover:bg-black/[0.04]" style={{ opacity: p.status === 'offline' ? 0.55 : 1 }}>
                  <Avatar p={p} size={32} speaking={speaking.has(id)} />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[13.5px] font-semibold" style={{ color: nameInk[id] }}>{p.name}</div>
                    {p.game ? (
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-faint" title={`正在玩 ${p.game.name}`}>
                        <GameIcon id={p.game.id} size={14} />
                        <span className="truncate">正在玩 <span className="font-semibold text-sub">{p.game.name}</span></span>
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums">{played(p.game.ago + (nowMs - t0) / 1000)}</span>
                      </div>
                    ) : p.activity && <div className="truncate text-[11.5px] text-faint">{p.activity}</div>}
                  </div>
                </motion.button>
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

  const goChannel = (id: string) => { setChannel(id); setUnread((u) => ({ ...u, [id]: 0 })); setToast(false) }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p) } }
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

  return (
    <Tooltip.Provider delay={300}>
      <div className="h-full p-2.5" onContextMenu={(e) => e.preventDefault()}>
        <div className="flex h-full flex-col overflow-hidden rounded-[30px] bg-body shadow-[0_20px_60px_-20px_rgb(60_50_40/.45),inset_0_1px_0_rgb(255_255_255/.7)] ring-1 ring-black/5">
          <TitleBar onSearch={() => setPalette(true)} ping={ping} />
          <div className="flex min-h-0 flex-1">
            <ServerRail active={server} setActive={setServer} />
            <div className="flex min-w-0 flex-1 rounded-tl-[26px] bg-shell pr-3">
              <ChannelPanel channel={channel} setChannel={goChannel} unread={unread} voice={voice} joinVoice={(id) => setVoice(id)} leaveVoice={() => setVoice(null)}
                muted={muted} setMuted={setMuted} deaf={deaf} setDeaf={setDeaf} speaking={speaking} />
              <Chat channelId={channel} messages={msgs[channel] ?? []} setMessages={(fn) => setMsgs((m) => ({ ...m, [channel]: fn(m[channel] ?? []) }))}
                showMembers={showMembers} setShowMembers={setShowMembers} typing={channel === 'general' ? typing : null} />
              <AnimatePresence initial={false}>{showMembers && <Members key="m" speaking={speaking} />}</AnimatePresence>
            </div>
          </div>
        </div>
      </div>
      <Palette open={palette} setOpen={setPalette} go={goChannel} />
      <NativeToast show={toast} onOpen={() => goChannel('shots')} onClose={() => setToast(false)} />
    </Tooltip.Provider>
  )
}
