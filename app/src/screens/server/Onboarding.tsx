import { useEffect, useMemo, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, Check, Hash, ScrollText, Sparkles, X } from 'lucide-react'
import type { Client, Onboarding, OnboardingOption, OnboardingQuestion } from '../../stoat'
import { useClient } from '../../lib/client'
import { Markdown } from '../../lib/markdown'
import { useNav } from '../../lib/nav'
import { isOnboarded, markOnboarded, onboardedLoaded } from '../../lib/onboarded'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import { backdrop, useAction } from './dialogs'
import { useBackClose } from '../../lib/backstack'

/*
  新成员引导（nyaasuki/stoatchat 的 server.onboarding + 可自领身份组）：
  - OnboardingDialog：欢迎语 → 规则频道 → 一题一页选身份组，完成后一次性领取。设置页的「预览」也用它（不发请求）
  - OnboardingHost：进到开了引导、自己还没看过的服务器时弹出来（所有者不弹）。看过的记在同步设置里
  - SelfRolesDialog：服务器菜单里的「频道和身份组」，随时改自己领的身份组，点一下马上生效
  身份组只认现在还是「可自领」的，后台改掉了的选项就当没有身份组。
*/

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** 选项前面的表情：自定义表情（ID）显示图，其他当文字 */
function Emoji({ c, value, className }: { c: Client; value?: string; className?: string }) {
  if (!value) return null
  if (ULID.test(value)) return <img src={`${c.configuration?.features.autumn.url}/emojis/${value}`} alt="" className={cx('size-6 object-contain', className)} />
  return <span className={cx('text-[20px] leading-none', className)}>{value}</span>
}

/** 一个选项真正会给的身份组（只算现在还能自领的） */
const rolesOf = (o: OnboardingOption, self: Set<string>) => (o.roles ?? []).filter((r) => self.has(r))

/** 服务器上能自领的身份组 ID 和自己已经有的 */
function useSelfState(serverId: string) {
  const { client } = useClient()
  const c = client!
  return useSnapshot(() => {
    const s = c.servers.get(serverId)
    return {
      self: s?.selfAssignableRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour })) ?? [],
      mine: s?.member?.roles ?? [],
    }
  }, [serverId])
}

export function OnboardingDialog({ serverId, open, setOpen, preview }: { serverId: string; open: boolean; setOpen: (v: boolean) => void; preview?: Onboarding }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const info = useSnapshot(() => {
    const s = c.servers.get(serverId)
    return { name: s?.name ?? '', icon: s?.iconURL, banner: s?.bannerURL, onboarding: s?.onboarding }
  }, [serverId])
  const ob = preview ?? info.onboarding ?? {}
  const { self, mine } = useSelfState(serverId)
  const selfIds = useMemo(() => new Set(self.map((r) => r.id)), [self])
  const questions = useMemo(() => (ob.questions ?? []).filter((q) => q.options.length > 0), [ob.questions])
  const rules = useSnapshot(() => {
    const ch = ob.rules_channel ? c.channels.get(ob.rules_channel) : undefined
    return ch && ch.havePermission('ViewChannel') ? { id: ch.id, name: ch.name ?? '' } : null
  }, [ob.rules_channel])

  const [step, setStep] = useState(0)
  const [picks, setPicks] = useState<Record<string, string[]>>({})
  const { busy, err, setErr, run } = useAction()
  // 每次打开从头来；已经有的身份组对应的选项先勾上
  useEffect(() => {
    if (!open) return
    setStep(0); setErr('')
    const has = new Set(mine)
    setPicks(Object.fromEntries(questions.map((q) => [q.id, q.options.filter((o) => { const r = rolesOf(o, selfIds); return r.length > 0 && r.every((x) => has.has(x)) }).map((o) => o.id)])))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const total = 1 + questions.length
  const q = step > 0 ? questions[step - 1] : undefined
  const picked = q ? picks[q.id] ?? [] : []
  const toggle = (id: string) => {
    if (!q) return
    setPicks((p) => {
      const cur = p[q.id] ?? []
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : q.multiple ? [...cur, id] : [id]
      return { ...p, [q.id]: next }
    })
  }
  const last = step === total - 1
  const blocked = !!q?.required && picked.length === 0

  const close = () => { if (!preview) markOnboarded(serverId); setOpen(false) }
  const finish = () => run(async () => {
    if (!preview) {
      const want = new Set<string>(), drop = new Set<string>()
      for (const qq of questions) for (const o of qq.options) for (const r of rolesOf(o, selfIds)) ((picks[qq.id] ?? []).includes(o.id) ? want : drop).add(r)
      for (const r of want) drop.delete(r)
      const has = new Set(mine)
      const add = [...want].filter((r) => !has.has(r))
      const remove = [...drop].filter((r) => has.has(r))
      if (add.length || remove.length) await c.servers.get(serverId)!.editSelfRoles(add, remove)
      markOnboarded(serverId)
      if (rules) nav.openChannel(serverId, rules.id, 'chat')
    }
    setOpen(false)
  })

  return (
    <Dialog.Root open={open} onOpenChange={(v) => { if (!v) close() }}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className="raised fixed top-1/2 left-1/2 z-[60] flex max-h-[88vh] w-[540px] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[28px] outline-none transition-[scale,opacity] duration-200 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <div className="relative h-[132px] shrink-0 overflow-hidden">
            {info.banner ? <img src={info.banner} alt="" className="absolute inset-0 size-full object-cover" />
              : <><div className="absolute inset-0 bg-gradient-to-r from-rose-soft to-rose-pale" /><div className="dots-rose fade-l absolute inset-0 opacity-60" /></>}
            <div className="absolute inset-0 bg-gradient-to-t from-shade/70 to-transparent" />
            <div className="absolute bottom-3 left-5 flex items-center gap-3">
              <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[15px] bg-paper text-[20px] font-bold text-rose-deep ring-2 ring-white/80">{info.icon ? <img src={info.icon} alt="" className="size-full object-cover" /> : [...info.name][0]}</span>
              <div className="leading-tight text-white">
                <div className="font-mono text-[11px] opacity-80">{preview ? '预览 · 新成员会看到' : '欢迎来到'}</div>
                <Dialog.Title className="text-[19px] font-bold">{info.name}</Dialog.Title>
              </div>
            </div>
            <button onClick={close} aria-label={preview ? '关闭预览' : '以后再说'} className="absolute top-3 right-3 grid size-8 place-items-center rounded-full bg-shade/40 text-white hover:bg-shade/60"><X size={16} /></button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-2">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={step} initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -14 }} transition={{ duration: 0.16 }}>
                {step === 0 ? (
                  <>
                    {ob.welcome ? <Markdown text={ob.welcome} className="text-[14px] leading-relaxed" />
                      : <p className="text-[14px] leading-relaxed text-sub">很高兴见到你！{questions.length ? '先回答几个小问题，帮你找到感兴趣的频道。' : ''}</p>}
                    {rules && (
                      <div className="well mt-4 flex items-center gap-3 rounded-[16px] px-4 py-3">
                        <ScrollText size={18} className="shrink-0 text-rose" />
                        <div className="min-w-0 flex-1 text-[13px] leading-relaxed">
                          <div className="font-semibold">先看看服务器规则</div>
                          <div className="flex items-center gap-1 text-faint"><Hash size={12} />{rules.name}<span className="ml-1">· 完成后带你过去</span></div>
                        </div>
                      </div>
                    )}
                  </>
                ) : q && (
                  <>
                    <div className="flex items-center gap-2">
                      <h3 className="flex-1 text-[16px] font-bold">{q.title}</h3>
                      {q.required && <span className="rounded-md bg-rose-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-rose-deep">必答</span>}
                    </div>
                    <div className="mt-0.5 mb-3 text-[12.5px] text-faint">{q.multiple ? '可以多选' : '选一个'}</div>
                    <div className="grid grid-cols-2 gap-2">
                      {q.options.map((o) => {
                        const on = picked.includes(o.id)
                        return (
                          <button key={o.id} onClick={() => toggle(o.id)} aria-pressed={on}
                            className={cx('relative flex min-h-[56px] items-center gap-2.5 rounded-[16px] px-3 py-2.5 text-left transition-[box-shadow,background-color]', on ? 'bg-rose-soft shadow-[0_0_0_2px_var(--color-rose)]' : 'well hover:shadow-[0_0_0_1.5px_var(--color-rose-line)]')}>
                            <Emoji c={c} value={o.emoji} className="shrink-0" />
                            <span className="min-w-0 flex-1">
                              <span className={cx('block truncate text-[13.5px] font-semibold', on && 'text-rose-deep')}>{o.label}</span>
                              {o.description && <span className="block text-[12px] leading-snug text-faint">{o.description}</span>}
                            </span>
                            <span className={cx('grid size-5 shrink-0 place-items-center rounded-full transition-colors', on ? 'bg-rose text-white' : 'ring-1 ring-edge')}>{on && <Check size={12} strokeWidth={3} />}</span>
                          </button>
                        )
                      })}
                    </div>
                  </>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="flex shrink-0 items-center gap-2 px-6 pt-2 pb-5">
            {step > 0
              ? <button onClick={() => setStep((s) => s - 1)} className="flex h-9 items-center gap-1 rounded-[11px] px-3 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]"><ArrowLeft size={15} />上一步</button>
              : <button onClick={close} className="h-9 rounded-[11px] px-3 text-[13.5px] font-semibold text-faint hover:bg-black/[0.05] hover:text-sub">{preview ? '关闭' : '以后再说'}</button>}
            <span className="flex flex-1 justify-center gap-1.5" aria-hidden>
              {total > 1 && Array.from({ length: total }, (_, i) => <span key={i} className={cx('h-1.5 rounded-full transition-all', i === step ? 'w-4 bg-rose' : 'w-1.5 bg-dim')} />)}
            </span>
            {err && <span className="max-w-[180px] text-[12px] font-semibold text-rose-deep">{err}</span>}
            {!last
              ? <button disabled={blocked} onClick={() => setStep((s) => s + 1)} className="h-9 rounded-[11px] bg-rose px-5 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-45">{step === 0 ? '开始' : picked.length || q?.required ? '下一步' : '跳过'}</button>
              : <button disabled={blocked || busy} onClick={() => void finish()} className="h-9 rounded-[11px] bg-rose px-5 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-45">{busy ? '请稍等…' : '完成'}</button>}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** 切到开了引导、还没看过的服务器时弹引导。放在 Shell 里，跟着当前选中的服务器 */
export function OnboardingHost({ serverId }: { serverId: string | null }) {
  const { client } = useClient()
  const c = client!
  const want = useSnapshot(() => {
    if (!serverId) return false
    const s = c.servers.get(serverId)
    if (!s?.member || s.ownerId === c.user?.id || !s.onboarding?.enabled) return false
    return onboardedLoaded() && !isOnboarded(serverId)
  }, [serverId])
  const [openFor, setOpenFor] = useState<string | null>(null)
  useEffect(() => { if (want && serverId) setOpenFor(serverId) }, [want, serverId])
  if (!openFor) return null
  return <OnboardingDialog key={openFor} serverId={openFor} open={openFor === serverId} setOpen={(v) => { if (!v) setOpenFor(null) }} />
}

/** 服务器菜单 →「频道和身份组」：随时领取、放下可自领的身份组 */
export function SelfRolesDialog({ serverId, open, setOpen }: { serverId: string; open: boolean; setOpen: (v: boolean) => void }) {
  // 手机上返回键关掉
  useBackClose(open, () => setOpen(false))
  const { client } = useClient()
  const c = client!
  const ob = useSnapshot(() => c.servers.get(serverId)?.onboarding, [serverId])
  const { self, mine } = useSelfState(serverId)
  const selfIds = useMemo(() => new Set(self.map((r) => r.id)), [self])
  const has = useMemo(() => new Set(mine), [mine])
  const questions = (ob?.questions ?? []).filter((q) => q.options.some((o) => rolesOf(o, selfIds).length))
  const inQuestions = new Set(questions.flatMap((q) => q.options.flatMap((o) => rolesOf(o, selfIds))))
  const others = self.filter((r) => !inQuestions.has(r.id))
  const { busy, err, setErr, run } = useAction()
  const [tour, setTour] = useState(false)
  useEffect(() => { if (open) setErr('') }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const optOn = (o: OnboardingOption) => { const r = rolesOf(o, selfIds); return r.length > 0 && r.every((x) => has.has(x)) }
  const apply = (add: string[], remove: string[]) => {
    const a = add.filter((r) => !has.has(r)), d = remove.filter((r) => has.has(r) && !add.includes(r))
    if (a.length || d.length) void run(() => c.servers.get(serverId)!.editSelfRoles(a, d))
  }
  const flip = (qid: string, o: OnboardingOption) => {
    const q = questions.find((x) => x.id === qid)!
    const mineOpt = rolesOf(o, selfIds)
    // 还选着的选项给的身份组都留着（不管在哪道题里）：几道题可能给同一个身份组
    const keptBy = (skip: (qq: OnboardingQuestion, x: OnboardingOption) => boolean) =>
      new Set(questions.flatMap((qq) => qq.options.filter((x) => !skip(qq, x) && optOn(x)).flatMap((x) => rolesOf(x, selfIds))))
    if (optOn(o)) {
      const keep = keptBy((qq, x) => qq.id === q.id && x.id === o.id)
      apply([], mineOpt.filter((r) => !keep.has(r)))
    } else if (!q.multiple) {
      // 单选题：换选项时把这道题别的选项的身份组放下，别的题还要的留着
      const keep = keptBy((qq) => qq.id === q.id)
      const drop = q.options.filter((x) => x.id !== o.id).flatMap((x) => rolesOf(x, selfIds)).filter((r) => !keep.has(r))
      apply(mineOpt, drop)
    } else {
      apply(mineOpt, [])
    }
  }

  return (
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className={backdrop} />
          <Dialog.Popup className="raised fixed top-1/2 left-1/2 z-[60] flex max-h-[86vh] w-[500px] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[24px] p-5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <div className="flex shrink-0 items-center">
              <Dialog.Title className="flex-1 text-[17px] font-bold">频道和身份组</Dialog.Title>
              {busy && <span className="mr-2 font-mono text-[11px] text-faint">保存中…</span>}
              <Dialog.Close aria-label="关闭" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><X size={16} /></Dialog.Close>
            </div>
            <Dialog.Description className="mt-1 shrink-0 text-[13px] leading-relaxed text-sub">点一下就领取或放下，马上生效。身份组决定你能看到哪些频道。</Dialog.Description>
            <div className="-mx-1 mt-4 min-h-0 flex-1 overflow-y-auto px-1">
              {questions.map((q) => (
                <section key={q.id} className="mb-5">
                  <div className="mb-2 flex items-baseline gap-2"><span className="text-[14px] font-bold">{q.title}</span><span className="text-[12px] text-faint">{q.multiple ? '可以多选' : '选一个'}</span></div>
                  <div className="grid grid-cols-2 gap-2">
                    {q.options.filter((o) => rolesOf(o, selfIds).length).map((o) => {
                      const on = optOn(o)
                      return (
                        <button key={o.id} disabled={busy} onClick={() => flip(q.id, o)} aria-pressed={on}
                          className={cx('flex min-h-[48px] items-center gap-2.5 rounded-[14px] px-3 py-2 text-left transition-[box-shadow,background-color] disabled:cursor-wait', on ? 'bg-rose-soft shadow-[0_0_0_2px_var(--color-rose)]' : 'well hover:shadow-[0_0_0_1.5px_var(--color-rose-line)]')}>
                          <Emoji c={c} value={o.emoji} className="shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className={cx('block truncate text-[13.5px] font-semibold', on && 'text-rose-deep')}>{o.label}</span>
                            {o.description && <span className="block truncate text-[12px] text-faint">{o.description}</span>}
                          </span>
                          {on && <Check size={15} strokeWidth={3} className="shrink-0 text-rose" />}
                        </button>
                      )
                    })}
                  </div>
                </section>
              ))}
              {others.length > 0 && (
                <section className="mb-4">
                  {questions.length > 0 && <div className="mb-2 text-[14px] font-bold">其他身份组</div>}
                  <div className="flex flex-wrap gap-2">
                    {others.map((r) => {
                      const on = has.has(r.id)
                      return (
                        <button key={r.id} disabled={busy} onClick={() => apply(on ? [] : [r.id], on ? [r.id] : [])} aria-pressed={on}
                          className={cx('flex h-9 items-center gap-2 rounded-full pr-3.5 pl-3 text-[13px] font-semibold transition-[box-shadow,background-color] disabled:cursor-wait', on ? 'bg-rose-soft shadow-[0_0_0_2px_var(--color-rose)]' : 'well hover:shadow-[0_0_0_1.5px_var(--color-rose-line)]')}>
                          <span className="size-2.5 rounded-full" style={{ background: r.colour && !r.colour.includes('gradient') ? r.colour : '#b5b0aa' }} />
                          {r.name}
                          {on && <Check size={13} strokeWidth={3} className="text-rose" />}
                        </button>
                      )
                    })}
                  </div>
                </section>
              )}
              {!questions.length && !others.length && <div className="lcd rounded-[16px] p-4 text-[13px] leading-relaxed text-sub">这个服务器还没有可以自己领取的身份组。</div>}
            </div>
            {err && <div className="mt-2 shrink-0 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
            {ob?.enabled && (
              <button onClick={() => { setOpen(false); setTour(true) }} className="mt-3 flex shrink-0 items-center gap-1.5 self-start text-[12.5px] font-semibold text-rose-deep hover:underline"><Sparkles size={14} />再看一遍新成员引导</button>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <OnboardingDialog serverId={serverId} open={tour} setOpen={setTour} />
    </>
  )
}
