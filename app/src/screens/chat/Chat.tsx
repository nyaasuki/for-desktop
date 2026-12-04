import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDown, ArrowUp, Hash, MessageCircle, Users, Volume2 } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { useMessages } from '../../lib/messages'
import { Avatar, Key, cx, spring, type Presence } from '../../ui'
import { MessageItem, dayLabel, sameDay } from './Message'
import { Members } from './Members'

/*
  中间的聊天区：标题栏、消息列表、输入框，右边可开成员栏。
  外面用 key={channelId} 渲染，换频道时整个重建，状态不用手动清。
*/

const GROUP_GAP = 7 * 60 * 1000

export function Chat({ channelId, serverId }: { channelId: string; serverId?: string }) {
  const { client } = useClient()
  const c = client!
  const head = useSnapshot(() => {
    const x = c.channels.get(channelId)
    if (!x) return null
    const u = x.type === 'DirectMessage' ? x.recipient : undefined
    return {
      name: u ? u.displayName : (x.name ?? ''), topic: u ? u.statusMessage() : x.description,
      kind: u ? ('dm' as const) : x.type === 'Group' ? ('group' as const) : x.isVoice ? ('voice' as const) : ('text' as const),
      uid: u?.id, avatar: u?.avatar ? u.avatarURL : undefined, presence: u ? (u.online ? u.presence : 'Invisible') as Presence : undefined,
      canSend: x.havePermission('SendMessage'),
    }
  }, [channelId])
  const [showMembers, setShowMembers] = useState(() => localStorage.getItem('stoat:members') !== '0')
  useEffect(() => { localStorage.setItem('stoat:members', showMembers ? '1' : '0') }, [showMembers])

  if (!head) return <main className="flex-1" />
  const membersAllowed = head.kind !== 'dm'
  return (
    <>
      <main className="flex min-w-0 flex-1 flex-col py-2">
        <div className="raised relative flex min-h-0 flex-1 flex-col rounded-[26px]">
          <header className="flex h-16 shrink-0 items-center gap-3 px-6">
            {head.kind === 'dm' ? <Avatar id={head.uid!} name={head.name} src={head.avatar} size={36} presence={head.presence} />
              : <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose">{head.kind === 'voice' ? <Volume2 size={18} /> : head.kind === 'group' ? <MessageCircle size={18} /> : <Hash size={18} />}</div>}
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[16px] font-bold">{head.name}</div>
              {head.topic && <div className="truncate text-[12px] text-faint">{head.topic}</div>}
            </div>
            <div className="flex-1" />
            {membersAllowed && (
              <Key label={showMembers ? '隐藏成员' : '显示成员'} side="bottom" on={showMembers} onClick={() => setShowMembers(!showMembers)}><Users size={16} /></Key>
            )}
          </header>
          <MessageList channelId={channelId} title={head.name} kind={head.kind} />
          <Typing channelId={channelId} />
          <Composer channelId={channelId} title={head.kind === 'dm' ? '@' + head.name : head.kind === 'group' ? head.name : '#' + head.name} canSend={head.canSend} />
        </div>
      </main>
      <AnimatePresence initial={false}>
        {membersAllowed && showMembers && <Members key="members" serverId={serverId} channelId={channelId} />}
      </AnimatePresence>
    </>
  )
}

/* ---------- 消息列表 ---------- */

function MessageList({ channelId, title, kind }: { channelId: string; title: string; kind: 'dm' | 'group' | 'voice' | 'text' }) {
  const { client } = useClient()
  const c = client!
  const list = useMessages(c, channelId)
  const { ids, loading, atStart, loadingOlder, loadOlder } = list
  const me = c.user?.id

  // 打开频道那一刻的已读位置，用来画「新消息」分隔线
  const [lastRead] = useState(() => c.channelUnreads.get(channelId)?.lastMessageId)
  const meta = useSnapshot(() => ids.map((id) => {
    const m = c.messages.get(id)
    return { id, author: m?.authorId ?? m?.masquerade?.name ?? '', at: m?.createdAt ?? new Date(0), sys: !!m?.systemMessage, reply: !!m?.replyIds?.length, masq: m?.masquerade?.name }
  }), [ids])
  const unreadFrom = useMemo(() => (lastRead ? meta.find((x) => x.id > lastRead && x.author !== me)?.id : undefined), [meta, lastRead, me])

  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  const initial = useRef(true)
  const knownIds = useRef(new Set<string>())
  const prevFirst = useRef<string | undefined>(undefined)
  const fromBottom = useRef(0)

  // 列表变化后调整滚动：首次到未读或底部；往上加载时保持位置；在底部时跟着新消息
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !ids.length) return
    if (initial.current) {
      initial.current = false
      const target = unreadFrom ? el.querySelector(`[data-divider]`) : null
      if (target instanceof HTMLElement && target.offsetTop > el.clientHeight * 0.4) {
        el.scrollTop = target.offsetTop - el.clientHeight * 0.3
        stick.current = false
      } else el.scrollTop = el.scrollHeight
    } else if (prevFirst.current && ids[0] !== prevFirst.current) {
      el.scrollTop = el.scrollHeight - fromBottom.current
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight
    }
    prevFirst.current = ids[0]
    // 下一帧之后出现的才算「新消息」，带入场动画
    requestAnimationFrame(() => ids.forEach((id) => knownIds.current.add(id)))
  }, [ids, unreadFrom])

  // 图片加载完高度会变：贴底时继续贴底
  useEffect(() => {
    const el = box.current, content = inner.current
    if (!el || !content) return
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight })
    ro.observe(content)
    return () => ro.disconnect()
  }, [])

  const onScroll = useCallback(() => {
    const el = box.current
    if (!el) return
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight
    stick.current = gap < 40
    setAtBottom(gap < 120)
    fromBottom.current = el.scrollHeight - el.scrollTop
    if (el.scrollTop < 400 && !atStart && !loading) loadOlder()
  }, [atStart, loading, loadOlder])

  // 看到底了而且窗口在前台 → 标为已读
  const unread = useSnapshot(() => c.channels.get(channelId)?.unread ?? false, [channelId])
  useEffect(() => {
    const ack = () => { if (atBottom && document.hasFocus() && c.channels.get(channelId)?.unread) c.channels.get(channelId)?.ack() }
    ack()
    window.addEventListener('focus', ack)
    return () => window.removeEventListener('focus', ack)
  }, [c, channelId, atBottom, unread, ids.length])

  const toBottom = () => { const el = box.current; if (el) { stick.current = true; el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) } }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [overflow-anchor:none] [mask-image:linear-gradient(180deg,transparent,#000_24px)]">
        <div ref={inner} className="flex min-h-full flex-col">
          <div className="flex-1" />
          {loading ? <Skeleton /> : (
            <>
              {atStart ? <Welcome title={title} kind={kind} /> : <div className="grid h-12 place-items-center font-mono text-[11px] text-faint">{loadingOlder ? '加载更早的消息…' : ''}</div>}
              {list.error && <div className="mx-4 my-2 rounded-xl bg-rose-soft px-3 py-2 text-[13px] text-rose-deep">{list.error} <button className="ml-2 font-bold underline" onClick={list.reload}>重试</button></div>}
              {meta.map((x, i) => {
                const prev = meta[i - 1]
                const newDay = !prev || !sameDay(prev.at, x.at)
                const divider = x.id === unreadFrom
                const grouped = !!prev && !newDay && !divider && !x.sys && !prev.sys && !x.reply && prev.author === x.author && prev.masq === x.masq && x.at.getTime() - prev.at.getTime() < GROUP_GAP
                return (
                  <Fragment key={x.id}>
                    {newDay && <DayLine label={dayLabel(x.at)} />}
                    {divider && <UnreadLine />}
                    <MessageItem id={x.id} grouped={grouped} fresh={!initial.current && !knownIds.current.has(x.id)} />
                  </Fragment>
                )
              })}
            </>
          )}
        </div>
      </div>
      <AnimatePresence>
        {!atBottom && !loading && (
          <motion.button key="jump" initial={{ opacity: 0, y: 10, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.9 }} transition={spring}
            onClick={toBottom} className="raised absolute right-5 bottom-3 flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold text-sub hover:text-ink">
            <ArrowDown size={15} />{unread ? '有新消息' : '回到最新'}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  )
}

function DayLine({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 px-5 pt-4 pb-1">
      <span className="h-px flex-1 bg-[#e1ded9]" />
      <span className="font-mono text-[11px] text-faint">{label}</span>
      <span className="h-px flex-1 bg-[#e1ded9]" />
    </div>
  )
}

function UnreadLine() {
  return (
    <div data-divider className="flex items-center gap-3 px-5 pt-3 pb-1">
      <span className="h-px flex-1 bg-[#e0567a]/50" />
      <span className="rounded-md bg-rose px-1.5 py-px font-mono text-[10.5px] font-bold text-white">新消息</span>
    </div>
  )
}

function Welcome({ title, kind }: { title: string; kind: string }) {
  return (
    <div className="relative mx-4 mt-5 mb-2 overflow-hidden rounded-[20px] px-5 py-5">
      <div className="dots-ink fade-l absolute inset-0" />
      <div className="relative">
        <div className="text-[30px] leading-none font-extrabold tracking-tight text-rose">{kind === 'dm' ? '@' : kind === 'group' ? '' : '#'}{title}</div>
        <div className="mt-2 text-[13px] text-sub">{kind === 'dm' ? `这是你和 ${title} 私信的开始。` : kind === 'group' ? '这是群聊的开始。' : '频道从这里开始。'}</div>
      </div>
    </div>
  )
}

function Skeleton() {
  return (
    <div className="px-4 pb-2" aria-label="加载中">
      {[0.62, 0.38, 0.8, 0.5, 0.7].map((w, i) => (
        <div key={i} className="mt-4 flex animate-pulse gap-3.5" style={{ animationDelay: i * 90 + 'ms' }}>
          <div className="size-[38px] shrink-0 rounded-full bg-black/[0.06]" />
          <div className="flex-1 pt-1">
            <div className="h-3 w-24 rounded-full bg-black/[0.07]" />
            <div className="mt-2 h-3 rounded-full bg-black/[0.05]" style={{ width: w * 100 + '%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/* ---------- 正在输入 ---------- */

function Typing({ channelId }: { channelId: string }) {
  const { client } = useClient()
  const c = client!
  const names = useSnapshot(() => (c.channels.get(channelId)?.typing ?? []).filter((u) => u && u.id !== c.user?.id).map((u) => u.displayName), [channelId])
  const text = names.length === 0 ? '' : names.length <= 3 ? names.join('、') : `${names.length} 个人`
  return (
    <div className="h-6 shrink-0">
      <AnimatePresence>
        {text && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="flex h-6 items-center gap-2 px-6 text-[12.5px] text-faint">
            <span className="flex gap-[3px]">
              {[0, 1, 2].map((i) => <motion.i key={i} className="block size-[4px] rounded-full bg-rose" animate={{ opacity: [0.25, 1, 0.25] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}
            </span>
            <b className="font-semibold text-sub">{text}</b>正在输入…
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ---------- 输入框（第 1 步先做纯文字发送，第 2 步补回复、附件、@ 补全、表情） ---------- */

const drafts = new Map<string, string>()

function Composer({ channelId, title, canSend }: { channelId: string; title: string; canSend: boolean }) {
  const { client } = useClient()
  const c = client!
  const [text, setText] = useState(() => drafts.get(channelId) ?? '')
  const [sending, setSending] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { drafts.set(channelId, text) }, [channelId, text])
  useEffect(() => { ref.current?.focus() }, [channelId])
  // 输入框自动长高，最多 40% 窗口高
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = Math.min(el.scrollHeight, window.innerHeight * 0.4) + 'px'
  }, [text])

  const send = async () => {
    const t = text.trim()
    const ch = c.channels.get(channelId)
    if (!t || !ch || sending) return
    setSending(true)
    setText('')
    ch.stopTyping()
    try {
      await ch.sendMessage({ content: t })
    } catch {
      setText(t) // 发失败了把字还回去
    } finally {
      setSending(false)
      ref.current?.focus()
    }
  }

  if (!canSend) {
    return <div className="mx-4 mb-4 grid h-[52px] place-items-center rounded-[18px] bg-black/[0.035] text-[13px] text-faint">你没有在这个频道发言的权限</div>
  }
  const ready = !!text.trim()
  return (
    <div className="px-4 pt-1 pb-4">
      <div className="well flex items-end gap-1.5 rounded-[18px] px-2 py-2 transition-shadow focus-within:shadow-[0_0_0_1.5px_#e0567a,0_0_0_5px_rgb(224_86_122/.12)]">
        <label className="flex min-w-0 flex-1"><span className="sr-only">消息</span>
          <textarea ref={ref} rows={1} value={text} placeholder={`给 ${title} 发消息`}
            onChange={(e) => { setText(e.target.value); if (e.target.value) c.channels.get(channelId)?.startTyping() }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
            }}
            className="max-h-[40vh] min-h-[36px] flex-1 resize-none bg-transparent px-2 py-[7px] text-[14.5px] leading-[22px] outline-none placeholder:text-faint" />
        </label>
        <motion.div animate={{ scale: ready ? 1 : 0.85, opacity: ready ? 1 : 0.45 }} transition={spring}>
          <Key label="发送（回车）" tone="rose" size={36} onClick={send} className={cx(sending && 'animate-pulse')}><ArrowUp size={18} strokeWidth={2.4} /></Key>
        </motion.div>
      </div>
    </div>
  )
}
