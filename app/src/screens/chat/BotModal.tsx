import { useEffect, useMemo, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Popover } from '@base-ui/react/popover'
import { Check, ChevronDown } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { usePhone } from '../../lib/layout'
import { useBackClose } from '../../lib/backstack'
import { keepOpenForSheet } from '../../components/Sheet'
import { addPending, attachInteraction } from '../../lib/ephemeral'
import {
  closeModal, fieldProblem, initialAnswers, isRequired, modalError, selectRange, submitModal, textRange, useBotModal,
  type BotModal, type ModalAnswer, type ModalSelectField, type ModalTextField,
} from '../../lib/botModals'
import { Avatar, cx } from '../../ui'
import { backdrop, popup } from '../server/dialogs'
import { Emoji, emojiOk } from './BotComponents'

/*
  机器人弹出的表单（本站）：报名、反馈这类。只在发起命令 / 点按钮的那台设备弹。
  - 一行文字、多行文字（带字数）、下拉（单选或多选）；必填的标题后面一个粉点
  - 提交前本机先按机器人给的规则拦一遍（和服务端同一套），提交键在没填完时灰着
  - 提交成功：关掉，聊天里放一条「你提交了 表单名 · 正在等 机器人 回应…」，之后和命令一样
  - 提交失败（机器人离线、网络断了）：表单不关，内容还在，下面显示原因
  - 关掉（取消、Esc、点外面）不通知机器人；填了东西再关会先问一下
  窗口只在 Shell 里挂一个（BotModalHost）。
*/

const cancelBtn = 'h-9 shrink-0 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]'
const primaryBtn = 'h-9 shrink-0 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50'
const ring = 'focus:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]'

export function BotModalHost() {
  const { client } = useClient()
  const m = useBotModal(client)
  // 换一个表单就整个重来（key），免得上一个的内容留着
  return m ? <BotModalView key={m.id} m={m} /> : null
}

function BotModalView({ m }: { m: BotModal }) {
  const c = m.owner
  const phone = usePhone()
  const bot = useSnapshot(() => {
    const u = c.users.get(m.bot)
    return { name: u?.displayName ?? '机器人', avatar: u?.avatar ? u.avatarURL : undefined }
  }, [m.bot])
  const [open, setOpen] = useState(true)
  const [answers, setAnswers] = useState<Record<string, ModalAnswer>>(() => initialAnswers(m))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [askClose, setAskClose] = useState(false)
  /** 点过提交以后，没填的必填项也标出来 */
  const [tried, setTried] = useState(false)
  const initial = useMemo(() => JSON.stringify(initialAnswers(m)), [m])
  const dirty = JSON.stringify(answers) !== initial

  const problems = m.fields.map((f) => fieldProblem(f, answers[f.id]))
  const ok = problems.every((p) => !p)

  // 关窗动画放完再从队列里拿掉，下一个表单才弹
  const finish = () => setOpen(false)
  useEffect(() => { if (!open) { const t = setTimeout(() => closeModal(m.id), 160); return () => clearTimeout(t) } }, [open, m.id])
  const tryClose = () => { if (busy) return; if (dirty && !askClose) setAskClose(true); else finish() }
  // 返回键：和点「取消」一样；没关掉（先问一句，或者正在提交）就重新占一条历史，再按返回才关
  const [backGen, setBackGen] = useState(0)
  useBackClose(open, () => {
    const closes = !busy && !(dirty && !askClose)
    tryClose()
    if (!closes) setBackGen((g) => g + 1)
  }, false, backGen)

  const set = (id: string, a: Partial<ModalAnswer>) => { setAnswers((x) => ({ ...x, [id]: { ...x[id], ...a, id } })); setErr(''); setAskClose(false) }

  const submit = async () => {
    setTried(true)
    if (!ok || busy) return
    setBusy(true); setErr('')
    try {
      const fields = m.fields.map((f) => answers[f.id] ?? { id: f.id })
      const id = await submitModal(m, fields)
      const pid = addPending(c, m.channel, m.bot, m.title, 'modal')
      attachInteraction(pid, id)
      finish()
    } catch (e) {
      setErr(modalError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={keepOpenForSheet((v) => { if (!v) tryClose() })}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup data-bot-modal className={cx(popup, 'flex max-h-[90%] flex-col')} style={{ width: phone ? 'calc(100% - 24px)' : 460 }}>
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <Avatar id={m.bot} name={bot.name} src={bot.avatar} size={22} />
            <span className="min-w-0 truncate text-[12.5px] font-semibold text-sub">{bot.name}</span>
            <span className="shrink-0 rounded-md bg-blue-soft px-1.5 font-mono text-[10px] leading-[16px] font-bold text-blue">BOT</span>
          </div>
          <Dialog.Title className="mt-2 shrink-0 text-[17px] font-bold [overflow-wrap:anywhere]">{m.title}</Dialog.Title>
          <Dialog.Description className="mt-0.5 shrink-0 text-[12.5px] text-faint">提交后只发给 {bot.name}，频道里的其他人看不到</Dialog.Description>
          <form className="mt-4 flex min-h-0 flex-col" onSubmit={(e) => { e.preventDefault(); void submit() }}>
            <div className="-m-1 min-h-0 overflow-y-auto p-1">
              {m.fields.map((f, i) => (
                <FieldBox key={f.id} label={f.label} required={isRequired(f)} description={f.description}
                  problem={problems[i] && (tried || !problems[i]!.blank) ? problems[i]!.text : undefined}
                  counter={f.type === 'text' ? counter(f, answers[f.id]?.value ?? '') : undefined}>
                  {f.type === 'text'
                    ? <TextInput f={f} value={answers[f.id]?.value ?? ''} onChange={(v) => set(f.id, { value: v })} autoFocus={i === 0} bad={!!problems[i] && (tried || !problems[i]!.blank)} />
                    : <SelectInput f={f} values={answers[f.id]?.values ?? []} onChange={(v) => set(f.id, { values: v })} bad={!!problems[i] && (tried || !problems[i]!.blank)} />}
                </FieldBox>
              ))}
            </div>
            {err && <div role="alert" className="mt-3 shrink-0 text-[12.5px] font-semibold text-rose-deep [overflow-wrap:anywhere]">{err}</div>}
            {askClose && <div role="alert" className="mt-3 shrink-0 text-[12.5px] text-sub">填的内容会丢掉，点「确定不填了」就关掉。</div>}
            <div className="mt-5 flex shrink-0 justify-end gap-2">
              <button type="button" className={cancelBtn} onClick={tryClose} disabled={busy}>{askClose ? '确定不填了' : '取消'}</button>
              <button type="submit" disabled={busy || (tried && !ok)} className={primaryBtn}>{busy ? '提交中…' : '提交'}</button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function counter(f: ModalTextField, v: string) {
  const [, max] = textRange(f)
  const n = [...v].length
  // 短的一行到一半才显示字数，多行和快满了一直显示
  if (f.style !== 'paragraph' && n < max / 2) return undefined
  return { text: `${n}/${max}`, over: n > max }
}

function FieldBox({ label, required, description, problem, counter, children }: {
  label: string; required: boolean; description?: string; problem?: string; counter?: { text: string; over: boolean }; children: React.ReactNode
}) {
  return (
    <div className="mb-3.5 last:mb-0">
      <div className="mb-1.5 flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 flex-1 text-[13px] font-semibold text-sub [overflow-wrap:anywhere]">
          {label}{required && <span aria-label="必填" className="ml-1 text-rose">*</span>}
        </span>
        {counter && <span className={cx('shrink-0 font-mono text-[11px] tabular-nums', counter.over ? 'font-bold text-rose-deep' : 'text-faint')}>{counter.text}</span>}
      </div>
      {description && <div className="-mt-1 mb-1.5 text-[12px] leading-snug text-faint [overflow-wrap:anywhere]">{description}</div>}
      {children}
      {problem && <div className="mt-1 text-[12px] font-semibold text-rose-deep">{problem}</div>}
    </div>
  )
}

function TextInput({ f, value, onChange, autoFocus, bad }: { f: ModalTextField; value: string; onChange: (v: string) => void; autoFocus?: boolean; bad?: boolean }) {
  const phone = usePhone()
  const cls = cx('well w-full rounded-[12px] px-3 outline-none transition-shadow', phone ? 'text-[16px]' : 'text-[13.5px]', ring, bad && 'shadow-[0_0_0_1.5px_var(--color-rose-line)]')
  if (f.style === 'paragraph') {
    return <textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} rows={4} autoFocus={autoFocus && !phone}
      aria-label={f.label} aria-invalid={bad || undefined} className={cx(cls, 'block min-h-[88px] resize-y py-2 leading-relaxed [overflow-wrap:anywhere]')} style={{ maxHeight: 260 }} />
  }
  return <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} autoFocus={autoFocus && !phone}
    aria-label={f.label} aria-invalid={bad || undefined} className={cx(cls, phone ? 'h-11' : 'h-10')} />
}

function SelectInput({ f, values, onChange, bad }: { f: ModalSelectField; values: string[]; onChange: (v: string[]) => void; bad?: boolean }) {
  const [min, max] = selectRange(f)
  const multi = max > 1
  const [open, setOpen] = useState(false)
  const phone = usePhone()
  const labels = values.map((v) => f.options.find((o) => o.value === v)?.label).filter(Boolean)
  const toggle = (v: string) => {
    if (!multi) { onChange(values[0] === v && min === 0 ? [] : [v]); setOpen(false); return }
    onChange(values.includes(v) ? values.filter((x) => x !== v) : values.length >= max ? values : [...values, v])
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={
        <button type="button" aria-label={f.label} aria-invalid={bad || undefined}
          className={cx('well flex w-full min-w-0 items-center gap-2 rounded-[12px] px-3 text-left outline-none transition-shadow', phone ? 'h-11 text-[16px]' : 'h-10 text-[13.5px]',
            'focus-visible:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)] data-popup-open:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]',
            bad && 'shadow-[0_0_0_1.5px_var(--color-rose-line)]')}>
          <span className={cx('min-w-0 flex-1 truncate', !labels.length && 'text-faint')}>{labels.length ? labels.join('、') : f.placeholder ?? (multi ? '选几项' : '选一项')}</span>
          {multi && values.length > 0 && <span className="shrink-0 rounded-full bg-rose-soft px-1.5 font-mono text-[11px] leading-[18px] font-bold text-rose-deep">{values.length}</span>}
          <span className="grid size-4 shrink-0 place-items-center text-faint"><ChevronDown size={16} className={cx('transition-transform duration-150', open && 'rotate-180 text-rose')} /></span>
        </button>} />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={10} className="z-[90] outline-none">
          <Popover.Popup className="raised flex max-h-[min(320px,calc(var(--available-height)/var(--ui-zoom,1)))] w-[calc(var(--anchor-width)/var(--ui-zoom,1))] origin-[var(--transform-origin)] flex-col overflow-hidden rounded-[16px] p-1.5 outline-none transition-[scale,opacity,translate] duration-150 data-starting-style:-translate-y-1 data-starting-style:scale-[.97] data-starting-style:opacity-0 data-ending-style:scale-[.98] data-ending-style:opacity-0">
            <div role="listbox" aria-label={f.label} aria-multiselectable={multi || undefined} className="min-h-0 flex-1 overflow-y-auto">
              {f.options.map((o) => {
                const on = values.includes(o.value)
                const full = multi && !on && values.length >= max
                return (
                  <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={full || undefined} onClick={() => { if (!full) toggle(o.value) }} title={o.label}
                    className={cx('flex w-full min-w-0 items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-left outline-none select-none', full ? 'cursor-default opacity-45' : 'hover:bg-black/[0.05] focus-visible:bg-black/[0.05]', on ? 'text-ink' : 'text-sub')}>
                    {emojiOk(o.emoji) && <span className="grid size-5 shrink-0 place-items-center"><Emoji e={o.emoji!} size={18} /></span>}
                    <span className="min-w-0 flex-1">
                      <span className={cx('block truncate text-[13.5px]', on && 'font-semibold')}>{o.label}</span>
                      {o.description && <span className="block truncate text-[12px] text-faint">{o.description}</span>}
                    </span>
                    {multi
                      ? <span className={cx('grid size-[18px] shrink-0 place-items-center rounded-md ring-1 transition-colors', on ? 'bg-rose text-white ring-rose' : 'ring-black/15')}>{on && <Check size={12} strokeWidth={3} />}</span>
                      : <span className="grid size-4 shrink-0 place-items-center">{on && <Check size={14} className="text-rose" />}</span>}
                  </button>
                )
              })}
            </div>
            {multi && (
              <div className="mt-1 flex shrink-0 items-center gap-2 border-t border-line px-1.5 pt-1.5">
                <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{min === max ? `选 ${max} 个` : min > 0 ? `选 ${min}–${max} 个` : `最多选 ${max} 个`}</span>
                <button type="button" onClick={() => setOpen(false)} className="h-8 shrink-0 rounded-[10px] bg-rose px-3.5 text-[13px] font-semibold text-white">好了</button>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
