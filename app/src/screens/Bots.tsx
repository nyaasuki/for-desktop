import { useEffect, useRef, useState } from 'react'
import { Select } from '../components/Select'
import { AnimatePresence, motion } from 'motion/react'
import { BookOpen, Bot as BotIcon, Camera, Check, ChevronDown, Copy, ExternalLink, Eye, EyeOff, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Block, Row, Switch, btn, field } from '../components/form'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { hydrate } from '../stoat/hydration'
import { uploadFile } from '../lib/upload'
import { Avatar, cx, soft } from '../ui'
import { Confirm, Field, FormDialog, copyText, input } from './server/dialogs'
import { cropImage, imageSize } from '../components/Crop'
import { openExternal } from '../lib/native'
import { usePhone } from '../lib/layout'

/*
  设置 → 我的机器人：建机器人、拿令牌、改名字 / 头像 / 公开、加到服务器、删除。
  令牌就是机器人的密码，默认遮住，点了才显示。
  顶上放开发者文档入口：文档跟服务器同域名，挂在 /developers/（人看的教程）和 /developers/llm.md（给 AI 的纯文本版），
  地址按当前连着的服务器拼，用系统浏览器打开。
*/

/** 当前服务器的开发者文档地址。连的是别人的服务器、没挂文档时会打开 404，这里不预先检查 */
const docsUrl = (instance: string) => instance.replace(/\/+$/, '') + '/developers/'

function DocsCard() {
  const { instance } = useClient()
  const phone = usePhone()
  const [copied, setCopied] = useState(false)
  const human = docsUrl(instance)
  const ai = human + 'llm.md'
  const show = (u: string) => u.replace(/^https?:\/\//, '')
  const copy = () => { copyText(ai); setCopied(true); setTimeout(() => setCopied(false), 1500) }
  return (
    <div className="raised mb-5 overflow-hidden rounded-[18px]">
      <div className="flex items-center gap-3 px-4 py-3">
        {/* 手机上图标和地址都不放，让说明文字有地方排（320 宽时挤成一列四五个字） */}
        {!phone && <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-rose-soft text-rose"><BookOpen size={18} /></span>}
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold">开发者文档</div>
          <div className="text-[12.5px] leading-relaxed text-faint">怎么用令牌连上服务器、收发消息、做斜杠命令和「仅你可见」的回复，带完整例子。</div>
        </div>
        <button onClick={() => void openExternal(human)} title={human} className={cx(btn, 'flex items-center gap-1.5')}><ExternalLink size={14} />打开</button>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-4 py-2.5">
        <span className="shrink-0 text-[12.5px] font-semibold text-sub">给 AI 看的版本</span>
        {phone ? <span className="flex-1" /> : <code title={ai} className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-faint">{show(ai)}</code>}
        <button onClick={copy} aria-label="复制给 AI 看的文档地址" className={cx(btn, 'flex min-w-[96px] items-center justify-center gap-1.5')}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? '已复制' : '复制地址'}</button>
      </div>
    </div>
  )
}

export function Bots() {
  const { client } = useClient()
  const c = client!
  const [ids, setIds] = useState<string[] | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  // 刚建的机器人：记下用户填的名字，服务器存的不一样时在详情里说一声
  const [typed, setTyped] = useState<{ id: string; name: string } | null>(null)
  useEffect(() => {
    c.bots.fetchOwned().then((b) => setIds(b.map((x) => x.id))).catch((e) => { setIds([]); setErr(errorText(e)) })
  }, [c])
  useEffect(() => { if (creating) setName('') }, [creating])
  const bots = useSnapshot(() => (ids ?? []).map((id) => c.bots.get(id)).filter((b) => !!b).map((b) => {
    const u = c.users.get(b.id)
    return { id: b.id, name: u?.username ?? '机器人', disc: u?.discriminator ?? '', avatar: u?.avatar ? u.avatarURL : undefined, public: b.public }
  }), [ids])

  return (
    <>
      <p className="mb-5 text-[13px] leading-relaxed text-sub">
        机器人可以用 API 收发消息、管理服务器，跟网页端的「我的机器人」是同一个东西。每个机器人有一个令牌，相当于它的密码，别发给别人。
      </p>
      <DocsCard />
      <div className="mb-5 flex items-center gap-3">
        <button onClick={() => setCreating(true)} className="flex h-10 items-center gap-2 rounded-[12px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105"><Plus size={16} />创建机器人</button>
        {err && <span className="text-[13px] font-semibold text-rose-deep">{err}</span>}
      </div>
      {ids === null ? <div className="text-[13px] text-faint">加载中…</div>
        : bots.length === 0 ? <div className="lcd rounded-[16px] px-4 py-6 text-center text-[13px] text-faint">还没有机器人</div>
        : (
          <div className="flex flex-col gap-3">
            {bots.map((b) => (
              <div key={b.id} className="raised overflow-hidden rounded-[18px]">
                <button onClick={() => setOpen(open === b.id ? null : b.id)} aria-expanded={open === b.id} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                  <Avatar id={b.id} name={b.name} src={b.avatar} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><span className="truncate text-[14.5px] font-bold">{b.name}</span>
                      <span className="rounded-md bg-well px-1.5 font-mono text-[10.5px] font-bold text-sub">{b.public ? '公开' : '私有'}</span></div>
                    <div className="truncate font-mono text-[11.5px] text-faint">{b.id}</div>
                  </div>
                  <ChevronDown size={16} className={cx('text-faint transition-transform', open === b.id && 'rotate-180')} />
                </button>
                <AnimatePresence initial={false}>
                  {open === b.id && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
                      <BotDetail id={b.id} typed={typed?.id === b.id ? typed.name : undefined} onRenamed={() => setTyped(null)} onDeleted={() => setIds((l) => (l ?? []).filter((x) => x !== b.id))} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))}
          </div>
        )}
      <FormDialog open={creating} setOpen={setCreating} title="创建机器人" action="创建" disabled={!name.trim()}
        desc="名字就是机器人的用户名，2 到 32 个字，可以用中文、字母、数字、下划线、点和短横线，不能有空格。"
        onSubmit={async () => { const b = await c.bots.createBot(name.trim()); setTyped({ id: b.id, name: name.trim() }); setIds((l) => [b.id, ...(l ?? [])]); setOpen(b.id) }}>
        <Field label="名字"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="比如 daofeng_bot" className={input} /></Field>
      </FormDialog>
    </>
  )
}

function BotDetail({ id, typed, onRenamed, onDeleted }: { id: string; typed?: string; onRenamed: () => void; onDeleted: () => void }) {
  const { client } = useClient()
  const c = client!
  const b = useSnapshot(() => {
    const x = c.bots.get(id)
    const u = c.users.get(id)
    return x ? { token: x.token, public: x.public, name: u?.username ?? '' } : null
  }, [id])
  const servers = useSnapshot(() => c.servers.toList().filter((s) => s.havePermission('ManageServer')).map((s) => ({ id: s.id, name: s.name })))
  const [show, setShow] = useState(false)
  const [copied, setCopied] = useState(false)
  const [name, setName] = useState(b?.name ?? '')
  // 用户最后一次要的名字。服务器会把全角字母、花体字这类「长得像英文字母」的字换成普通字母，
  // 存下来的和填的可能不一样；不一样时在输入框下面说清楚，不然按钮一直亮着、点了像没反应
  const [asked, setAsked] = useState(typed ?? '')
  const [target, setTarget] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [dlg, setDlg] = useState<'' | 'reset' | 'delete'>('')
  const [pct, setPct] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!target && servers[0]) setTarget(servers[0].id) }, [servers, target])
  if (!b) return null
  const bot = () => c.bots.get(id)!
  // 名字、头像在机器人的用户对象上，服务器不会把它的 UserUpdate 推给主人，改完自己更新缓存（列表和输入框才会变）
  const syncUser = (data: unknown) => c.users.updateUnderlyingObject(id, hydrate('user', data as never, c, false) as never)

  const run = async (fn: () => Promise<unknown>, ok = '已保存') => {
    setBusy(true); setMsg(null)
    try { await fn(); setMsg({ ok: true, text: ok }) } catch (e) { setMsg({ ok: false, text: errorText(e) }) } finally { setBusy(false) }
  }
  const pickAvatar = async (pick?: File) => {
    const f = pick && await cropImage(pick, 'avatar')
    if (!f) return
    setPct(0)
    await run(async () => {
      const file = await uploadFile(c, f, { tag: 'avatars', onProgress: setPct })
      syncUser(await c.api.patch(`/users/${id as ''}` as never, { avatar: file } as never))
    }, '头像已更新')
    setPct(null)
  }
  const copy = () => { copyText(b.token); setCopied(true); setTimeout(() => setCopied(false), 1500) }

  return (
    <div className="border-t border-line px-4 pt-4 pb-4">
      <Block title="令牌">
        <div className="flex items-center gap-2 py-3">
          <code aria-label="令牌" className="well min-w-0 flex-1 truncate rounded-[11px] px-3 py-2 font-mono text-[12.5px]">{show ? b.token : '•'.repeat(32)}</code>
          <button onClick={() => setShow(!show)} aria-label={show ? '遮住令牌' : '显示令牌'} className={cx(btn, 'flex items-center gap-1.5')}>{show ? <EyeOff size={14} /> : <Eye size={14} />}{show ? '遮住' : '显示'}</button>
          <button onClick={copy} className={cx(btn, 'flex items-center gap-1.5')}><Copy size={14} />{copied ? '已复制' : '复制'}</button>
          <button onClick={() => setDlg('reset')} className={cx(btn, 'flex items-center gap-1.5')}><RotateCcw size={14} />重置</button>
        </div>
      </Block>
      <Block title="资料">
        <Row title="头像" desc={`机器人的头像，别人在消息里看到的就是它。推荐 ${imageSize('avatar')}。`}>
          <button disabled={busy} onClick={() => fileRef.current?.click()} className={cx(btn, 'flex items-center gap-1.5')}><Camera size={14} />{pct !== null ? `${pct}%` : '换头像'}</button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
        </Row>
        {/* 输入行和提示放同一格：Block 是 divide-y，提示单独一格会被分隔线划过 */}
        <div className="py-3">
          <div className="flex items-end gap-2">
            <label className="block flex-1"><div className="mb-1.5 text-[13px] font-semibold text-sub">名字</div>
              <input className={field} value={name} maxLength={32} onChange={(e) => {
              setName(e.target.value)
              // 开始改下一个名字，上一次「你填的 / 存成了」的说明就过时了，马上清掉
              if (asked) { setAsked(''); onRenamed() }
            }} /></label>
            <button disabled={busy || !name.trim() || name.trim() === b.name} onClick={() => run(async () => {
              const want = name.trim()
              await bot().edit({ name: want })
              const u = await c.api.get(`/users/${id as ''}` as never) as { username?: string }
              syncUser(u)
              setAsked(want)
              onRenamed() // 新建时记下的名字已经过时，收起再展开不再拿它当「你填的」
              if (u.username) setName(u.username)
            }, '名字已保存')} className={btn}>保存名字</button>
          </div>
          {asked && asked !== b.name && (
            <div className="mt-1.5 text-[12.5px] leading-relaxed text-rose-deep [overflow-wrap:anywhere]">
              你填的是「{asked}」，服务器存成了「{b.name}」：形近字（全角字母、花体字等）会被换成普通字母，太短会补下划线。
            </div>
          )}
        </div>
        <Row title="公开" desc="打开后别人知道 ID 也能把它加到自己的服务器；关着只有你能加。">
          <Switch label="公开" on={b.public} set={(v) => run(() => bot().edit({ public: v }), v ? '已公开' : '已设为私有')} />
        </Row>
        {/* 上游的「交互地址」（interactions URL）服务器从来不用，填了也没效果，不再显示；机器人收命令走 WebSocket，见开发者文档 */}
      </Block>
      <Block title="加到服务器">
        {servers.length === 0 ? <div className="py-3 text-[13px] text-faint">你还没有能管理的服务器（要有「管理服务器」权限）。</div> : (
          <div className="flex items-center gap-2 py-3">
            <Select label="选择服务器" value={target} onChange={setTarget} className="flex-1" placeholder="选一个服务器"
              options={servers.map((s) => ({ value: s.id, label: s.name }))} />
            <button disabled={busy || !target} onClick={() => run(() => c.api.post(`/bots/${id as ''}/invite` as never, { server: target } as never), '已加到服务器')} className={cx(btn, 'flex items-center gap-1.5')}><BotIcon size={14} />加进去</button>
          </div>
        )}
      </Block>
      <div className="mt-4 flex items-center gap-3">
        <button onClick={() => setDlg('delete')} className="flex h-9 items-center gap-2 rounded-[11px] px-3.5 text-[13px] font-semibold text-rose-deep ring-1 ring-rose-line hover:bg-rose-soft"><Trash2 size={14} />删除机器人</button>
        <AnimatePresence>{msg && <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className={cx('text-[13px] font-semibold', msg.ok ? 'text-mint' : 'text-rose-deep')}>{msg.text}</motion.span>}</AnimatePresence>
      </div>
      <Confirm open={dlg === 'reset'} setOpen={(v) => setDlg(v ? 'reset' : '')} title="重置令牌？" desc="旧令牌马上失效，用旧令牌登录的机器人会掉线，要换成新令牌。" action="重置"
        onConfirm={async () => { await bot().edit({ remove: ['Token'] }); setShow(true); setMsg({ ok: true, text: '令牌已重置' }) }} />
      <Confirm open={dlg === 'delete'} setOpen={(v) => setDlg(v ? 'delete' : '')} title={`删除 ${b.name}？`} desc="机器人会退出所有服务器，令牌失效，删了不能恢复。" action="删除"
        onConfirm={async () => { await bot().delete(); onDeleted() }} />
    </div>
  )
}
