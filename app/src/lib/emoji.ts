/*
  Unicode 表情数据（emojibase 的中文版，带中文名和关键词，搜索用）。
  数据 700 KB，第一次打开表情面板或输入 : 补全时才加载；系统字体显示不了的新表情会被过滤掉。
*/

import type { Client } from '../stoat'

export type EmojiItem = { u: string; label: string; tags: string[]; group: number }

export const GROUPS: { id: number; label: string; icon: string }[] = [
  { id: 0, label: '表情', icon: '😀' },
  { id: 1, label: '人物', icon: '👋' },
  { id: 3, label: '动物与自然', icon: '🐱' },
  { id: 4, label: '食物', icon: '🍜' },
  { id: 5, label: '旅行', icon: '🚗' },
  { id: 6, label: '活动', icon: '🎮' },
  { id: 7, label: '物品', icon: '💡' },
  { id: 8, label: '符号', icon: '❤️' },
  { id: 9, label: '旗帜', icon: '🏳️' },
]

let cache: Promise<EmojiItem[]> | null = null

export function loadEmoji(): Promise<EmojiItem[]> {
  // 英文短码（GitHub / Discord 那套：smile、thumbsup、+1、heart）也当关键词，习惯打 :smile 的人也能搜到
  cache ??= Promise.all([import('emojibase-data/zh/data.json'), import('emojibase-data/en/shortcodes/github.json')]).then(([m, sc]) => {
    const max = maxSupportedVersion()
    const codes = sc.default as Record<string, string | string[]>
    return (m.default as { hexcode: string; emoji: string; label: string; tags?: string[]; group?: number; order?: number; version: number }[])
      .filter((e) => e.group !== undefined && e.group !== 2 && e.version <= max)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((e) => ({ u: e.emoji, label: e.label, tags: [...(e.tags ?? []), ...[codes[e.hexcode] ?? []].flat()], group: e.group! }))
  })
  return cache
}

/*
  系统字体支持到哪个 Emoji 版本：用画布画每个版本的代表表情，
  画不出彩色、或者组合表情被拆成两个字的就算不支持。新版本的表情在旧 Windows 上会显示成方框。
*/
const PROBES: [number, string][] = [[11, '🥰'], [12, '🥱'], [13, '🥲'], [14, '🫠'], [15, '🫨'], [15.1, '🙂\u200d↕️'], [16, '🫩'], [17, '🫪']]
function maxSupportedVersion(): number {
  try {
    const cv = document.createElement('canvas')
    cv.width = cv.height = 40
    const ctx = cv.getContext('2d', { willReadFrequently: true })!
    // 结尾不能加 sans-serif：Mac 上会落到苹方，之后每个表情找字体都很慢（见 index.css 里苹果那份字体表）
    ctx.font = '32px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji"'
    ctx.textBaseline = 'top'
    const base = ctx.measureText('😀').width
    const ok = (ch: string) => {
      if (ctx.measureText(ch).width > base * 1.4) return false
      ctx.clearRect(0, 0, 40, 40)
      ctx.fillText(ch, 0, 0)
      const d = ctx.getImageData(0, 0, 40, 40).data
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && (Math.abs(d[i] - d[i + 1]) > 20 || Math.abs(d[i + 1] - d[i + 2]) > 20)) return true
      return false
    }
    let max = 5
    for (const [v, ch] of PROBES) { if (ok(ch)) max = v; else break }
    return max
  } catch {
    return 13
  }
}

export function searchEmoji(list: EmojiItem[], q: string, limit = 40) {
  const s = q.trim().toLowerCase()
  if (!s) return []
  const starts: EmojiItem[] = [], has: EmojiItem[] = []
  for (const e of list) {
    if (e.label.startsWith(s) || e.tags.some((t) => t.startsWith(s))) starts.push(e)
    else if (e.label.includes(s) || e.tags.some((t) => t.includes(s))) has.push(e)
    if (starts.length >= limit) break
  }
  return [...starts, ...has].slice(0, limit)
}

/* 最近用过的表情（unicode 字符，或自定义表情的 id） */
const K_RECENT = 'stoat:emoji-recent'
export function recentEmoji(): string[] {
  try { return JSON.parse(localStorage.getItem(K_RECENT) ?? '[]') } catch { return [] }
}
export function pushRecent(e: string) {
  const list = [e, ...recentEmoji().filter((x) => x !== e)].slice(0, 24)
  localStorage.setItem(K_RECENT, JSON.stringify(list))
}
export const DEFAULT_RECENT = ['👍', '😆', '🔥', '🎮', '👌', '😭', '🥳', '❤️', '😎', '🤔', '🙏', '✨']

/**
  手打完整的 :名字: 换成自定义表情 :id:（输入框和资料卡私信框共用）。
  重名时先用 serverId 这个服务器的；picked 是表情面板里点过的（名字 → id），优先用；代码块里的不动。
*/
export function customEmojiIds(c: Client, s: string, serverId?: string, picked?: Map<string, string>) {
  const byName = new Map<string, string>()
  for (const e of c.emojis.toList()) {
    const here = !!serverId && e.parent.type === 'Server' && (e.parent as { id: string }).id === serverId
    if (here || !byName.has(e.name)) byName.set(e.name, e.id)
  }
  for (const [name, id] of picked ?? []) byName.set(name, id)
  if (!byName.size) return s
  return s.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => i % 2 ? part
    : part.replace(/:([a-z0-9_]{1,32}):/g, (m, n: string) => byName.has(n) ? `:${byName.get(n)}:` : m)).join('')
}
