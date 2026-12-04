import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, Eye, EyeOff, Minus, Server, Square, X } from 'lucide-react'
import { cx, spring } from './ui'

/*
  登录页：左边一块点阵屏显示 STOAT（每个亮点各自随机闪烁），右边是表单。
  服务器地址做成可更换的小条，方便以后连别的实例。
*/

const GLYPHS: Record<string, string[]> = {
  S: ['.###.', '#...#', '#....', '.###.', '....#', '#...#', '.###.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
}

function DotLogo({ text = 'STOAT' }: { text?: string }) {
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
    <div className="grid w-fit gap-[4px]" style={{ gridTemplateColumns: `repeat(${cols}, 7px)` }} aria-label={text}>
      {cells.map((c, i) => (
        <span key={i} className={cx('block size-[7px] rounded-full', c.on ? 'twinkle bg-rose' : 'bg-[rgb(60_50_40/.07)]')}
          style={c.on ? ({ '--d': c.d + 's', '--o': c.o + 's' } as React.CSSProperties) : undefined} />
      ))}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-semibold text-sub">{label}</span>
      {children}
    </label>
  )
}

export function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('daofeng@mail.nyaasuki.com')
  const [pw, setPw] = useState('stoat-prototype')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ping, setPing] = useState(32)
  useEffect(() => { const t = setInterval(() => setPing(28 + Math.round(Math.random() * 9)), 1500); return () => clearInterval(t) }, [])
  const submit = () => { if (busy) return; setBusy(true); setTimeout(onDone, 1000) }

  return (
    <div className="h-full p-2.5" onContextMenu={(e) => e.preventDefault()}>
      <div className="flex h-full flex-col overflow-hidden rounded-[30px] bg-body shadow-[0_20px_60px_-20px_rgb(60_50_40/.45),inset_0_1px_0_rgb(255_255_255/.7)] ring-1 ring-black/5">
        <div className="flex h-12 shrink-0 items-center pr-1 pl-5 select-none">
          <span className="font-mono text-[13px] font-extrabold tracking-[0.22em] text-rose">STOAT</span>
          <div className="flex-1" />
          {[Minus, Square, X].map((I, i) => (
            <span key={i} className={cx('grid h-9 w-11 place-items-center rounded-[10px] text-faint', i === 2 ? 'hover:bg-rose hover:text-white' : 'hover:bg-black/[0.05]')}><I size={i === 1 ? 12 : 15} /></span>
          ))}
        </div>
        <div className="grid min-h-0 flex-1 place-items-center p-6">
          <motion.div initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring}
            className="raised flex w-[min(940px,100%)] gap-2 rounded-[32px] p-2">
            <div className="relative flex w-[440px] bg-[#f3f1ee] ring-1 ring-[#e6e3de] shrink-0 flex-col justify-between overflow-hidden rounded-[26px] p-8">
              <div className="font-mono text-[11px] tracking-wider text-faint">SELF-HOSTED · 自建服务器</div>
              <div className="py-10"><DotLogo /></div>
              <div>
                <div className="text-[20px] font-bold">欢迎回来</div>
                <div className="mt-1 text-[13.5px] leading-relaxed text-sub">和朋友们的小窝，开黑、聊天、分享截图。</div>
              </div>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); submit() }} className="flex flex-1 flex-col px-8 py-7">
              <div className="text-[22px] font-bold">登录</div>
              <div className="well mt-4 flex items-center gap-3 rounded-[14px] px-3.5 py-2.5">
                <span className="grid size-8 place-items-center rounded-[10px] bg-rose-soft text-rose"><Server size={15} /></span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-[13.5px] font-semibold">chat2.nyaasuki.com</div>
                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10.5px] text-mint"><span className="size-1.5 rounded-full bg-mint" />在线 · <span className="tabular-nums">{ping}</span> ms</div>
                </div>
                <button type="button" className="rounded-[10px] px-2.5 py-1.5 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05]">更换</button>
              </div>
              <div className="mt-5 space-y-4">
                <Field label="邮箱">
                  <input value={email} onChange={(e) => setEmail(e.target.value)} className="well h-11 w-full rounded-[13px] px-3.5 text-[14px] outline-none focus:shadow-[0_0_0_2px_#f0b7c6]" />
                </Field>
                <Field label="密码">
                  <div className="well flex h-11 items-center rounded-[13px] pr-1.5 focus-within:shadow-[0_0_0_2px_#f0b7c6]">
                    <input type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent px-3.5 text-[14px] outline-none" />
                    <button type="button" aria-label={show ? '隐藏密码' : '显示密码'} onClick={() => setShow(!show)} className="grid size-8 place-items-center rounded-[10px] text-faint hover:bg-black/[0.05] hover:text-ink">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                  </div>
                </Field>
              </div>
              <div className="mt-2 text-right"><button type="button" className="text-[12.5px] font-semibold text-rose-deep hover:underline">忘记密码？</button></div>
              <motion.button type="submit" whileTap={{ scale: 0.98 }} transition={spring}
                className="mt-5 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-rose text-[15px] font-semibold text-white hover:brightness-105">
                <AnimatePresence mode="wait" initial={false}>
                  {busy ? (
                    <motion.span key="b" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5">
                      {[0, 1, 2].map((i) => <motion.span key={i} className="size-1.5 rounded-full bg-white" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}
                    </motion.span>
                  ) : (
                    <motion.span key="t" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-2">登录<ArrowRight size={17} /></motion.span>
                  )}
                </AnimatePresence>
              </motion.button>
              <div className="mt-4 text-center text-[13px] text-sub">还没有账号？<button type="button" className="font-semibold text-rose-deep hover:underline">用邀请码注册</button></div>
              <div className="flex-1" />
              <div className="mt-6 text-center font-mono text-[10.5px] text-faint">v2.0.0 原型 · 原型里点登录直接进入</div>
            </form>
          </motion.div>
        </div>
      </div>
    </div>
  )
}
