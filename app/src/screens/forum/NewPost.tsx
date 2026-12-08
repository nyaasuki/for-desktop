import { useEffect, useMemo, useRef, useState } from 'react'
import { Paperclip, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { humanSize, uploadFile } from '../../lib/upload'
import { usePhone } from '../../lib/layout'
import { Key, cx } from '../../ui'
import { TagKey } from './parts'

/*
  发新帖：在帖子列表最上面展开的一张卡片。发布 = 先把附件传完，再建帖子，再往帖子里发第一条消息；
  第一条发不出去就把刚建的帖子删掉（没有第一条的帖子列表里本来也不显示）。
  没发出去的草稿按论坛记着，关掉再打开还在。
*/

type Draft = { title: string; body: string; tags: string[] }
const drafts = new Map<string, Draft>()
const MAX_FILES = 5

export function NewPost({ forumId, canModerate, onClose, onPosted }: { forumId: string; serverId: string; canModerate: boolean; onClose: () => void; onPosted: (postId: string) => void }) {
  const { client } = useClient()
  const c = client!
  const phone = usePhone()
  const settings = useSnapshot(() => c.channels.get(forumId)?.forum ?? {}, [forumId])
  const canUpload = useSnapshot(() => !!c.channels.get(forumId)?.havePermission('UploadFiles'), [forumId])
  const start = drafts.get(forumId) ?? { title: '', body: '', tags: [] }
  const [title, setTitle] = useState(start.title)
  const [body, setBody] = useState(start.body)
  const [tags, setTags] = useState<string[]>(start.tags)
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { drafts.set(forumId, { title, body, tags }) }, [forumId, title, body, tags])
  const fileInput = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  useEffect(() => { titleRef.current?.focus() }, [])
  const previews = useMemo(() => files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined)), [files])
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews])

  const all = settings.tags ?? []
  const need = !!settings.require_tag && all.length > 0
  const ok = title.trim().length > 0 && (body.trim().length > 0 || files.length > 0) && (!need || tags.length > 0) && !busy

  const submit = async () => {
    if (!ok) return
    const forum = c.channels.get(forumId)
    if (!forum) return
    setBusy(true); setErr('')
    try {
      const ids: string[] = []
      for (const f of files) ids.push(await uploadFile(c, f, { tag: 'attachments' }))
      const post = await forum.createPost(title.trim(), tags)
      try {
        await post.sendMessage({ content: body.trim() || undefined, attachments: ids.length ? ids : undefined } as never)
      } catch (e) {
        await post.delete().catch(() => {})
        throw e
      }
      drafts.delete(forumId)
      onPosted(post.id)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cx('raised mb-3 rounded-[20px] p-4', phone ? 'mx-1.5' : 'mx-3')}
      onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit() } if (e.key === 'Escape' && !busy) onClose() }}>
      <div className="flex items-center gap-2">
        <span className="font-mono text-[11px] font-semibold tracking-wider text-faint">发新帖</span>
        <span className="h-px flex-1 bg-gradient-to-r from-dim to-transparent" />
        <Key label="关掉（草稿会留着）" size={28} onClick={onClose}><X size={16} /></Key>
      </div>
      {settings.guidelines && (
        <div className="lcd mt-2 flex items-start gap-2 rounded-[12px] px-3 py-2 font-mono text-[11.5px] leading-relaxed text-sub">
          <span className="shrink-0 font-bold text-rose-deep">须知</span><span className="min-w-0 break-words whitespace-pre-wrap">{settings.guidelines}</span>
        </div>
      )}
      <label className="mt-3 flex h-11 items-center rounded-[12px] bg-field px-3 shadow-[0_0_0_1px_var(--color-edge)] focus-within:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]">
        <input ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value.slice(0, 100))} placeholder="标题：一句话说清楚" aria-label="帖子标题"
          className={cx('h-full min-w-0 flex-1 bg-transparent font-bold text-ink outline-none placeholder:font-normal placeholder:text-faint', phone ? 'text-[16px]' : 'text-[15.5px]')} />
        <span className="shrink-0 pl-2 font-mono text-[10.5px] text-faint">{title.length}/100</span>
      </label>
      {all.length > 0 && (
        <>
          <div className="mt-3 flex items-center gap-2">
            <span className="font-mono text-[11px] font-semibold tracking-wider text-faint">标签</span>
            <span className={cx('text-[12px]', need && !tags.length ? 'text-rose-deep' : 'text-faint')}>{need ? '至少选 1 个，最多 5 个' : '最多 5 个，可以不选'}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {all.map((t) => {
              const on = tags.includes(t.id)
              return <TagKey key={t.id} t={t} on={on} lock={!!t.moderated && !canModerate} onClick={() => setTags(on ? tags.filter((x) => x !== t.id) : tags.length >= 5 ? tags : [...tags, t.id])} />
            })}
          </div>
        </>
      )}
      <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, 2000))} placeholder="正文：遇到了什么、试过什么，截图也可以拖进来" aria-label="帖子正文"
        onDragOver={(e) => { if (canUpload && e.dataTransfer.types.includes('Files')) e.preventDefault() }}
        onDrop={(e) => { if (!canUpload || !e.dataTransfer.files.length) return; e.preventDefault(); setFiles((f) => [...f, ...e.dataTransfer.files].slice(0, MAX_FILES)) }}
        onPaste={(e) => { if (canUpload && e.clipboardData.files.length) { e.preventDefault(); setFiles((f) => [...f, ...e.clipboardData.files].slice(0, MAX_FILES)) } }}
        className={cx('well mt-3 block min-h-[96px] w-full resize-y rounded-[12px] px-3 py-2.5 leading-relaxed text-text outline-none placeholder:text-faint focus:shadow-[0_0_0_2px_var(--color-rose-line)]', phone ? 'text-[16px]' : 'text-[14.5px]')} />
      {files.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {files.map((f, i) => (
            <span key={i} className="well flex h-9 max-w-full min-w-0 items-center gap-2 rounded-[11px] pr-1.5 pl-1">
              {previews[i] ? <img src={previews[i]} alt="" className="h-7 w-9 shrink-0 rounded-[8px] object-cover" /> : <span className="grid h-7 w-9 shrink-0 place-items-center rounded-[8px] bg-black/[0.05] text-faint"><Paperclip size={14} /></span>}
              <span className="min-w-0 truncate text-[12.5px] text-sub">{f.name}</span>
              <span className="shrink-0 font-mono text-[10.5px] text-faint">{humanSize(f.size)}</span>
              <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={'去掉 ' + f.name} className="grid size-6 shrink-0 place-items-center rounded-md text-faint hover:text-ink"><X size={14} /></button>
            </span>
          ))}
        </div>
      )}
      {err && <div role="alert" className="mt-2 text-[12.5px] font-semibold text-rose-deep">没发出去：{err}</div>}
      <div className="mt-3 flex items-center gap-1.5">
        {canUpload && <Key label={files.length >= MAX_FILES ? `最多 ${MAX_FILES} 个附件` : '加图片或文件'} size={36} disabled={files.length >= MAX_FILES} onClick={() => fileInput.current?.click()}><Paperclip size={18} /></Key>}
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; setFiles((f) => [...f, ...l].slice(0, MAX_FILES)) }} />
        <span className="flex-1" />
        <button type="button" onClick={onClose} disabled={busy} className="flex h-10 shrink-0 items-center rounded-[12px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]">取消</button>
        <button type="button" onClick={() => void submit()} disabled={!ok} className="flex h-10 shrink-0 items-center rounded-[12px] bg-rose px-5 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50">{busy ? '发布中…' : '发布'}</button>
      </div>
    </div>
  )
}
