import { useEffect, useSyncExternalStore } from 'react'
import { useClient } from './client'
import { apiUrl } from './session'
import type { Client } from '../stoat'
import { Tip, cx } from '../ui'

/*
  实例自定义徽章（nyaasuki/stoatchat fork 的 custom_badges）。
  - 徽章定义：启动时拉一次 GET /custom/badges（不用登录）；老服务器没有这个接口就当没有徽章
  - 已知 ID（crown、anchor、ship、moon、sakura、shiba）用内置的 8bit 像素图（和原型同一套）
  - 不认识的 ID：有 icon_url 用图片，没有就画一个通用小菱形；服务器上已删掉的徽章不显示
*/

export type Fx = 'shine' | 'twinkle' | 'blink' | 'bob' | 'none'
export type Badge = { id: string; name: string; desc: string; rows: string[]; pal: Record<string, string>; fx: Fx; blink?: string }

const B = (id: string, name: string, desc: string, fx: Fx, pal: Record<string, string>, rows: string[]): Badge => ({ id, name, desc, fx, pal, rows })

export const builtin: Badge[] = [
  B('crown', '管理员', '服务器管理员', 'twinkle', { g: '#f2b632', y: '#ffe08a', r: '#e0567a', d: '#a9701b' }, [
    '............',
    '............',
    '..y...y...y.',
    '..g...g...g.',
    '..gg.ggg.gg.',
    '..ggggggggg.',
    '..grggyggrg.',
    '..ggggggggg.',
    '..ddddddddd.',
    '............',
    '............',
    '............',
  ]),
  B('anchor', '舰长', '带队开黑的人', 'shine', { b: '#3b6bb0', l: '#8fb6ea' }, [
    '.....bb.....',
    '....b..b....',
    '.....bb.....',
    '..bbbbbbbb..',
    '.....bb.....',
    '.....bb.....',
    '.b...bb...b.',
    '.bb..bb..bb.',
    '..bb.bb.bb..',
    '...bbbbbb...',
    '....bbbb....',
    '............',
  ]),
  B('ship', '驱逐舰', '舰队一员', 'bob', { k: '#5b5550', r: '#e0567a', w: '#ffffff', b: '#7cc6e8' }, [
    '............',
    '.....k......',
    '.....kk.....',
    '.....kkk....',
    '.....k......',
    '...kkkkk....',
    'rrrrrrrrrrrr',
    '.rrwrrwrrrr.',
    '..rrrrrrrr..',
    'b.bb.bb.bb.b',
    '............',
    '............',
  ]),
  B('moon', '夜猫子', '凌晨还在线', 'twinkle', { p: '#b79cf0', d: '#7a5bc8' }, [
    '............',
    '....ppp.....',
    '...ppd......',
    '..ppd.......',
    '..pp........',
    '..pp........',
    '..pp........',
    '..ppd.......',
    '...ppd......',
    '....ppppp...',
    '............',
    '............',
  ]),
  B('sakura', '樱花', '为粉红糖设计的专属徽章', 'twinkle', { o: '#f08cab', l: '#fff4f7', m: '#ffc9d8', d: '#e0567a' }, [
    '...............',
    '......o.o......',
    '.....ololo.....',
    '.....olllo.....',
    '..oo.olllo.oo..',
    '..ololllllolo..',
    '.ollllmmmllllo.',
    '.olllmdddmlllo.',
    '..oolmmdmmloo..',
    '....olmmmlo....',
    '...olllolllo...',
    '..olllo.olllo..',
    '...ollo.ollo...',
    '....oo...oo....',
    '...............',
  ]),
  B('shiba', '柴犬', '为狗子设计的专属徽章', 'bob', { o: '#e8964a', i: '#f6b8c6', w: '#fff6ea', k: '#3a2f2b', c: '#f7a6b9' }, [
    '............',
    '.oo......oo.',
    '.oio....oio.',
    '.oiioooooio.',
    '.oooooooooo.',
    'oooooooooooo',
    'oowkoooowkoo',
    'owwwwwwwwwwo',
    'owcwwkkwwcwo',
    '.owwwwwwwwo.',
    '..oowwwwoo..',
    '............',
  ]),
]


/** 没有内置图也没有图片的徽章用这个 */
const fallback = (id: string, name: string, desc: string): Badge => B(id, name, desc, 'shine', { r: '#e0567a', l: '#f6a3b8' }, [
  '............',
  '.....rr.....',
  '....rllr....',
  '...rllllr...',
  '..rllrrllr..',
  '.rllrrrrllr.',
  '.rllrrrrllr.',
  '..rllrrllr..',
  '...rllllr...',
  '....rllr....',
  '.....rr.....',
  '............',
])

/* ---------- 服务器上的徽章定义 ---------- */

export type ServerBadge = { _id: string; name: string; description?: string; icon_url?: string; order?: number }

let defs: { instance: string; list: ServerBadge[]; at: number } | null = null
let loading: string | null = null
const subs = new Set<() => void>()

async function load(instance: string, force = false) {
  if (loading === instance || (!force && defs?.instance === instance)) return
  loading = instance
  try {
    const res = await fetch(apiUrl(instance) + '/custom/badges')
    const list = res.ok ? ((await res.json()) as ServerBadge[]) : []
    defs = { instance, list: Array.isArray(list) ? list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : [], at: Date.now() }
  } catch {
    if (defs?.instance !== instance) defs = { instance, list: [], at: Date.now() }
  } finally {
    loading = null
    subs.forEach((f) => f())
  }
}

/**
  调管理接口（新建 / 改 / 删徽章，发 / 收回）。stoat-api 只给它认识的路径带请求体，/custom/... 这些它不认识，
  会发一个空的 {}，所以这里自己发。出错时和 stoat-api 一样抛响应正文，errorText 能读。
*/
export async function badgeApi(c: Client, method: 'PUT' | 'DELETE', path: string, body?: unknown) {
  const api = c.api as unknown as { baseURL: string; config: { headers?: Record<string, string> } }
  const res = await fetch(api.baseURL + path, {
    method,
    headers: { ...(api.config.headers ?? {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = res.status === 204 ? '' : await res.text()
  if (!res.ok) throw text || { type: String(res.status) }
  return text ? JSON.parse(text) : null
}

/** 重新拉一次（管理员改了徽章以后）；拉到之前照旧显示原来的 */
export function reloadBadges() { if (defs) return load(defs.instance, true) }

/** 服务器上的徽章定义（按顺序）；还没拉到是 null */
export function useBadgeDefs() {
  const { instance } = useClient()
  useEffect(() => { void load(instance) }, [instance])
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => defs)?.list ?? null
}

/*
  管理员画的像素徽章存在 icon_url 的 # 后面（服务器只有 name、description、icon_url、order 四个字段，icon_url 要是 https，最长 512）：
  https://<实例>/custom/badges/<id>#stoatpx1:<特效>:<闪烁的颜色键或 ->:<键+六位颜色>…:<行/行/…>
  12×12 的图大约 300 字。别的客户端不认识这个地址，就当没有图标。
*/
const PX = /#stoatpx1:(shine|twinkle|blink|bob|none):([a-z-]):((?:[a-z][0-9a-f]{6})*):([.a-z/]+)$/

export function encodePixel(base: string, b: Pick<Badge, 'rows' | 'pal' | 'fx' | 'blink'>) {
  const used = new Set(b.rows.join(''))
  const pal = Object.entries(b.pal).filter(([k]) => used.has(k)).map(([k, c]) => k + c.replace('#', '').toLowerCase()).join('')
  return `${base}#stoatpx1:${b.fx}:${b.blink ?? '-'}:${pal}:${b.rows.join('/')}`
}

export function decodePixel(url: string | undefined, id: string, name: string, desc: string): Badge | null {
  const m = url ? PX.exec(url) : null
  if (!m) return null
  const pal: Record<string, string> = {}
  for (let i = 0; i < m[3].length; i += 7) pal[m[3][i]] = '#' + m[3].slice(i + 1, i + 7)
  const rows = m[4].split('/')
  if (!rows.length || rows.some((r) => r.length !== rows.length)) return null
  return { id, name, desc, rows, pal, fx: m[1] as Fx, ...(m[2] !== '-' ? { blink: m[2] } : {}) }
}

export type Shown = { id: string; name: string; desc: string; pixel?: Badge; img?: string }

/** 一个徽章定义要怎么画：内置的 ID 用内置图，管理员画的解开像素，其他有图片用图片，都没有画个小菱形 */
export function artOf(b: ServerBadge): Shown {
  const desc = b.description ?? ''
  const known = builtin.find((x) => x.id === b._id)
  const drawn = known ? null : decodePixel(b.icon_url, b._id, b.name, desc)
  return {
    id: b._id, name: b.name, desc,
    pixel: known ? { ...known, name: b.name, desc } : drawn ?? (b.icon_url ? undefined : fallback(b._id, b.name, desc)),
    img: known || drawn ? undefined : b.icon_url,
  }
}

/** 把用户身上的徽章 ID 换成要画的东西，按服务器的顺序排 */
export function useBadgeList(ids: string[] | undefined): Shown[] {
  const list = useBadgeDefs()
  // 徽章定义改了不推送：看到不认识的 ID，过一分钟以上就再拉一次
  const unknown = !!list && !!ids?.some((id) => !list.some((b) => b._id === id))
  useEffect(() => { if (unknown && defs && Date.now() - defs.at > 60_000) void reloadBadges() }, [unknown])
  if (!ids?.length || !list) return []
  return list.filter((b) => ids.includes(b._id)).map(artOf)
}

/* ---------- 渲染 ---------- */

const GOLD = '#f5b40a'
const GOLD_D = '#c98a00'

/** 十字星：白芯金边，从一个点长成大十字再收回，然后停一会儿（11 帧，2.2 秒） */
function sparkle(c: number, r: number) {
  const P = (x: number, y: number, fill: string) => `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${fill}"/>`
  const frame = (on: number[]) => `<animate attributeName="opacity" values="${on.join(';')}" dur="2.2s" repeatCount="indefinite" calcMode="discrete"/>`
  const plus = (d: number, fill: string) => P(c - d, r, fill) + P(c + d, r, fill) + P(c, r - d, fill) + P(c, r + d, fill)
  return '<g>'
    + `<g opacity="0">${P(c, r, '#fff')}${plus(1, GOLD)}${frame([1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0])}</g>`
    + `<g opacity="0">${P(c, r, '#fff')}${plus(1, '#fff')}${plus(2, GOLD)}${P(c - 1, r - 1, GOLD)}${P(c + 1, r - 1, GOLD)}${P(c - 1, r + 1, GOLD)}${P(c + 1, r + 1, GOLD)}${frame([0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0])}</g>`
    + `<g opacity="0">${P(c, r, '#fff')}${plus(1, '#fff')}${plus(2, GOLD)}${plus(3, GOLD_D)}${frame([0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])}</g>`
    + '</g>'
}

/*
  像素徽章画成一张 SVG 图片（data URL），每种徽章只生成一次。
  以前每个徽章是几百个 <rect>，消息多的时候一屏几万个节点，切频道明显变慢；
  做成 <img> 以后一条消息只多一个节点，动画（SMIL）在图片里照样会动。
*/
const svgCache = new Map<string, string>()
function badgeUrl(b: Badge) {
  // 按内容缓存：管理员改了图，同一个 ID 也要重新画
  const key = `${b.fx}|${b.blink ?? ''}|${JSON.stringify(b.pal)}|${b.rows.join('/')}`
  const hit = svgCache.get(key)
  if (hit) return hit
  const N = b.rows.length // 一般 12×12，樱花这种细节多的用 15×15
  const byColour = new Map<string, string>()
  let all = ''
  b.rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (!b.pal[ch]) return
    const d = `M${x} ${y}h1.02v1.02h-1.02z`
    byColour.set(ch, (byColour.get(ch) ?? '') + d)
    all += d
  }))
  const blink = b.blink ?? 'r'
  const paths = [...byColour].map(([ch, d]) => `<path fill="${b.pal[ch]}" d="${d}">${b.fx === 'blink' && ch === blink ? '<animate attributeName="opacity" values="1;1;.15;.15" dur="1s" repeatCount="indefinite" calcMode="discrete"/>' : ''}</path>`).join('')
  // 一道斜向白光按像素一格一格扫过，然后停一会儿
  const shine = b.fx === 'shine'
    ? `<defs><clipPath id="c"><path d="${all}"/></clipPath></defs><g clip-path="url(#c)"><polygon points="0,0 2,0 -2,12 -4,12" fill="#fff" opacity=".75"><animateTransform attributeName="transform" type="translate" dur="2.4s" repeatCount="indefinite" calcMode="discrete" values="${[...[-2, 0, 2, 4, 6, 8, 10, 12, 14, 16].map((x) => x + ' 0'), ...Array(12).fill('18 0')].join(';')}"/></polygon></g>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges">${paths}${shine}${b.fx === 'twinkle' ? sparkle(N - 3, 2) : ''}</svg>`
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  svgCache.set(key, url)
  return url
}

export function PixelBadge({ b, size = 16 }: { b: Badge; size?: number }) {
  return <img src={badgeUrl(b)} alt={b.name} width={size} height={size} draggable={false} className={cx('inline-block shrink-0', b.fx === 'bob' && 'px-bob')} />
}

/*
  消息的名字那一行窄于 260 时（最小窗口开着置顶 / 搜索面板）：徽章只用名字和时间剩下的地方，放不下的换到第二行被裁掉，
  露出来的都是完整的。空的 before 占住第一行，不然连一个都放不下时会露半个。上下多留 3 像素，会上下跳的徽章不被裁
*/
const FIT = "@max-[260px]/head:-my-[3px] @max-[260px]/head:h-[calc(var(--bs)+6px)] @max-[260px]/head:max-w-max @max-[260px]/head:min-w-0 @max-[260px]/head:flex-1 @max-[260px]/head:flex-wrap @max-[260px]/head:content-start @max-[260px]/head:gap-y-2 @max-[260px]/head:overflow-hidden @max-[260px]/head:py-[3px] @max-[260px]/head:before:-mr-1 @max-[260px]/head:before:h-(--bs) @max-[260px]/head:before:w-0 @max-[260px]/head:before:content-['']"

/** 名字后面那一串徽章，悬停显示名字和说明。fit：放在 @container/head 的一行里，窄了先收徽章、留住名字 */
export function UserBadges({ ids, size = 16, fit }: { ids?: string[]; size?: number; fit?: boolean }) {
  const list = useBadgeList(ids)
  if (!list.length) return null
  return (
    <span className={cx('inline-flex shrink-0 items-center gap-1', fit && FIT)} style={fit ? { '--bs': `${size}px` } as React.CSSProperties : undefined}>
      {list.map((b) => (
        <Tip key={b.id} label={b.desc ? `${b.name} · ${b.desc}` : b.name}>
          {b.pixel ? <PixelBadge b={b.pixel} size={size} /> : <img src={b.img} alt={b.name} width={size} height={size} className="inline-block shrink-0 object-contain [image-rendering:pixelated]" />}
        </Tip>
      ))}
    </span>
  )
}
