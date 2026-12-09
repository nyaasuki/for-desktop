import { useEffect, useMemo, useState } from 'react'
import { createSignal } from 'solid-js'
import { Check, Hash, MessageCircle, NotebookPen, Search, Users } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { orderedServerIds } from '../../lib/ordering'
import { uploadFile } from '../../lib/upload'
import type { Client, Message } from '../../stoat'
import { Avatar, cx } from '../../ui'
import { FormDialog } from '../server/dialogs'

/*
  转发：右键消息 → 转发，挑一个或几个私信、群聊、频道（最多 5 个），可以附一句话。
  文字原样带过去，末尾注明谁说的、在哪里；附件重新上传一份（服务器的附件只能用一次），
  对方频道不让传文件或者下载失败时改成贴链接。哪里都能调 openForward()，窗口在 Shell 里挂一个。
*/

const [target, setTarget] = createSignal<string | null>(null)
export const openForward = (messageId: string) => setTarget(messageId)

const MAX = 5
const NOTES = '@notes'

type Spot = { id: string; name: string; sub?: string; kind: 'dm' | 'group' | 'notes' | 'channel'; avatarId?: string; avatar?: string; canFiles: boolean }

function spots(c: Client): Spot[] {
  const out: Spot[] = []
  const notes = c.channels.find((ch) => ch.type === 'SavedMessages')
  // 笔记频道第一次用时才建，先放个占位，发的时候再打开
  out.push({ id: notes?.id ?? NOTES, name: '笔记', kind: 'notes', canFiles: true })
  const dms = c.channels.filter((ch) => (ch.type === 'DirectMessage' && ch.active) || ch.type === 'Group')
    .sort((a, b) => ((a.lastMessageId ?? '') < (b.lastMessageId ?? '') ? 1 : -1))
  for (const ch of dms) {
    if (!ch.havePermission('SendMessage')) continue
    if (ch.type === 'DirectMessage') out.push({ id: ch.id, name: ch.recipient?.displayName ?? '私信', kind: 'dm', avatarId: ch.recipient?.id, avatar: ch.recipient?.avatar ? ch.recipient.avatarURL : undefined, canFiles: ch.havePermission('UploadFiles') })
    else out.push({ id: ch.id, name: ch.name ?? '群聊', kind: 'group', canFiles: ch.havePermission('UploadFiles') })
  }
  for (const sid of orderedServerIds(c.servers.toList().map((x) => x.id))) {
    const s = c.servers.get(sid)
    if (!s) continue
    for (const cat of s.orderedChannels) for (const ch of cat.channels) {
      if (!ch || ch.isVoice || !ch.havePermission('ViewChannel') || !ch.havePermission('SendMessage')) continue
      out.push({ id: ch.id, name: ch.name ?? '', sub: s.name, kind: 'channel', canFiles: ch.havePermission('UploadFiles') })
    }
  }
  return out
}

/** 原消息在哪：#频道 / 群名 / 私信 */
const placeOf = (m: Message) => m.channel?.type === 'DirectMessage' ? '私信' : m.channel?.type === 'Group' ? m.channel.name ?? '群聊' : m.channel?.type === 'SavedMessages' ? '笔记' : '#' + (m.channel?.name ?? '')

/** 拼要发的文字：附言、原文（引用）、出处；放不下就截断原文（按加上「> 」以后的长度算）。
    附言和链接本身就放不下时报错，不截附言 */
export function forwardText(m: Message, note: string, links: string[], limit = 2000) {
  const by = `— 转发自 ${m.author?.displayName ?? m.username ?? '有人'} · [${placeOf(m)}](${m.url ?? ''})`
  const head = note.trim() ? note.trim() + '\n\n' : ''
  const tail = [...links, by].join('\n')
  const build = (body: string) => head + (body ? body.split('\n').map((l) => '> ' + l).join('\n') + '\n' : '') + tail
  if (build('').length > limit) throw new Error(links.length ? '附言和文件链接太长，发不出去，删掉一些附言再试' : '附言太长，发不出去')
  const full = (m.content ?? '').trim()
  if (build(full).length <= limit) return build(full)
  // 找能放下的最长前缀（二分）
  let lo = 0, hi = full.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (build(full.slice(0, mid) + '…').length <= limit) lo = mid; else hi = mid - 1
  }
  return build(lo ? full.slice(0, lo) + '…' : '')
}

async function refetch(url: string, name: string, type?: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(String(res.status))
  const blob = await res.blob()
  return new File([blob], name, { type: type || blob.type })
}

export function ForwardHost() {
  const { client } = useClient()
  const c = client!
  const id = useSnapshot(() => target())
  const msg = useSnapshot(() => {
    const x = id ? c.messages.get(id) : undefined
    return x ? { who: x.author?.displayName ?? x.username ?? '有人', text: (x.content ?? '').slice(0, 160), files: x.attachments?.length ?? 0 } : null
  }, [id])
  const all = useSnapshot(() => (id ? spots(c) : []), [id])
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [progress, setProgress] = useState('')
  useEffect(() => { if (id) { setQ(''); setPicked([]); setNote(''); setProgress('') } }, [id])
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase()
    return k ? all.filter((s) => s.name.toLowerCase().includes(k) || s.sub?.toLowerCase().includes(k)) : all
  }, [all, q])
  const toggle = (sid: string) => setPicked((p) => p.includes(sid) ? p.filter((x) => x !== sid) : p.length >= MAX ? p : [...p, sid])

  const send = async () => {
    const m = id ? c.messages.get(id) : undefined
    if (!m) throw new Error('原消息找不到了')
    const files = m.attachments ?? []
    const failed: string[] = []
    const failedIds: string[] = []
    let n = 0
    for (const sid of picked) {
      const ch = sid === NOTES ? c.channels.find((x) => x.type === 'SavedMessages') ?? await c.user!.openDM() : c.channels.get(sid)
      const spot = all.find((s) => s.id === sid)
      if (!ch || !spot) continue
      n++
      setProgress(picked.length > 1 ? `正在发到第 ${n} / ${picked.length} 个…` : '正在发送…')
      const ids: string[] = []
      const links: string[] = []
      for (const f of files) {
        if (!spot.canFiles) { links.push(f.originalUrl); continue }
        try { ids.push(await uploadFile(c, await refetch(f.originalUrl, f.filename ?? 'file', f.contentType))) }
        catch { links.push(f.originalUrl) }
      }
      const limit = (() => { try { return c.limits?.message_length ?? 2000 } catch { return 2000 } })()
      try { await ch.sendMessage({ content: forwardText(m, note, links, limit), ...(ids.length ? { attachments: ids } : {}) }) }
      catch (e) { failed.push(`${spot.name}（${errorText(e)}）`); failedIds.push(sid) }
    }
    setProgress('')
    // 只留下没发出去的，再点一次只重发这些，不会给已经发到的地方再发一遍
    if (failed.length) { setPicked(failedIds); throw new Error('这些没发出去：' + failed.join('、')) }
  }

  const Icon = { dm: MessageCircle, group: Users, notes: NotebookPen, channel: Hash }
  return (
    <FormDialog open={!!id} setOpen={(v) => { if (!v) setTarget(null) }} title="转发消息" width={480}
      action={progress || (picked.length > 1 ? `转发到 ${picked.length} 个地方` : '转发')} disabled={!picked.length || !!progress}
      desc={msg && <span className="line-clamp-2"><b className="text-ink">{msg.who}</b>：{msg.text || (msg.files ? `[${msg.files} 个附件]` : '')}{msg.text && msg.files ? ` · ${msg.files} 个附件` : ''}</span>}
      onSubmit={send}>
      <label className="well flex h-10 items-center gap-2 rounded-[12px] px-3 text-[13px] text-faint focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]">
        <Search size={15} className="shrink-0" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)}
          // 搜索框里按回车是选中第一个结果，不是直接转发
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); const s = shown.find((x) => !picked.includes(x.id)); if (q.trim() && s) { toggle(s.id); setQ('') } } }}
          placeholder="找私信、群聊、频道" aria-label="找转发到哪里"
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint" />
      </label>
      <div role="listbox" aria-label="转发到" aria-multiselectable className="mt-2 h-[260px] overflow-y-auto">
        {!shown.length && <div className="py-10 text-center text-[13px] text-faint">没有找到</div>}
        {shown.map((s) => {
          const on = picked.includes(s.id)
          const I = Icon[s.kind]
          return (
            <button type="button" key={s.id} role="option" aria-selected={on} onClick={() => toggle(s.id)} disabled={!on && picked.length >= MAX}
              className={cx('flex h-11 w-full items-center gap-3 rounded-[12px] px-2.5 text-left transition-colors disabled:opacity-40', on ? 'bg-rose-soft' : 'hover:bg-black/[0.04]')}>
              {s.kind === 'dm' && s.avatarId ? <Avatar id={s.avatarId} name={s.name} src={s.avatar} size={26} />
                : <span className="grid size-[26px] shrink-0 place-items-center text-faint"><I size={16} /></span>}
              <span className={cx('min-w-0 truncate text-[14px] font-semibold', on && 'text-rose-deep')}>{s.name}</span>
              {s.sub && <span className="min-w-0 truncate text-[12px] text-faint">{s.sub}</span>}
              <span className="flex-1" />
              <span className={cx('grid size-5 shrink-0 place-items-center rounded-[6px] ring-1 transition-colors', on ? 'bg-rose text-white ring-rose' : 'ring-dim')}>{on && <Check size={13} strokeWidth={3} />}</span>
            </button>
          )
        })}
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="说点什么（可以不填）" aria-label="附言" maxLength={500}
        className="well mt-3 w-full resize-none rounded-[12px] px-3 py-2 text-[14px] outline-none focus:shadow-[0_0_0_2px_var(--color-rose-line)]" />
      {picked.length >= MAX && <div className="mt-1 text-[12px] text-faint">一次最多转发到 {MAX} 个地方</div>}
    </FormDialog>
  )
}
