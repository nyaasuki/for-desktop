import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Camera, Copy, Plus, Trash2, Webhook, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { publicApiUrl } from '../../lib/session'
import { useSnapshot } from '../../lib/solid'
import { uploadFile } from '../../lib/upload'
import { Avatar, cx } from '../../ui'
import { btn } from '../../components/form'
import { Confirm, backdrop, copyText, input, popup } from './dialogs'
import { cropImage, imageSize } from '../../components/Crop'

/*
  频道的 Webhook：别的程序往这个地址 POST 就能在频道里发消息（GitHub、监控报警之类）。
  右键文字频道 → Webhook，要有「管理 Webhook」权限。地址里带令牌，等于密码。
*/

export function Webhooks({ channelId, open, setOpen }: { channelId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client, instance } = useClient()
  const c = client!
  const [ids, setIds] = useState<string[] | null>(null)
  const [err, setErr] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [del, setDel] = useState<string | null>(null)
  const [copied, setCopied] = useState('')
  const [pct, setPct] = useState<Record<string, number>>({})
  const fileRef = useRef<HTMLInputElement>(null)
  const picking = useRef('')
  const chName = useSnapshot(() => c.channels.get(channelId)?.name ?? '', [channelId])
  useEffect(() => {
    if (!open) return
    setErr(''); setName(''); setIds(null)
    c.channels.get(channelId)?.fetchWebhooks().then((w) => setIds(w.map((x) => x.id))).catch((e) => { setIds([]); setErr(errorText(e)) })
  }, [open, c, channelId])
  const hooks = useSnapshot(() => (ids ?? []).map((id) => c.channelWebhooks.get(id)).filter((w) => !!w).map((w) => ({ id: w.id, name: w.name, token: w.token, avatar: w.avatarURL })), [ids])
  const url = (id: string, token: string) => `${publicApiUrl(instance)}/webhooks/${id}/${token}`

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr('')
    try { await fn() } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  const create = () => run(async () => {
    const w = await c.channels.get(channelId)!.createWebhook(name.trim())
    setIds((l) => [...(l ?? []), w.id]); setName('')
  })
  const rename = (id: string, v: string) => { const t = v.trim(); const w = c.channelWebhooks.get(id); if (w && t && t !== w.name) void run(() => w.edit({ name: t })) }
  const pickAvatar = async (pick?: File) => {
    const id = picking.current
    const f = pick && id && await cropImage(pick, 'avatar')
    if (!f || !id) return
    setPct((m) => ({ ...m, [id]: 0 }))
    await run(async () => {
      const file = await uploadFile(c, f, { tag: 'avatars', onProgress: (p) => setPct((m) => ({ ...m, [id]: p })) })
      await c.channelWebhooks.get(id)!.edit({ avatar: file })
    })
    setPct((m) => { const n = { ...m }; delete n[id]; return n })
  }
  const copy = (id: string, token: string) => { copyText(url(id, token)); setCopied(id); setTimeout(() => setCopied(''), 1500) }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className={cx(popup, 'flex max-h-[80%] w-[560px] flex-col')}>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-[17px] font-bold">#{chName} 的 Webhook</Dialog.Title>
              <Dialog.Description className="mt-1 text-[13px] leading-relaxed text-sub">别的程序往 Webhook 地址发请求，就能在这个频道里发消息（比如 GitHub、监控报警）。地址里带着令牌，别贴到公开的地方。</Dialog.Description>
            </div>
            <Dialog.Close aria-label="关闭" className="grid size-8 place-items-center rounded-full text-faint hover:bg-black/5 hover:text-ink"><X size={16} /></Dialog.Close>
          </div>
          <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !busy) void create() }}>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="新 Webhook 的名字，比如 GitHub" className={input} />
            <button type="submit" disabled={!name.trim() || busy} className="flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50"><Plus size={16} />创建</button>
          </form>
          {err && <div className="mt-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
          <div className="-mx-1 mt-4 min-h-0 flex-1 overflow-y-auto px-1">
            {ids === null ? <div className="py-6 text-center text-[13px] text-faint">加载中…</div>
              : hooks.length === 0 ? <div className="lcd flex flex-col items-center gap-2 rounded-[16px] py-8 text-[13px] text-faint"><Webhook size={22} />这个频道还没有 Webhook</div>
              : hooks.map((w) => (
                <div key={w.id} className="mb-2 flex items-center gap-3 rounded-[16px] bg-card p-3 ring-1 ring-black/[0.05]">
                  <button type="button" aria-label={`换 ${w.name} 的头像`} title={`换头像 · 推荐 ${imageSize('avatar')}`} disabled={busy} onClick={() => { picking.current = w.id; fileRef.current?.click() }} className="group/av relative shrink-0 rounded-full">
                    <Avatar id={w.id} name={w.name} src={w.avatar} size={40} />
                    <span className="absolute inset-0 grid place-items-center rounded-full bg-shade/45 text-white opacity-0 transition-opacity group-hover/av:opacity-100">
                      {pct[w.id] !== undefined ? <span className="font-mono text-[10px] font-bold">{pct[w.id]}%</span> : <Camera size={15} />}
                    </span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <input aria-label="Webhook 名字" defaultValue={w.name} key={w.name} maxLength={32} onBlur={(e) => rename(w.id, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                      className="w-full rounded-md bg-transparent px-1 text-[14px] font-bold outline-none focus:bg-well" />
                    <div className="truncate px-1 font-mono text-[11px] text-faint">{w.token ? url(w.id, '•••') : w.id}</div>
                  </div>
                  {w.token && <button type="button" onClick={() => copy(w.id, w.token)} className={cx(btn, 'flex items-center gap-1.5')}><Copy size={14} />{copied === w.id ? '已复制' : '复制地址'}</button>}
                  <button type="button" aria-label={`删除 ${w.name}`} onClick={() => setDel(w.id)} className="grid size-9 place-items-center rounded-[11px] text-faint hover:bg-rose-soft hover:text-rose-deep"><Trash2 size={16} /></button>
                </div>
              ))}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
          <Confirm open={!!del} setOpen={(v) => { if (!v) setDel(null) }} title="删除这个 Webhook？" desc="用这个地址发消息的程序会马上失效。" action="删除"
            onConfirm={async () => { const id = del!; await c.channelWebhooks.get(id)?.delete(); setIds((l) => (l ?? []).filter((x) => x !== id)) }} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
