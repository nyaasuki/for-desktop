import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Popover } from '@base-ui/react/popover'
import { ArrowUp, AtSign, FileText, Hash, LoaderCircle, Lock, Paperclip, Reply, Search, Shield, Smile, SquareSlash, X } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { humanSize, uploadFile } from '../../lib/upload'
import { codeAwarePaste } from '../../lib/paste'
import { customEmojiIds, loadEmoji, searchEmoji, type EmojiItem } from '../../lib/emoji'
import { plain } from '../../lib/markdown'
import { Avatar, Key, cx, soft, spring } from '../../ui'
import { EmojiPicker, type Picked } from './EmojiPicker'
import { useChat } from './context'
import { nameStyle } from './Message'
import { enqueue, onRestore } from './outbox'
import { usePhone, useTouch } from '../../lib/layout'
import { Sheet } from '../../components/Sheet'
import { autocompleteError, channelCommands, commandError, forgetCommands, requestAutocomplete, runCommand, type ChannelCommand, type CommandChoice } from '../../lib/commands'
import { addPending, attachInteraction, dismiss } from '../../lib/ephemeral'
import { noteInteraction } from '../../lib/botModals'
import { filledOptions, parseCommand, resolveOptions, segAt, TYPE_ZH, type Parsed } from './commandText'

/*
  输入框：
  - 回车发送，Shift+回车换行，输入法选字时的回车不算
  - 每个频道单独存草稿
  - 回复（可以同时回复多条，每条可选是否 @ 对方）
  - 附件：点按钮、粘贴截图、拖进聊天区；加进来就开始上传，显示进度
  - @ 成员 / 身份组、# 频道、: 表情 补全。输入框里显示名字，发送时换成 <@id> 这类代码
  - 输入框为空时按 ↑ 编辑自己的上一条消息
*/

type Up = { key: string; file: File; preview?: string; pct: number; id?: string; err?: string; ctrl: AbortController }
/** 补全或表情面板插进去的一段：显示的是 display，发出去换成 token（`<@用户 id>`、`:表情 id:`）。按位置记，
    编辑时跟着挪，改到它里面就作废；同名的两个人各是各的 */
type Mark = { start: number; display: string; token: string }
type Draft = { text: string; files: Up[]; replies: { id: string; mention: boolean }[]; marks: Mark[] }
type Suggest = { key: string; label: string; sub?: string; icon: React.ReactNode; insert: string; token?: [string, string]
  /** 第二行说明（斜杠命令用） */
  desc?: string
  /** 自己决定插入什么（斜杠命令用），不走 insert */
  apply?: () => void }

/** 没发出去的草稿：按频道存，重启后还在（存在本机，不同步） */
const K_DRAFTS = 'stoat:drafts'
const drafts = new Map<string, string>((() => { try { return Object.entries(JSON.parse(localStorage.getItem(K_DRAFTS) ?? '{}')) as [string, string][] } catch { return [] } })())
let draftTimer: ReturnType<typeof setTimeout> | undefined
const saveDrafts = () => {
  clearTimeout(draftTimer)
  draftTimer = setTimeout(() => localStorage.setItem(K_DRAFTS, JSON.stringify(Object.fromEntries([...drafts].filter(([, v]) => v.trim()).slice(-100)))), 500)
}
const K_MAX = 5

export function Composer({ title, canSend, canUpload, ann = false, hint, closed = false }: {
  title: string; canSend: boolean; canUpload: boolean; ann?: boolean
  /** 换掉默认的占位字（帖子：「回复这个帖子」） */
  hint?: string
  /** 帖子被关闭了：没权限的人显示只读条 */
  closed?: boolean
}) {
  const { client } = useClient()
  const c = client!
  const chat = useChat()
  const { channelId, serverId } = chat
  const [text, setText] = useState(() => drafts.get(channelId) ?? '')
  const [files, setFiles] = useState<Up[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [caret, setCaret] = useState(0)
  const [sel, setSel] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [emojiData, setEmojiData] = useState<EmojiItem[] | null>(null)
  const marks = useRef<Mark[]>([])
  // 下一次文字变化时要加上的（插入补全时，位置按插入以后的文字算）
  const pendingMarks = useRef<Mark[]>([])
  const prevText = useRef(text)
  const ref = useRef<HTMLTextAreaElement>(null)
  // 手机：按键大一号、字号 16（iOS 小于 16 会放大页面）；手指输入时回车换行，点按钮发送
  const phone = usePhone()
  // 输入框的宽度：占位字「给 #频道 发消息」放不下时只写「发消息」（窄窗口、成员栏开着时）
  const [box, setBox] = useState<{ w: number; font: string }>({ w: 0, font: '' })
  // 输入框窄到不够打字（界面大小 150% 的最小窗口这种）时收起「提及」键，@ 照样能直接打。
  // 收起后输入框会宽 40 左右，所以收和放用不同的线（110 / 160），免得来回跳
  const [tight, setTight] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { const cs = getComputedStyle(el); const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); setBox({ w, font: cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` }); setTight((t) => (t ? w < 160 : w < 110)) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [canSend])
  const touch = useTouch()
  const ks = phone ? 40 : 36, is = phone ? 20 : 18
  const fileInput = useRef<HTMLInputElement>(null)
  // 老版本服务器的配置里没有 limits，读取会抛错，用默认值
  const limits = (() => { try { return c.limits } catch { return undefined } })()
  const maxLen = limits?.message_length ?? 2000
  const maxFiles = limits?.message_attachments ?? K_MAX
  // 被禁言时输入框显示到几点（禁言期间权限计算里没有发言权限）
  const mutedUntil = useSnapshot(() => {
    const t = serverId && c.user ? c.serverMembers.getByKey({ server: serverId, user: c.user.id })?.timeout : undefined
    if (!t || t <= new Date()) return ''
    return (new Date().toDateString() === t.toDateString() ? '' : `${t.getMonth() + 1}月${t.getDate()}日 `) + t.toTimeString().slice(0, 5)
  }, [serverId])

  useEffect(() => { if (text) drafts.set(channelId, text); else drafts.delete(channelId); saveDrafts() }, [channelId, text])
  // 文字每变一次：找出改动的那一段，前面的标记不动，后面的挪位置，碰到的作废；再加上刚插入的
  useLayoutEffect(() => {
    const old = prevText.current
    prevText.current = text
    if (old !== text) {
      // 只有新旧两段文字，改的位置可能有几种解释（比如删掉两个同名提及中的一个）：
      // 先比前缀和先比后缀各算一次，两种解释覆盖到的范围都算「可能改过」，碰到的标记作废，不猜是哪一个
      const span = (prefixFirst: boolean) => {
        let a = 0, b = 0
        const pre = (limit: number) => { while (a < limit && old[a] === text[a]) a++ }
        const suf = (limit: number) => { while (b < limit && old[old.length - 1 - b] === text[text.length - 1 - b]) b++ }
        if (prefixFirst) { pre(Math.min(old.length, text.length)); suf(Math.min(old.length, text.length) - a) }
        else { suf(Math.min(old.length, text.length)); pre(Math.min(old.length, text.length) - b) }
        return [a, old.length - b] as const
      }
      const [a1, e1] = span(true), [a2, e2] = span(false)
      const a = Math.min(a1, a2), oldEnd = Math.max(e1, e2), delta = text.length - old.length
      marks.current = marks.current.flatMap((m) => {
        const end = m.start + m.display.length
        if (end <= a) return [m]
        if (m.start >= oldEnd) return [{ ...m, start: m.start + delta }]
        return []
      })
    }
    for (const m of pendingMarks.current) if (text.slice(m.start, m.start + m.display.length) === m.display) marks.current.push(m)
    pendingMarks.current = []
  }, [text])
  useEffect(() => { chat.bindFocus(() => ref.current?.focus()) }, [chat])
  useEffect(() => { ref.current?.focus() }, [channelId])
  // 插入补全或表情后把光标放到插入内容后面（在同一次渲染里做，避免和继续打字的字抢位置）
  const pendingCaret = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current, pos = pendingCaret.current
    if (!el || pos === null) return
    pendingCaret.current = null
    el.focus(); el.setSelectionRange(pos, pos); setCaret(pos)
  }, [text])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = Math.min(el.scrollHeight, window.innerHeight * 0.4) + 'px'
  }, [text])

  /* ---------- 附件 ---------- */
  // 上传是副作用，不能放进 setFiles 的更新函数里（StrictMode 会把更新函数跑两遍，每个文件就传两次）
  const filesRef = useRef(files)
  filesRef.current = files
  /** 加附件，返回真的加上了几个 */
  const addFiles = useCallback((list: File[]): number => {
    if (!canUpload || !list.length) return 0
    const room = Math.max(0, maxFiles - filesRef.current.length)
    if (list.length > room) setErr(`一条消息最多 ${maxFiles} 个附件`)
    const add = list.slice(0, room).map((file): Up => ({ key: crypto.randomUUID(), file, pct: 0, ctrl: new AbortController(), preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined }))
    if (!add.length) return 0
    filesRef.current = [...filesRef.current, ...add]
    setFiles((cur) => [...cur, ...add])
    for (const u of add) {
      uploadFile(c, u.file, { signal: u.ctrl.signal, onProgress: (pct) => setFiles((fs) => fs.map((f) => (f.key === u.key ? { ...f, pct } : f))) })
        .then((id) => setFiles((fs) => fs.map((f) => (f.key === u.key ? { ...f, id, pct: 100 } : f))))
        .catch((e) => { if ((e as { type?: string })?.type !== 'Aborted') setFiles((fs) => fs.map((f) => (f.key === u.key ? { ...f, err: uploadError(e) } : f))) })
    }
    ref.current?.focus()
    return add.length
  }, [c, canUpload, maxFiles])
  // 拖文件进聊天区交给这里；输入框不在了（进入多选、换频道）就解开，不在看不见的地方上传
  useEffect(() => { chat.bindAddFiles((f) => { addFiles(f) }); return () => chat.bindAddFiles(() => {}) }, [chat, addFiles])
  const removeFile = (key: string) => setFiles((fs) => fs.filter((f) => { if (f.key === key) { f.ctrl.abort(); if (f.preview) URL.revokeObjectURL(f.preview) } return f.key !== key }))
  // 卸载时：还归输入框管的附件（交给发件箱的已经不在这里了）停止上传、释放预览
  useEffect(() => () => filesRef.current.forEach((f) => { if (!f.id) f.ctrl.abort(); if (f.preview) URL.revokeObjectURL(f.preview) }), [])

  /* ---------- 补全 ---------- */
  const trigger = useMemo(() => {
    const m = /(^|[\s(（])([@#:])([^\s@#:]{0,32})$/u.exec(text.slice(0, caret))
    if (!m) return null
    const t = { kind: m[2] as '@' | '#' | ':', q: m[3], start: caret - m[3].length - 1 }
    // 英文至少两个字母才补全（避免 12:30 这种），中文一个字就够
    if (t.kind === ':' && (t.q.length < 1 || (/^[\x00-\x7f]+$/.test(t.q) && t.q.length < 2))) return null
    if (dismissed === `${t.start}${t.kind}`) return null
    return t
  }, [text, caret, dismissed])
  useEffect(() => { if (trigger?.kind === ':' && !emojiData) loadEmoji().then(setEmojiData) }, [trigger, emojiData])

  /* ---------- 斜杠命令：文字以 / 开头时，选命令、填参数，回车运行（不往频道发消息） ---------- */
  // ok=false：这次没拿到列表（限流、网关报错、断网），过几秒自动再拿
  const [cmds, setCmds] = useState({ list: [] as ChannelCommand[], ok: true, loading: false })
  const commands = cmds.list
  const [cmdRetry, setCmdRetry] = useState(0)
  const [picked, setPicked] = useState<ChannelCommand | null>(null)
  /** 列表还没回来时按了回车：回来后再决定是运行命令还是普通发送 */
  const [enterQueued, setEnterQueued] = useState(false)
  const slash = text.startsWith('/')
  useEffect(() => { setCmds({ list: [], ok: true, loading: false }); setPicked(null); setEnterQueued(false) }, [channelId])
  useEffect(() => {
    if (!slash) return
    let alive = true
    setCmds((x) => ({ ...x, loading: true }))
    void channelCommands(c, channelId).then((r) => { if (alive) setCmds({ ...r, loading: false }) })
    return () => { alive = false }
  }, [slash, c, channelId, cmdRetry])
  useEffect(() => {
    if (!slash || cmds.ok || cmds.loading) return
    const t = setTimeout(() => setCmdRetry((n) => n + 1), 5_000)
    return () => clearTimeout(t)
  }, [slash, cmds.ok, cmds.loading])
  const parsed = useMemo(() => (slash ? parseCommand(text, commands, picked) : null), [slash, text, commands, picked])
  const seg = parsed ? segAt(parsed, caret) : undefined
  /* 参数自动补全：光标在机器人标了 autocomplete 的参数里，停 0.3 秒问一次机器人，候选放进下面的列表 */
  // 光标在最后、前面是空格（这个参数已经填完，接着列「还可以填」）时不问
  const acOpt = parsed && seg?.opt.autocomplete && !seg.opt.choices?.length && !(caret === text.length && /\s$/.test(text) && seg.value) ? seg.opt : undefined
  const acValue = acOpt && seg ? [...text.slice(seg.valueStart, caret).trim()].slice(0, 100).join('') : ''
  const acScope = acOpt && parsed ? `${channelId}/${parsed.cmd.bot}/${parsed.cmd.name}/${acOpt.name}` : ''
  const acKey = acScope ? `${acScope}\u0000${acValue}` : ''
  const [ac, setAc] = useState<{ scope: string; key: string; loading: boolean; choices: CommandChoice[]; note?: string } | null>(null)
  useEffect(() => {
    if (!acKey || !acOpt || !parsed) { setAc(null); return }
    // 还在问的时候先留着上一次的候选（同一个参数），免得列表一闪一闪
    setAc((x) => ({ scope: acScope, key: acKey, loading: true, choices: x?.scope === acScope ? x.choices : [] }))
    const ctl = new AbortController()
    const t = setTimeout(() => {
      const p = parseCommand(withMarks(text), commands, parsed.cmd)
      const others = p ? filledOptions(p, lookup, acOpt.name) : []
      requestAutocomplete(c, channelId, parsed.cmd.bot, parsed.cmd.name, acOpt.name, acValue, others, ctl.signal)
        .then((choices) => { if (!ctl.signal.aborted) setAc({ scope: acScope, key: acKey, loading: false, choices }) })
        .catch((e) => { if (!ctl.signal.aborted) setAc({ scope: acScope, key: acKey, loading: false, choices: [], note: autocompleteError(e) }) })
    }, 300)
    return () => { clearTimeout(t); ctl.abort() }
  }, [acKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const acNow = ac && ac.scope === acScope ? ac : null
  /** 列出来的候选是之前打的字问来的，新的还没回来 */
  const acStale = !!acOpt && !!acNow?.loading && acNow.choices.length > 0
  // 还在打命令名：`/xx`，光标在最后
  const pickerQ = slash && !parsed?.segs.length && /^\/\S*$/u.test(text) && caret === text.length && dismissed !== '/' ? text.slice(1).toLowerCase() : null

  const needPeople = trigger?.kind === '@' || seg?.opt.type === 'user'
  const people = useSnapshot(() => {
    if (!needPeople) return []
    if (serverId) {
      return c.serverMembers.filter((m) => m.id.server === serverId).flatMap((m) => {
        const u = m.user
        return u ? [{ id: u.id, name: m.nickname ?? u.displayName, username: u.username, avatar: m.avatar ? m.avatarURL : u.avatar ? u.avatarURL : undefined, colour: m.roleColour ?? undefined, online: u.online }] : []
      })
    }
    return (c.channels.get(channelId)?.recipients ?? []).map((u) => ({ id: u.id, name: u.displayName, username: u.username, avatar: u.avatar ? u.avatarURL : undefined, colour: undefined, online: u.online }))
  }, [needPeople, serverId, channelId])
  useEffect(() => { if (needPeople && serverId) c.servers.get(serverId)?.syncMembers().catch(() => {}) }, [needPeople, serverId, c])

  const baseSuggestions = useMemo((): Suggest[] => {
    if (!trigger) return []
    const q = trigger.q.toLowerCase()
    if (trigger.kind === '@') {
      const users = people
        .filter((p) => p.id !== c.user?.id && (p.name.toLowerCase().includes(q) || p.username.toLowerCase().includes(q)))
        .sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || Number(b.online) - Number(a.online))
        .slice(0, 8)
        .map((p): Suggest => ({ key: p.id, label: p.name, sub: '@' + p.username, icon: <Avatar id={p.id} name={p.name} src={p.avatar} size={26} />, insert: `@${p.name} `, token: [`@${p.name}`, `<@${p.id}>`] }))
      const roles = serverId ? (c.servers.get(serverId)?.orderedRoles ?? []).filter((r) => r.name.toLowerCase().includes(q)).slice(0, 4)
        .map((r): Suggest => ({ key: r.id, label: r.name, sub: '身份组', icon: <span className="grid size-[26px] place-items-center rounded-full bg-black/[0.05]" style={nameStyle(r.colour)}><Shield size={14} /></span>, insert: `@${r.name} `, token: [`@${r.name}`, `<%${r.id}>`] })) : []
      // @所有人 / @在线：服务器频道里，有「@所有人 和 @在线」权限才给
      const ch = c.channels.get(channelId)
      const mass = serverId && ch?.havePermission('MentionEveryone')
        ? ([['everyone', '所有人', '通知这个频道里的每个人'], ['online', '在线', '只通知现在在线的人']] as const)
          .filter(([raw, zh]) => !q || raw.startsWith(q) || zh.includes(q))
          .map(([raw, zh, sub]): Suggest => ({ key: raw, label: zh, sub, icon: <span className="grid size-[26px] place-items-center rounded-full bg-rose-soft text-rose"><AtSign size={14} /></span>, insert: `@${zh} `, token: [`@${zh}`, `@${raw}`] }))
        : []
      return [...users, ...roles, ...mass]
    }
    if (trigger.kind === '#') {
      if (!serverId) return []
      return (c.servers.get(serverId)?.channels ?? []).filter((x) => x && x.name.toLowerCase().includes(q)).slice(0, 8)
        .map((x): Suggest => ({ key: x.id, label: x.name, icon: <span className="grid size-[26px] place-items-center rounded-lg bg-rose-soft text-rose"><Hash size={14} /></span>, insert: `#${x.name} `, token: [`#${x.name}`, `<#${x.id}>`] }))
    }
    const autumn = c.configuration?.features.autumn.url
    const customs = c.emojis.toList().filter((e) => e.name.toLowerCase().includes(q)).slice(0, 5)
      .map((e): Suggest => ({ key: e.id, label: `:${e.name}:`, icon: <img src={`${autumn}/emojis/${e.id}`} alt="" className="size-[26px] object-contain" />, insert: `:${e.name}: `, token: [`:${e.name}:`, `:${e.id}:`] }))
    const uni = emojiData ? searchEmoji(emojiData, q, 8 - customs.length).map((e): Suggest => ({ key: e.u, label: e.label, icon: <span className="grid size-[26px] place-items-center text-[20px]">{e.u}</span>, insert: e.u })) : []
    return [...customs, ...uni]
  }, [trigger, people, c, serverId, emojiData])

  const pickCommand = (x: ChannelCommand) => {
    setPicked(x)
    const first = x.options?.find((o) => o.required)
    const next = `/${x.name} ` + (first ? `${first.name}:` : '')
    setText(next)
    pendingCaret.current = next.length
  }
  /** 把某个参数的值换成 display（补全插入的提及按 token 发出去）；在最后填完时顺手接上下一个必填参数 */
  const fillSeg = (p: Parsed, sg: NonNullable<typeof seg>, display: string, token?: string) => {
    const atEnd = sg.valueEnd === text.length
    const filled = new Set(p.segs.filter((x) => x !== sg && x.value).map((x) => x.opt.name)).add(sg.opt.name)
    const nextOpt = atEnd ? p.cmd.options?.find((o) => o.required && !filled.has(o.name)) : undefined
    const s = display + ' ' + (nextOpt ? `${nextOpt.name}:` : '')
    if (token) pendingMarks.current.push({ start: sg.valueStart, display, token })
    insertAt(sg.valueStart, sg.valueEnd, s)
  }
  const listingOpts = !!parsed && caret === text.length && /\s$/.test(text) && (!seg || !!seg.value)
  const cmdSuggestions = useMemo((): Suggest[] | null => {
    if (pickerQ !== null) {
      return commands
        .filter((x) => x.name.toLowerCase().includes(pickerQ) || x.description.toLowerCase().includes(pickerQ))
        .sort((a, b) => Number(b.name.startsWith(pickerQ)) - Number(a.name.startsWith(pickerQ)))
        .slice(0, 8)
        .map((x): Suggest => {
          const u = c.users.get(x.bot)
          const opts = (x.options ?? []).map((o) => (o.required ? o.name : `[${o.name}]`)).join(' ')
          return { key: x.bot + '/' + x.name, label: '/' + x.name + (opts ? ' ' + opts : ''), sub: u?.displayName ?? '机器人', desc: x.description,
            icon: <Avatar id={x.bot} name={u?.displayName ?? '机器人'} src={u?.avatar ? u.avatarURL : undefined} size={26} />, insert: '', apply: () => pickCommand(x) }
        })
    }
    if (!parsed || dismissed === `/${caret}`) return null
    const p = parsed
    // 光标在最后、前面是空格、上一个参数已经填了：列出还没填的参数
    if (listingOpts) {
      const filled = new Set(p.segs.filter((x) => x.value).map((x) => x.opt.name))
      const rest = (p.cmd.options ?? []).filter((o) => !filled.has(o.name))
      return rest.map((o): Suggest => ({ key: 'opt:' + o.name, label: o.name, sub: o.required ? '必填' : TYPE_ZH[o.type], desc: o.description,
        icon: <span className="grid size-[26px] place-items-center rounded-lg bg-black/[0.05] font-mono text-[12px] font-bold text-sub">{o.name.slice(0, 1)}</span>,
        insert: '', apply: () => insertAt(caret, caret, `${o.name}:`) }))
    }
    if (!seg) return null
    const q = text.slice(seg.valueStart, caret).trim().replace(/^[@#]/, '').toLowerCase()
    const o = seg.opt
    if (acOpt && acNow?.choices.length) {
      return acNow.choices.map((x): Suggest => {
        const v = String(x.value)
        return { key: 'ac:' + v, label: x.name, icon: <span className="grid size-[26px] place-items-center rounded-lg bg-rose-soft text-rose"><Search size={14} /></span>, insert: '',
          // 显示候选的名字，发出去是它的值（名字和值不一样时记一个标记，和 @ 人一样）
          apply: () => fillSeg(p, seg, x.name, v === x.name ? undefined : v) }
      })
    }
    if (o.choices?.length) {
      return o.choices.filter((x) => !q || x.name.toLowerCase().includes(q) || String(x.value).toLowerCase().includes(q)).slice(0, 25)
        .map((x): Suggest => ({ key: 'choice:' + x.name, label: x.name, sub: String(x.value) === x.name ? undefined : String(x.value), icon: <span className="grid size-[26px] place-items-center rounded-lg bg-rose-soft text-rose"><SquareSlash size={14} /></span>, insert: '', apply: () => fillSeg(p, seg, x.name) }))
    }
    if (o.type === 'boolean') {
      return (['是', '否'] as const).map((x): Suggest => ({ key: 'bool:' + x, label: x, icon: <span className="grid size-[26px] place-items-center rounded-lg bg-rose-soft text-[12px] font-bold text-rose">{x}</span>, insert: '', apply: () => fillSeg(p, seg, x) }))
    }
    if (o.type === 'user') {
      const me = c.user?.id
      // 自己排最后：给命令选人时多半是选别人
      return people.filter((x) => !q || x.name.toLowerCase().includes(q) || x.username.toLowerCase().includes(q))
        .sort((a, b) => Number(a.id === me) - Number(b.id === me) || Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || Number(b.online) - Number(a.online))
        .slice(0, 8)
        .map((x): Suggest => ({ key: x.id, label: x.name, sub: '@' + x.username, icon: <Avatar id={x.id} name={x.name} src={x.avatar} size={26} />, insert: '', apply: () => fillSeg(p, seg, `@${x.name}`, `<@${x.id}>`) }))
    }
    if (o.type === 'channel') {
      if (!serverId) return []
      return (c.servers.get(serverId)?.channels ?? []).filter((x) => x && x.name.toLowerCase().includes(q)).slice(0, 8)
        .map((x): Suggest => ({ key: x.id, label: x.name, icon: <span className="grid size-[26px] place-items-center rounded-lg bg-rose-soft text-rose"><Hash size={14} /></span>, insert: '', apply: () => fillSeg(p, seg, `#${x.name}`, `<#${x.id}>`) }))
    }
    if (o.type === 'role') {
      if (!serverId) return []
      return (c.servers.get(serverId)?.orderedRoles ?? []).filter((r) => r.name.toLowerCase().includes(q)).slice(0, 8)
        .map((r): Suggest => ({ key: r.id, label: r.name, sub: '身份组', icon: <span className="grid size-[26px] place-items-center rounded-full bg-black/[0.05]" style={nameStyle(r.colour)}><Shield size={14} /></span>, insert: '', apply: () => fillSeg(p, seg, `@${r.name}`, `<%${r.id}>`) }))
    }
    // 文字、整数：没有补全（文字里照常可以 @ 人）
    return null
  }, [pickerQ, commands, parsed, seg, caret, text, people, c, serverId, dismissed, listingOpts, acOpt, acNow]) // eslint-disable-line react-hooks/exhaustive-deps
  const suggestions = cmdSuggestions ?? baseSuggestions
  /** 补全参数还没有候选时，列表里的一行说明（正在问 / 没找到 / 出错） */
  const acBot = useSnapshot(() => (parsed ? c.users.get(parsed.cmd.bot)?.displayName ?? '机器人' : ''), [parsed?.cmd.bot])
  const acStatus = !acOpt || dismissed === `/${caret}` || suggestions.length ? null
    : !acNow || acNow.loading ? { loading: true, text: `正在问 ${acBot} 要候选…` }
    : acNow.note ? { loading: false, text: acNow.note }
    : { loading: false, text: acValue ? '机器人没有找到候选，可以直接打' : '先打几个字，机器人会给出候选' }
  const panelTitle = pickerQ !== null ? '命令' : cmdSuggestions && listingOpts ? '还可以填' : (cmdSuggestions || acStatus) && seg ? seg.opt.name :  trigger?.kind === '@' ? '提及' : trigger?.kind === '#' ? '频道' : '表情'
  // 「还可以填」不默认选中：参数都是可选的，回车直接运行；要填再按 Tab、方向键或点一下
  const optsList = !!cmdSuggestions && listingOpts
  useEffect(() => setSel(optsList ? -1 : 0), [trigger?.kind, trigger?.q, pickerQ, seg?.opt.name, cmdSuggestions?.length, optsList])

  const insertAt = (start: number, end: number, s: string) => {
    const next = text.slice(0, start) + s + text.slice(end)
    setText(next)
    pendingCaret.current = start + s.length
  }
  /** Ctrl B / I / E、Ctrl Shift X：给选中的文字加上（或去掉）Markdown 标记；没选中就放一对标记，光标在中间 */
  const wrap = (l: string, r = l) => {
    const el = ref.current
    if (!el) return
    const a = el.selectionStart, b = el.selectionEnd
    const sel = text.slice(a, b)
    if (sel && text.slice(a - l.length, a) === l && text.slice(b, b + r.length) === r) {
      setText(text.slice(0, a - l.length) + sel + text.slice(b + r.length))
      pendingCaret.current = b - l.length
      return
    }
    setText(text.slice(0, a) + l + sel + r + text.slice(b))
    pendingCaret.current = sel ? b + l.length + r.length : a + l.length
  }
  /** 太长发不出去：把文字变成 .txt 附件 */
  const asFile = () => {
    // 附件满了加不进去：文字留着
    if (addFiles([new File([text], '消息.txt', { type: 'text/plain' })])) setText('')
  }
  const choose = (s: Suggest) => {
    if (s.apply) { s.apply(); return }
    if (!trigger) return
    if (s.token) pendingMarks.current.push({ start: trigger.start, display: s.token[0], token: s.token[1] })
    insertAt(trigger.start, caret, s.insert)
  }
  const onEmoji = (p: Picked, keepOpen: boolean) => {
    const el = ref.current
    const a = el?.selectionStart ?? text.length, b = el?.selectionEnd ?? text.length
    if (p.kind === 'unicode') insertAt(a, b, p.char)
    else { pendingMarks.current.push({ start: a, display: `:${p.name}:`, token: `:${p.id}:` }); insertAt(a, b, `:${p.name}:`) }
    if (!keepOpen) setEmojiOpen(false)
  }

  /* ---------- 发送 ---------- */
  const uploading = files.some((f) => !f.id && !f.err)
  const failed = files.some((f) => f.err)
  const tooMany = files.length > maxFiles
  const ready = (!!text.trim() || files.some((f) => f.id)) && !uploading && !failed && !tooMany && text.length <= maxLen

  // 发送：交给发件箱（outbox.ts），输入框马上清空，可以接着打下一条；失败的留在列表底部，可以重试或放回来
  const send = () => {
    if (!ready) return
    if (!c.channels.get(channelId)) return
    // 从后往前换，前面的位置不受影响；位置上已经不是那段字的不换
    let raw = text
    for (const m of [...marks.current].sort((x, y) => y.start - x.start)) {
      if (raw.slice(m.start, m.start + m.display.length) === m.display) raw = raw.slice(0, m.start) + m.token + raw.slice(m.start + m.display.length)
    }
    let content = raw.trim()
    // 手打完整的 :名字: 也换成自定义表情（补全和表情面板插入的已经换过了）
    content = customEmojiIds(c, content, serverId)
    const attachments = files.map((f) => f.id!).filter(Boolean)
    const replies = chat.replies
    const draft: Draft = { text, files, replies, marks: [...marks.current] }
    const sent = files
    setErr(null)
    setText(''); setFiles([]); chat.setReplies(() => []); marks.current = []; pendingMarks.current = []
    c.channels.get(channelId)?.stopTyping()
    enqueue(c, {
      channelId, text: text.trim(), files: attachments.length, draft,
      payload: { content: content || undefined, attachments: attachments.length ? attachments : undefined, replies: replies.length ? replies : undefined },
      done: () => sent.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)),
    })
    window.dispatchEvent(new CustomEvent('stoat:sent', { detail: channelId }))
    ref.current?.focus()
  }
  /** 回车 / 发送键：认出是命令就运行；以 / 开头但命令列表还没回来，先等；列表拿不到就不发，免得命令被当成普通消息公开 */
  const submit = () => {
    if (parsed) { runParsed(); return }
    if (slash && /^\/\S/u.test(text)) {
      if (cmds.loading) { setEnterQueued(true); return }
      if (!cmds.ok) { setErr('没拿到命令列表，这条没有发出去。过几秒再按回车；要当普通消息发，在 / 前面加个空格'); return }
    }
    send()
  }
  useEffect(() => { if (enterQueued && !cmds.loading) { setEnterQueued(false); submit() } }, [enterQueued, cmds.loading]) // eslint-disable-line react-hooks/exhaustive-deps

  /** 名字换成 id（没从补全里选、直接打名字的时候） */
  const lookup = {
    user: (q: string) => {
      const l = q.toLowerCase()
      const list = serverId
        ? c.serverMembers.filter((m) => m.id.server === serverId).flatMap((m) => (m.user ? [{ id: m.user.id, names: [m.nickname, m.user.displayName, m.user.username] }] : []))
        : (c.channels.get(channelId)?.recipients ?? []).map((u) => ({ id: u.id, names: [u.displayName, u.username] }))
      const hit = list.filter((x) => x.names.some((n) => n?.toLowerCase() === l))
      return hit.length === 1 ? hit[0].id : undefined
    },
    channel: (q: string) => {
      const hit = serverId ? (c.servers.get(serverId)?.channels ?? []).filter((x) => x?.name.toLowerCase() === q.toLowerCase()) : []
      return hit.length === 1 ? hit[0].id : undefined
    },
    role: (q: string) => {
      const hit = serverId ? (c.servers.get(serverId)?.orderedRoles ?? []).filter((r) => r.name.toLowerCase() === q.toLowerCase()) : []
      return hit.length === 1 ? hit[0].id : undefined
    },
  }
  /** 补全插进去的名字换回要发的值（@人换成 <@id>、补全候选换成它的值） */
  const withMarks = (t: string) => {
    let raw = t
    for (const m of [...marks.current].sort((x, y) => y.start - x.start)) {
      if (raw.slice(m.start, m.start + m.display.length) === m.display) raw = raw.slice(0, m.start) + m.token + raw.slice(m.start + m.display.length)
    }
    return raw
  }
  /** 运行斜杠命令：频道里不发消息，先显示「正在等机器人」，机器人私密回复到了替换掉 */
  const runParsed = () => {
    if (!parsed) return
    const p = parseCommand(withMarks(text), commands, parsed.cmd)
    if (!p) return
    const r = resolveOptions(p, lookup)
    if ('error' in r) { setErr(r.error); return }
    const pid = addPending(c, channelId, p.cmd.bot, p.cmd.name)
    const saved = { text, marks: [...marks.current] }
    setErr(null)
    setText(''); marks.current = []; pendingMarks.current = []; setPicked(null)
    window.dispatchEvent(new CustomEvent('stoat:sent', { detail: channelId }))
    runCommand(c, channelId, p.cmd.bot, p.cmd.name, r.options)
      .then((id) => { noteInteraction(c, id); attachInteraction(pid, id) })
      .catch((e) => {
        dismiss(pid)
        // 命令可能刚被机器人改掉：下次打 / 重新拿列表
        forgetCommands(c, channelId)
        setErr(commandError(e))
        // 没运行成功：输入框还空着就把命令放回去，改一改再试
        if (!prevText.current) { pendingMarks.current.push(...saved.marks); setText(saved.text); pendingCaret.current = saved.text.length }
      })
    ref.current?.focus()
  }

  // 发送失败的消息「放回输入框」：文字接在现在打的前面，附件、回复加回来
  useEffect(() => onRestore(channelId, (d) => {
    const x = d as Draft
    // 放回来的文字在最前面，它的补全位置不用挪；现在输入框里的会跟着往后挪
    pendingMarks.current.push(...x.marks)
    setText((cur) => (cur.trim() ? x.text + '\n' + cur : x.text))
    // 加起来超过上限也都留着，发送前让用户删掉几个
    setFiles((cur) => [...x.files, ...cur])
    if (x.files.length + filesRef.current.length > maxFiles) setErr(`附件超过 ${maxFiles} 个了，删掉几个才能发送`)
    chat.setReplies((cur) => [...x.replies, ...cur.filter((r) => !x.replies.some((y) => y.id === r.id))])
    ref.current?.focus()
  }), [channelId, chat, maxFiles])

  const editLast = () => {
    const me = c.user?.id
    const mine = c.messages.filter((m) => m.channelId === channelId && m.authorId === me && !m.systemMessage).sort((a, b) => (a.id < b.id ? 1 : -1))[0]
    if (mine) chat.setEditing(mine.id)
  }

  if (!canSend && ann && !mutedUntil) {
    // 公告频道的普通成员：点阵小屏上的一行只读提示
    return (
      <div className={cx('lcd flex h-[52px] items-center justify-center gap-2 rounded-[18px] px-4 text-[13px]', phone ? 'mx-2 mb-[calc(env(safe-area-inset-bottom)+8px)]' : 'mx-4 mb-4')}>
        <Lock size={14} className="shrink-0 text-faint" />
        <span className="engrave min-w-0 truncate font-semibold">{phone ? '只读 · 你可以给公告点表情' : '只读 · 公告频道只有管理员能发言，你可以给公告点表情'}</span>
      </div>
    )
  }
  if (!canSend && closed && !mutedUntil) {
    return (
      <div className={cx('lcd flex h-[52px] items-center justify-center gap-2 rounded-[18px] px-4 text-[13px]', phone ? 'mx-2 mb-[calc(env(safe-area-inset-bottom)+8px)]' : 'mx-4 mb-4')}>
        <Lock size={14} className="shrink-0 text-faint" />
        <span className="engrave min-w-0 truncate font-semibold">{phone ? '帖子已关闭' : '帖子已关闭 · 只有管理员还能回复'}</span>
      </div>
    )
  }
  if (!canSend) {
    return <div className={cx('grid h-[52px] place-items-center rounded-[18px] bg-black/[0.035] px-3 text-center text-[13px] text-faint', phone ? 'mx-2 mb-[calc(env(safe-area-inset-bottom)+8px)]' : 'mx-4 mb-4')}>{mutedUntil ? `你被禁言了，${mutedUntil} 后才能发言` : '你没有在这个频道发言的权限'}</div>
  }
  return (
    <div className={cx('relative pt-1', phone ? 'px-2 pb-[calc(env(safe-area-inset-bottom)+8px)]' : 'px-4 pb-4')}>
      <AnimatePresence>
        {(suggestions.length > 0 || acStatus) && (
          <motion.div key="suggest" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.14 }}
            className={cx('raised absolute bottom-full z-20 mb-2 max-h-[min(420px,60vh)] overflow-y-auto rounded-[18px] p-1.5', phone ? 'inset-x-2' : cmdSuggestions || acStatus ? 'left-4 w-[min(420px,calc(100%-32px))]' : 'left-4 w-[340px]')} role="listbox">
            <div className="flex min-w-0 items-center gap-1.5 px-2.5 pt-1 pb-1.5 font-mono text-[10.5px] tracking-wider text-faint">
              <span className="min-w-0 flex-1 truncate">{panelTitle}{acStatus ? (touch ? '' : ' · 回车直接运行 · Esc 关闭') : touch ? ' · 点一下选择' : optsList ? ' · Tab 或 ↑↓ 选 · 回车直接运行 · Esc 关闭' : ' · ↑↓ 选择 · Tab 或回车确认 · Esc 关闭'}</span>
              {acOpt && acNow?.loading && suggestions.length > 0 && <LoaderCircle size={12} aria-label="正在更新候选" className="shrink-0 animate-spin" />}
            </div>
            {acStatus && (
              <div role="status" className={cx('flex min-w-0 items-center gap-2.5 rounded-[12px] px-2.5 text-faint', phone ? 'h-11 text-[14px]' : 'h-10 text-[13px]')}>
                <span className="grid size-[26px] shrink-0 place-items-center rounded-lg bg-black/[0.04]">
                  {acStatus.loading ? <LoaderCircle size={14} className="animate-spin" /> : <Search size={14} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{acStatus.text}</span>
              </div>
            )}
            {suggestions.map((s, i) => (
              <button key={s.key} role="option" aria-selected={i === sel} onMouseDown={(e) => { e.preventDefault(); choose(s) }} onMouseEnter={() => setSel(i)}
                className={cx('flex w-full items-center gap-2.5 rounded-[12px] px-2.5 text-left', phone ? 'text-[15px]' : 'text-[13.5px]', s.desc ? 'h-12' : phone ? 'h-11' : 'h-10', i === sel ? 'bg-rose-soft text-rose-deep' : 'text-ink')}>
                {s.icon}
                {s.desc ? (
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate font-semibold">{s.label}</span>
                    <span className={cx('block truncate text-[12px]', i === sel ? 'text-rose-deep/75' : 'text-faint')}>{s.desc}</span>
                  </span>
                ) : <span className="min-w-0 flex-1 truncate font-semibold">{s.label}</span>}
                {s.sub && <span className="max-w-[35%] shrink-0 truncate font-mono text-[11px] text-faint">{s.sub}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div layout transition={soft} className="well overflow-hidden rounded-[18px] transition-shadow focus-within:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]">
        <AnimatePresence initial={false}>
          {chat.replies.map((r) => <ReplyBar key={r.id} id={r.id} mention={r.mention}
            onToggle={() => chat.setReplies((rs) => rs.map((x) => (x.id === r.id ? { ...x, mention: !x.mention } : x)))}
            onClose={() => chat.setReplies((rs) => rs.filter((x) => x.id !== r.id))} />)}
        </AnimatePresence>
        {parsed && <CommandBar p={parsed} seg={seg} />}
        <AnimatePresence initial={false}>
          {files.length > 0 && (
            <motion.div key="files" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft}>
              <div className="flex flex-wrap gap-2 px-3 pt-3">
                {files.map((f) => <FileChip key={f.key} f={f} onRemove={() => removeFile(f.key)} />)}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className={cx('flex items-end gap-1', phone ? 'px-1.5 py-1.5' : 'px-2 py-2')}>
          {canUpload && (
            <>
              <input ref={fileInput} type="file" multiple hidden aria-hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
              <Key label={touch ? '上传文件' : '上传文件（也可以粘贴或拖进来）'} size={ks} onClick={() => fileInput.current?.click()}><Paperclip size={is} /></Key>
            </>
          )}
          <label className="flex min-w-0 flex-1"><span className="sr-only">消息</span>
            <textarea data-composer ref={ref} rows={1} value={text} placeholder={hint ?? (phone ? (ann ? '发公告' : '发消息') : longHint(title, box.w, box.font, ann))}
              onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setDismissed(null); setEnterQueued(false); if (e.target.value.startsWith('/')) setErr(null); if (e.target.value && !e.target.value.startsWith('/')) c.channels.get(channelId)?.startTyping() }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onPaste={(e) => {
                const fs = [...e.clipboardData.files]
                if (fs.length) { e.preventDefault(); addFiles(fs); return }
                // 复制来的内容带代码块时，保留成 ``` 代码块
                const md = codeAwarePaste(e.clipboardData.getData('text/html'))
                if (md) { e.preventDefault(); const el = e.currentTarget; insertAt(el.selectionStart, el.selectionEnd, md) }
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                // 补全菜单只管不带修饰键的方向键：Alt+↑↓ 留给切换频道
                if (suggestions.length && !e.altKey && !e.ctrlKey && !e.metaKey) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => (i + 1) % suggestions.length); return }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => (i <= 0 ? suggestions.length - 1 : i - 1)); return }
                  // 候选还是上一次打的字的（新的在路上）：回车和 Tab 先不选，免得把刚打的字换成旧候选
                  if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && acStale) { e.preventDefault(); return }
                  if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && sel >= 0)) { e.preventDefault(); choose(suggestions[Math.max(sel, 0)]); return }
                  if (e.key === 'Escape') { e.preventDefault(); setDismissed(pickerQ !== null ? '/' : cmdSuggestions ? `/${caret}` : `${trigger!.start}${trigger!.kind}`); return }
                }
                // 补全参数只有一行说明（正在问 / 没找到）：Esc 收起
                if (e.key === 'Escape' && acStatus) { e.preventDefault(); setDismissed(`/${caret}`); return }
                // 手指输入回车换行；接了实体键盘的平板可以用 Ctrl + 回车发送
                if (e.key === 'Enter' && !e.shiftKey && (!touch || e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); return }
                if (e.key === 'Tab' && parsed && !e.shiftKey) {
                  // Tab：跳到下一个参数（没有就接上一个还没填的）
                  const next = parsed.segs.find((x) => x.valueStart > caret)
                  e.preventDefault()
                  if (next) { const el = ref.current; el?.setSelectionRange(next.valueEnd, next.valueEnd); setCaret(next.valueEnd); return }
                  const filled = new Set(parsed.segs.filter((x) => x.value).map((x) => x.opt.name))
                  const o = parsed.cmd.options?.find((x) => !filled.has(x.name) && !parsed.segs.some((y) => y.opt.name === x.name))
                  if (o) insertAt(text.length, text.length, (/\s$/.test(text) ? '' : ' ') + `${o.name}:`)
                  return
                }
                if ((e.ctrlKey || e.metaKey) && !e.altKey) {
                  const k = e.key.toLowerCase()
                  const mark = !e.shiftKey ? { b: '**', i: '*', e: '`' }[k] : k === 'x' ? '~~' : undefined
                  if (mark) { e.preventDefault(); wrap(mark); return }
                }
                if (e.key === 'ArrowUp' && !text && !e.altKey && !e.ctrlKey) { e.preventDefault(); editLast(); return }
                if (e.key === 'Escape' && chat.replies.length) { e.preventDefault(); chat.setReplies(() => []) }
              }}
              enterKeyHint={touch ? 'enter' : 'send'}
              className={cx('flex-1 resize-none bg-transparent px-2 leading-[22px] outline-none placeholder:whitespace-nowrap placeholder:text-faint', phone ? 'max-h-[min(40vh,160px)] min-h-[40px] py-[9px] text-[16px]' : 'max-h-[40vh] min-h-[36px] py-[7px] text-[14.5px]')} />
          </label>
          {text.length > maxLen * 0.9 && <span className={cx('self-center font-mono text-[11px]', text.length > maxLen ? 'text-rose-deep' : 'text-faint')}>{maxLen - text.length}</span>}
          {text.length > maxLen && canUpload && (
            <button onClick={asFile} title="消息超过字数上限，改成一个 .txt 文件发出去" className="self-center rounded-[9px] bg-rose-soft px-2 py-1 text-[12px] font-semibold whitespace-nowrap text-rose-deep hover:brightness-95">改成文件发送</button>
          )}
          {!phone && !tight && <Key label="提及" size={36} onClick={() => { const el = ref.current; const a = el?.selectionStart ?? text.length; insertAt(a, el?.selectionEnd ?? a, (a && !/\s$/.test(text.slice(0, a)) ? ' ' : '') + '@') }}><AtSign size={18} /></Key>}
          {phone ? (
            <>
              <Key label="表情" size={ks} on={emojiOpen} onClick={() => setEmojiOpen(true)}><Smile size={is} /></Key>
              <Sheet open={emojiOpen} onClose={() => setEmojiOpen(false)} label="选择表情">
                <div className="px-3"><EmojiPicker full autoFocus={false} serverId={serverId} onPick={onEmoji} /></div>
              </Sheet>
            </>
          ) : (
            <Popover.Root open={emojiOpen} onOpenChange={setEmojiOpen}>
              <Popover.Trigger render={<Key label="表情" size={ks} on={emojiOpen}><Smile size={is} /></Key>} />
              <Popover.Portal>
                <Popover.Positioner side="top" align="end" sideOffset={14}>
                  <Popover.Popup className="raised origin-[var(--transform-origin)] rounded-[22px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0"
                    finalFocus={ref}>
                    <EmojiPicker serverId={serverId} onPick={onEmoji} />
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          )}
          <motion.div animate={{ scale: ready ? 1 : 0.85, opacity: ready ? 1 : 0.45 }} transition={spring}>
            <Key label={uploading ? '等附件传完' : parsed ? (touch ? '运行命令' : '运行命令（回车）') : touch ? '发送' : '发送（回车）'} tone="rose" size={ks} onClick={submit} onMouseDown={(e) => e.preventDefault()}><ArrowUp size={is} strokeWidth={2.4} /></Key>
          </motion.div>
        </div>
      </motion.div>
      <AnimatePresence>
        {err && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
            className="flex items-center gap-2 px-2 pt-2 text-[12.5px] text-rose-deep">
            {err}<button className="ml-auto text-faint hover:text-ink" aria-label="关闭提示" onClick={() => setErr(null)}><X size={14} /></button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function uploadError(e: unknown) {
  const t = (e as { type?: string })?.type
  if (t === 'FileTooLarge' || t === 'PayloadTooLarge') return '文件太大'
  if (t === 'FileTypeNotAllowed') return '不支持这种文件'
  if (e instanceof TypeError) return '网络断了'
  return '上传失败'
}

function ReplyBar({ id, mention, onToggle, onClose }: { id: string; mention: boolean; onToggle: () => void; onClose: () => void }) {
  const { client } = useClient()
  const chat = useChat()
  const r = useSnapshot(() => {
    const m = client?.messages.get(id)
    return m ? { name: m.username ?? '未知用户', text: plain(m.content, client, chat.serverId) || (m.attachments?.length ? '[附件]' : ''), colour: m.roleColour ?? undefined } : null
  }, [id])
  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft}>
      <div className="flex items-center gap-2 px-4 pt-2.5 text-[12.5px] text-faint">
        <Reply size={13} className="shrink-0" />回复
        <b className="shrink-0 font-semibold" style={nameStyle(r?.colour) ?? { color: 'var(--color-sub)' }}>{r?.name}</b>
        <span className="min-w-0 flex-1 truncate">{r?.text}</span>
        <button onClick={onToggle} title={mention ? '会通知对方，点一下改成不通知' : '不通知对方，点一下改成通知'}
          className={cx('flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold', mention ? 'bg-rose-soft text-rose-deep' : 'bg-black/[0.05] text-faint')}>
          <AtSign size={11} />{mention ? '开' : '关'}
        </button>
        <button aria-label="取消回复" onClick={onClose} className="shrink-0 rounded p-0.5 hover:bg-black/5 hover:text-ink"><X size={14} /></button>
      </div>
    </motion.div>
  )
}

function FileChip({ f, onRemove }: { f: Up; onRemove: () => void }) {
  return (
    <motion.div layout initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="raised relative flex items-center gap-2.5 overflow-hidden rounded-[14px] py-2 pr-2 pl-2.5">
      {f.preview ? <img src={f.preview} alt="" className="size-10 rounded-[9px] object-cover" /> : <span className="grid size-10 place-items-center rounded-[9px] bg-rose-soft text-rose"><FileText size={18} /></span>}
      <div className="leading-tight">
        <div className="max-w-[180px] truncate text-[12.5px] font-semibold">{f.file.name}</div>
        <div className={cx('font-mono text-[10.5px]', f.err ? 'text-rose-deep' : 'text-faint')}>{f.err ?? (f.id ? humanSize(f.file.size) : `上传中 ${f.pct}%`)}</div>
      </div>
      <button aria-label={`移除 ${f.file.name}`} onClick={onRemove} className="grid size-6 place-items-center rounded-md text-faint hover:bg-black/5 hover:text-ink"><X size={14} /></button>
      {!f.id && !f.err && <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/[0.04]"><motion.div className="h-full bg-rose" animate={{ width: f.pct + '%' }} transition={{ ease: 'easeOut', duration: 0.15 }} /></div>}
    </motion.div>
  )
}

/** 运行命令时输入框上面的一条：哪个机器人的哪个命令、参数填了哪些、光标所在参数的说明 */
function CommandBar({ p, seg }: { p: Parsed; seg?: { opt: { name: string } } }) {
  const { client } = useClient()
  const bot = useSnapshot(() => { const u = client?.users.get(p.cmd.bot); return { name: u?.displayName ?? '机器人', avatar: u?.avatar ? u.avatarURL : undefined } }, [p.cmd.bot])
  const filled = new Set(p.segs.filter((x) => x.value).map((x) => x.opt.name))
  const cur = (p.cmd.options ?? []).find((o) => o.name === seg?.opt.name)
  return (
    <div className="px-4 pt-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px]">
        <Avatar id={p.cmd.bot} name={bot.name} src={bot.avatar} size={18} />
        <b className="max-w-[40%] truncate font-semibold text-sub">{bot.name}</b>
        <span className="max-w-[40%] truncate font-semibold text-ink">/{p.cmd.name}</span>
        {(p.cmd.options ?? []).map((o) => (
          <span key={o.name} className={cx('max-w-[160px] truncate rounded-md px-1.5 py-px font-mono text-[11px]',
            o.name === cur?.name ? 'bg-rose text-white' : filled.has(o.name) ? 'bg-rose-soft text-rose-deep' : o.required ? 'text-sub ring-1 ring-edge ring-inset' : 'text-faint')}>
            {o.name}{o.required && !filled.has(o.name) ? ' *' : ''}
          </span>
        ))}
      </div>
      <div className="mt-1 truncate text-[12px] text-faint">
        {cur ? <><b className="font-semibold text-sub">{cur.name}</b>（{TYPE_ZH[cur.type]}{cur.required ? '，必填' : ''}{cur.autocomplete ? '，机器人给候选' : ''}）：{cur.description}</> : <>{p.cmd.description}{(p.cmd.options ?? []).length ? ' · Tab 下一个参数' : ''} · 回车运行，只有机器人收到</>}
      </div>
    </div>
  )
}

/** 输入框占位字：放得下就「给 #频道 发消息」（频道名太长截断），放不下就只写「发消息」。用 canvas 按输入框的字体量宽度；量不了就粗估（中文和表情 15，其他 8.5） */
let measureCtx: CanvasRenderingContext2D | null | undefined
function longHint(title: string, boxW: number, font: string, ann = false) {
  const name = [...title].length > 24 ? [...title].slice(0, 22).join('') + '…' : title
  const full = ann ? '发一条公告（会提醒所有成员）' : `给 ${name} 发消息`
  if (!font) return full // 还没量到输入框
  if (measureCtx === undefined) measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
  let w: number
  if (measureCtx && font) { measureCtx.font = font; w = measureCtx.measureText(full).width + 4 }
  else w = [...full].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 15 : 8.5), 4)
  return w <= boxW ? full : ann ? '发公告' : '发消息'
}
