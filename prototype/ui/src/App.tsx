import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Tooltip } from '@base-ui/react/tooltip'
import { Dialog } from '@base-ui/react/dialog'
import {
  AtSign, Bell, Check, ChevronDown, Copy, Hash, Headphones, HeadphoneOff, Link2, MessageCircle, Mic, MicOff,
  Minus, MonitorUp, Paperclip, PhoneOff, Pin, Plus, Reply, Search, SendHorizontal, Settings, Smile, SmilePlus,
  Square, Trash2, Users, Volume2, X, Pencil,
} from 'lucide-react'
import { categories, initialMessages, people, servers, type Msg, type Person } from './data'

const spring = { type: 'spring', stiffness: 520, damping: 38, mass: 0.8 } as const
const soft = { type: 'spring', stiffness: 300, damping: 30 } as const
const cx = (...a: (string | false | undefined)[]) => a.filter(Boolean).join(' ')
const now = () => new Date().toTimeString().slice(0, 5)

/* ---------- small parts ---------- */

function Tip({ label, side = 'top', children }: { label: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={<span className="inline-flex" />}>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={10}>
          <Tooltip.Popup className="origin-[var(--transform-origin)] rounded-lg bg-[#26262c] px-2.5 py-1.5 text-[12.5px] font-medium text-fg shadow-xl shadow-black/40 ring-1 ring-white/10 transition-[scale,opacity,translate] duration-150 ease-out data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

function IconBtn({ label, onClick, active, danger, children, side }: { label: string; onClick?: () => void; active?: boolean; danger?: boolean; children: ReactNode; side?: 'top' | 'bottom' | 'right' | 'left' }) {
  return (
    <Tip label={label} side={side}>
      <motion.button
        aria-label={label}
        onClick={onClick}
        whileTap={{ scale: 0.88 }}
        className={cx(
          'grid size-8 place-items-center rounded-lg transition-colors',
          danger ? 'text-bad hover:bg-bad/15' : active ? 'bg-accent-soft text-accent' : 'text-dim hover:bg-hover hover:text-fg',
        )}
      >
        {children}
      </motion.button>
    </Tip>
  )
}

function Avatar({ p, size = 36, speaking, ring = '#121215' }: { p: Person; size?: number; speaking?: boolean; ring?: string }) {
  const dot = { online: '#34d399', idle: '#fbbf24', dnd: '#f43f5e', offline: '#52525b' }[p.status]
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <AnimatePresence>
        {speaking && (
          <motion.div
            className="absolute -inset-[3px] rounded-full"
            style={{ boxShadow: '0 0 0 2px #34d399' }}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: [0.6, 1, 0.6], scale: [1, 1.06, 1] }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}
      </AnimatePresence>
      <div
        className="grid size-full place-items-center rounded-full font-semibold text-[#0b0b0e]"
        style={{ background: p.color, fontSize: size * 0.42, opacity: p.status === 'offline' ? 0.5 : 1 }}
      >
        {p.initial}
      </div>
      {size >= 28 && (
        <div className="absolute -right-0.5 -bottom-0.5 rounded-full" style={{ width: size * 0.32, height: size * 0.32, background: dot, boxShadow: `0 0 0 2.5px ${ring}` }} />
      )}
    </div>
  )
}

/* ---------- title bar ---------- */

function TitleBar({ onSearch }: { onSearch: () => void }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 pl-4 select-none">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-dim">
        <div className="size-4 rounded-[5px] bg-gradient-to-br from-accent to-[#5b4bd6]" />
        Stoat
      </div>
      <div className="flex flex-1 justify-center">
        <motion.button
          onClick={onSearch}
          whileHover={{ scale: 1.015 }}
          whileTap={{ scale: 0.98 }}
          transition={spring}
          className="flex h-7 w-[380px] items-center gap-2 rounded-lg bg-white/[0.04] px-3 text-[12.5px] text-mute ring-1 ring-line hover:text-dim"
        >
          <Search size={14} />
          搜索频道、消息、成员
          <span className="ml-auto rounded bg-white/[0.06] px-1.5 py-px text-[11px]">Ctrl K</span>
        </motion.button>
      </div>
      <div className="flex h-10">
        {[
          { l: '最小化', i: <Minus size={15} strokeWidth={1.6} />, c: 'hover:bg-white/[0.06]' },
          { l: '最大化', i: <Square size={12} strokeWidth={1.6} />, c: 'hover:bg-white/[0.06]' },
          { l: '关闭', i: <X size={16} strokeWidth={1.6} />, c: 'hover:bg-[#c42b1c] hover:text-white' },
        ].map((b) => (
          <button key={b.l} aria-label={b.l} className={cx('grid w-[46px] place-items-center text-dim transition-colors', b.c)}>{b.i}</button>
        ))}
      </div>
    </div>
  )
}

/* ---------- server rail ---------- */

function ServerRail({ active, setActive }: { active: string; setActive: (id: string) => void }) {
  const item = (id: string, label: string, content: ReactNode, color?: string, badge?: ReactNode, dot?: boolean) => {
    const on = active === id
    return (
      <div key={id} className="relative flex w-full justify-center">
        <div className="absolute top-1/2 left-0 -translate-y-1/2">
          {on ? (
            <motion.div layoutId="srv-pill" transition={spring} className="h-9 w-1 rounded-r-full bg-fg" />
          ) : dot ? (
            <div className="h-2 w-1 rounded-r-full bg-fg/80" />
          ) : null}
        </div>
        <Tip label={label} side="right">
          <motion.button
            aria-label={label}
            onClick={() => setActive(id)}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.92 }}
            animate={{ borderRadius: on ? 14 : 22 }}
            transition={spring}
            className="relative grid size-11 place-items-center text-[16px] font-semibold"
            style={{ background: on ? color ?? 'var(--color-accent)' : '#18181c', color: on ? '#0b0b0e' : '#d4d4d8' }}
          >
            {content}
            {badge}
          </motion.button>
        </Tip>
      </div>
    )
  }
  return (
    <nav aria-label="服务器" className="flex w-[68px] shrink-0 flex-col items-center gap-2 pt-1">
      {item('home', '私信', <MessageCircle size={20} />)}
      <div className="my-0.5 h-px w-7 bg-line" />
      {servers.map((s) =>
        item(
          s.id, s.name, s.initial, s.color,
          s.mentions ? <span className="absolute -right-1 -bottom-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-[11px] font-bold text-white ring-[3px] ring-root">{s.mentions}</span> : null,
          s.unread,
        ),
      )}
      <Tip label="添加服务器" side="right">
        <motion.button aria-label="添加服务器" whileHover={{ rotate: 90 }} transition={spring} className="grid size-11 place-items-center rounded-full bg-[#18181c] text-ok">
          <Plus size={20} />
        </motion.button>
      </Tip>
    </nav>
  )
}

/* ---------- channel sidebar ---------- */

function ChannelSidebar(props: {
  channel: string; setChannel: (id: string) => void; unread: Record<string, number>
  voice: string | null; joinVoice: (id: string) => void; leaveVoice: () => void
  muted: boolean; setMuted: (v: boolean) => void; deaf: boolean; setDeaf: (v: boolean) => void; speaking: Set<string>
}) {
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const voiceMembers = ['me', 'yuki', 'shigure']
  return (
    <aside className="flex w-[248px] shrink-0 flex-col overflow-hidden rounded-tl-2xl bg-panel ring-1 ring-line">
      <button className="group flex h-12 shrink-0 items-center justify-between border-b border-line px-4 text-[15px] font-semibold hover:bg-white/[0.03]">
        岛风的小窝
        <ChevronDown size={16} className="text-mute transition-transform group-hover:translate-y-0.5" />
      </button>
      <div className="flex-1 overflow-y-auto px-2 py-3">
        <LayoutGroup id="channels">
          {categories.map((cat) => (
            <div key={cat.id} className="mb-3">
              <button
                onClick={() => setClosed((c) => ({ ...c, [cat.id]: !c[cat.id] }))}
                className="flex w-full items-center gap-1 px-1.5 py-1 text-[11.5px] font-semibold tracking-wide text-mute hover:text-dim"
              >
                <motion.span animate={{ rotate: closed[cat.id] ? -90 : 0 }} transition={spring}><ChevronDown size={12} /></motion.span>
                {cat.name}
              </button>
              <AnimatePresence initial={false}>
                {!closed[cat.id] && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
                    {cat.channels.map((ch) => {
                      const on = props.channel === ch.id
                      const inVoice = props.voice === ch.id
                      const n = props.unread[ch.id] ?? 0
                      return (
                        <div key={ch.id}>
                          <button
                            onClick={() => (ch.kind === 'voice' ? props.joinVoice(ch.id) : props.setChannel(ch.id))}
                            className={cx('relative mt-0.5 flex h-[34px] w-full items-center gap-2 rounded-lg px-2 text-[14px] transition-colors',
                              on || inVoice ? 'text-fg' : n ? 'font-semibold text-fg' : 'text-mute hover:text-dim')}
                          >
                            {(on || inVoice) && <motion.div layoutId="ch-bg" transition={spring} className="absolute inset-0 rounded-lg bg-white/[0.07]" />}
                            <span className="relative z-10 text-mute">{ch.kind === 'voice' ? <Volume2 size={16} /> : <Hash size={16} />}</span>
                            <span className="relative z-10 flex-1 text-left">{ch.name}</span>
                            <AnimatePresence>
                              {n > 0 && (
                                <motion.span key={n} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={spring}
                                  className="relative z-10 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1.5 text-[11px] font-bold text-white">{n}</motion.span>
                              )}
                            </AnimatePresence>
                          </button>
                          <AnimatePresence initial={false}>
                            {ch.id === 'v-game' && (
                              <motion.div layout className="ml-7 flex flex-col">
                                {voiceMembers.filter((id) => id !== 'me' || props.voice === 'v-game').map((id) => (
                                  <motion.div key={id} layout initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={spring}
                                    className="flex items-center gap-2 rounded-md px-1.5 py-1 text-[13px] text-dim">
                                    <Avatar p={people[id]} size={22} speaking={props.speaking.has(id)} />
                                    <span className="flex-1">{people[id].name}</span>
                                    {id === 'me' && props.muted && <MicOff size={13} className="text-bad" />}
                                    {id === 'yuki' && <span className="rounded bg-bad px-1 text-[10px] font-bold text-white">直播</span>}
                                  </motion.div>
                                ))}
                              </motion.div>
                            )}
                          </AnimatePresence>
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

      <AnimatePresence>
        {props.voice && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden border-t border-line">
            <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
              <div className="flex-1 leading-tight">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ok">
                  <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-ok" /></span>
                  语音已连接
                </div>
                <div className="mt-0.5 text-[11.5px] text-mute">开黑语音 · 降噪开 · 32 ms</div>
              </div>
              <IconBtn label="共享屏幕"><MonitorUp size={17} /></IconBtn>
              <IconBtn label="断开" danger onClick={props.leaveVoice}><PhoneOff size={17} /></IconBtn>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex h-14 shrink-0 items-center gap-2 bg-black/25 px-2">
        <button className="flex flex-1 items-center gap-2 rounded-lg p-1 text-left hover:bg-white/[0.05]">
          <Avatar p={people.me} size={32} ring="#0a0a0c" speaking={props.speaking.has('me')} />
          <div className="leading-tight">
            <div className="text-[13px] font-semibold">岛风</div>
            <div className="text-[11.5px] text-mute">在线</div>
          </div>
        </button>
        <IconBtn label={props.muted ? '取消静音' : '静音'} active={props.muted} onClick={() => props.setMuted(!props.muted)}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={String(props.muted)} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={{ duration: 0.12 }}>
              {props.muted ? <MicOff size={17} className="text-bad" /> : <Mic size={17} />}
            </motion.span>
          </AnimatePresence>
        </IconBtn>
        <IconBtn label={props.deaf ? '取消闭麦' : '闭麦'} active={props.deaf} onClick={() => props.setDeaf(!props.deaf)}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={String(props.deaf)} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={{ duration: 0.12 }}>
              {props.deaf ? <HeadphoneOff size={17} className="text-bad" /> : <Headphones size={17} />}
            </motion.span>
          </AnimatePresence>
        </IconBtn>
        <IconBtn label="设置"><motion.span whileHover={{ rotate: 60 }} transition={spring} className="inline-flex"><Settings size={17} /></motion.span></IconBtn>
      </div>
    </aside>
  )
}

/* ---------- messages ---------- */

const menuItem = 'flex h-8 cursor-default items-center gap-2.5 rounded-md px-2 text-[13px] outline-none select-none data-highlighted:bg-accent data-highlighted:text-[#0b0b0e]'

function MessageMenu({ children, onReply, onDelete, mine }: { children: ReactNode; onReply: () => void; onDelete: () => void; mine: boolean }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="outline-none">
          <ContextMenu.Popup className="w-52 origin-[var(--transform-origin)] rounded-xl bg-[#1c1c21]/95 p-1.5 text-fg shadow-2xl shadow-black/60 ring-1 ring-white/10 backdrop-blur-xl transition-[scale,opacity] duration-150 ease-[cubic-bezier(.2,.9,.3,1.2)] outline-none data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="mb-1 flex gap-1 px-1 pt-0.5 pb-1.5">
              {['👍', '❤️', '😂', '🎉', '👀'].map((e) => (
                <ContextMenu.Item key={e} className="grid size-8 place-items-center rounded-lg text-[17px] outline-none data-highlighted:scale-110 data-highlighted:bg-white/10 transition-transform">{e}</ContextMenu.Item>
              ))}
            </div>
            <ContextMenu.Item className={menuItem} onClick={onReply}><Reply size={15} />回复</ContextMenu.Item>
            {mine && <ContextMenu.Item className={menuItem}><Pencil size={15} />编辑</ContextMenu.Item>}
            <ContextMenu.Item className={menuItem}><Copy size={15} />复制文字</ContextMenu.Item>
            <ContextMenu.Item className={menuItem}><Pin size={15} />置顶消息</ContextMenu.Item>
            <ContextMenu.Item className={menuItem}><Link2 size={15} />复制消息链接</ContextMenu.Item>
            <ContextMenu.Separator className="mx-1 my-1 h-px bg-white/10" />
            <ContextMenu.Item className={cx(menuItem, 'text-bad data-highlighted:bg-bad data-highlighted:text-white')} onClick={onDelete}><Trash2 size={15} />删除消息</ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function Reaction({ r, onToggle }: { r: { emoji: string; count: number; mine?: boolean }; onToggle: () => void }) {
  return (
    <motion.button
      layout
      onClick={onToggle}
      whileTap={{ scale: 0.85 }}
      transition={spring}
      className={cx('flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] ring-1 transition-colors',
        r.mine ? 'bg-accent-soft ring-accent/60' : 'bg-white/[0.04] ring-line hover:ring-white/20')}
    >
      <span>{r.emoji}</span>
      <span className="relative h-4 overflow-hidden tabular-nums">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={r.count} className="block" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }} transition={spring}>{r.count}</motion.span>
        </AnimatePresence>
      </span>
    </motion.button>
  )
}

function MessageRow({ m, onReact, onReply, onDelete }: { m: Msg; onReact: (emoji: string) => void; onReply: () => void; onDelete: () => void }) {
  const p = people[m.author]
  const reduce = useReducedMotion()
  return (
    <motion.div
      layout="position"
      initial={reduce ? false : { opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: -24, transition: { duration: 0.18 } }}
      transition={spring}
    >
      <MessageMenu onReply={onReply} onDelete={onDelete} mine={m.author === 'me'}>
        <div className="group relative flex gap-3.5 px-5 py-2 transition-colors hover:bg-white/[0.025]">
          <Avatar p={p} size={38} />
          <div className="min-w-0 flex-1">
            {m.reply && <div className="mb-0.5 flex items-center gap-1.5 text-[12px] text-mute"><Reply size={12} className="-scale-x-100" />{m.reply}</div>}
            <div className="flex items-baseline gap-2">
              <span className="text-[14px] font-semibold" style={{ color: m.author === 'me' ? 'var(--color-accent)' : p.color }}>{p.name}</span>
              {p.role && <span className="rounded bg-accent-soft px-1.5 text-[10.5px] font-medium text-accent">{p.role}</span>}
              <span className="text-[11.5px] text-mute">{m.time}</span>
            </div>
            <div className="text-[14.5px] leading-relaxed text-[#dcdce0]">{m.text}</div>
            {m.code && <pre className="mt-1.5 max-w-xl rounded-lg bg-black/40 px-3.5 py-2.5 font-mono text-[12.5px] text-dim ring-1 ring-line">{m.code}</pre>}
            {m.image && (
              <motion.div whileHover={{ scale: 1.01 }} transition={soft} className="mt-2 grid h-[180px] w-[320px] place-items-center rounded-xl bg-gradient-to-br from-[#23202e] to-[#16161b] text-[12px] text-mute ring-1 ring-line">
                [ 图片：{m.image} ]
              </motion.div>
            )}
            {m.reactions && m.reactions.length > 0 && (
              <motion.div layout className="mt-2 flex flex-wrap gap-1.5">
                {m.reactions.map((r) => <Reaction key={r.emoji} r={r} onToggle={() => onReact(r.emoji)} />)}
              </motion.div>
            )}
          </div>
          <div className="pointer-events-none absolute -top-3 right-5 flex translate-y-1 gap-0.5 rounded-lg bg-[#1c1c21] p-0.5 opacity-0 shadow-lg ring-1 ring-white/10 transition-all duration-150 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100">
            <IconBtn label="添加回应" onClick={() => onReact('👍')}><SmilePlus size={16} /></IconBtn>
            <IconBtn label="回复" onClick={onReply}><Reply size={16} /></IconBtn>
            <IconBtn label="置顶"><Pin size={16} /></IconBtn>
          </div>
        </div>
      </MessageMenu>
    </motion.div>
  )
}

function Typing({ who }: { who: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="flex h-6 items-center gap-2 px-5 text-[12.5px] text-mute">
      <span className="flex gap-[3px]">
        {[0, 1, 2].map((i) => (
          <motion.i key={i} className="block size-[5px] rounded-full bg-dim" animate={{ y: [0, -3, 0] }} transition={{ duration: 0.7, repeat: Infinity, delay: i * 0.12 }} />
        ))}
      </span>
      <b className="font-semibold text-dim">{who}</b> 正在输入…
    </motion.div>
  )
}

/* ---------- chat ---------- */

function Chat(props: {
  channelId: string; messages: Msg[]; setMessages: (fn: (m: Msg[]) => Msg[]) => void
  showMembers: boolean; setShowMembers: (v: boolean) => void; typing: string | null
}) {
  const ch = categories.flatMap((c) => c.channels).find((c) => c.id === props.channelId)!
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState<Msg | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }) }, [props.messages.length, props.typing])

  const send = () => {
    const t = text.trim()
    if (!t) return
    props.setMessages((ms) => [...ms, { id: crypto.randomUUID(), author: 'me', time: now(), text: t, reply: replyTo ? `${people[replyTo.author].name}：${replyTo.text.slice(0, 14)}…` : undefined }])
    setText('')
    setReplyTo(null)
  }
  const react = (id: string, emoji: string) =>
    props.setMessages((ms) => ms.map((m) => {
      if (m.id !== id) return m
      const rs = [...(m.reactions ?? [])]
      const i = rs.findIndex((r) => r.emoji === emoji)
      if (i < 0) rs.push({ emoji, count: 1, mine: true })
      else rs[i] = { ...rs[i], mine: !rs[i].mine, count: rs[i].count + (rs[i].mine ? -1 : 1) }
      return { ...m, reactions: rs.filter((r) => r.count > 0) }
    }))

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-main ring-1 ring-line">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-5">
        <Hash size={18} className="text-mute" />
        <AnimatePresence mode="wait">
          <motion.div key={ch.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }} className="flex items-baseline gap-3">
            <span className="text-[15px] font-semibold">{ch.name}</span>
            <span className="text-[13px] text-mute">{ch.topic}</span>
          </motion.div>
        </AnimatePresence>
        <div className="flex-1" />
        <IconBtn label="通知设置" side="bottom"><Bell size={17} /></IconBtn>
        <IconBtn label="置顶消息" side="bottom"><Pin size={17} /></IconBtn>
        <IconBtn label={props.showMembers ? '隐藏成员列表' : '显示成员列表'} side="bottom" active={props.showMembers} onClick={() => props.setShowMembers(!props.showMembers)}><Users size={17} /></IconBtn>
      </header>

      <div ref={listRef} className="flex flex-1 flex-col overflow-y-auto pb-2">
        <div className="flex-1" />
        <AnimatePresence mode="wait">
          <motion.div key={ch.id} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}>
            <div className="px-5 pt-6 pb-4">
              <div className="mb-3 grid size-14 place-items-center rounded-2xl bg-white/[0.05] ring-1 ring-line"><Hash size={28} className="text-dim" /></div>
              <div className="text-[22px] font-bold">欢迎来到 #{ch.name}</div>
              <div className="text-[13.5px] text-mute">这是 #{ch.name} 频道的开始。右键任意消息试试新菜单，Ctrl K 打开快速跳转。</div>
            </div>
            <AnimatePresence initial={false}>
              {props.messages.map((m) => (
                <MessageRow key={m.id} m={m} onReact={(e) => react(m.id, e)}
                  onReply={() => { setReplyTo(m); inputRef.current?.focus() }}
                  onDelete={() => props.setMessages((ms) => ms.filter((x) => x.id !== m.id))} />
              ))}
            </AnimatePresence>
          </motion.div>
        </AnimatePresence>
      </div>

      <AnimatePresence>{props.typing && <Typing who={props.typing} />}</AnimatePresence>

      <div className="px-4 pb-4">
        <motion.div layout transition={soft} className="overflow-hidden rounded-2xl bg-raised ring-1 ring-line transition-shadow focus-within:ring-accent/50 focus-within:shadow-[0_0_0_4px_rgb(139_123_255/0.10)]">
          <AnimatePresence initial={false}>
            {replyTo && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft}>
                <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-[12.5px] text-mute">
                  <Reply size={13} />回复 <b className="font-semibold text-dim">{people[replyTo.author].name}</b>
                  <span className="truncate">{replyTo.text}</span>
                  <button aria-label="取消回复" onClick={() => setReplyTo(null)} className="ml-auto rounded p-0.5 hover:bg-white/10"><X size={14} /></button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="flex min-h-12 items-center gap-1 px-2">
            <IconBtn label="上传文件"><Paperclip size={18} /></IconBtn>
            <label className="flex flex-1">
              <span className="sr-only">消息</span>
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send() }}
                placeholder={`给 #${ch.name} 发消息`}
                className="h-12 flex-1 bg-transparent px-2 text-[14.5px] outline-none placeholder:text-mute"
              />
            </label>
            <IconBtn label="提及"><AtSign size={18} /></IconBtn>
            <IconBtn label="表情"><Smile size={18} /></IconBtn>
            <AnimatePresence>
              {text.trim() && (
                <motion.button aria-label="发送" onClick={send} initial={{ scale: 0, rotate: -45 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }} transition={spring} whileTap={{ scale: 0.85 }}
                  className="grid size-9 place-items-center rounded-xl bg-accent text-[#0b0b0e]">
                  <SendHorizontal size={17} />
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </main>
  )
}

/* ---------- members ---------- */

function Members({ speaking }: { speaking: Set<string> }) {
  const groups = [
    { t: '管理员', ids: ['me'] },
    { t: '在线', ids: ['yuki', 'shigure', 'yuudachi'] },
    { t: '离线', ids: ['hibiki', 'ikazuchi'] },
  ]
  return (
    <motion.aside
      aria-label="成员"
      initial={{ width: 0, opacity: 0 }} animate={{ width: 240, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={soft}
      className="shrink-0 overflow-hidden bg-panel ring-1 ring-line"
    >
      <div className="w-[240px] px-2 py-4">
        {groups.map((g) => (
          <div key={g.t} className="mb-3">
            <div className="px-2 pb-1 text-[11.5px] font-semibold tracking-wide text-mute">{g.t} — {g.ids.length}</div>
            {g.ids.map((id, i) => {
              const p = people[id]
              return (
                <motion.button key={id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ ...soft, delay: 0.04 * i }}
                  className="flex h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-white/[0.05]" style={{ opacity: p.status === 'offline' ? 0.5 : 1 }}>
                  <Avatar p={p} size={32} ring="#0e0e11" speaking={speaking.has(id)} />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[13.5px]" style={{ color: id === 'me' ? 'var(--color-accent)' : undefined }}>{p.name}</div>
                    {p.activity && <div className="truncate text-[11.5px] text-mute">{p.activity}</div>}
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

/* ---------- command palette ---------- */

function Palette({ open, setOpen, go }: { open: boolean; setOpen: (v: boolean) => void; go: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const items = useMemo(() => {
    const chs = categories.flatMap((c) => c.channels).map((c) => ({ id: c.id, label: c.name, sub: '岛风的小窝', kind: c.kind }))
    const ps = Object.values(people).map((p) => ({ id: 'p:' + p.id, label: p.name, sub: '成员', kind: 'person' as const }))
    return [...chs, ...ps].filter((i) => !q || i.label.includes(q))
  }, [q])
  useEffect(() => { setSel(0) }, [q])
  useEffect(() => { if (!open) setQ('') }, [open])
  const pick = (id: string) => { if (!id.startsWith('p:')) go(id); setOpen(false) }
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed top-[18%] left-1/2 w-[560px] -translate-x-1/2 overflow-hidden rounded-2xl bg-[#18181c]/95 shadow-2xl shadow-black/60 ring-1 ring-white/10 backdrop-blur-xl transition-[scale,opacity,translate] duration-200 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-[0.97] data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">快速跳转</Dialog.Title>
          <div className="flex items-center gap-3 border-b border-line px-4">
            <Search size={18} className="text-mute" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="跳转到频道或成员…"
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)) }
                if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
                if (e.key === 'Enter' && items[sel]) pick(items[sel].id)
              }}
              className="h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-mute" />
            <span className="rounded bg-white/[0.06] px-1.5 py-px text-[11px] text-mute">Esc</span>
          </div>
          <div className="max-h-80 overflow-y-auto p-2">
            {items.length === 0 && <div className="px-3 py-8 text-center text-[13px] text-mute">没有找到匹配的结果</div>}
            {items.map((it, i) => (
              <button key={it.id} onMouseEnter={() => setSel(i)} onClick={() => pick(it.id)} className="relative flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px]">
                {sel === i && <motion.div layoutId="pal-sel" transition={spring} className="absolute inset-0 rounded-lg bg-white/[0.07]" />}
                <span className="relative text-mute">{it.kind === 'voice' ? <Volume2 size={16} /> : it.kind === 'person' ? <AtSign size={16} /> : <Hash size={16} />}</span>
                <span className="relative">{it.label}</span>
                <span className="relative ml-auto text-[12px] text-mute">{it.sub}</span>
                {sel === i && <motion.span initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} className="relative text-[11px] text-mute">回车</motion.span>}
              </button>
            ))}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/* ---------- system notification preview ---------- */

function NativeToast({ show, onOpen, onClose }: { show: boolean; onOpen: () => void; onClose: () => void }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div initial={{ x: 380, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 380, opacity: 0 }} transition={soft}
          className="fixed right-4 bottom-4 z-50 w-[360px] rounded-xl bg-[#2b2b2b] p-3.5 text-white shadow-2xl ring-1 ring-white/10" style={{ fontFamily: "'Segoe UI', 'Microsoft YaHei UI', sans-serif" }}>
          <div className="mb-2 flex items-center gap-2 text-[12px] text-white/70">
            <div className="size-3.5 rounded bg-gradient-to-br from-accent to-[#5b4bd6]" />Stoat
            <span className="ml-auto text-[10.5px] text-white/50">Windows 系统通知预览</span>
            <button aria-label="关闭通知" onClick={onClose} className="rounded p-0.5 hover:bg-white/10"><X size={13} /></button>
          </div>
          <button onClick={onOpen} className="flex w-full gap-3 text-left">
            <Avatar p={people.yuudachi} size={40} ring="#2b2b2b" />
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold">夕立 · #截图分享</div>
              <div className="text-[13px] text-white/80">刚拍到的，快来看！</div>
            </div>
          </button>
          <div className="mt-3 flex gap-2">
            <button onClick={onOpen} className="h-8 flex-1 rounded-md bg-white/10 text-[12.5px] hover:bg-white/15">查看</button>
            <button onClick={onClose} className="h-8 flex-1 rounded-md bg-white/10 text-[12.5px] hover:bg-white/15"><Check size={13} className="mr-1 inline" />标为已读</button>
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

  const goChannel = (id: string) => { setChannel(id); setUnread((u) => ({ ...u, [id]: 0 })); setToast(false) }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // simulated voice activity
  useEffect(() => {
    const t = setInterval(() => {
      const s = new Set<string>()
      if (Math.random() > 0.4) s.add('yuki')
      if (Math.random() > 0.6) s.add('shigure')
      if (voice && !muted && Math.random() > 0.65) s.add('me')
      setSpeaking(s)
    }, 1400)
    return () => clearInterval(t)
  }, [voice, muted])

  // simulated incoming activity
  useEffect(() => {
    const a = setTimeout(() => setTyping('时雨'), 2500)
    const b = setTimeout(() => {
      setTyping(null)
      setMsgs((m) => ({ ...m, general: [...m.general, { id: 'g-live', author: 'shigure', time: now(), text: '今晚九点老地方集合，记得开降噪 😆', reactions: [{ emoji: '👌', count: 1 }] }] }))
    }, 5200)
    const c = setTimeout(() => {
      setMsgs((m) => ({ ...m, shots: [...m.shots, { id: 's-live', author: 'yuudachi', time: now(), text: '刚拍到的，快来看！', image: '海边日落 3840×2160' }] }))
      setUnread((u) => ({ ...u, shots: (u.shots ?? 0) + 1 }))
      setToast(true)
    }, 9000)
    const d = setTimeout(() => setToast(false), 17000)
    return () => [a, b, c, d].forEach(clearTimeout)
  }, [])

  return (
    <Tooltip.Provider delay={350}>
      <div className="flex h-full flex-col" onContextMenu={(e) => e.preventDefault()}>
        <TitleBar onSearch={() => setPalette(true)} />
        <div className="flex min-h-0 flex-1">
          <ServerRail active={server} setActive={setServer} />
          <ChannelSidebar
            channel={channel} setChannel={goChannel} unread={unread}
            voice={voice} joinVoice={(id) => setVoice(id === voice ? voice : id)} leaveVoice={() => setVoice(null)}
            muted={muted} setMuted={setMuted} deaf={deaf} setDeaf={setDeaf} speaking={speaking}
          />
          <Chat
            channelId={channel} messages={msgs[channel] ?? []}
            setMessages={(fn) => setMsgs((m) => ({ ...m, [channel]: fn(m[channel] ?? []) }))}
            showMembers={showMembers} setShowMembers={setShowMembers} typing={channel === 'general' ? typing : null}
          />
          <AnimatePresence initial={false}>{showMembers && <Members key="members" speaking={speaking} />}</AnimatePresence>
        </div>
      </div>
      <Palette open={palette} setOpen={setPalette} go={goChannel} />
      <NativeToast show={toast} onOpen={() => goChannel('shots')} onClose={() => setToast(false)} />
    </Tooltip.Provider>
  )
}
