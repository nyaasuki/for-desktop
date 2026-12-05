import { useEffect, useSyncExternalStore } from 'react'
import { useClient } from './client'
import { apiUrl } from './session'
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

let defs: { instance: string; list: ServerBadge[] } | null = null
let loading: string | null = null
const subs = new Set<() => void>()

async function load(instance: string) {
  if (loading === instance || defs?.instance === instance) return
  loading = instance
  try {
    const res = await fetch(apiUrl(instance) + '/custom/badges')
    const list = res.ok ? ((await res.json()) as ServerBadge[]) : []
    defs = { instance, list: Array.isArray(list) ? list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) : [] }
  } catch {
    defs = { instance, list: [] }
  } finally {
    loading = null
    subs.forEach((f) => f())
  }
}

/** 重新拉一次（管理员改了徽章以后） */
export function reloadBadges() { const i = defs?.instance; defs = null; if (i) void load(i) }

function useDefs() {
  const { instance } = useClient()
  useEffect(() => { void load(instance) }, [instance])
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => defs)
}

type Shown = { id: string; name: string; desc: string; pixel?: Badge; img?: string }

/** 把用户身上的徽章 ID 换成要画的东西，按服务器的顺序排 */
export function useBadgeList(ids: string[] | undefined): Shown[] {
  const d = useDefs()
  if (!ids?.length || !d) return []
  return d.list.filter((b) => ids.includes(b._id)).map((b) => {
    const known = builtin.find((x) => x.id === b._id)
    return {
      id: b._id, name: b.name, desc: b.description ?? '',
      pixel: known ?? (b.icon_url ? undefined : fallback(b._id, b.name, b.description ?? '')),
      img: known ? undefined : b.icon_url,
    }
  })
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
  const hit = svgCache.get(b.id)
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
  svgCache.set(b.id, url)
  return url
}

export function PixelBadge({ b, size = 16 }: { b: Badge; size?: number }) {
  return <img src={badgeUrl(b)} alt={b.name} width={size} height={size} draggable={false} className={cx('inline-block shrink-0', b.fx === 'bob' && 'px-bob')} />
}

/** 名字后面那一串徽章，悬停显示名字和说明 */
export function UserBadges({ ids, size = 16 }: { ids?: string[]; size?: number }) {
  const list = useBadgeList(ids)
  if (!list.length) return null
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {list.map((b) => (
        <Tip key={b.id} label={b.desc ? `${b.name} · ${b.desc}` : b.name}>
          {b.pixel ? <PixelBadge b={b.pixel} size={size} /> : <img src={b.img} alt={b.name} width={size} height={size} className="inline-block shrink-0 object-contain [image-rendering:pixelated]" />}
        </Tip>
      ))}
    </span>
  )
}
