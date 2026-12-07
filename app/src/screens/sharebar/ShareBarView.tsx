import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronUp, Volume2 } from 'lucide-react'
import { clock } from '../../ui'

/*
  共享中的小条：屏幕顶部居中，单独一个透明小窗口（不进任务栏、不抢焦点、不会被共享出去）。
  展开：红点 · 正在共享 · 共享的东西 · 时长 · 停止 · 收起；收起后只剩红点和时长，点一下再展开。

  展开 ↔ 收起像 iPhone 灵动岛：胶囊的宽高带一点回弹地伸缩，里面的内容一边淡出一边淡入。
  两种样子各自先在看不见的地方按完整宽度量好（w-max，不受窗口宽度限制），胶囊只在这两个尺寸之间动画；
  两层内容都按自己的完整宽度居中摆在胶囊里，胶囊比内容窄时两边被裁掉，所以变大时像是从中间「撑开」。
*/

/**
  chain：多窗口顺序切换时才有。index 从 1 数，现在共享的是第几个；0 = 一个都没开着，在等。
  phase：switched = 刚换了窗口（小条自己展开 3 秒，字样换成「已切换到」）；waiting = 都关了在等，stopAt 到点自动停止
*/
export type ShareBarChain = {
  index: number; total: number; phase: 'live' | 'switched' | 'waiting'; stopAt?: number
  /** 在等的原因：closed 都关了 / minimized 开着的都最小化了 / unusable 开着的换不过去（宽高比超出服务器范围、打不开） */
  why?: 'closed' | 'minimized' | 'unusable'
}

/** 等待时小条上的说法（都不超过五个字，加上倒计时放得下）。total = 1 是只共享一个窗口 */
const WHY_TEXT = { closed: '都关了', minimized: '都最小化了', unusable: '换不过去' } as const
const WHY_ONE = { closed: '窗口关了', minimized: '最小化了', unusable: '抓不到画面' } as const
export type ShareBarState = { name: string; kind: 'window' | 'screen'; audio: boolean; since: number; collapsed: boolean; chain?: ShareBarChain }
export type Size = { w: number; h: number }
export type IslandSizes = { full: Size; dot: Size }

/** 胶囊伸缩用的弹簧（阻尼比 0.74，略微回弹一下就停），采样成 CSS linear() */
const SPRING = (() => {
  const z = 0.74, w = 13.6, n = 40, T = 0.56
  const wd = w * Math.sqrt(1 - z * z)
  const pts: string[] = []
  for (let i = 0; i <= n; i++) {
    const t = (T * i) / n
    const v = i === n ? 1 : 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t))
    pts.push(v.toFixed(4))
  }
  return `linear(${pts.join(', ')})`
})()
export const MORPH_MS = 560

/** 宽度往上取到「物理像素是偶数」：胶囊在窗口里居中时左右边缘都落在整像素上，不发虚 */
const evenPx = (v: number) => {
  const d = window.devicePixelRatio || 1
  return (Math.ceil((v * d) / 2 - 1e-6) * 2) / d
}

function Dot({ waiting }: { waiting?: boolean }) {
  // 等窗口的时候没在往外发新画面：黄点、不闪
  return (
    <span className="relative grid size-4 shrink-0 place-items-center">
      {!waiting && <span className="absolute size-2 animate-ping rounded-full bg-rose/60" />}
      <span className={waiting ? 'relative size-2 rounded-full bg-amber' : 'relative size-2 rounded-full bg-rose'} />
    </span>
  )
}

/** 第几个 / 一共几个。固定 32×20：左边缘离胶囊左边 92（没声音）或 108（有声音），顶 12，都是 4 的倍数，125%/175% 下不发虚 */
function Index({ c }: { c: ShareBarChain }) {
  return (
    <span aria-label={c.index ? `第 ${c.index} 个，共 ${c.total} 个` : `${c.total} 个都没开着`}
      className="grid h-5 w-8 shrink-0 place-items-center rounded-full bg-shade/[0.07] font-mono text-[10.5px] leading-none font-bold text-sub tabular-nums">
      {c.index}/{c.total}
    </span>
  )
}

function FullRow({ s, time, now, onStop, onToggle }: { s: ShareBarState; time: string; now: number; onStop?: () => void; onToggle?: () => void }) {
  const c = s.chain
  const waiting = c?.phase === 'waiting'
  // 三种字样都是四个汉字（4em = 50），后面的图标位置不变
  const label = waiting ? '等待窗口' : c?.phase === 'switched' ? '已切换到' : '正在共享'
  // 等的时候不显示共享了多久，把地方让给「多久以后自动停」
  const why = (c?.total === 1 ? WHY_ONE : WHY_TEXT)[c?.why ?? 'closed']
  const name = waiting ? (c?.stopAt ? `${why}，${clock(Math.max(0, c.stopAt - now))} 后自动停止` : `${why}，打开一个就继续`) : s.name
  /*
    高分屏对齐：小条上边离窗口顶 4，胶囊高 36，图标都垂直居中，图标顶 = 4 + 18 − 图标高/2。
    要在 125%/175% 下也落在整像素上，这个数得是 4 的倍数：声音图标 12（顶 16）、收起箭头 20（顶 12，框 28 差 8 是偶数）。
    声音图标跟在「正在共享」后面（四个汉字正好 4em = 50），离左边 10+16+8+50+4 = 88，同样是 4 的倍数；
    放在名字后面的话名字宽度是小数，图标就会落在半像素上。收起箭头离右边 4 + 4 = 8。
  */
  return (
    <div className="flex h-9 items-center gap-2 pr-1 pl-2.5 text-ink">
      <Dot waiting={waiting} />
      <span className="shrink-0 text-[12.5px] font-bold whitespace-nowrap">{label}</span>
      {s.audio && !waiting && <Volume2 size={12} className="-ml-1 shrink-0 text-faint" aria-label="含声音" />}
      {c && c.total > 1 && <Index c={c} />}
      {/* 名字太长先省略。flex-1：胶囊宽度取整多出来的零点几像素给名字，右边的时长、停止、收起贴着右边，也在整像素上 */}
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-sub">{name}</span>
      {!waiting && <span className="shrink-0 font-mono text-[11.5px] font-semibold text-faint tabular-nums">{time}</span>}
      <button type="button" onClick={onStop} className="h-7 shrink-0 rounded-full bg-rose px-3 text-[12px] font-bold whitespace-nowrap text-white hover:brightness-105">停止</button>
      <button type="button" onClick={onToggle} aria-label="收起" title="收起"
        className="grid size-7 shrink-0 place-items-center rounded-full text-faint hover:bg-black/[0.05] hover:text-ink">
        <ChevronUp size={20} strokeWidth={1.75} />
      </button>
    </div>
  )
}

function DotRow({ s, time, now }: { s: ShareBarState; time: string; now: number }) {
  const c = s.chain
  // 等的时候显示倒计时
  if (c?.phase === 'waiting' && c.stopAt) time = clock(Math.max(0, c.stopAt - now))
  return (
    <div className="flex h-7 items-center gap-1.5 pr-3 pl-2 text-ink">
      <Dot waiting={c?.phase === 'waiting'} />
      {/* 收起时只用字，不带底色：这里的位置跟着时长的宽度走，带底色的小块会落在半像素上 */}
      {c && c.total > 1 && <span className="font-mono text-[11px] leading-none font-semibold text-faint tabular-nums">{c.index}/{c.total}</span>}
      <span className="font-mono text-[11.5px] leading-none font-semibold tabular-nums">{time}</span>
    </div>
  )
}

/** 一层内容：按自己的宽度在胶囊里居中；不是当前这层时淡出、略缩小、微微模糊，也点不到 */
function Layer({ on, size, children }: { on: boolean; size: Size; children: ReactNode }) {
  return (
    <div inert={!on} aria-hidden={!on}
      className="absolute top-1/2 left-1/2 motion-reduce:!transition-none"
      style={{
        width: size.w,
        height: size.h,
        transform: `translate(-50%, -50%) scale(${on ? 1 : 0.9})`,
        opacity: on ? 1 : 0,
        filter: on ? 'none' : 'blur(3px)',
        // 出去的快，进来的等胶囊撑开一点再出现
        transition: on
          ? 'opacity 260ms ease-out 130ms, transform 420ms cubic-bezier(.2,.9,.3,1.15) 90ms, filter 260ms ease-out 130ms'
          : 'opacity 150ms ease-in, transform 220ms ease-in, filter 150ms ease-in',
      }}>
      {children}
    </div>
  )
}

/**
  灵动岛式的小条。collapsed 决定显示哪种样子；两种样子量好的尺寸通过 onSizes 报出去（窗口要按它裁能点的区域）。
  鼠标进出只算胶囊本身，不算周围透明的地方。
*/
export function ShareIsland({ s, now, collapsed, onStop, onToggle, onSizes, onHover }: {
  s: ShareBarState
  now: number
  collapsed: boolean
  onStop: () => void
  onToggle: () => void
  onSizes?: (z: IslandSizes) => void
  onHover?: (h: boolean) => void
}) {
  const time = clock(now - s.since)
  const mFull = useRef<HTMLDivElement>(null)
  const mDot = useRef<HTMLDivElement>(null)
  const [sizes, setSizes] = useState<IslandSizes | null>(null)
  const report = useRef(onSizes)
  report.current = onSizes

  // 量两种样子的完整大小；时长多一位、名字变了都会重新量，胶囊跟着平滑变
  useLayoutEffect(() => {
    const a = mFull.current, b = mDot.current
    if (!a || !b) return
    let last = ''
    const measure = () => {
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect()
      const z = { full: { w: evenPx(ra.width), h: ra.height }, dot: { w: evenPx(rb.width), h: rb.height } }
      const key = JSON.stringify(z)
      if (key === last) return
      last = key
      setSizes(z)
      report.current?.(z)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(a)
    ro.observe(b)
    measure()
    return () => ro.disconnect()
  }, [])

  const cur = sizes ? (collapsed ? sizes.dot : sizes.full) : null
  return (
    <>
      {/* 量尺寸用的：看不见、点不到，按内容的完整宽度排 */}
      <div aria-hidden inert className="pointer-events-none invisible fixed top-0 left-0">
        <div ref={mFull} className={s.chain ? 'w-max max-w-[412px]' : 'w-max max-w-[380px]'}><FullRow s={s} time={time} now={now} /></div>
        <div ref={mDot} className="w-max"><DotRow s={s} time={time} now={now} /></div>
      </div>
      {cur && sizes && (
        <div data-island={collapsed ? 'dot' : 'full'}
          className="raised relative shrink-0 overflow-hidden rounded-full motion-reduce:!transition-none"
          style={{ width: cur.w, height: cur.h, transition: `width ${MORPH_MS}ms ${SPRING}, height ${MORPH_MS}ms ${SPRING}` }}
          onMouseEnter={() => onHover?.(true)} onMouseLeave={() => onHover?.(false)}>
          <Layer on={!collapsed} size={sizes.full}>
            <FullRow s={s} time={time} now={now} onStop={onStop} onToggle={onToggle} />
          </Layer>
          <Layer on={collapsed} size={sizes.dot}>
            <button type="button" onClick={onToggle} aria-label="展开共享提示" title="正在共享，点一下展开"
              className="block size-full rounded-full text-left hover:bg-black/[0.03]">
              <DotRow s={s} time={time} now={now} />
            </button>
          </Layer>
        </div>
      )}
    </>
  )
}
