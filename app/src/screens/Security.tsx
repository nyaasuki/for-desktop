import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Check, Copy, Download } from 'lucide-react'
import type { MFATicket } from '../stoat'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { Block, Row, btn, field } from '../components/form'
import { cx } from '../ui'
import { QRCodeSVG } from 'qrcode.react'

/*
  设置 → 账号安全：邮箱、密码、用户名、两步验证（验证器 App + 恢复码）、停用 / 删除账号。
  要确认身份的操作先拿一张「票」（ConfirmIdentity）：开了两步验证输验证码（或恢复码），没开输密码。每张票只能用一次。
*/

const backdrop = 'fixed inset-0 z-[60] bg-veil/20 transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0'
const popup = 'raised fixed top-1/2 left-1/2 z-[60] w-[420px] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 rounded-[24px] p-5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0'
const primary = 'h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50'
const cancel = 'h-9 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]'

function Modal({ open, setOpen, title, desc, children }: { open: boolean; setOpen: (v: boolean) => void; title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className={popup}>
          <Dialog.Title className="text-[17px] font-bold">{title}</Dialog.Title>
          {desc && <Dialog.Description className="mt-1 text-[13px] leading-relaxed text-sub">{desc}</Dialog.Description>}
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** 敏感操作前确认身份：开了两步验证就输验证码（也可以用恢复码），没开就输密码 */
export function ConfirmIdentity({ open, onClose, what, onTicket }: { open: boolean; onClose: () => void; what: string; onTicket: (t: MFATicket) => Promise<void> }) {
  const { client } = useClient()
  const [methods, setMethods] = useState<('Password' | 'Totp' | 'Recovery')[]>([])
  const [method, setMethod] = useState<'Password' | 'Totp' | 'Recovery' | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // 键盘回车和按钮共用一个入口，同一时间只提交一次
  const sending = useRef(false)
  useEffect(() => {
    if (!open) return
    let alive = true
    setValue(''); setErr(null); setMethod(null)
    client?.account.mfa().then((m) => { if (!alive) return; setMethods(m.availableMethods as never); setMethod(m.authenticatorEnabled ? 'Totp' : 'Password') }).catch(() => alive && setMethod('Password'))
    return () => { alive = false }
  }, [open, client])
  const ready = !!method && (method === 'Totp' ? value.replace(/\s/g, '').length >= 6 : value.trim().length > 0)
  const go = async () => {
    if (!client || !ready || !method || sending.current) return
    sending.current = true
    setBusy(true); setErr(null)
    try {
      const mfa = await client.account.mfa()
      const v = value.trim()
      const ticket = await mfa.createTicket(method === 'Totp' ? { totp_code: v.replace(/\s/g, '') } : method === 'Recovery' ? { recovery_code: v } : { password: value })
      await onTicket(ticket)
      onClose()
    } catch (e) { setErr(errorText(e)) } finally { sending.current = false; setBusy(false) }
  }
  const hint = method === 'Totp' ? '输入验证器 App 里的 6 位数字' : method === 'Recovery' ? '输入一个恢复码' : '输入登录密码'
  return (
    <Modal open={open} setOpen={(v) => !v && onClose()} title="确认是你本人" desc={`要${what}，请先${hint}。`}>
      {/* 还不知道用哪种方式时先不让输（也按密码框显示，不露明文） */}
      <input autoFocus disabled={!method || busy} placeholder={method ? undefined : '读取中…'} type={method === 'Password' || !method ? 'password' : 'text'} inputMode={method === 'Totp' ? 'numeric' : undefined} aria-label={method === 'Totp' ? '验证码' : method === 'Recovery' ? '恢复码' : '密码'}
        value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void go() }} className={cx(field, 'mt-4', method && method !== 'Password' && 'font-mono tracking-wider')} />
      {methods.includes('Recovery') && (
        <button onClick={() => { setMethod(method === 'Recovery' ? 'Totp' : 'Recovery'); setValue('') }} className="mt-2 text-[12.5px] font-semibold text-rose-deep hover:underline">
          {method === 'Recovery' ? '用验证器 App 的验证码' : '手机不在身边？用恢复码'}
        </button>
      )}
      {err && <div className="mt-2 text-[12.5px] text-rose-deep">{err}</div>}
      <div className="mt-4 flex justify-end gap-2">
        <Dialog.Close className={cancel}>取消</Dialog.Close>
        <button disabled={busy || !ready} onClick={() => void go()} className={primary}>{busy ? '请稍等…' : '确认'}</button>
      </div>
    </Modal>
  )
}

/** 一个带若干输入框的表单弹窗 */
function FormModal({ open, setOpen, title, desc, action, fields, onSubmit, done }: {
  open: boolean; setOpen: (v: boolean) => void; title: string; desc?: string; action: string
  fields: { key: string; label: string; type?: string; placeholder?: string; auto?: string }[]
  onSubmit: (v: Record<string, string>) => Promise<string | void>; done?: string
}) {
  const [v, setV] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  useEffect(() => { if (open) { setV({}); setErr(null); setOk(null) } }, [open])
  const submit = async () => {
    setBusy(true); setErr(null)
    try { const msg = await onSubmit(v); setOk(msg || done || '已保存') } catch (e) { setErr(typeof e === 'string' && e.startsWith('!') ? e.slice(1) : errorText(e)) } finally { setBusy(false) }
  }
  const filled = fields.every((f) => (v[f.key] ?? '').length > 0)
  return (
    <Modal open={open} setOpen={setOpen} title={title} desc={desc}>
      {ok ? (
        <>
          <div className="mt-4 flex items-start gap-2 rounded-[14px] bg-mint/10 px-3 py-2.5 text-[13px] leading-relaxed text-ink"><Check size={16} className="mt-0.5 shrink-0 text-mint" />{ok}</div>
          <div className="mt-4 flex justify-end"><Dialog.Close className={primary}>好</Dialog.Close></div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (filled && !busy) void submit() }}>
          {fields.map((f, i) => (
            <label key={f.key} className="mt-3 block">
              <span className="mb-1.5 block text-[13px] font-semibold text-sub">{f.label}</span>
              <input autoFocus={i === 0} type={f.type ?? 'text'} autoComplete={f.auto} placeholder={f.placeholder} value={v[f.key] ?? ''} onChange={(e) => setV((m) => ({ ...m, [f.key]: e.target.value }))} className={field} />
            </label>
          ))}
          {err && <div className="mt-3 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
          <div className="mt-5 flex justify-end gap-2">
            <Dialog.Close type="button" className={cancel}>取消</Dialog.Close>
            <button type="submit" disabled={!filled || busy} className={primary}>{busy ? '请稍等…' : action}</button>
          </div>
        </form>
      )}
    </Modal>
  )
}

/** 恢复码：显示一遍，可以复制、存成文件 */
function Codes({ codes, onClose }: { codes: string[] | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = codes?.join('\n') ?? ''
  const save = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([`Stoat 恢复码（每个只能用一次）\n\n${text}\n`], { type: 'text/plain' }))
    a.download = 'stoat-恢复码.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <Modal open={!!codes} setOpen={(v) => !v && onClose()} title="恢复码" desc="手机丢了、验证器 App 用不了的时候，用这些码登录。每个只能用一次，存到安全的地方，别发给别人。">
      <div className="lcd mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-[16px] p-4 font-mono text-[14px] font-semibold tracking-wider text-ink">
        {codes?.map((x) => <span key={x}>{x}</span>)}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={() => { void navigator.clipboard?.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1400) }} className={cx(btn, 'flex items-center gap-1.5')}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? '已复制' : '复制'}</button>
        <button onClick={save} className={cx(btn, 'flex items-center gap-1.5')}><Download size={14} />存成文件</button>
        <Dialog.Close className={primary}>我存好了</Dialog.Close>
      </div>
    </Modal>
  )
}

/** 开启验证器：先显示密钥让用户加到 App 里，再输一次 App 上的数字确认 */
function EnableTotp({ secret, onClose }: { secret: string | null; onClose: () => void }) {
  const { client } = useClient()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (secret) { setCode(''); setErr(null) } }, [secret])
  const name = client?.user ? `${client.user.username}#${client.user.discriminator}` : 'Stoat'
  const uri = secret ? `otpauth://totp/Stoat:${encodeURIComponent(name)}?secret=${secret}&issuer=Stoat` : ''
  const sending = useRef(false)
  const go = async () => {
    if (sending.current || code.replace(/\s/g, '').length < 6) return
    sending.current = true
    setBusy(true); setErr(null)
    try { await (await client!.account.mfa()).enableAuthenticator(code.replace(/\s/g, '')); onClose() } catch (e) { setErr(errorText(e)) } finally { sending.current = false; setBusy(false) }
  }
  return (
    <Modal open={!!secret} setOpen={(v) => !v && onClose()} title="开启验证器" desc="用验证器 App（Google Authenticator、Microsoft Authenticator、1Password 等）扫下面的二维码。扫不了就选「输入设置密钥」，把密钥填进去，类型选「基于时间」。">
      {uri && (
        <div className="mt-4 flex justify-center">
          <div className="rounded-[18px] bg-white p-3 ring-1 ring-black/[0.06]">
            <QRCodeSVG value={uri} size={168} marginSize={0} level="M" bgColor="#ffffff" fgColor="#2f2c2a" title="用验证器 App 扫这个二维码" />
          </div>
        </div>
      )}
      <div className="lcd mt-4 rounded-[16px] p-4">
        <div className="font-mono text-[10.5px] tracking-wider text-faint">密钥 · 账号 {name}</div>
        <div className="mt-1.5 flex items-center gap-2">
          <span className="min-w-0 flex-1 font-mono text-[15px] font-bold tracking-[0.12em] break-all text-ink">{secret?.match(/.{1,4}/g)?.join(' ')}</span>
          <button aria-label="复制密钥" onClick={() => { void navigator.clipboard?.writeText(secret ?? ''); setCopied(true); setTimeout(() => setCopied(false), 1400) }} className="grid size-8 shrink-0 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]">{copied ? <Check size={16} /> : <Copy size={16} />}</button>
        </div>
        <button onClick={() => void navigator.clipboard?.writeText(uri)} className="mt-2 text-[12px] font-semibold text-rose-deep hover:underline">复制 otpauth 链接（有的 App 可以直接粘贴）</button>
      </div>
      <label className="mt-4 block">
        <span className="mb-1.5 block text-[13px] font-semibold text-sub">App 上显示的 6 位数字</span>
        <input autoFocus inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void go() }} className={cx(field, 'font-mono tracking-[0.3em]')} maxLength={8} />
      </label>
      {err && <div className="mt-2 text-[12.5px] text-rose-deep">{err}</div>}
      <div className="mt-4 flex justify-end gap-2">
        <Dialog.Close className={cancel}>取消</Dialog.Close>
        <button disabled={busy || code.replace(/\s/g, '').length < 6} onClick={go} className={primary}>{busy ? '请稍等…' : '开启'}</button>
      </div>
    </Modal>
  )
}

const mask = (email: string) => email.replace(/^(.)(.*)(.@)/, (_, a: string, mid: string, b: string) => a + '•'.repeat(Math.min(6, mid.length)) + b)

export function Security() {
  const { client, logout } = useClient()
  const c = client!
  const me = useSnapshot(() => ({ username: c.user?.username ?? '', disc: c.user?.discriminator ?? '' }))
  const [email, setEmail] = useState<string | null>(null)
  const [showEmail, setShowEmail] = useState(false)
  const [mfa, setMfa] = useState<{ totp: boolean; recovery: boolean } | null>(null)
  const [dlg, setDlg] = useState<'' | 'email' | 'password' | 'username'>('')
  const [ask, setAsk] = useState<{ what: string; then: (t: MFATicket) => Promise<void> } | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const reload = () => {
    c.account.fetchEmail().then(setEmail).catch(() => setEmail(''))
    c.account.mfa().then((m) => setMfa({ totp: m.authenticatorEnabled, recovery: m.recoveryEnabled })).catch(() => setMfa({ totp: false, recovery: false }))
  }
  useEffect(reload, [c]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: typeof dlg) => (v: boolean) => setDlg(v ? k : '')
  const ticket = (what: string, then: (t: MFATicket) => Promise<void>) => { setNote(null); setAsk({ what, then }) }

  return (
    <>
      {note && <div className="mb-4 flex items-start gap-2 rounded-[14px] bg-mint/10 px-3 py-2.5 text-[13px] leading-relaxed text-ink"><Check size={16} className="mt-0.5 shrink-0 text-mint" />{note}</div>}
      <Block title="登录信息">
        <Row title="邮箱" desc={email === null ? '加载中…' : email ? <span className="font-mono">{showEmail ? email : mask(email)} <button onClick={() => setShowEmail(!showEmail)} className="ml-1 font-sans font-semibold text-rose-deep hover:underline">{showEmail ? '隐藏' : '显示'}</button></span> : '没取到'}>
          <button onClick={() => setDlg('email')} className={btn}>修改</button>
        </Row>
        <Row title="密码" desc="改了以后其他设备不会掉线，不放心可以去「登录设备」里退出它们"><button onClick={() => setDlg('password')} className={btn}>修改</button></Row>
        <Row title="用户名" desc={<span className="font-mono">{me.username}#{me.disc}</span>}><button onClick={() => setDlg('username')} className={btn}>修改</button></Row>
      </Block>

      <Block title="两步验证">
        <Row title="验证器 App" desc={mfa === null ? '加载中…' : mfa.totp ? '已开启：登录和敏感操作要输 App 上的 6 位数字' : '没开启。开了以后别人知道你的密码也登不上'}>
          {mfa && (mfa.totp
            ? <button onClick={() => ticket('关闭两步验证', async (t) => { await t.disableAuthenticator(); reload() })} className={cx(btn, 'text-rose-deep')}>关闭</button>
            : <button onClick={() => ticket('开启两步验证', async (t) => {
                // 没有恢复码先生成一份（服务器要求），再拿一张票取验证器密钥
                if (!mfa.recovery) { setCodes(await t.generateRecoveryCodes()); setMfa({ ...mfa, recovery: true }); setNote('恢复码已经生成，存好以后再点一次「开启」设置验证器 App。'); return }
                setSecret(await t.generateAuthenticatorSecret())
              })} className={cx(btn, 'text-rose-deep')}>开启</button>)}
        </Row>
        <Row title="恢复码" desc={mfa?.recovery ? '手机丢了的时候用来登录；重新生成后旧的就不能用了' : '还没有恢复码'}>
          <div className="flex gap-2">
            {mfa?.recovery && <button onClick={() => ticket('查看恢复码', async (t) => setCodes(await t.fetchRecoveryCodes()))} className={btn}>查看</button>}
            <button onClick={() => ticket('生成新的恢复码', async (t) => { setCodes(await t.generateRecoveryCodes()); reload() })} className={btn}>{mfa?.recovery ? '重新生成' : '生成'}</button>
          </div>
        </Row>
      </Block>

      <Block title="停用或删除账号">
        <Row title="停用账号" desc="暂时不用了：别人看不到你，之后联系服务器管理员可以恢复">
          <button onClick={() => ticket('停用账号', async (t) => { await t.disableAccount(); await logout() })} className={cx(btn, 'text-rose-deep')}>停用</button>
        </Row>
        <Row title="删除账号" desc="会给你的邮箱发一封确认邮件，点了邮件里的链接才真的删除，删了找不回来">
          <button onClick={() => ticket('删除账号', async (t) => { await t.deleteAccount(); setNote('确认邮件已经发出，去邮箱点链接完成删除。') })} className={cx(btn, 'text-rose-deep')}>删除</button>
        </Row>
      </Block>

      <FormModal open={dlg === 'email'} setOpen={set('email')} title="修改邮箱" action="修改" desc="服务器会往新邮箱发验证邮件，点了验证链接才会换过去。"
        fields={[{ key: 'email', label: '新邮箱', type: 'email', auto: 'email' }, { key: 'pw', label: '现在的密码', type: 'password', auto: 'current-password' }]}
        onSubmit={async (v) => { await c.api.patch('/auth/account/change/email', { email: v.email.trim(), current_password: v.pw }); reload(); return '已提交，去新邮箱点验证链接。' }} />
      <FormModal open={dlg === 'password'} setOpen={set('password')} title="修改密码" action="修改"
        fields={[{ key: 'pw', label: '现在的密码', type: 'password', auto: 'current-password' }, { key: 'next', label: '新密码', type: 'password', auto: 'new-password' }, { key: 'again', label: '再输一次新密码', type: 'password', auto: 'new-password' }]}
        onSubmit={async (v) => {
          if (v.next !== v.again) throw '!两次输入的新密码不一样'
          if (v.next.length < 8) throw '!新密码至少 8 位'
          await c.api.patch('/auth/account/change/password', { password: v.next, current_password: v.pw })
        }} done="密码已修改。" />
      <FormModal open={dlg === 'username'} setOpen={set('username')} title="修改用户名" action="修改" desc="用户名是别人加你好友时用的，后面的 # 编号可能会变。"
        fields={[{ key: 'name', label: '新用户名', placeholder: me.username }, { key: 'pw', label: '现在的密码', type: 'password', auto: 'current-password' }]}
        onSubmit={async (v) => { await c.user!.changeUsername(v.name.trim(), v.pw) }} done="用户名已修改。" />
      <ConfirmIdentity open={!!ask} onClose={() => setAsk(null)} what={ask?.what ?? ''} onTicket={async (t) => { await ask!.then(t) }} />
      <Codes codes={codes} onClose={() => setCodes(null)} />
      <EnableTotp secret={secret} onClose={() => { setSecret(null); reload() }} />
    </>
  )
}
