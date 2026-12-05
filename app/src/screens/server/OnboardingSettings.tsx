import { useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { ArrowDown, ArrowUp, Check, Eye, Plus, Shield, Trash2, X } from 'lucide-react'
import { ulid } from 'ulid'
import type { Onboarding, OnboardingQuestion } from '../../stoat'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import { Block, Row, Switch } from '../../components/form'
import { Field, input, useAction } from './dialogs'
import { OnboardingDialog } from './Onboarding'

/*
  服务器设置 → 新成员引导：欢迎语、规则频道、最多 5 个问题（每题最多 10 个选项，选项给可自领的身份组）。
  一起编辑，点保存才提交（整份替换）。可以先预览新成员看到的样子。
  身份组只能选「成员可以自己领取」的，在身份组页打开。
*/

type Draft = { enabled: boolean; welcome: string; rules: string; questions: OnboardingQuestion[] }

const MAX_Q = 5, MAX_O = 10, MAX_ROLES = 5

const toDraft = (o?: Onboarding): Draft => ({
  enabled: !!o?.enabled, welcome: o?.welcome ?? '', rules: o?.rules_channel ?? '',
  questions: (JSON.parse(JSON.stringify(o?.questions ?? [])) as OnboardingQuestion[]).map((q) => ({ ...q, multiple: !!q.multiple, required: !!q.required, options: q.options.map((x) => ({ ...x, roles: x.roles ?? [] })) })),
})

/** 提交给服务器的样子：去掉空字段，身份组只留还能自领的 */
function toApi(d: Draft, self: Set<string>): Onboarding {
  const out: Onboarding = { enabled: d.enabled }
  if (d.welcome.trim()) out.welcome = d.welcome.trim()
  if (d.rules) out.rules_channel = d.rules
  const questions = d.questions.map((q) => ({
    id: q.id, title: q.title.trim(), ...(q.multiple ? { multiple: true } : {}), ...(q.required ? { required: true } : {}),
    options: q.options.map((o) => ({
      id: o.id, label: o.label.trim(),
      ...(o.emoji?.trim() ? { emoji: o.emoji.trim() } : {}),
      ...(o.description?.trim() ? { description: o.description.trim() } : {}),
      ...((o.roles ?? []).some((r) => self.has(r)) ? { roles: (o.roles ?? []).filter((r) => self.has(r)) } : {}),
    })),
  }))
  if (questions.length) out.questions = questions
  return out
}

export function OnboardingSettings({ serverId, goRoles }: { serverId: string; goRoles: () => void }) {
  const { client } = useClient()
  const c = client!
  const s = useSnapshot(() => {
    const x = c.servers.get(serverId)!
    return {
      onboarding: x.onboarding,
      self: x.selfAssignableRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour })),
      roleNames: Object.fromEntries([...x.roles.values()].map((r) => [r.id, r.name])),
      texts: x.channels.filter((ch) => !ch.isVoice).map((ch) => ({ id: ch.id, name: ch.name ?? '' })),
    }
  }, [serverId])
  const selfIds = new Set(s.self.map((r) => r.id))
  const [draft, setDraft] = useState(() => toDraft(s.onboarding))
  const [preview, setPreview] = useState(false)
  const [saved, setSaved] = useState(false)
  const { busy, err, run } = useAction()
  const set = (f: (d: Draft) => void) => setDraft((d) => { const n = JSON.parse(JSON.stringify(d)) as Draft; f(n); return n })
  const setQ = (i: number, f: (q: OnboardingQuestion) => void) => set((d) => f(d.questions[i]))

  const api = toApi(draft, selfIds)
  const dirty = JSON.stringify(api) !== JSON.stringify(toApi(toDraft(s.onboarding), selfIds))
  const problem = draft.questions.some((q) => !q.title.trim()) ? '有问题还没写标题'
    : draft.questions.some((q) => !q.options.length) ? '每个问题至少要有一个选项'
    : draft.questions.some((q) => q.options.some((o) => !o.label.trim())) ? '有选项还没写名字' : ''
  const empty = !draft.enabled && !api.welcome && !api.rules_channel && !api.questions
  const save = () => run(async () => {
    const server = c.servers.get(serverId)!
    await server.edit((empty ? { remove: ['Onboarding'] } : { onboarding: api }) as never)
    // 服务器没有这个功能时会忽略 onboarding、照样返回成功：看返回的服务器里到底有没有
    if (!empty && !c.servers.get(serverId)?.onboarding) throw { type: 'SelfRolesUnsupported' }
    setDraft(toDraft(empty ? undefined : api))
    setSaved(true); setTimeout(() => setSaved(false), 1500)
  })
  const move = (i: number, dir: -1 | 1) => set((d) => { const j = i + dir; [d.questions[i], d.questions[j]] = [d.questions[j], d.questions[i]] })

  return (
    <>
      <div className="lcd mb-5 rounded-[16px] p-3 text-[12.5px] leading-relaxed text-sub">
        新成员第一次进服务器时会看到：欢迎语、规则频道，然后一题一页地选自己感兴趣的东西，选项会给他们对应的身份组（用来打开频道）。
        老成员也能在服务器菜单的「频道和身份组」里随时改。
      </div>
      <Block title="引导">
        <Row title="新成员进服务器时显示引导" desc="关掉以后不再弹出，「频道和身份组」里照样能领身份组">
          <Switch on={draft.enabled} set={(v) => set((d) => { d.enabled = v })} label="显示新成员引导" />
        </Row>
        <div className="py-3.5">
          <Field label="欢迎语" hint={`支持 Markdown · ${draft.welcome.length} / 2000`}>
            <textarea value={draft.welcome} onChange={(e) => set((d) => { d.welcome = e.target.value })} rows={4} maxLength={2000} placeholder="欢迎来玩！这里主要聊……"
              className={cx(input, 'h-auto resize-y py-2 text-[13.5px] leading-relaxed')} />
          </Field>
        </div>
        <Row title="规则频道" desc="引导里提醒新成员去看，完成后直接跳过去">
          <select value={draft.rules} onChange={(e) => set((d) => { d.rules = e.target.value })} aria-label="规则频道" className="well h-10 w-[220px] shrink-0 rounded-[12px] px-3 text-[13.5px] outline-none">
            <option value="">不设</option>
            {s.texts.map((ch) => <option key={ch.id} value={ch.id}># {ch.name}</option>)}
          </select>
        </Row>
      </Block>

      <section className="mb-6">
        <div className="mb-2 flex items-center">
          <span className="flex-1 font-mono text-[11px] font-semibold tracking-wider text-faint">问题 · {draft.questions.length} / {MAX_Q}</span>
        </div>
        {s.self.length === 0 && (
          <div className="mb-3 flex items-center gap-3 rounded-[16px] bg-warn-soft px-4 py-3 text-[12.5px] leading-relaxed text-warn">
            <Shield size={16} className="shrink-0" />
            <span className="flex-1">还没有可以自己领取的身份组。先到「身份组与权限」里打开某个身份组的「成员可以自己领取」，选项才能给身份组。</span>
            <button onClick={goRoles} className="h-8 shrink-0 rounded-[10px] bg-paper/80 px-3 text-[12.5px] font-semibold hover:bg-paper">去设置</button>
          </div>
        )}
        {draft.questions.map((q, i) => (
          <div key={q.id} className="well mb-3 rounded-[18px] p-4">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] font-semibold text-faint">Q{i + 1}</span>
              <input value={q.title} onChange={(e) => setQ(i, (x) => { x.title = e.target.value })} maxLength={100} placeholder="比如：你平时玩什么游戏？" aria-label="问题标题"
                className="h-9 min-w-0 flex-1 rounded-[11px] bg-paper px-3 text-[14px] font-semibold outline-none focus:shadow-[0_0_0_2px_var(--color-rose-line)]" />
              <button disabled={i === 0} onClick={() => move(i, -1)} aria-label="上移" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05] disabled:opacity-30"><ArrowUp size={15} /></button>
              <button disabled={i === draft.questions.length - 1} onClick={() => move(i, 1)} aria-label="下移" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05] disabled:opacity-30"><ArrowDown size={15} /></button>
              <button onClick={() => set((d) => { d.questions.splice(i, 1) })} aria-label="删除问题" className="grid size-8 place-items-center rounded-[10px] text-rose-deep hover:bg-rose-soft"><Trash2 size={15} /></button>
            </div>
            <div className="mt-2 flex gap-5 pl-7 text-[13px] text-sub">
              <span className="flex items-center gap-2"><Switch on={!!q.multiple} set={(v) => setQ(i, (x) => { x.multiple = v })} label="可以多选" />可以多选</span>
              <span className="flex items-center gap-2"><Switch on={!!q.required} set={(v) => setQ(i, (x) => { x.required = v })} label="必须回答" />必须回答</span>
            </div>
            <div className="mt-3 flex flex-col gap-2 pl-7">
              {q.options.map((o, j) => (
                <div key={o.id} className="rounded-[14px] bg-paper p-2.5">
                  <div className="flex items-center gap-2">
                    <input value={o.emoji ?? ''} onChange={(e) => setQ(i, (x) => { x.options[j].emoji = e.target.value })} maxLength={64} placeholder="🙂" aria-label="选项表情"
                      className="well h-9 w-11 shrink-0 rounded-[10px] text-center text-[16px] outline-none" />
                    <input value={o.label} onChange={(e) => setQ(i, (x) => { x.options[j].label = e.target.value })} maxLength={50} placeholder="选项名字" aria-label="选项名字"
                      className="well h-9 w-[150px] shrink-0 rounded-[10px] px-2.5 text-[13.5px] font-semibold outline-none" />
                    <input value={o.description ?? ''} onChange={(e) => setQ(i, (x) => { x.options[j].description = e.target.value })} maxLength={100} placeholder="一句话说明（可以不填）" aria-label="选项说明"
                      className="well h-9 min-w-0 flex-1 rounded-[10px] px-2.5 text-[13px] outline-none" />
                    <button onClick={() => setQ(i, (x) => { x.options.splice(j, 1) })} aria-label="删除选项" className="grid size-8 shrink-0 place-items-center rounded-[10px] text-faint hover:bg-rose-soft hover:text-rose-deep"><X size={15} /></button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-[52px]">
                    <span className="text-[12px] text-faint">给身份组</span>
                    {(o.roles ?? []).map((r) => (
                      <span key={r} className={cx('flex h-7 items-center gap-1 rounded-full pr-1 pl-2.5 text-[12px] font-semibold', selfIds.has(r) ? 'bg-rose-soft text-rose-deep' : 'bg-warn-soft text-warn')}
                        title={selfIds.has(r) ? undefined : '这个身份组现在不能自己领取，保存时会去掉'}>
                        {s.roleNames[r] ?? '已删除的身份组'}{!selfIds.has(r) && ' · 不可自领'}
                        <button onClick={() => setQ(i, (x) => { x.options[j].roles = (x.options[j].roles ?? []).filter((y) => y !== r) })} aria-label="去掉" className="grid size-5 place-items-center rounded-full hover:bg-black/[0.06]"><X size={11} /></button>
                      </span>
                    ))}
                    {s.self.length > 0 && (o.roles ?? []).length < MAX_ROLES && (
                      <Popover.Root>
                        <Popover.Trigger className="flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold text-sub ring-1 ring-edge hover:text-ink"><Plus size={12} />身份组</Popover.Trigger>
                        <Popover.Portal>
                          <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-[70]">
                            <Popover.Popup className="raised max-h-[280px] w-[220px] overflow-y-auto rounded-[16px] p-1.5 outline-none">
                              {s.self.map((r) => {
                                const on = (o.roles ?? []).includes(r.id)
                                return (
                                  <button key={r.id} onClick={() => setQ(i, (x) => { const cur = x.options[j].roles ?? []; x.options[j].roles = on ? cur.filter((y) => y !== r.id) : cur.length < MAX_ROLES ? [...cur, r.id] : cur })}
                                    className="flex h-9 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[13px] hover:bg-black/[0.04]">
                                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.colour && !r.colour.includes('gradient') ? r.colour : '#b5b0aa' }} />
                                    <span className="min-w-0 flex-1 truncate">{r.name}</span>
                                    {on && <Check size={14} className="text-rose" strokeWidth={3} />}
                                  </button>
                                )
                              })}
                            </Popover.Popup>
                          </Popover.Positioner>
                        </Popover.Portal>
                      </Popover.Root>
                    )}
                    {!(o.roles ?? []).length && <span className="text-[12px] text-faint">（不给的话只是让大家选着玩）</span>}
                  </div>
                </div>
              ))}
              {q.options.length < MAX_O && (
                <button onClick={() => setQ(i, (x) => { x.options.push({ id: ulid(), label: '', roles: [] }) })} className="flex h-9 items-center gap-1.5 self-start rounded-[11px] px-3 text-[13px] font-semibold text-rose-deep hover:bg-rose-soft"><Plus size={14} />添加选项</button>
              )}
            </div>
          </div>
        ))}
        {draft.questions.length < MAX_Q && (
          <button onClick={() => set((d) => { d.questions.push({ id: ulid(), title: '', multiple: true, required: false, options: [{ id: ulid(), label: '', roles: [] }] }) })}
            className="flex h-10 w-full items-center justify-center gap-1.5 rounded-[14px] text-[13.5px] font-semibold text-sub border-2 border-dashed border-line hover:border-rose-line hover:text-ink"><Plus size={15} />添加问题</button>
        )}
      </section>

      <div className="flex items-center justify-end gap-3">
        {(err || problem) && <span className="text-[12.5px] font-semibold text-rose-deep">{err || problem}</span>}
        {saved && <span className="flex items-center gap-1 text-[12.5px] font-semibold text-mint"><Check size={14} />已保存</span>}
        <button onClick={() => setPreview(true)} disabled={!!problem} className="flex h-9 items-center gap-1.5 rounded-[11px] px-3.5 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05] disabled:opacity-40"><Eye size={15} />预览</button>
        <button disabled={!dirty || busy || !!problem} onClick={save} className="h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white disabled:opacity-40">{busy ? '保存中…' : '保存'}</button>
      </div>
      <OnboardingDialog serverId={serverId} open={preview} setOpen={setPreview} preview={api} />
    </>
  )
}
