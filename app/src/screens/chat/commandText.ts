import type { ChannelCommand, CommandOption, CommandValue } from '../../lib/commands'

/*
  斜杠命令在输入框里就是一段文字：`/命令名 参数名:值 参数名:值`
  - 值可以带空格：一直到下一个「空格 + 已知参数名 + 冒号」为止
  - 中文冒号「：」也算
  - 成员、频道、身份组从补全里选的会记成 <@id> / <#id> / <%id>（和普通消息的提及一样），也可以直接打名字
*/

export type Seg = { opt: CommandOption; nameStart: number; valueStart: number; valueEnd: number; value: string }
export type Parsed = { cmd: ChannelCommand; nameEnd: number; segs: Seg[] }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 文字是不是在用某个命令；同名的命令（不同机器人）优先用选中过的那个 */
export function parseCommand(text: string, commands: ChannelCommand[], picked?: ChannelCommand | null): Parsed | null {
  const m = /^\/(\S+)(?=\s|$)/u.exec(text)
  if (!m) return null
  const name = m[1]
  const cmd = picked && picked.name === name ? picked : commands.find((x) => x.name === name)
  if (!cmd) return null
  const nameEnd = m[0].length
  const opts = cmd.options ?? []
  const segs: Seg[] = []
  if (opts.length) {
    // 长的名字先试，免得「分钟」被「分」截走
    const names = [...opts].sort((a, b) => b.name.length - a.name.length).map((o) => esc(o.name))
    const re = new RegExp(`(^|\\s)(${names.join('|')})[:：]`, 'gu')
    re.lastIndex = nameEnd
    const hits: { opt: CommandOption; nameStart: number; valueStart: number }[] = []
    for (let h = re.exec(text); h; h = re.exec(text)) {
      if (h.index < nameEnd) continue
      const nameStart = h.index + h[1].length
      hits.push({ opt: opts.find((o) => o.name === h![2])!, nameStart, valueStart: h.index + h[0].length })
    }
    hits.forEach((h, i) => {
      const valueEnd = i + 1 < hits.length ? hits[i + 1].nameStart : text.length
      segs.push({ ...h, valueEnd, value: text.slice(h.valueStart, valueEnd).trim() })
    })
  }
  return { cmd, nameEnd, segs }
}

/** 光标在哪个参数的值里 */
export function segAt(p: Parsed, caret: number): Seg | undefined {
  return p.segs.find((s) => caret >= s.valueStart && caret <= s.valueEnd)
}

export type Lookup = {
  user: (q: string) => string | undefined
  channel: (q: string) => string | undefined
  role: (q: string) => string | undefined
}

const YES = ['是', '对', '开', 'true', 'yes', 'y', '1', 'on']
const NO = ['否', '不', '关', 'false', 'no', 'n', '0', 'off']

/** 把文字里的值换成发给服务器的；出错返回给人看的话 */
export function resolveOptions(p: Parsed, lookup: Lookup): { options: { name: string; value: CommandValue }[] } | { error: string } {
  const options: { name: string; value: CommandValue }[] = []
  const seen = new Set<string>()
  for (const s of p.segs) {
    const o = s.opt, v = s.value
    if (!v) continue
    if (seen.has(o.name)) return { error: `「${o.name}」填了两次` }
    seen.add(o.name)
    const value = toValue(o, v, lookup)
    if (value === undefined) return { error: problem(o) }
    options.push({ name: o.name, value })
  }
  const missing = (p.cmd.options ?? []).find((o) => o.required && !seen.has(o.name))
  if (missing) return { error: `「${missing.name}」必须填` }
  return { options }
}

/** 问候选时顺带给机器人的「已经填好的其他参数」：认得出的才给，认不出的跳过（不报错） */
export function filledOptions(p: Parsed, lookup: Lookup, except: string): { name: string; value: CommandValue }[] {
  const out: { name: string; value: CommandValue }[] = []
  for (const s of p.segs) {
    if (s.opt.name === except || !s.value || out.some((x) => x.name === s.opt.name)) continue
    const value = toValue(s.opt, s.value, lookup)
    if (value !== undefined) out.push({ name: s.opt.name, value })
  }
  return out
}

function toValue(o: CommandOption, v: string, lookup: Lookup): CommandValue | undefined {
  if (o.choices?.length) {
    const c = o.choices.find((x) => x.name === v) ?? o.choices.find((x) => String(x.value) === v) ?? o.choices.find((x) => x.name.toLowerCase() === v.toLowerCase())
    return c?.value
  }
  switch (o.type) {
    case 'string': return v.length <= 2000 ? v : undefined
    case 'integer': return /^-?\d{1,15}$/.test(v) ? Number(v) : undefined
    case 'boolean': { const x = v.toLowerCase(); return YES.includes(x) ? true : NO.includes(x) ? false : undefined }
    case 'user': return /^<@([0-9A-Z]{26})>$/.exec(v)?.[1] ?? lookup.user(v.replace(/^@/, ''))
    case 'channel': return /^<#([0-9A-Z]{26})>$/.exec(v)?.[1] ?? lookup.channel(v.replace(/^#/, ''))
    case 'role': return /^<%([0-9A-Z]{26})>$/.exec(v)?.[1] ?? lookup.role(v.replace(/^@/, ''))
  }
}

function problem(o: CommandOption) {
  if (o.choices?.length) return `「${o.name}」只能选：${o.choices.map((c) => c.name).join('、')}`
  switch (o.type) {
    case 'integer': return `「${o.name}」要填整数`
    case 'boolean': return `「${o.name}」填「是」或「否」`
    case 'user': return `「${o.name}」找不到这个成员，从列表里选一个`
    case 'channel': return `「${o.name}」找不到这个频道，从列表里选一个`
    case 'role': return `「${o.name}」找不到这个身份组，从列表里选一个`
    default: return `「${o.name}」太长了`
  }
}

/** 参数类型的中文 */
export const TYPE_ZH: Record<CommandOption['type'], string> = { string: '文字', integer: '整数', boolean: '是/否', user: '成员', channel: '频道', role: '身份组' }
