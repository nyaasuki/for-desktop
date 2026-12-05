import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, KeyRound, Server, ShieldCheck } from 'lucide-react'
import { API } from 'stoat-api'
import { cx, spring } from '../ui'
import { TitleBar } from '../components/TitleBar'
import { errorText, useClient, type MfaChallenge } from '../lib/client'
import { apiUrl, normalizeInstance } from '../lib/session'

/*
  登录页：左边点阵屏 STOAT（每个亮点各自随机闪烁），右边表单。
  步骤：邮箱密码 →（需要的话）两步验证 →（新账号）起用户名。
*/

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
        <span key={i} className={cx('block rounded-full', c.on ? 'twinkle bg-rose' : 'bg-[rgb(60_50_40/.07)]')}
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

const input = 'well h-11 w-full rounded-[13px] px-3.5 text-[14px] outline-none focus:shadow-[0_0_0_2px_#f0b7c6]'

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
  const { instance, changeInstance } = useClient()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(instance)
  const [status, setStatus] = useState<{ ok: boolean; ms?: number; version?: string } | null>(null)
  useEffect(() => {
    let alive = true
    setStatus(null)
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
      <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-rose-soft text-rose"><Server size={15} /></span>
      {editing ? (
        <>
          <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save() } if (e.key === 'Escape') setEditing(false) }}
            aria-label="服务器地址" placeholder="chat.example.com" className="h-8 min-w-0 flex-1 bg-transparent text-[13.5px] font-semibold outline-none" />
          <button type="button" onClick={save} className="flex items-center gap-1 rounded-[10px] bg-rose px-2.5 py-1.5 text-[12.5px] font-semibold text-white"><Check size={13} />好</button>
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

function PasswordStep({ onMfa }: { onMfa: (c: MfaChallenge) => void }) {
  const { login, error } = useClient()
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(error)
  const submit = async () => {
    if (busy || !email || !pw) return
    setBusy(true); setErr(null)
    try {
      const mfa = await login(email.trim(), pw)
      if (mfa) onMfa(mfa)
    } catch (e) {
      setErr(errorText(e))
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
          <input type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
        </Field>
        <Field label="密码">
          <div className="well flex h-11 items-center rounded-[13px] pr-1.5 focus-within:shadow-[0_0_0_2px_#f0b7c6]">
            <input type={show ? 'text' : 'password'} autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent px-3.5 text-[14px] outline-none" />
            <button type="button" aria-label={show ? '隐藏密码' : '显示密码'} onClick={() => setShow(!show)} className="grid size-8 place-items-center rounded-[10px] text-faint hover:bg-black/[0.05] hover:text-ink">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </Field>
      </div>
      <ErrorLine text={err} />
      <Submit busy={busy} disabled={!email || !pw}>登录<ArrowRight size={17} /></Submit>
      <div className="mt-4 text-center text-[12.5px] text-faint">注册和找回密码暂时请用网页版</div>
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
      <button type="button" onClick={back} className="-ml-2 mb-2 flex items-center gap-1 rounded-[10px] px-2 py-1 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05]"><ArrowLeft size={14} />换个账号</button>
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
            aria-label="6 位验证码" placeholder="000000"
            className={cx(input, 'h-14 text-center font-mono text-[26px] tracking-[0.5em] placeholder:text-[#d6d2cc]')} />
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

export function Login() {
  const { phase } = useClient()
  const [mfa, setMfa] = useState<MfaChallenge | null>(null)
  const step = phase === 'onboard' ? 'onboard' : mfa ? 'mfa' : 'password'
  return (
    <div className="flex h-full flex-col bg-body" onContextMenu={(e) => e.preventDefault()}>
      <TitleBar />
      <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-6">
        <motion.div initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring}
          className="raised flex w-[min(940px,100%)] gap-2 rounded-[32px] p-2">
          <div className="relative hidden w-[440px] shrink-0 flex-col justify-between overflow-hidden rounded-[26px] bg-[#f3f1ee] dark:bg-lcd p-8 ring-1 ring-edge md:flex">
            <div className="font-mono text-[11px] tracking-wider text-faint">SELF-HOSTED · 自建服务器</div>
            <div className="py-10"><DotLogo /></div>
            <div>
              <div className="text-[20px] font-bold">欢迎回来</div>
              <div className="mt-1 text-[13.5px] leading-relaxed text-sub">和朋友们的小窝，开黑、聊天、分享截图。</div>
            </div>
          </div>
          <div className="flex min-h-[520px] flex-1 flex-col px-8 py-7">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}>
                {step === 'password' && <PasswordStep onMfa={setMfa} />}
                {step === 'mfa' && mfa && <MfaStep challenge={mfa} back={() => setMfa(null)} />}
                {step === 'onboard' && <OnboardStep />}
              </motion.div>
            </AnimatePresence>
            <div className="flex-1" />
            <div className="mt-6 text-center font-mono text-[10.5px] text-faint">Stoat 桌面版 · v{__APP_VERSION__}</div>
          </div>
        </motion.div>
      </div>
    </div>
  )
}
