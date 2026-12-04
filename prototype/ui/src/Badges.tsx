import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Eraser, Plus, RotateCcw } from 'lucide-react'
import { people } from './data'
import { Avatar, Tip, cx, nameInk } from './ui'
import { Dropdown, Seg } from './Settings'

/*
  8bit 像素徽章：每个徽章是 12×12 的像素图（字符矩阵 + 调色板）+ 一种小特效。
  特效：shine 一道白光扫过 / twinkle 角上白芯金边的十字星 / blink 指定颜色的像素闪烁 / bob 上下跳一格 / none
  真实客户端里：徽章定义存在服务器上（像素数据很小，一个徽章不到 200 字节），管理员可以画、可以发给成员。
*/

export type Fx = 'shine' | 'twinkle' | 'blink' | 'bob' | 'none'
export type Badge = { id: string; name: string; desc: string; rows: string[]; pal: Record<string, string>; fx: Fx; blink?: string }

const B = (id: string, name: string, desc: string, fx: Fx, pal: Record<string, string>, rows: string[]): Badge => ({ id, name, desc, fx, pal, rows })

const builtin: Badge[] = [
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

/* ---------- 简单的全局状态：管理员画的徽章、谁戴了哪些徽章 ---------- */

let state = {
  badges: builtin,
  owned: { me: ['crown'], yuki: ['anchor', 'sakura'], shigure: ['ship'], yuudachi: ['moon', 'shiba'], hibiki: ['ship'], ikazuchi: [] } as Record<string, string[]>,
}
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
export function useBadges() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)
}
function addBadge(b: Badge, to: string) {
  state = { badges: [...state.badges, b], owned: { ...state.owned, [to]: [...(state.owned[to] ?? []), b.id] } }
  emit()
}

/* ---------- 渲染 ---------- */

const GOLD = '#f5b40a'
const GOLD_D = '#c98a00'

/** 十字星：白芯金边，从一个点长成大十字再收回，然后停一会儿（11 帧，2.2 秒） */
function Sparkle({ c, r }: { c: number; r: number }) {
  const P = (x: number, y: number, fill: string) => <rect key={x + '-' + y + fill} x={x} y={y} width={1.02} height={1.02} fill={fill} />
  const frame = (on: number[]) => <animate attributeName="opacity" values={on.join(';')} dur="2.2s" repeatCount="indefinite" calcMode="discrete" />
  const plus = (d: number, fill: string) => [P(c - d, r, fill), P(c + d, r, fill), P(c, r - d, fill), P(c, r + d, fill)]
  return (
    <g>
      <g opacity="0">{P(c, r, '#fff')}{plus(1, GOLD)}{frame([1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0])}</g>
      <g opacity="0">{P(c, r, '#fff')}{plus(1, '#fff')}{plus(2, GOLD)}{[P(c - 1, r - 1, GOLD), P(c + 1, r - 1, GOLD), P(c - 1, r + 1, GOLD), P(c + 1, r + 1, GOLD)]}{frame([0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0])}</g>
      <g opacity="0">{P(c, r, '#fff')}{plus(1, '#fff')}{plus(2, GOLD)}{plus(3, GOLD_D)}{frame([0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])}</g>
    </g>
  )
}

export function PixelBadge({ b, size = 16 }: { b: Badge; size?: number }) {
  const uid = useId().replace(/:/g, '')
  const N = b.rows.length // 一般 12×12，樱花这种细节多的用 15×15
  const cells: { x: number; y: number; c: string }[] = []
  b.rows.forEach((row, y) => [...row].forEach((ch, x) => { if (b.pal[ch]) cells.push({ x, y, c: ch }) }))
  const rects = cells.map(({ x, y, c }) => (
    <rect key={x + '-' + y} x={x} y={y} width={1.02} height={1.02} fill={b.pal[c]}>
      {b.fx === 'blink' && c === (b.blink ?? 'r') && <animate attributeName="opacity" values="1;1;.15;.15" dur="1s" repeatCount="indefinite" calcMode="discrete" />}
    </rect>
  ))
  return (
    <svg viewBox={`0 0 ${N} ${N}`} width={size} height={size} shapeRendering="crispEdges" className={cx('inline-block shrink-0', b.fx === 'bob' && 'px-bob')} aria-label={b.name}>
      <defs>
        <clipPath id={'c' + uid}>{cells.map(({ x, y }) => <rect key={x + '-' + y} x={x} y={y} width={1.02} height={1.02} />)}</clipPath>
      </defs>
      {rects}
      {b.fx === 'shine' && (
        <g clipPath={`url(#c${uid})`}>
          {/* 一道斜向白光按像素一格一格扫过，然后停一会儿 */}
          <polygon points="0,0 2,0 -2,12 -4,12" fill="#fff" opacity=".75">
            <animateTransform attributeName="transform" type="translate" dur="2.4s" repeatCount="indefinite" calcMode="discrete"
              values={[...[-2, 0, 2, 4, 6, 8, 10, 12, 14, 16].map((x) => x + ' 0'), ...Array(12).fill('18 0')].join(';')} />
          </polygon>
        </g>
      )}
      {b.fx === 'twinkle' && <Sparkle c={N - 3} r={2} />}
    </svg>
  )
}

/** 一个人戴的所有徽章，悬停显示名字 */
export function UserBadges({ id, size = 16 }: { id: string; size?: number }) {
  const { badges, owned } = useBadges()
  const list = (owned[id] ?? []).map((bid) => badges.find((b) => b.id === bid)!).filter(Boolean)
  if (!list.length) return null
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {list.map((b) => <Tip key={b.id} label={`${b.name} · ${b.desc}`}><PixelBadge b={b} size={size} /></Tip>)}
    </span>
  )
}

/* ---------- 服务器设置里的徽章页 ---------- */

const palette = ['#e0567a', '#ff3b5c', '#f2902f', '#ffcf3f', '#3aa57a', '#7cc6e8', '#3b6bb0', '#b79cf0', '#4a4240', '#ffffff']
const keys = 'abcdefghij'
const fxLabel: Record<Fx, string> = { shine: '闪光', twinkle: '星星', blink: '闪烁', bob: '跳动', none: '无' }

function Editor() {
  const blank = () => Array.from({ length: 12 }, () => '.'.repeat(12))
  const [rows, setRows] = useState<string[]>(() => {
    const r = blank()
    // 默认画一颗心，方便直接改
    const heart = ['............', '............', '..aa...aa...', '.aaaa.aaaa..', '.aajaaaaaa..', '.aaaaaaaaa..', '..aaaaaaa...', '...aaaaa....', '....aaa.....', '.....a......', '............', '............']
    return heart.length ? heart : r
  })
  const [color, setColor] = useState(0)
  const [erase, setErase] = useState(false)
  const [fx, setFx] = useState<Fx>('shine')
  const [name, setName] = useState('小心心')
  const [to, setTo] = useState('岛风')
  const [saved, setSaved] = useState(false)
  const down = useRef(false)
  const pal = Object.fromEntries(palette.map((c, i) => [keys[i], c]))
  const paint = (x: number, y: number) => setRows((rs) => rs.map((r, j) => j !== y ? r : r.slice(0, x) + (erase ? '.' : keys[color]) + r.slice(x + 1)))
  const preview: Badge = { id: 'draft', name, desc: '自定义', rows, pal, fx, blink: 'b' }
  const save = () => {
    const target = Object.values(people).find((p) => p.name === to)!.id
    addBadge({ ...preview, id: 'c' + Date.now(), desc: '自定义徽章' }, target)
    setSaved(true); setTimeout(() => setSaved(false), 1600)
  }
  return (
    <div className="flex gap-6">
      <div>
        <div className="lcd grid w-fit grid-cols-12 gap-px rounded-[16px] p-3 select-none" onMouseLeave={() => (down.current = false)} onMouseUp={() => (down.current = false)}>
          {rows.flatMap((r, y) => [...r].map((ch, x) => (
            <span key={x + '-' + y} onMouseDown={() => { down.current = true; paint(x, y) }} onMouseEnter={() => down.current && paint(x, y)}
              className="block size-[22px] cursor-crosshair rounded-[3px] transition-colors hover:ring-2 hover:ring-rose/40"
              style={{ background: pal[ch] ?? 'rgb(60 50 40 / .06)' }} />
          )))}
        </div>
        <div className="mt-3 flex items-center gap-1.5">
          {palette.map((c, i) => (
            <button key={c} onClick={() => { setColor(i); setErase(false) }} className={cx('size-6 rounded-[6px] ring-1 ring-black/10', !erase && color === i && 'ring-2 ring-ink ring-offset-2 ring-offset-[#fbfaf8]')} style={{ background: c }} />
          ))}
          <span className="mx-1 h-5 w-px bg-[#e3e0db]" />
          <button aria-label="橡皮擦" onClick={() => setErase(!erase)} className={cx('grid size-7 place-items-center rounded-[8px]', erase ? 'bg-rose-soft text-rose-deep' : 'text-sub hover:bg-black/[0.05]')}><Eraser size={15} /></button>
          <button aria-label="清空" onClick={() => setRows(blank())} className="grid size-7 place-items-center rounded-[8px] text-sub hover:bg-black/[0.05]"><RotateCcw size={15} /></button>
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-4">
        <div className="raised flex items-center gap-5 rounded-[18px] p-4">
          <PixelBadge b={preview} size={48} />
          <PixelBadge b={preview} size={24} />
          <div className="flex items-center gap-1.5 text-[14px] font-bold text-rose-deep">岛风<PixelBadge b={preview} size={16} /></div>
        </div>
        <label className="block"><span className="mb-1.5 block text-[13px] font-semibold text-sub">徽章名字</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className="well h-10 w-full rounded-[12px] px-3 text-[14px] outline-none focus:shadow-[0_0_0_2px_#f0b7c6]" /></label>
        <div><span className="mb-1.5 block text-[13px] font-semibold text-sub">特效</span>
          <Seg value={fx} set={(v) => setFx(v as Fx)} options={(Object.keys(fxLabel) as Fx[]).map((k) => ({ v: k, label: fxLabel[k] }))} />
          <div className="mt-1.5 text-[12px] text-faint">“闪烁”会让红色（第二个颜色）的像素一闪一闪。</div>
        </div>
        <div><span className="mb-1.5 block text-[13px] font-semibold text-sub">发给</span>
          <div className="w-[220px]"><Dropdown value={to} set={setTo} options={Object.values(people).map((p) => p.name)} /></div></div>
        <div className="flex items-center gap-3">
          <motion.button whileTap={{ scale: 0.96 }} onClick={save} className="flex h-10 items-center gap-1.5 rounded-[12px] bg-rose px-4 text-[13px] font-semibold text-white"><Plus size={15} />保存并发放</motion.button>
          <AnimatePresence>{saved && <motion.span initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="text-[13px] font-semibold text-mint">已发给 {to}，去聊天里看看</motion.span>}</AnimatePresence>
        </div>
      </div>
    </div>
  )
}

export function BadgesPage() {
  const { badges, owned } = useBadges()
  return (
    <>
      <div className="mb-6 grid grid-cols-3 gap-3">
        {badges.map((b) => {
          const holders = Object.entries(owned).filter(([, l]) => l.includes(b.id)).map(([id]) => people[id])
          return (
            <motion.div key={b.id} layout initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="raised flex items-center gap-3 rounded-[16px] p-3">
              <div className="lcd grid size-14 place-items-center rounded-[12px]"><PixelBadge b={b} size={36} /></div>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="text-[13.5px] font-bold">{b.name}</div>
                <div className="mt-0.5 line-clamp-2 text-[11.5px] text-faint">{b.desc} · {fxLabel[b.fx]}</div>
                <div className="mt-1.5 flex">{holders.map((p, i) => <span key={p.id} className={cx('rounded-full ring-2 ring-[#fbfaf8]', i > 0 && '-ml-1.5')}><Avatar p={p} size={18} /></span>)}</div>
              </div>
            </motion.div>
          )
        })}
      </div>
      <div className="mb-3 font-mono text-[11px] font-semibold tracking-wider text-faint">画一个新徽章 · 12×12 像素，按住拖动可以连续涂</div>
      <Editor />
      <div className="mt-6 text-[12px] leading-relaxed text-faint">名字颜色示例：<span className="font-semibold" style={{ color: nameInk.me }}>岛风</span>。真实客户端里徽章存在服务器上，网页端和手机端也能看到。</div>
    </>
  )
}
