import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { CornerDownLeft, Hash, Megaphone, MessageCircle, MessagesSquare, NotebookPen, Search, Server, User, Volume2 } from 'lucide-react'
import { ChannelGlyph } from '../components/ChannelGlyph'
import { isPrivateChannel } from '../lib/privateChannel'
import { useClient } from '../lib/client'
import { useNav } from '../lib/nav'
import { useSnapshot } from '../lib/solid'
import { mentionCount } from '../lib/mentionCount'
import { Avatar, cx } from '../ui'
import { useBackClose } from '../lib/backstack'
import { kbd } from '../lib/native'

/*
  快速跳转（Ctrl K，或点标题栏的搜索框）：输入名字，跳到频道、私信、群聊、服务器或好友。
  上下键选，回车打开。没输入时列出有未读的地方和最近的私信。
*/

type Item = {
  key: string
  kind: 'channel' | 'ann' | 'forum' | 'voice' | 'dm' | 'group' | 'server' | 'friend' | 'notes'
  name: string
  sub?: string
  /** 头像 / 图标 */
  avatarId?: string
  avatar?: string
  unread?: boolean
  mentions?: number
  /** 私密频道：图标带锁 */
  priv?: boolean
  /** 排序用：越大越靠前 */
  weight: number
  open: () => void | Promise<void>
}

const kindIcon = { channel: Hash, ann: Megaphone, forum: MessagesSquare, voice: Volume2, dm: User, group: MessageCircle, server: Server, friend: User, notes: NotebookPen }
const kindLabel = { channel: '频道', ann: '公告', forum: '论坛', voice: '语音', dm: '私信', group: '群聊', server: '服务器', friend: '好友', notes: '笔记' }

/** 名字匹配打分：完全相同 > 开头相同 > 词开头 > 包含 > 按顺序包含所有字（模糊）；不匹配返回 -1 */
export function score(name: string, q: string) {
  const n = name.toLowerCase(), s = q.toLowerCase().trim()
  if (!s) return 0
  if (n === s) return 100
  if (n.startsWith(s)) return 80
  if (n.split(/[\s_\-·]+/).some((w) => w.startsWith(s))) return 60
  if (n.includes(s)) return 40
  let i = 0
  for (const ch of n) if (ch === s[i]) i++
  return i === s.length ? 10 : -1
}

export function QuickSwitch({ open, setOpen, openServer }: { open: boolean; setOpen: (v: boolean) => void; openServer: (id: string) => void }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) { setQ(''); setSel(0) } }, [open])

  const items = useSnapshot((): Item[] => {
    if (!open) return []
    const out: Item[] = []
    const dmUsers = new Set<string>()
    for (const ch of c.channels.values()) {
      if (ch.type === 'DirectMessage' && ch.recipient) {
        const u = ch.recipient
        dmUsers.add(u.id)
        out.push({ key: ch.id, kind: 'dm', name: u.displayName, sub: u.username !== u.displayName ? u.username : undefined, avatarId: u.id, avatar: u.avatar ? u.avatarURL : undefined,
          unread: ch.unread, weight: (ch.lastMessageId ? 2 : 0) + (ch.unread ? 3 : 0), open: () => nav.openDm(ch.id) })
      } else if (ch.type === 'SavedMessages') {
        out.push({ key: ch.id, kind: 'notes', name: '笔记', sub: '或许是树洞？', weight: 1, open: () => nav.openDm(ch.id) })
      } else if (ch.type === 'Group') {
        out.push({ key: ch.id, kind: 'group', name: ch.name ?? '群聊', sub: `${ch.recipientIds.size} 人`, avatarId: ch.id, avatar: ch.iconURL,
          unread: ch.unread, weight: 2 + (ch.unread ? 3 : 0), open: () => nav.openDm(ch.id) })
      } else if (ch.server && ch.type === 'TextChannel') {
        // 论坛里的帖子不单独列（进论坛再找）
        if (ch.isPost || !ch.havePermission('ViewChannel')) continue
        const sid = ch.server.id
        const mentions = mentionCount(c, ch)
        out.push({ key: ch.id, kind: ch.isVoice ? 'voice' : ch.isAnnouncement ? 'ann' : ch.isForum ? 'forum' : 'channel', name: ch.name ?? '', sub: ch.server.name, priv: isPrivateChannel(ch),
          unread: ch.unread && !ch.muted, mentions, weight: (ch.unread && !ch.muted ? 3 : 0) + (mentions ? 5 : 0) + 1, open: () => nav.openChannel(sid, ch.id, ch.isVoice ? 'stage' : undefined) })
      }
    }
    for (const s of c.servers.values()) {
      out.push({ key: s.id, kind: 'server', name: s.name, avatarId: s.id, avatar: s.iconURL, weight: 1, open: () => openServer(s.id) })
    }
    // 还没开过私信的好友：选中时再建私信
    for (const u of c.users.values()) {
      if (u.relationship !== 'Friend' || dmUsers.has(u.id)) continue
      out.push({ key: 'u' + u.id, kind: 'friend', name: u.displayName, sub: u.username, avatarId: u.id, avatar: u.avatar ? u.avatarURL : undefined, weight: 0,
        open: async () => { const ch = await u.openDM(); nav.openDm(ch.id) } })
    }
    return out
  }, [open])

  const shown = useMemo(() => {
    const s = q.trim()
    if (!s) return items.filter((x) => x.unread || x.kind === 'dm' || x.kind === 'group').sort((a, b) => b.weight - a.weight).slice(0, 12)
    return items.map((x) => ({ x, sc: Math.max(score(x.name, s), x.sub ? score(x.sub, s) - 30 : -1) }))
      .filter((r) => r.sc >= 0).sort((a, b) => b.sc - a.sc || b.x.weight - a.x.weight).slice(0, 30).map((r) => r.x)
  }, [items, q])
  useEffect(() => setSel(0), [q])
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [sel])

  const go = (x?: Item) => {
    if (!x) return
    setOpen(false)
    void x.open()
  }
  // 手机上返回键关掉弹窗
  useBackClose(open, () => setOpen(false))

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/45 backdrop-blur-[4px] transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="raised fixed top-[14%] left-1/2 z-40 w-[min(560px,92%)] -translate-x-1/2 overflow-hidden rounded-[24px] outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">快速跳转</Dialog.Title>
          <div className="p-3">
            <div className="well flex h-12 items-center gap-2.5 rounded-[15px] px-4">
              <Search size={17} className="shrink-0 text-faint" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="跳到频道、私信、服务器或好友…" aria-label="快速跳转"
                role="combobox" aria-expanded aria-controls="qs-list" aria-activedescendant={shown[sel] ? 'qs-' + shown[sel].key : undefined}
                onKeyDown={(e) => {
                  // 输入法还在组字：回车、方向键是给输入法的
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => Math.min(shown.length - 1, i + 1)) }
                  else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(0, i - 1)) }
                  else if (e.key === 'Enter') { e.preventDefault(); go(shown[sel]) }
                }}
                className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
            </div>
          </div>
          <div ref={listRef} id="qs-list" role="listbox" aria-label="结果" className="max-h-[min(420px,calc(var(--app-h,100vh)*0.56))] overflow-y-auto px-2 pb-2">
            {!q.trim() && shown.length > 0 && <div className="px-3 pt-1 pb-1.5 font-mono text-[10.5px] tracking-wider text-faint">未读和最近的私信</div>}
            {shown.map((x, i) => {
              const Icon = kindIcon[x.kind]
              const round = x.kind === 'dm' || x.kind === 'friend'
              return (
                <button key={x.key} id={'qs-' + x.key} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => go(x)}
                  className={cx('flex h-11 w-full items-center gap-3 rounded-[13px] px-3 text-left', i === sel ? 'bg-rose-soft' : '')}>
                  {x.avatarId && (round || x.kind === 'server' || x.kind === 'group')
                    ? (round ? <Avatar id={x.avatarId} name={x.name} src={x.avatar} size={26} />
                      : <span className="grid size-[26px] shrink-0 place-items-center overflow-hidden rounded-[8px] bg-line text-[12px] font-bold text-sub">{x.avatar ? <img src={x.avatar} alt="" className="size-full object-cover" /> : [...x.name][0]}</span>)
                    : <span className="grid size-[26px] shrink-0 place-items-center text-faint">{x.priv && (x.kind === 'channel' || x.kind === 'ann' || x.kind === 'forum' || x.kind === 'voice') ? <ChannelGlyph kind={x.kind === 'channel' ? 'text' : x.kind} size={18} locked /> : <Icon size={18} />}</span>}
                  <span className={cx('min-w-0 truncate text-[14px]', x.unread ? 'font-bold text-ink' : 'font-semibold')}>{x.name}</span>
                  {x.sub && <span className="min-w-0 truncate text-[12px] text-faint">{x.sub}</span>}
                  <span className="flex-1" />
                  {!!x.mentions && <span className="rounded-md bg-rose px-1.5 font-mono text-[11px] font-bold text-white">{x.mentions}</span>}
                  {x.unread && !x.mentions && <span className="size-2 rounded-full bg-rose" />}
                  <span className={cx('shrink-0 font-mono text-[10.5px]', i === sel ? 'text-rose-deep' : 'text-faint')}>{i === sel ? <CornerDownLeft size={13} /> : kindLabel[x.kind]}</span>
                </button>
              )
            })}
            {q.trim() && !shown.length && <div className="px-3 py-8 text-center text-[13px] text-faint">没有找到「{q.trim()}」</div>}
          </div>
          <div className="flex gap-4 border-t border-line px-5 py-2 font-mono text-[10.5px] text-faint">
            <span>↑↓ 选择</span><span>回车 打开</span><span>Esc 关闭</span><span className="ml-auto">{kbd('搜消息用 Ctrl F')}</span>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
