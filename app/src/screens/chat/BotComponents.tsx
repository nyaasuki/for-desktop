import { useEffect, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Check, ChevronDown, ExternalLink, LoaderCircle, MousePointerClick, SquareSlash } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { openExternal } from '../../lib/native'
import { clickComponent, useComponentStates, type BotButton, type BotSelect, type ClickState, type ComponentRow, type MessageInteraction } from '../../lib/botComponents'
import { Avatar, cx } from '../../ui'
import { nameStyle } from './format'

/*
  机器人消息上的按钮和下拉菜单（本站）。画在正文、卡片下面，回应上面。
  点了按钮转圈，直到机器人回应（私密回复、公开回复、改这条消息、说在处理）；15 秒没回应在这一排下面提示。
*/

const STYLE: Record<string, string> = {
  primary: 'bg-rose text-white enabled:hover:brightness-[1.06]',
  success: 'bg-mint text-white enabled:hover:brightness-[1.06]',
  danger: 'bg-rose-soft text-rose-deep ring-1 ring-rose-line ring-inset enabled:hover:bg-rose-hover',
  secondary: 'bg-card text-ink ring-1 ring-black/[0.08] ring-inset enabled:hover:ring-black/15',
  link: 'bg-card text-link ring-1 ring-black/[0.08] ring-inset enabled:hover:ring-black/15',
}

/** 像表情的才画（自定义表情 id、或带表情字符的），写成 :smile: 这种一串字的不画，免得撑开、盖住按钮文字 */
const EMOJI_LIKE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u
function Emoji({ e, size = 16 }: { e: string; size?: number }) {
  const { client } = useClient()
  if (/^[0-9A-Z]{26}$/.test(e)) return <img src={`${client?.configuration?.features.autumn.url}/emojis/${e}`} alt="" className="shrink-0 object-contain" style={{ width: size, height: size }} />
  if (!EMOJI_LIKE.test(e)) return null
  // 一串好几个表情只画第一个，格子大小不变
  return <span className="shrink-0 leading-none whitespace-nowrap" style={{ fontSize: size - 1 }}>{firstGrapheme(e)}</span>
}
const graphemes = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const firstGrapheme = (e: string) => (graphemes ? graphemes.segment(e)[Symbol.iterator]().next().value?.segment : undefined) ?? [...e][0] ?? e
const emojiOk = (e?: string) => !!e && (/^[0-9A-Z]{26}$/.test(e) || EMOJI_LIKE.test(e))

export function BotComponents({ messageId, channelId, serverId, rows, canUse: can }: { messageId: string; channelId: string; serverId?: string; rows: ComponentRow[]; canUse: boolean }) {
  const { client } = useClient()
  const c = client!
  // 被禁言了不能点（服务端也会拒）；到期时自己重画一次变回来
  const until = useSnapshot(() => {
    const me = c.user?.id
    return (serverId && me ? c.serverMembers.getByKey({ server: serverId, user: me })?.timeout?.getTime() : undefined) ?? 0
  }, [serverId])
  const [, tick] = useState(0)
  useEffect(() => {
    const left = until - Date.now()
    if (left <= 0) return
    // setTimeout 最多约 24.8 天，再长就到那时再算一次
    const t = setTimeout(() => tick((n) => n + 1), Math.min(left + 50, 2 ** 31 - 1))
    return () => clearTimeout(t)
  }, [until])
  const muted = until > Date.now()
  const canUse = can && !muted
  const states = useComponentStates(messageId)
  const errors = Object.values(states).filter((s) => s.state === 'failed' && s.error).map((s) => s.error!)
  const working = Object.values(states).some((s) => s.state === 'deferred')
  const click = (id: string, values?: string[]) => { if (canUse) void clickComponent(c, channelId, messageId, id, values) }
  return (
    <div data-bot-components="" title={muted ? '你被禁言了，暂时不能点' : undefined} className="mt-1.5 flex max-w-[560px] flex-col gap-1.5">
      {rows.map((row, i) => (
        <div key={i} className="flex min-w-0 flex-wrap gap-1.5">
          {row.items.map((item, j) => item.type === 'select'
            ? <BotSelectMenu key={item.id} s={item} state={states[item.id]} disabled={!canUse} onPick={(v) => click(item.id, v)} />
            : <BotButtonView key={item.id ?? `link${j}`} b={item} state={item.id ? states[item.id] : undefined} disabled={!canUse && item.style !== 'link'} onClick={() => item.style === 'link' ? void openExternal(item.url ?? '') : item.id && click(item.id)} />)}
        </div>
      ))}
      {(errors.length > 0 || working) && (
        <div role="status" className={cx('text-[12px] leading-snug', errors.length ? 'text-rose-deep' : 'text-faint')}>{errors[0] ?? '机器人正在处理…'}</div>
      )}
    </div>
  )
}

function BotButtonView({ b: raw, state, disabled, onClick }: { b: BotButton; state?: ClickState; disabled: boolean; onClick: () => void }) {
  // 只有「表情」没有标题、表情又不像表情（老服务端会收「报名」这种字）：把它当标题，免得是个空白方块
  const b = !raw.label && raw.emoji && !emojiOk(raw.emoji) ? { ...raw, label: raw.emoji, emoji: undefined } : raw
  const busy = state?.state === 'waiting' || state?.state === 'deferred'
  const style = b.style ?? 'secondary'
  return (
    <button type="button" disabled={b.disabled || disabled} aria-busy={busy || undefined} onClick={() => { if (!busy) onClick() }} title={style === 'link' ? (b.label && b.label.length > 24 ? `${b.label}\n${b.url}` : b.url) : b.label && b.label.length > 24 ? b.label : undefined}
      className={cx('relative flex h-8 max-w-full min-w-0 items-center justify-center rounded-[10px] px-3 text-[13px] font-semibold transition-[filter,box-shadow,background,opacity] active:enabled:scale-[0.97] disabled:cursor-default disabled:opacity-50', STYLE[style] ?? STYLE.secondary, busy && 'cursor-progress')}>
      {/* 转圈时文字隐身但还占着地方，按钮不变宽变窄，旁边的按钮不跳 */}
      <span className={cx('flex min-w-0 items-center gap-1.5', busy && 'invisible')}>
        {emojiOk(b.emoji) && <span className="grid size-4 shrink-0 place-items-center"><Emoji e={b.emoji!} /></span>}
        {b.label && <span className="min-w-0 truncate">{b.label}</span>}
        {style === 'link' && <ExternalLink size={14} className="shrink-0 opacity-70" />}
      </span>
      {busy && <span className="absolute inset-0 grid place-items-center"><LoaderCircle size={16} className="animate-spin" /></span>}
    </button>
  )
}

function BotSelectMenu({ s, state, disabled, onPick }: { s: BotSelect; state?: ClickState; disabled: boolean; onPick: (values: string[]) => void }) {
  const min = s.min ?? 1, max = s.max ?? 1
  const multi = max > 1
  const defaults = s.options.filter((o) => o.default).map((o) => o.value)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>(defaults)
  const [sent, setSent] = useState<string[] | null>(null)
  const busy = state?.state === 'waiting' || state?.state === 'deferred'
  // 发出去以后显示刚选的，回应到了回到默认（机器人想记住选择，就自己改消息里的 default）
  const shown = busy && sent ? sent : defaults
  const labels = shown.map((v) => s.options.find((o) => o.value === v)?.label).filter(Boolean)
  const submit = (values: string[]) => { setSent(values); setOpen(false); onPick(values) }
  const toggle = (v: string) => {
    if (!multi) { submit([v]); return }
    setPicked((p) => p.includes(v) ? p.filter((x) => x !== v) : p.length >= max ? p : [...p, v])
  }
  const ok = picked.length >= min && picked.length <= max
  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) setPicked(defaults) }}>
      <Popover.Trigger disabled={s.disabled || disabled || busy} render={
        <button type="button" aria-label={s.placeholder ?? '选择'} aria-busy={busy || undefined}
          className="well flex h-9 w-[min(400px,100%)] min-w-0 items-center gap-2 rounded-[11px] px-3 text-left text-[13.5px] outline-none transition-shadow disabled:cursor-default disabled:opacity-50 data-popup-open:shadow-[0_0_0_1.5px_var(--color-rose),0_0_0_5px_color-mix(in_srgb,var(--color-rose)_12%,transparent)]">
          <span className={cx('min-w-0 flex-1 truncate', !labels.length && 'text-faint')}>{labels.length ? labels.join('、') : s.placeholder ?? '选一个'}</span>
          <span className="grid size-4 shrink-0 place-items-center text-faint">
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <ChevronDown size={16} className={cx('transition-transform duration-150', open && 'rotate-180 text-rose')} />}
          </span>
        </button>} />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={10} className="z-[90] outline-none">
          <Popover.Popup className="raised flex max-h-[min(360px,calc(var(--available-height)/var(--ui-zoom,1)))] w-[min(400px,calc(var(--available-width)/var(--ui-zoom,1)))] min-w-[calc(var(--anchor-width)/var(--ui-zoom,1))] origin-[var(--transform-origin)] flex-col overflow-hidden rounded-[16px] p-1.5 outline-none transition-[scale,opacity,translate] duration-150 data-starting-style:-translate-y-1 data-starting-style:scale-[.97] data-starting-style:opacity-0 data-ending-style:scale-[.98] data-ending-style:opacity-0">
            <div role="listbox" aria-multiselectable={multi || undefined} className="min-h-0 flex-1 overflow-y-auto">
              {s.options.map((o) => {
                const on = picked.includes(o.value)
                // 多选选满了：没选的先变淡点不了，取消一个再选
                const full = multi && !on && picked.length >= max
                return (
                  <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={full || undefined} onClick={() => { if (!full) toggle(o.value) }}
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
                <button type="button" disabled={!ok} onClick={() => submit(picked)}
                  className="h-8 shrink-0 rounded-[10px] bg-rose px-3.5 text-[13px] font-semibold text-white disabled:opacity-45">确定{picked.length ? `（${picked.length}）` : ''}</button>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

// 「某某 使用了」里的人不在缓存里（成员栏没开、手机、已退群）就拉一次：每个人每次登录只拉一次，免得撞限流
const asked = new WeakMap<object, Set<string>>()
function ensurePerson(c: NonNullable<ReturnType<typeof useClient>['client']>, user: string, server: string | undefined, needUser: boolean) {
  let set = asked.get(c)
  if (!set) asked.set(c, (set = new Set()))
  const k = `${server ?? ''}/${user}`
  if (set.has(k)) return
  set.add(k)
  if (needUser) queueMicrotask(() => { c.users.fetch(user).catch(() => {}) })
  // 成员接口和这个服务器的其他请求共用限流（10 秒 5 次）：排队一个一个拉，隔 4 秒；退群的人会 404，只显示用户名
  if (server && memberQueue.length < 20) { memberQueue.push(() => c.serverMembers.fetch(server, user)); pumpMembers() }
}
const memberQueue: (() => Promise<unknown>)[] = []
let pumping = false
function pumpMembers() {
  if (pumping) return
  const next = memberQueue.shift()
  if (!next) return
  pumping = true
  next().catch(() => {}).finally(() => setTimeout(() => { pumping = false; pumpMembers() }, 4000))
}

/** 机器人公开回复上方的一行：「某某 使用了 /抽签」「某某 点了 报名」 */
export function InteractionLine({ i, serverId }: { i: MessageInteraction; serverId?: string }) {
  const { client } = useClient()
  const c = client!
  const u = useSnapshot(() => {
    const user = c.users.get(i.user)
    const member = serverId ? c.serverMembers.getByKey({ server: serverId, user: i.user }) : undefined
    if (!user || (serverId && !member)) ensurePerson(c, i.user, serverId, !user)
    return { name: member?.nickname ?? user?.displayName ?? '有人', avatar: member?.avatarURL ?? user?.avatarURL, colour: member?.roleColour ?? undefined }
  }, [i.user, serverId])
  const comp = i.kind === 'component'
  return (
    <div className="mb-0.5 flex min-w-0 items-center gap-1.5 text-[12.5px] text-faint">
      {comp ? <MousePointerClick size={12} className="shrink-0" /> : <SquareSlash size={12} className="shrink-0" />}
      <Avatar id={i.user} name={u.name} src={u.avatar} size={16} />
      <span className="max-w-[50%] shrink-0 truncate font-semibold" style={nameStyle(u.colour)}>{u.name}</span>
      <span className="shrink-0">{comp ? '点了' : '使用了'}</span>
      <span className="min-w-0 truncate font-semibold text-sub">{comp ? i.name : '/' + i.name}</span>
    </div>
  )
}
