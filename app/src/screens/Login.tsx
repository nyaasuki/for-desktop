import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, KeyRound, MailCheck, Server, ShieldCheck, UserX } from 'lucide-react'
import { API } from 'stoat-api'
import { cx, spring } from '../ui'
import { TitleBar } from '../components/TitleBar'
import { errorText, useClient, type MfaChallenge } from '../lib/client'
import { apiUrl, normalizeInstance } from '../lib/session'
import { isWeb, kbd } from '../lib/native'
import { currentRoute, type Route } from '../lib/route'

/*
  登录页：左边点阵屏 STOAT（每个亮点各自随机闪烁），右边表单。
  步骤：邮箱密码 →（需要的话）两步验证 →（新账号）起用户名。
  旁边两条路：用邀请码注册（→ 填邮件里的 6 位验证码，验证完直接登录）、忘记密码（发邮件 → 贴链接设新密码）。
  网页端：服务器就是当前域名，不显示服务器地址；邮件里的链接（验证邮箱、重设密码、确认删除账号）直接在这张卡片里办（LinkStep）。
*/

/** 邮件里的那几种链接 */
export type EmailLink = Extract<Route, { kind: 'verify' | 'reset' | 'delete' }>

type Step = 'password' | 'register' | 'verify' | 'forgot'
type Features = { invite_only?: boolean; email?: boolean; captcha?: { enabled?: boolean } }

/** 服务器的注册设置（要不要邀请码、要不要邮箱验证、有没有人机验证） */
function useFeatures() {
  const { instance } = useClient()
  const [f, setF] = useState<Features | null>(null)
  useEffect(() => {
    let alive = true
    if (!instance) { setF({}); return }
    new API({ baseURL: apiUrl(instance) }).get('/').then((c) => alive && setF((c as { features?: Features }).features ?? {})).catch(() => alive && setF({}))
    return () => { alive = false }
  }, [instance])
  return f
}

/** 邮件里的链接或者链接最后那一段都行：取最后一段当 token */
export const tokenOf = (v: string) => v.trim().split(/[/?#\s]+/).filter(Boolean).pop() ?? ''

const hostOf = (u: string) => { try { return new URL(u).host.toLowerCase() } catch { return '' } }
/** 贴进来的是完整链接、又不是当前服务器的：令牌不能发过去（不然会把令牌和新密码交给别的服务器） */
export function wrongHost(v: string, instance: string): string | null {
  const t = v.trim()
  if (!/^https?:\/\//i.test(t)) return null
  const a = hostOf(t)
  const b = hostOf(/^https?:\/\//i.test(instance) ? instance : 'https://' + instance)
  return a && b && a !== b ? `这个链接是 ${a} 的，现在登录的是 ${b}，先回登录页切换服务器` : null
}

const api = (instance: string) => new API({ baseURL: apiUrl(instance) })

function PasswordInput({ value, set, auto, label = '密码', autoFocus }: { value: string; set: (v: string) => void; auto: string; label?: string; autoFocus?: boolean }) {
  const [show, setShow] = useState(false)
  return (
    <div className="well flex h-11 items-center rounded-[13px] pr-1.5 focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]">
      {/* WebView2 / Edge 会在密码框里再画一个自带的小眼睛，这里已经有自己的，藏掉它（设置里的密码框没有自己的，留着自带的） */}
      <input type={show ? 'text' : 'password'} aria-label={label} autoComplete={auto} autoFocus={autoFocus} value={value} onChange={(e) => set(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent px-3.5 text-[14px] outline-none [&::-ms-reveal]:hidden" />
      <button type="button" aria-label={show ? '隐藏密码' : '显示密码'} onClick={() => setShow(!show)} className="grid size-8 place-items-center rounded-[10px] text-faint hover:bg-black/[0.05] hover:text-ink">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
    </div>
  )
}

function Back({ onClick, label = '回到登录' }: { onClick: () => void; label?: string }) {
  return <button type="button" onClick={onClick} className="-ml-2 mb-2 flex items-center gap-1 rounded-[10px] px-2 py-1 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05] pointer-coarse:-mt-1.5 pointer-coarse:mb-0.5 pointer-coarse:py-2.5"><ArrowLeft size={14} />{label}</button>
}

function Note({ text, tone = 'ok' }: { text: string | null; tone?: 'ok' }) {
  return (
    <AnimatePresence>
      {text && (
        <motion.div role="status" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
          <div className={cx('mt-4 rounded-[12px] px-3.5 py-2.5 text-[13px] font-semibold', tone === 'ok' && 'bg-mint-soft text-mint')}>{text}</div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const GLYPHS: Record<string, string[]> = {
  S: ['.###.', '#...#', '#....', '.###.', '....#', '#...#', '.###.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
}

export function DotLogo({ text = 'STOAT', dot = 7 }: { text?: string; dot?: number }) {
  const pad = 2
  const cols = text.length * 6 - 1 + pad * 2
  const rows = 7 + pad * 2
  const cells = useMemo(() => {
    const lit = new Set<string>()
    ;[...text].forEach((ch, li) => GLYPHS[ch].forEach((line, r) => [...line].forEach((c, k) => { if (c === '#') lit.add(`${r + pad},${li * 6 + k + pad}`) })))
    return Array.from({ length: rows * cols }, (_, i) => {
      const r = Math.floor(i / cols), c = i % cols
      return { on: lit.has(`${r},${c}`), d: 1.6 + Math.random() * 2.4, o: -Math.random() * 4 }
    })
  }, [text, rows, cols])
  return (
    <div className="grid w-fit" style={{ gridTemplateColumns: `repeat(${cols}, ${dot}px)`, gap: Math.round(dot * 0.57) }} aria-label={text}>
      {cells.map((c, i) => (
        <span key={i} className={cx('block rounded-full', c.on ? 'twinkle bg-rose' : 'bg-ink/[0.07]')}
          style={{ width: dot, height: dot, ...(c.on ? ({ '--d': c.d + 's', '--o': c.o + 's' } as CSSProperties) : {}) }} />
      ))}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-semibold text-sub">{label}</span>
      {children}
    </label>
  )
}

const input = 'well h-11 w-full rounded-[13px] px-3.5 text-[14px] outline-none focus:shadow-[0_0_0_2px_var(--color-rose-line)]'

function Dots() {
  return (
    <span className="flex items-center gap-1.5">
      {[0, 1, 2].map((i) => <motion.span key={i} className="size-1.5 rounded-full bg-white" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}
    </span>
  )
}

function Submit({ busy, children, disabled }: { busy: boolean; children: ReactNode; disabled?: boolean }) {
  return (
    <motion.button type="submit" disabled={busy || disabled} whileTap={{ scale: 0.98 }} transition={spring}
      className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-rose text-[15px] font-semibold text-white hover:brightness-105 disabled:opacity-60">
      <AnimatePresence mode="wait" initial={false}>
        {busy ? <motion.span key="b" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><Dots /></motion.span>
          : <motion.span key="t" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-2">{children}</motion.span>}
      </AnimatePresence>
    </motion.button>
  )
}

function ErrorLine({ text }: { text: string | null }) {
  return (
    <AnimatePresence>
      {text && (
        <motion.div role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
          <div className="mt-4 rounded-[12px] bg-rose-soft px-3.5 py-2.5 text-[13px] font-semibold text-rose-deep">{text}</div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** 服务器地址小条：显示在线状态和延迟，可以换地址 */
function InstanceChip() {
  if (isWeb) return null
  return <InstanceChipInner />
}

function InstanceChipInner() {
  const { instance, changeInstance } = useClient()
  // 这个版本没配默认服务器、也还没填过：直接让用户填
  const [editing, setEditing] = useState(!instance)
  const [draft, setDraft] = useState(instance.replace(/^https?:\/\//, ''))
  const [status, setStatus] = useState<{ ok: boolean; ms?: number; version?: string } | null>(null)
  useEffect(() => {
    let alive = true
    setStatus(null)
    if (!instance) return
    const t0 = performance.now()
    new API({ baseURL: apiUrl(instance) }).get('/')
      .then((c) => alive && setStatus({ ok: true, ms: Math.round(performance.now() - t0), version: c.revolt }))
      .catch(() => alive && setStatus({ ok: false }))
    return () => { alive = false }
  }, [instance])
  const host = instance.replace(/^https?:\/\//, '')
  const save = () => {
    try { changeInstance(normalizeInstance(draft)); setEditing(false) } catch { /* 地址格式不对就留在编辑态 */ }
  }
  return (
    <div className="well mt-4 flex items-center gap-3 rounded-[14px] px-3.5 py-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-rose-soft text-rose"><Server size={16} /></span>
      {editing ? (
        <>
          <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save() } if (e.key === 'Escape' && instance) setEditing(false) }}
            aria-label="服务器地址" placeholder="服务器地址，比如 chat.example.com" className="h-8 min-w-0 flex-1 bg-transparent text-[13.5px] font-semibold outline-none" />
          <button type="button" onClick={save} disabled={!draft.trim()} className="flex items-center gap-1 rounded-[10px] bg-rose disabled:opacity-50 px-2.5 py-1.5 text-[12.5px] font-semibold text-white"><Check size={13} />好</button>
        </>
      ) : (
        <>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[13.5px] font-semibold">{host}</div>
            <div className={cx('mt-0.5 flex items-center gap-1.5 font-mono text-[10.5px]', status === null ? 'text-faint' : status.ok ? 'text-mint' : 'text-rose-deep')}>
              <span className={cx('size-1.5 rounded-full', status === null ? 'animate-pulse bg-faint' : status.ok ? 'bg-mint' : 'bg-rose')} />
              {status === null ? '检查中…' : status.ok ? <>在线 · <span className="tabular-nums">{status.ms}</span> ms{status.version && <> · v{status.version}</>}</> : '连不上'}
            </div>
          </div>
          <button type="button" onClick={() => { setDraft(host); setEditing(true) }} className="rounded-[10px] px-2.5 py-1.5 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05]">更换</button>
        </>
      )}
    </div>
  )
}

function PasswordStep({ onMfa, go, email, setEmail, note }: { onMfa: (c: MfaChallenge) => void; go: (s: Step) => void; email: string; setEmail: (v: string) => void; note: string | null }) {
  const { login, error, instance } = useClient()
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(error)
  const [unverified, setUnverified] = useState(false)
  const submit = async () => {
    if (busy || !email || !pw) return
    setBusy(true); setErr(null)
    try {
      const mfa = await login(email.trim(), pw)
      if (mfa) onMfa(mfa)
    } catch (e) {
      setErr(errorText(e))
      setUnverified(errorText(e) === errorText({ type: 'UnverifiedAccount' }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="text-[22px] font-bold">登录</div>
      <InstanceChip />
      <div className="mt-5 space-y-4">
        <Field label="邮箱">
          <input type="email" autoComplete="email" autoFocus={!!instance} value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
        </Field>
        <Field label="密码"><PasswordInput value={pw} set={setPw} auto="current-password" /></Field>
      </div>
      <div className="mt-2 text-right"><button type="button" onClick={() => go('forgot')} className="text-[12.5px] font-semibold text-rose-deep hover:underline pointer-coarse:-my-2.5 pointer-coarse:py-2.5">忘记密码？</button></div>
      <Note text={note} />
      <ErrorLine text={err} />
      {unverified && <button type="button" onClick={() => go('verify')} className="mt-2 text-[12.5px] font-semibold text-rose-deep hover:underline">去验证邮箱</button>}
      <Submit busy={busy} disabled={!instance || !email || !pw}>登录<ArrowRight size={17} /></Submit>
      <div className="mt-4 text-center text-[13px] text-sub">还没有账号？<button type="button" onClick={() => go('register')} className="font-semibold text-rose-deep hover:underline pointer-coarse:-my-2.5 pointer-coarse:py-2.5">用邀请码注册</button></div>
    </form>
  )
}

function RegisterStep({ go, email, setEmail, done, code }: { go: (s: Step) => void; email: string; setEmail: (v: string) => void; done: (needVerify: boolean, pw: string) => void; code?: string }) {
  const { instance } = useClient()
  const f = useFeatures()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [invite, setInvite] = useState(code ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const needInvite = f?.invite_only !== false
  const captcha = !!f?.captcha?.enabled
  const bad = pw && pw.length < 8 ? '密码至少 8 位' : pw2 && pw !== pw2 ? '两次输入的密码不一样' : null
  const submit = async () => {
    if (busy || !instance || !email || !pw || bad || pw !== pw2 || (needInvite && !invite.trim())) return
    setBusy(true); setErr(null)
    try {
      await api(instance).post('/auth/account/create', { email: email.trim(), password: pw, ...(invite.trim() ? { invite: invite.trim() } : {}) })
      done(f?.email !== false, pw)
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }}>
      <Back onClick={() => go('password')} label="已有账号，去登录" />
      <div className="text-[22px] font-bold">注册</div>
      <InstanceChip />
      {captcha ? (
        <div className="mt-5 rounded-[12px] bg-warn-soft px-3.5 py-2.5 text-[13px] font-semibold text-warn">{isWeb ? '这个服务器注册要人机验证，现在还不支持，请联系管理员。' : '这个服务器注册要人机验证，桌面端还不支持，请先用网页版注册，注册好再回来登录。'}</div>
      ) : (
        <div className="mt-5 space-y-4">
          {needInvite && <Field label="邀请码"><input autoFocus value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="找服务器管理员要" className={cx(input, 'font-mono')} /></Field>}
          <Field label="邮箱"><input type="email" autoComplete="email" autoFocus={!needInvite} value={email} onChange={(e) => setEmail(e.target.value)} className={input} /></Field>
          <Field label="密码"><PasswordInput value={pw} set={setPw} auto="new-password" /></Field>
          <Field label="再输一次密码"><PasswordInput value={pw2} set={setPw2} auto="new-password" label="再输一次密码" /></Field>
        </div>
      )}
      <ErrorLine text={err ?? bad} />
      {!captcha && <Submit busy={busy} disabled={!instance || !email || !pw || !pw2 || !!bad || (needInvite && !invite.trim())}>注册<ArrowRight size={17} /></Submit>}
      {f?.email !== false && !captcha && <div className="mt-4 text-center text-[12.5px] text-faint">注册后会收到一封带 6 位验证码的邮件</div>}
    </form>
  )
}

/** 注册验证码：6 位数字 */
const CODE_LEN = 6
/** 两次发验证码至少隔多久（和服务器一致） */
const RESEND_SECS = 60

/** 秒数倒计时，到 0 停 */
function useCountdown(initial: number) {
  const [left, setLeft] = useState(initial)
  useEffect(() => {
    if (left <= 0) return
    const t = setTimeout(() => setLeft((v) => v - 1), 1000)
    return () => clearTimeout(t)
  }, [left])
  return [left, setLeft] as const
}

/**
 * 6 个格子的验证码输入：实际上是一个透明 input 盖在格子上，粘贴、删除、输入法都靠它；格子只负责显示。
 * 中间第 3、4 位之间有一道短横线，和邮件里一样三位一组好对照。
 * 格子平时 52×60；手机上卡片放不下 6 个，就按宽度一起缩小，比例不变。
 */
function CodeBoxes({ value, set, state, disabled, inputRef }: { value: string; set: (v: string) => void; state: 'idle' | 'error' | 'ok'; disabled?: boolean; inputRef: RefObject<HTMLInputElement | null> }) {
  const [focused, setFocused] = useState(false)
  const at = Math.min(value.length, CODE_LEN - 1)
  return (
    <motion.div className="relative w-full max-w-[370px]" animate={state === 'error' ? { x: [0, -7, 6, -4, 3, 0] } : { x: 0 }} transition={{ duration: 0.36 }}>
      <div className="flex items-center gap-2 max-md:gap-1.5" aria-hidden>
        {Array.from({ length: CODE_LEN }, (_, i) => {
          const ch = value[i] ?? ''
          const active = focused && state === 'idle' && i === at && !disabled
          return (
            <div key={i} className="contents">
              {i === 3 && <span className="h-0.5 w-2.5 shrink-0 rounded-full bg-dim" />}
              <div className={cx('relative grid aspect-[52/60] max-w-[52px] min-w-0 flex-1 place-items-center rounded-[14px] font-mono text-[26px] font-bold transition-[background,box-shadow,color] duration-150',
                state === 'error' ? 'bg-rose-soft text-rose-deep shadow-[0_0_0_1.5px_var(--color-rose)]'
                  : state === 'ok' ? 'bg-mint-soft text-mint shadow-[0_0_0_1.5px_var(--color-mint)]'
                    : active ? 'bg-paper text-ink shadow-[0_0_0_2px_var(--color-rose),0_0_0_5px_var(--color-rose-soft)]'
                      : ch ? 'bg-paper text-ink shadow-[0_0_0_1px_var(--color-edge)]' : 'well text-ink')}>
                {ch}
                {active && !ch && <span className="caret-blink absolute h-[26px] w-0.5 rounded-full bg-rose" />}
              </div>
            </div>
          )
        })}
      </div>
      <input ref={inputRef} aria-label="验证码" autoFocus inputMode="numeric" autoComplete="one-time-code" disabled={disabled}
        value={value} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, CODE_LEN))}
        className="absolute inset-0 cursor-text bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent! selection:text-transparent!" />
    </motion.div>
  )
}

function VerifyStep({ go, email, setEmail, justSent, onMfa, onLoginFailed }: { go: (s: Step) => void; email: string; setEmail: (v: string) => void; justSent: boolean; onMfa: (c: MfaChallenge) => void; onLoginFailed: () => void }) {
  const { instance, loginWithTicket } = useClient()
  const [code, setCode] = useState('')
  const [state, setState] = useState<'idle' | 'error' | 'ok'>('idle')
  const [busy, setBusy] = useState<'' | 'verify' | 'resend'>('')
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [editEmail, setEditEmail] = useState(!email)
  const [wait, setWait] = useCountdown(justSent ? RESEND_SECS : 0)
  /** 服务器太旧、没有验证码接口时退回贴链接 */
  const [linkMode, setLinkMode] = useState(false)
  const [link, setLink] = useState('')
  const ref = useRef<HTMLInputElement>(null)

  const verify = async (c = code) => {
    if (busy || !instance || c.length !== CODE_LEN || !email.trim()) return
    setBusy('verify'); setErr(null); setNote(null)
    let res: Response
    try {
      // 新接口 stoat-api 的类型里没有，直接 fetch（stoat-api 遇到不认识的路径不会带请求体）
      res = await fetch(apiUrl(instance) + '/auth/account/verify_code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), code: c }) })
    } catch { setBusy(''); setErr('连不上服务器，检查一下网络'); return }
    const body = await res.json().catch(() => null) as { type?: string; attempts_left?: number; ticket?: { token: string } } | null
    if (res.ok && body?.ticket) {
      setState('ok')
      try {
        const mfa = await loginWithTicket(body.ticket.token)
        if (mfa) onMfa(mfa)
      } catch { onLoginFailed() }
      return
    }
    setBusy('')
    if (res.status === 404 || res.status === 405) { setLinkMode(true); setErr('这个服务器还不支持验证码，把邮件里的验证链接贴进来'); return }
    setState('error')
    // 选中整串：直接重新输入就覆盖，不用一个个删
    requestAnimationFrame(() => ref.current?.select())
    if (body?.type === 'InvalidVerificationCode') {
      const left = body.attempts_left ?? 0
      setErr(left > 0 ? `验证码不对，还可以再试 ${left} 次` : errorText(body))
    } else setErr(errorText(body ?? 'error'))
  }
  const change = (v: string) => {
    setCode(v)
    if (state === 'error') { setState('idle'); setErr(null) }
    if (v.length === CODE_LEN && v !== code) void verify(v)
  }
  const resend = async () => {
    if (busy || wait > 0 || !email.trim() || !instance) return
    setBusy('resend'); setErr(null); setNote(null)
    try {
      await api(instance).post('/auth/account/reverify', { email: email.trim() })
      setNote(`新的验证码发到了 ${email.trim()}`); setWait(RESEND_SECS); setCode(''); setState('idle'); setEditEmail(false)
      ref.current?.focus()
    } catch (e) { setErr(errorText(e)) } finally { setBusy('') }
  }
  const verifyLink = async () => {
    const t = tokenOf(link)
    if (busy || !t || !instance) return
    const wrong = wrongHost(link, instance)
    if (wrong) { setErr(wrong); return }
    setBusy('verify'); setErr(null); setNote(null)
    try { await api(instance).post(`/auth/account/verify/${t}` as '/auth/account/verify/{code}'); go('password') }
    catch (e) { const s = errorText(e); setErr(s === errorText({ type: 'InvalidToken' }) ? '链接不对或者已经过期了，点下面重发一封' : s) } finally { setBusy('') }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (linkMode) verifyLink(); else verify() }}>
      <Back onClick={() => go('password')} label="返回登录" />
      <div className="flex items-center gap-2.5">
        <span className="grid size-9 place-items-center rounded-[11px] bg-rose-soft text-rose"><MailCheck size={18} /></span>
        <div className="text-[22px] font-bold">验证邮箱</div>
      </div>
      {!instance && <InstanceChip />}
      {editEmail ? (
        <div className="mt-4 flex items-center gap-2">
          <input type="email" aria-label="邮箱" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="注册用的邮箱" className={cx(input, 'flex-1')} />
          <button type="button" onClick={resend} disabled={!!busy || wait > 0 || !email.trim() || !instance} className="h-11 shrink-0 rounded-[13px] bg-rose-soft px-4 text-[13px] font-semibold text-rose-deep hover:bg-rose-hover disabled:opacity-50">
            {busy === 'resend' ? '发送中…' : wait > 0 ? `${wait} 秒` : '发验证码'}
          </button>
        </div>
      ) : (
        <div className="mt-2 text-[13.5px] leading-relaxed text-sub">
          {justSent || note ? '验证码发到了' : '验证码会发到'} <b className="text-ink [overflow-wrap:anywhere]">{email}</b>，{CODE_LEN} 位数字，15 分钟内有效。
        </div>
      )}
      {linkMode ? (
        <div className="mt-5"><Field label="邮件里的链接"><input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…/login/verify/…" className={cx(input, 'font-mono text-[12.5px]')} /></Field></div>
      ) : (
        <>
          <div className="mb-2 mt-5 text-[13px] font-semibold text-sub">验证码</div>
          <CodeBoxes value={code} set={change} state={state} disabled={state === 'ok'} inputRef={ref} />
          {state === 'idle' && !err && !note && <div className="mt-2.5 text-[12px] text-faint">可以直接 {kbd('Ctrl+V')} 粘贴，填满 {CODE_LEN} 位自动提交</div>}
        </>
      )}
      <Note text={state === 'ok' ? '邮箱验证好了，正在登录…' : note} />
      <ErrorLine text={err} />
      {linkMode
        ? <Submit busy={busy === 'verify'} disabled={!instance || !tokenOf(link)}>验证<ArrowRight size={17} /></Submit>
        : <Submit busy={busy === 'verify' || state === 'ok'} disabled={!instance || code.length !== CODE_LEN || !email.trim()}>验证并登录<ArrowRight size={17} /></Submit>}
      <div className="mt-4 flex items-center justify-between text-[12.5px]">
        {editEmail ? <span className="text-faint">没收到？看看垃圾邮件</span>
          : <button type="button" onClick={() => { setEditEmail(true); setCode(''); setState('idle'); setErr(null) }} className="font-semibold text-rose-deep hover:underline">换个邮箱</button>}
        {!editEmail && (wait > 0
          ? <span className="font-mono text-faint">{wait} 秒后可重发</span>
          : <button type="button" onClick={resend} disabled={!!busy || !email.trim() || !instance} className="font-semibold text-rose-deep hover:underline disabled:opacity-50">{busy === 'resend' ? '发送中…' : justSent || note ? '重新发送' : '发送验证码'}</button>)}
      </div>
    </form>
  )
}

function ForgotStep({ go, email, setEmail, reset }: { go: (s: Step) => void; email: string; setEmail: (v: string) => void; reset: () => void }) {
  const { instance } = useClient()
  const [sent, setSent] = useState(false)
  const [link, setLink] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [logoutAll, setLogoutAll] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const bad = pw && pw.length < 8 ? '密码至少 8 位' : pw2 && pw !== pw2 ? '两次输入的密码不一样' : null
  const send = async () => {
    if (busy || !email || !instance) return
    setBusy(true); setErr(null)
    try { await api(instance).post('/auth/account/reset_password', { email: email.trim() }); setSent(true) } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  const save = async () => {
    const token = tokenOf(link)
    if (busy || !token || !pw || bad || pw !== pw2 || !instance) return
    const wrong = wrongHost(link, instance)
    if (wrong) { setErr(wrong); return }
    setBusy(true); setErr(null)
    try { await api(instance).patch('/auth/account/reset_password', { token, password: pw, remove_sessions: logoutAll }); reset() }
    catch (e) { const s = errorText(e); setErr(s === errorText({ type: 'InvalidToken' }) ? '链接不对或者已经过期了，重新发一封' : s) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (sent) save(); else send() }}>
      <Back onClick={() => go('password')} />
      <div className="text-[22px] font-bold">找回密码</div>
      {!instance && <InstanceChip />}
      {!sent ? (
        <>
          <div className="mt-2 text-[13.5px] leading-relaxed text-sub">填注册用的邮箱，我们发一封重设密码的邮件过去。</div>
          <div className="mt-5"><Field label="邮箱"><input type="email" autoComplete="email" autoFocus={!!instance} value={email} onChange={(e) => setEmail(e.target.value)} className={input} /></Field></div>
          <ErrorLine text={err} />
          <Submit busy={busy} disabled={!instance || !email}>发送邮件<ArrowRight size={17} /></Submit>
          <button type="button" onClick={() => setSent(true)} className="mx-auto mt-4 block text-[12.5px] font-semibold text-rose-deep hover:underline pointer-coarse:mt-1.5 pointer-coarse:-mb-2.5 pointer-coarse:py-2.5">已经收到邮件了</button>
        </>
      ) : (
        <>
          <div className="mt-2 text-[13.5px] leading-relaxed text-sub">邮件发到了 <b className="text-ink [overflow-wrap:anywhere]">{email}</b>（没看到就翻翻垃圾箱）。可以在浏览器里点链接改密码；也可以把链接贴在这里，直接设新密码。</div>
          <div className="mt-5 space-y-4">
            <Field label="邮件里的链接"><input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…/login/reset/…" className={cx(input, 'font-mono text-[12.5px]')} /></Field>
            <Field label="新密码"><PasswordInput value={pw} set={setPw} auto="new-password" label="新密码" /></Field>
            <Field label="再输一次新密码"><PasswordInput value={pw2} set={setPw2} auto="new-password" label="再输一次新密码" /></Field>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-sub"><input type="checkbox" checked={logoutAll} onChange={(e) => setLogoutAll(e.target.checked)} className="size-4 accent-[var(--color-rose)]" />同时退出所有已登录的设备</label>
          </div>
          <ErrorLine text={err ?? bad} />
          <Submit busy={busy} disabled={!instance || !tokenOf(link) || !pw || !pw2 || !!bad}>设新密码<ArrowRight size={17} /></Submit>
          <button type="button" onClick={() => setSent(false)} className="mx-auto mt-4 block text-[12.5px] font-semibold text-rose-deep hover:underline pointer-coarse:mt-1.5 pointer-coarse:-mb-2.5 pointer-coarse:py-2.5">重新发一封</button>
        </>
      )}
    </form>
  )
}

function MfaStep({ challenge, back }: { challenge: MfaChallenge; back: () => void }) {
  const { answerMfa } = useClient()
  const canRecovery = challenge.methods.includes('Recovery')
  const [mode, setMode] = useState<'Totp' | 'Recovery'>(challenge.methods.includes('Totp') ? 'Totp' : 'Recovery')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { setCode(''); ref.current?.focus() }, [mode])
  const submit = async () => {
    if (busy || !code) return
    setBusy(true); setErr(null)
    try {
      await answerMfa(challenge, mode === 'Totp' ? { totp_code: code.replace(/\s/g, '') } : { recovery_code: code.trim() })
    } catch (e) {
      setErr(errorText(e)); setCode(''); ref.current?.focus()
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }}>
      <button type="button" onClick={back} className="-ml-2 mb-2 flex items-center gap-1 rounded-[10px] px-2 py-1 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05] pointer-coarse:-mt-1.5 pointer-coarse:mb-0.5 pointer-coarse:py-2.5"><ArrowLeft size={14} />换个账号</button>
      <div className="flex items-center gap-2.5">
        <span className="grid size-9 place-items-center rounded-[11px] bg-rose-soft text-rose"><ShieldCheck size={18} /></span>
        <div className="text-[22px] font-bold">两步验证</div>
      </div>
      <div className="mt-2 text-[13.5px] leading-relaxed text-sub">
        {mode === 'Totp' ? '打开验证器 App，输入里面显示的 6 位数字。' : '输入你保存的一个恢复码，每个只能用一次。'}
      </div>
      <div className="mt-5">
        {mode === 'Totp' ? (
          <input ref={ref} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code}
            onChange={(e) => { const v = e.target.value.replace(/[^\d]/g, '').slice(0, 6); setCode(v); if (v.length === 6) setTimeout(() => (e.target.form as HTMLFormElement | null)?.requestSubmit(), 0) }}
            aria-label="6 位验证码" placeholder="000000" data-big-font
            className={cx(input, 'h-14 pl-[calc(0.875rem+0.5em)] text-center font-mono text-[26px] tracking-[0.5em] placeholder:text-dim')} />
        ) : (
          <input ref={ref} value={code} onChange={(e) => setCode(e.target.value)} aria-label="恢复码" placeholder="xxxx-xxxx" className={cx(input, 'font-mono')} />
        )}
      </div>
      <ErrorLine text={err} />
      <Submit busy={busy} disabled={!code}>验证<ArrowRight size={17} /></Submit>
      {canRecovery && challenge.methods.includes('Totp') && (
        <button type="button" onClick={() => setMode(mode === 'Totp' ? 'Recovery' : 'Totp')} className="mx-auto mt-4 flex items-center gap-1.5 text-[12.5px] font-semibold text-rose-deep hover:underline">
          <KeyRound size={13} />{mode === 'Totp' ? '用恢复码' : '用验证器'}
        </button>
      )}
    </form>
  )
}

/** 同一个令牌只发一次请求（开发模式 StrictMode 会把 effect 跑两遍，验证链接是一次性的） */
const linkCalls = new Map<string, Promise<unknown>>()

/** 邮件里的链接：验证邮箱（打开就验证）、重设密码（填新密码）、确认删除账号（再点一次确认） */
function LinkStep({ link, done }: { link: EmailLink; done: () => void }) {
  const { instance, phase, loginWithTicket, logout } = useClient()
  const [state, setState] = useState<'idle' | 'busy' | 'ok'>(link.kind === 'verify' ? 'busy' : 'idle')
  const [err, setErr] = useState<string | null>(null)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [logoutAll, setLogoutAll] = useState(true)
  const loggedIn = phase === 'ready' || phase === 'connecting'
  // 验证请求回来时要看「那时」有没有登录（effect 只在打开时跑一次，闭包里的 phase 是旧的）
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const expired = (e: unknown) => { const s = errorText(e); return s === errorText({ type: 'InvalidToken' }) ? '链接不对或者已经过期了' : s }

  useEffect(() => {
    if (link.kind !== 'verify' || !instance) return
    let alive = true
    const key = 'verify:' + link.token
    let p = linkCalls.get(key)
    if (!p) { p = api(instance).post(`/auth/account/verify/${encodeURIComponent(link.token)}` as '/auth/account/verify/{code}'); linkCalls.set(key, p) }
    p.then(async (res) => {
      if (!alive) return
      setState('ok')
      // 服务器顺手发了一张登录票据：没登录的话直接用它登录（要两步验证就算了，让用户自己登）
      const ticket = (res as { ticket?: { token?: string } } | null)?.ticket?.token
      if (ticket && phaseRef.current === 'login') {
        try { const mfa = await loginWithTicket(ticket); if (!mfa && alive) done() } catch { /* 登不上就停在「验证好了」 */ }
      }
    }).catch((e) => { if (alive) { setState('idle'); setErr(expired(e)) } })
    return () => { alive = false }
  }, [link, instance]) // eslint-disable-line react-hooks/exhaustive-deps

  const bad = pw && pw.length < 8 ? '密码至少 8 位' : pw2 && pw !== pw2 ? '两次输入的密码不一样' : null
  const submit = async () => {
    // 验证失败时那个按钮是「去登录」
    if (link.kind === 'verify') { done(); return }
    if (state !== 'idle' || !instance) return
    if (link.kind === 'reset' && (!pw || bad || pw !== pw2)) return
    setState('busy'); setErr(null)
    try {
      if (link.kind === 'reset') await api(instance).patch('/auth/account/reset_password', { token: link.token, password: pw, remove_sessions: logoutAll })
      else if (link.kind === 'delete') await api(instance).put('/auth/account/delete', { token: link.token })
      setState('ok')
    } catch (e) { setState('idle'); setErr(expired(e)) }
  }
  const finish = async () => {
    // 账号删掉了，或者改密码时退出了所有设备：这台也一起退出
    if (loggedIn && (link.kind === 'delete' || (link.kind === 'reset' && logoutAll))) await logout()
    done()
  }
  const title = link.kind === 'verify' ? '验证邮箱' : link.kind === 'reset' ? '重设密码' : '删除账号'
  const okText = link.kind === 'verify' ? (loggedIn ? '邮箱验证好了。' : '邮箱验证好了，现在可以登录了。')
    : link.kind === 'reset' ? '新密码设好了，用新密码登录。'
    : '账号已经停用，所有设备都退出了，一周后彻底删除。'
  const go = link.kind === 'verify' && loggedIn ? '进入 Stoat' : link.kind === 'delete' ? '回到登录页' : loggedIn && !(link.kind === 'reset' && logoutAll) ? '进入 Stoat' : '去登录'
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (state === 'ok') void finish(); else void submit() }}>
      <div className="flex items-center gap-2.5">
        <span className={cx('grid size-9 place-items-center rounded-[11px]', link.kind === 'delete' ? 'bg-rose-soft text-rose-deep' : 'bg-rose-soft text-rose')}>
          {link.kind === 'verify' ? <MailCheck size={18} /> : link.kind === 'reset' ? <KeyRound size={18} /> : <UserX size={18} />}
        </span>
        <div className="text-[22px] font-bold">{title}</div>
      </div>
      {state === 'ok' ? (
        <>
          <Note text={okText} />
          <Submit busy={false}>{go}<ArrowRight size={17} /></Submit>
        </>
      ) : link.kind === 'verify' ? (
        <>
          {state === 'busy' && <div className="mt-4 flex items-center gap-2 text-[13.5px] text-sub"><span className="size-1.5 animate-pulse rounded-full bg-rose" />正在验证…</div>}
          <ErrorLine text={err} />
          {err && <div className="mt-3 text-[13px] leading-relaxed text-sub">验证链接只能用一次，15 分钟内有效。可以去登录页，登录时会提示重新发验证码。</div>}
          {err && <Submit busy={false}>去登录<ArrowRight size={17} /></Submit>}
        </>
      ) : link.kind === 'reset' ? (
        <>
          <div className="mt-2 text-[13.5px] leading-relaxed text-sub">给这个账号设一个新密码。</div>
          <div className="mt-5 space-y-4">
            <Field label="新密码"><PasswordInput value={pw} set={setPw} auto="new-password" label="新密码" autoFocus /></Field>
            <Field label="再输一次新密码"><PasswordInput value={pw2} set={setPw2} auto="new-password" label="再输一次新密码" /></Field>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-sub"><input type="checkbox" checked={logoutAll} onChange={(e) => setLogoutAll(e.target.checked)} className="size-4 accent-[var(--color-rose)]" />同时退出所有已登录的设备</label>
          </div>
          <ErrorLine text={err ?? bad} />
          <Submit busy={state === 'busy'} disabled={!instance || !pw || !pw2 || !!bad}>设新密码<ArrowRight size={17} /></Submit>
        </>
      ) : (
        <>
          <div className="mt-2 text-[13.5px] leading-relaxed text-sub">点下面的按钮，这个账号马上停用、所有设备退出，一周后<b className="text-rose-deep">彻底删除</b>，不能恢复。如果不是你自己申请的，直接关掉这个页面就行。</div>
          <ErrorLine text={err} />
          <motion.button type="submit" disabled={state === 'busy' || !instance} whileTap={{ scale: 0.98 }} transition={spring}
            className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-rose-deep text-[15px] font-semibold text-white hover:brightness-105 disabled:opacity-60">
            {state === 'busy' ? <Dots /> : '确认删除账号'}
          </motion.button>
        </>
      )}
      {state !== 'ok' && !(link.kind === 'verify' && err) && (
        <button type="button" onClick={done} className="mx-auto mt-4 block text-[12.5px] font-semibold text-rose-deep hover:underline pointer-coarse:mt-1.5 pointer-coarse:-mb-2.5 pointer-coarse:py-2.5">{link.kind === 'delete' ? '不删了' : loggedIn ? '回到 Stoat' : '回到登录'}</button>
      )}
    </form>
  )
}

function OnboardStep() {
  const { completeOnboarding } = useClient()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const submit = async () => {
    if (busy || !name) return
    setBusy(true); setErr(null)
    try { await completeOnboarding(name.trim()) } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="text-[22px] font-bold">起个用户名</div>
      <div className="mt-2 text-[13.5px] leading-relaxed text-sub">别人用它找到你、@你。之后可以随时改显示名字。</div>
      <div className="mt-5"><Field label="用户名"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={input} /></Field></div>
      <ErrorLine text={err} />
      <Submit busy={busy} disabled={!name}>完成<ArrowRight size={17} /></Submit>
    </form>
  )
}

export function Login({ link, onLinkDone }: { link?: EmailLink; onLinkDone?: () => void } = {}) {
  const { phase, login } = useClient()
  const [mfa, setMfa] = useState<MfaChallenge | null>(null)
  // 网页端打开的是「/login/create/邀请码」：直接到注册，邀请码填好
  const [route] = useState(currentRoute)
  const [side, setSide] = useState<Step>(route.kind === 'register' ? 'register' : 'password')
  const [email, setEmail] = useState('')
  const [note, setNote] = useState<string | null>(null)
  /** 刚注册完，验证码已经发出去了（进验证页就开始 60 秒倒计时） */
  const [justSent, setJustSent] = useState(false)
  const go = (s: Step) => { setNote(null); if (s !== 'verify') setJustSent(false); setSide(s) }
  const step = link ? 'link' : phase === 'onboard' ? 'onboard' : mfa ? 'mfa' : side
  return (
    <div className="flex h-full flex-col bg-body" onContextMenu={(e) => e.preventDefault()}>
      <TitleBar />
      <div className="grid min-h-0 flex-1 grid-cols-1 place-items-center overflow-y-auto p-6 md:short:py-4 max-md:px-3 max-md:pt-2 max-md:pb-[calc(env(safe-area-inset-bottom)+12px)]">
        <motion.div initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring}
          className="raised flex w-[min(940px,100%)] gap-2 rounded-[32px] p-2">
          <div className="relative hidden w-[min(440px,calc(100%-480px))] shrink-0 flex-col justify-between overflow-hidden rounded-[26px] bg-field p-8 ring-1 ring-edge short:py-6 md:flex">
            <div className="font-mono text-[11px] tracking-wider text-faint">SELF-HOSTED · 自建服务器</div>
            <div className="@container py-10 short:py-6"><div className="@max-[358px]:[zoom:0.8]"><DotLogo /></div></div>
            <div>
              <div className="text-[20px] font-bold">{step === 'register' || step === 'verify' ? '欢迎加入' : '欢迎回来'}</div>
              <div className="mt-1 text-[13.5px] leading-relaxed text-sub">和朋友们的小窝，开黑、聊天、分享截图。</div>
            </div>
          </div>
          {/* 矮窗口的高度下限（496 加卡片上下内边距共 512，卡片边框落在整像素上）写在这一栏，不能写在卡片上：卡片自己有 min-height 时，外层网格的行高不再按内容撑开，内容更高的几步（注册、设新密码）居中后顶上会超出滚动区，滚不到 */}
          <div className="flex min-h-[520px] min-w-0 flex-1 flex-col px-8 py-7 md:short:min-h-[496px] short:py-5 max-md:min-h-0 max-md:px-4 max-md:py-5">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}>
                {step === 'password' && <PasswordStep onMfa={setMfa} go={go} email={email} setEmail={setEmail} note={note} />}
                {step === 'link' && link && <LinkStep link={link} done={onLinkDone ?? (() => {})} />}
                {step === 'register' && <RegisterStep go={go} email={email} setEmail={setEmail} code={route.kind === 'register' ? route.code : undefined} done={(verify, pw) => {
                  if (verify) { setJustSent(true); go('verify') }
                  else void login(email.trim(), pw).then((m) => m && setMfa(m)).catch(() => { go('password'); setNote('注册好了，登录一下') })
                }} />}
                {step === 'verify' && <VerifyStep go={go} email={email} setEmail={setEmail} justSent={justSent} onMfa={setMfa}
                  onLoginFailed={() => { go('password'); setNote('邮箱验证好了，现在可以登录了') }} />}
                {step === 'forgot' && <ForgotStep go={go} email={email} setEmail={setEmail} reset={() => { go('password'); setNote('新密码设好了，用新密码登录') }} />}
                {step === 'mfa' && mfa && <MfaStep challenge={mfa} back={() => setMfa(null)} />}
                {step === 'onboard' && <OnboardStep />}
              </motion.div>
            </AnimatePresence>
            <div className="flex-1" />
            <div className="mt-6 text-center font-mono text-[10.5px] text-faint">Stoat {isWeb ? '网页版' : '桌面版'} · v{__APP_VERSION__}</div>
          </div>
        </motion.div>
      </div>
    </div>
  )
}
