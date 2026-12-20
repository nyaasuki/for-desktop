import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Tooltip } from '@base-ui/react/tooltip'
import { AtSign } from 'lucide-react'
import { isTouch } from './lib/layout'

/* 和原型（prototype/ui/src/ui.tsx）同一套基础组件 */

export const spring = { type: 'spring', stiffness: 500, damping: 34, mass: 0.8 } as const
export const soft = { type: 'spring', stiffness: 280, damping: 30 } as const
export const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(' ')
export const now = () => new Date().toTimeString().slice(0, 5)

/* ---------- primitives ---------- */

export type Presence = 'Online' | 'Idle' | 'Focus' | 'Busy' | 'Invisible'
/** 状态颜色（请勿打扰用红色，不和默认的粉色强调色撞；隐身/离线跟着主题的浅灰） */
export const presenceColor: Record<Presence, string> = { Online: 'var(--color-mint)', Idle: 'var(--color-amber)', Focus: '#5b8def', Busy: '#e5484d', Invisible: 'var(--color-faint)' }
export const presenceText: Record<Presence, string> = { Online: '在线', Idle: '闲置', Focus: '专注', Busy: '请勿打扰', Invisible: '离线' }

/* 状态图标：形状本身就是镂空的路径（evenodd），不靠底色盖出来，放在什么背景上都对 */
const DISC = 'M10 0a10 10 0 1 0 0 20a10 10 0 1 0 0-20Z'
const SHAPE: Record<Presence, string> = {
  Online: DISC,
  // 圆减去左上角一个圆：月牙
  Idle: 'M10.607.019A10 10 0 1 1 .019 10.607A7.5 7.5 0 0 0 10.607.019Z',
  // 圆环 + 中间一个点
  Focus: DISC + 'M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14Z' + 'M10 6a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z',
  // 圆中间挖一条横杠
  Busy: DISC + 'M5 7.5h10a2.5 2.5 0 0 1 0 5H5a2.5 2.5 0 0 1 0-5Z',
  // 空心圈
  Invisible: DISC + 'M10 5a5 5 0 1 0 0 10a5 5 0 1 0 0-10Z',
}
export function StatusIcon({ p, size }: { p: Presence; size: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" className="block shrink-0" aria-hidden><path fillRule="evenodd" d={SHAPE[p]} fill={presenceColor[p]} /></svg>
}

/** 头像上状态角标的大小、缺口和位置。全是整数像素（缩放 125% 时也不落半像素），圆心在头像 45° 的边上 */
function badgeGeom(size: number) {
  const b = size >= 64 ? 16 : size >= 36 ? 12 : 10
  const gap = size >= 64 ? 5 : 3
  const c = Math.min(Math.round((size / 2) * (1 + Math.SQRT1_2)), size - b / 2)
  return { b, c, r: b / 2 + gap }
}

const tints = ['#f4b3c3', '#f3d29a', '#d6c6f2', '#acdcd5', '#f7e0a8', '#d9c9e8', '#c7e3c9', '#cde0e8', '#f1d1c5', '#c9d8f2']
/** 没头像时按 id 选一个暖色底 */
export const tintFor = (id: string) => tints[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % tints.length]

type AvatarProps = { id: string; name: string; src?: string; size?: number; presence?: Presence; speaking?: boolean }

/** 圆头像：有图用图，没有就显示名字第一个字。
 *  有在线状态时右下角挖一个透明圆孔（露出后面的底色，不是画一圈描边），状态图标放在孔里 */
export function Avatar({ id, name, src, size = 36, presence, speaking }: AvatarProps) {
  const [broken, setBroken] = useState(false)
  const g = presence && size >= 26 ? badgeGeom(size) : null
  const mask = g ? `radial-gradient(circle at ${g.c}px ${g.c}px, transparent ${g.r - 0.5}px, #000 ${g.r + 0.5}px)` : undefined
  const style = mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined
  const pad = Math.ceil((size + 4) * 0.28) + 2
  const ringMask = g ? `radial-gradient(circle at ${pad + g.c}px ${pad + g.c}px, transparent ${g.r - 0.5}px, #000 ${g.r + 0.5}px)` : undefined
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <AnimatePresence>
        {speaking && (
          // 有状态角标时说话光圈也要在缺口处挖掉，不然粉圈会从缺口里划过去。
          // 波纹会放大到 1.55 倍，外层放大 pad 留出地方，遮罩圆心跟着挪 pad
          <motion.div key="ripple" className="pointer-events-none absolute" style={{ inset: -pad, ...(ringMask ? { maskImage: ringMask, WebkitMaskImage: ringMask } : {}) }}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
            <div className="absolute" style={{ inset: pad }}>
              <span className="ripple" />
              <span className="ripple" style={{ animationDelay: '0.6s' }} />
              <span className="absolute -inset-[2px] rounded-full ring-[1.5px] ring-rose" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {src && !broken ? (
        <img src={src} alt="" draggable={false} onError={() => setBroken(true)} className="relative size-full rounded-full object-cover" style={style} />
      ) : (
        <div className="relative grid size-full place-items-center rounded-full font-bold" style={{ background: tintFor(id), color: '#3b3330', fontSize: size * 0.42, ...style }}>
          {[...name][0]?.toUpperCase()}
        </div>
      )}
      {g && presence && <span className="absolute" style={{ left: g.c - g.b / 2, top: g.c - g.b / 2 }}><StatusIcon p={presence} size={g.b} /></span>}
    </div>
  )
}

/** 资料卡上的大头像：外面一圈卡片底色（压在横幅上），角标那里也鼓出一圈，缺口里露的是卡片底色 */
export function RingAvatar(p: AvatarProps & { size: number }) {
  const g = p.presence ? badgeGeom(p.size) : null
  return (
    <div className="relative w-fit rounded-full bg-surface p-1">
      {g && <i className="absolute rounded-full bg-surface" style={{ left: 4 + g.c - g.r, top: 4 + g.c - g.r, width: g.r * 2, height: g.r * 2 }} />}
      <Avatar {...p} />
    </div>
  )
}



/** detail：标题下再加一段提醒（黄字、限宽换行），比如共享键上的「正在用软件编码」说明。
 *  hint：标题下的一行灰色小字（操作提示，比如「右键：设备和音量」）。off：暂时不弹（按键自己的面板开着时） */
export function Tip({ label, detail, hint, off, side = 'top', children }: { label: string; detail?: string; hint?: string; off?: boolean; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  // 手指点的设备没有悬停：不弹提示（按钮本身有 aria-label）
  if (isTouch()) return <span className="inline-flex">{children}</span>
  return (
    <Tooltip.Root disabled={off}>
      <Tooltip.Trigger render={<span className="inline-flex" />}>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={10} className="z-[80]">
          <Tooltip.Popup className={cx('raised origin-[var(--transform-origin)] rounded-xl px-3 text-[13px] font-semibold text-sub transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.3)] data-starting-style:scale-75 data-starting-style:opacity-0 data-ending-style:scale-90 data-ending-style:opacity-0', detail || hint ? 'w-max max-w-[min(260px,calc(100vw-24px))] py-2' : 'py-1.5')}>
            {label}
            {hint && <p className="mt-0.5 text-[11.5px] leading-relaxed font-normal text-faint">{hint}</p>}
            {detail && <p className="mt-1 text-[12px] leading-relaxed font-normal text-warn">{detail}</p>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** 实体按键：按下有下沉感，激活时保持凹陷并亮起 LED。
 *  其余属性和 ref 直接给里面的 <button>，所以可以当 Base UI 的 Trigger 用：<Popover.Trigger render={<Key …/>} /> */
type KeyProps = {
  label: string; on?: boolean; led?: boolean; tone?: 'rose'; size?: number; side?: 'top' | 'bottom' | 'right' | 'left'; children: ReactNode; className?: string
  /** false：不显示悬停提示 */
  tip?: boolean
  /** 悬停提示里标题下的灰色操作提示（比如「右键：设备和音量」） */
  hint?: string
  /** 暂时不弹悬停提示（按键自己的面板开着时，免得提示盖住面板） */
  tipOff?: boolean
  /** 悬停提示里标题下的提醒文字；读屏也会念（aria-description） */
  detail?: string
  ref?: Ref<HTMLButtonElement>
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className' | 'style' | 'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart'>
export function Key({ label, on, led, tone, size = 34, side, tip = true, detail, hint, tipOff, children, className, ...rest }: KeyProps) {
  const button = (
      <motion.button
        {...rest}
        aria-label={label}
        aria-description={[hint, detail].filter(Boolean).join('。') || undefined}
        aria-pressed={on}
        whileTap={{ scale: 0.93 }}
        transition={spring}
        className={cx('relative grid place-items-center rounded-[11px] transition-[background,box-shadow,color] duration-150',
          on ? 'pressed text-rose-deep' : tone === 'rose' ? 'text-white hover:brightness-105' : 'text-sub hover:bg-black/[0.05] hover:text-ink', className)}
        style={{ width: size, height: size, ...(tone === 'rose' && !on ? { background: 'var(--color-rose)' } : {}) }}
      >
        {children}
        {led && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-rose" />}
      </motion.button>
  )
  return tip ? <Tip label={label} detail={detail} hint={hint} off={tipOff} side={side}>{button}</Tip> : button
}

/** 刻字式分组标题：文字 + 细线 */
export function Label({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-1.5 py-1.5">
      <span className="text-[12px] font-semibold tracking-wide text-faint">{children}</span>
      <span className="h-px flex-1 bg-gradient-to-r from-dim to-transparent" />
      {right}
    </div>
  )
}

/** 点阵频谱：`source` 给出真实声音（自己的麦克风）的频谱，每列一段频率，从低到高。
 *  `under`：再垫一层别的颜色（通话里放的背景音乐，--color-music），自己的声音叠在它上面，一眼看出两边谁大谁小 */
export function DotWave({ live, cols = 26, source, under }: { live: boolean; cols?: number; source?: () => AnalyserNode | undefined; under?: () => AnalyserNode | undefined }) {
  const box = useRef<HTMLDivElement>(null)
  const src = useRef(source)
  src.current = source
  const bg = useRef(under)
  bg.current = under
  const hasUnder = !!under
  useEffect(() => {
    const dots = box.current ? [...box.current.querySelectorAll<HTMLElement>('[data-lit]')] : []
    const pale = box.current ? [...box.current.querySelectorAll<HTMLElement>('[data-under]')] : []
    const level = new Float32Array(cols)
    const levelBg = new Float32Array(cols)
    // 每一列一段频率，按对数分：90 Hz 到 7 kHz（人声主要在这里）
    const edge = (c: number) => 90 * (7000 / 90) ** (c / cols)
    let buf: Float32Array<ArrayBuffer> | null = null
    const read = (an: AnalyserNode | undefined, target: Float32Array) => {
      if (!an) return
      if (!buf || buf.length !== an.frequencyBinCount) buf = new Float32Array(an.frequencyBinCount)
      an.getFloatFrequencyData(buf)
      const hz = an.context.sampleRate / an.fftSize
      for (let c = 0; c < cols; c++) {
        const lo = Math.floor(edge(c) / hz)
        const hi = Math.max(lo, Math.ceil(edge(c + 1) / hz))
        let db = -Infinity
        for (let b = lo; b <= hi && b < buf.length; b++) db = Math.max(db, buf[b])
        // 高频本来就弱，每升一个八度补 4.5 dB，不然右边永远是暗的
        db += 4.5 * Math.log2(Math.sqrt(edge(c) * edge(c + 1)) / 500)
        target[c] = Math.max(0, Math.min(1, (db + 86) / 50)) * DOT_ROWS
      }
    }
    let raf = 0
    let last = performance.now()
    const tick = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000)
      last = t
      const target = new Float32Array(cols)
      const targetBg = new Float32Array(cols)
      read(live ? src.current?.() : undefined, target)
      const bgAn = bg.current?.()
      read(bgAn, targetBg)
      // 上升快一点、落下慢一点，看起来是「懒懒地」跟着声音走
      const up = 1 - Math.exp(-dt * 10)
      const down = 1 - Math.exp(-dt * 3)
      let moving = false
      for (let c = 0; c < cols; c++) {
        level[c] += (target[c] - level[c]) * (target[c] > level[c] ? up : down)
        levelBg[c] += (targetBg[c] - levelBg[c]) * (targetBg[c] > levelBg[c] ? up : down)
        if (level[c] > 0.01 || levelBg[c] > 0.01) moving = true
        for (let r = 0; r < DOT_ROWS; r++) {
          const row = DOT_ROWS - 1 - r
          const dot = dots[r * cols + c]
          if (dot) dot.style.opacity = Math.max(0, Math.min(1, level[c] - row)).toFixed(2)
          const p = pale[r * cols + c]
          if (p) p.style.opacity = Math.max(0, Math.min(1, levelBg[c] - row)).toFixed(2)
        }
      }
      raf = live || !!bgAn || moving ? requestAnimationFrame(tick) : 0
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [live, cols, hasUnder])
  return (
    <div ref={box} className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${cols}, 3px)` }} aria-hidden="true">
      {Array.from({ length: DOT_ROWS }).flatMap((_, r) => Array.from({ length: cols }, (_, c) => (
        <i key={r + '-' + c} className="relative block size-[3px] rounded-full bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)]">
          {hasUnder && <b data-under className="absolute inset-0 rounded-full opacity-0" style={{ background: r < 2 ? 'var(--color-music)' : 'color-mix(in srgb, var(--color-music) 65%, transparent)' }} />}
          <b data-lit className="absolute inset-0 rounded-full opacity-0" style={{ background: r < 2 ? 'var(--color-rose)' : 'color-mix(in srgb, var(--color-rose) 65%, transparent)' }} />
        </i>
      )))}
    </div>
  )
}

const DOT_ROWS = 5

/**
  数字翻滚。框高 1.2 倍字号，夹在一行文字里时按基线对齐（StageChat、VoiceStage 这些地方）。
  放进上下居中排的角标、小块里（flex items-center、grid place-items-center）要传 center：
  字按大写字高裁掉上下的空（text-box: cap alphabetic），在框里上下正中。数字只有大写高度，墨迹正好落在正中。
  不能靠调行高：内核把字体的上下高度取整、半行距再向下取整（Chromium 和 WebKit 取法还不一样），
  同一套行高在不同缩放、不同内核下会差 1 像素。旧内核（Chrome / WebView2 133、Safari 18.2、Firefox 154 以前）不认裁边，退回按行框居中：
  11px 的角标（频道列表）正好居中，10.5px 的（服务器栏、标题栏 @）偏上约 1 像素，那两处用 not-supports-[text-box:…] 在顶上垫 1 像素（实测 1、1.5、2 倍都回到 0～0.25）
*/
export function Roll({ value, className, center }: { value: string | number; className?: string; center?: boolean }) {
  return (
    <span className={cx('relative inline-flex h-[1.2em] overflow-hidden tabular-nums', className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={value} initial={{ y: '100%', opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: '-100%', opacity: 0 }} transition={spring}
          className={center ? 'flex items-center' : undefined}>
          {center ? <CapText>{value}</CapText> : value}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}


/** 圆角标里不翻滚的数字：按大写字高裁掉上下的空，放进上下居中排的框里（flex / grid）就在正中。为什么不靠行高见 Roll */
export function CapText({ children }: { children: ReactNode }) {
  return <span className="[text-box:trim-both_cap_alphabetic]">{children}</span>
}

/**
  「@ 几条」角标（频道列表、论坛帖子列表）：@ 用图标（和标题栏「提到我的」同一个），和数字隔开 2 像素，上下都在正中；
  超过 99 显示「99+」，和服务器栏、标题栏一致。图标 10、框高 18，差 8 是偶数，不落在半像素上。
  右边内边距少 1 像素：等宽字体里「1」「3」右边的空比 @ 图标左边的空多，不减的话整体看着偏左半个多像素
*/
export function MentionBadge({ n, title }: { n: number; title?: string }) {
  return (
    <span title={title} className="relative flex h-[18px] shrink-0 items-center justify-center gap-0.5 rounded-full bg-rose pr-[5px] pl-1.5 font-mono text-[11px] font-bold whitespace-nowrap text-white">
      <AtSign aria-hidden size={10} strokeWidth={3} className="shrink-0" />
      <Roll value={n > 99 ? '99+' : n} center />
    </span>
  )
}

/** 直播中标记 */
export function Live({ solid }: { solid?: boolean }) {
  return (
    // 框的宽高写死成整数（40×14.5 / 44×14.5）：排在它左边的图标才不会落在小数像素上。
    // 里面的字按两倍大小（19px）画，再缩到一半：有的内核（118 版以前的 WebView2 在中文系统上、设了最小字号的浏览器）
    // 会把 12px 以下的字强行放大到 12px，9.5px 的「LIVE」就会顶到边框。19px 不受影响，缩完和原来的 9.5px 一模一样。
    // 缩放从上边中间算：两倍大的那层上边贴着框的上内边距（3px），缩完正好占 3～12.5，和原来一样
    <span className={cx('inline-flex h-[14.5px] shrink-0 items-start justify-center rounded-[5px] pt-[3px] font-mono leading-none font-bold',
      solid ? 'w-11 bg-rose text-white' : 'w-10 text-rose-deep ring-1 ring-rose-line')}>
      <span className="inline-flex origin-top scale-50 items-center gap-2 text-[19px] leading-none">
        <span className={cx('size-2.5 -translate-y-px animate-pulse rounded-full', solid ? 'bg-white' : 'bg-rose')} />LIVE
      </span>
    </span>
  )
}

/**
  正在放背景音乐的标记：和通话卡上「背景音乐」键同一个音符，颜色用背景音乐自己的（点阵频谱里垫的那层也是这个颜色）。
  不会动：只表示「开着」，不代表这一刻真有声音。off = 你在本机关掉了他的背景音乐，音符变灰、划一道。
  color 给了就整个替换默认颜色（不和默认颜色类叠在一起，免得靠 CSS 先后顺序决定谁赢）
*/
export function MusicMark({ size = 14, off, color }: { size?: number; off?: boolean; color?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      className={cx('shrink-0', color ?? (off ? 'text-faint' : 'text-(--color-music)'))}>
      <circle cx="8" cy="18" r="4" /><path d="M12 18V2l7 4" />
      {off && <path d="m3 3 18 18" />}
    </svg>
  )
}

/** 通话时长 03:25 / 1:02:03 */
export const clock = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`
}

/** 每秒刷新一次的当前时间，给通话时长用 */
export function useNow(ms = 1000) {
  const [t, setT] = useState(Date.now())
  useEffect(() => { const i = setInterval(() => setT(Date.now()), ms); return () => clearInterval(i) }, [ms])
  return t
}

/**
  放不下的一行字来回慢慢滚（两头各停一下，鼠标放上去暂停）；放得下就是普通文字。
  关掉动效时照常显示省略号。
*/
export function Marquee({ children, className }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const [over, setOver] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setOver(Math.max(0, el.scrollWidth - el.clientWidth))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [])
  // 字换了（比如改名）而格子宽度没变时，上面的 ResizeObserver 不会响（里面那层是行内元素），所以每次渲染后再量一次；数没变不会重渲染
  useLayoutEffect(() => { const el = box.current; if (el) setOver(Math.max(0, el.scrollWidth - el.clientWidth)) })
  const reduce = typeof matchMedia !== 'undefined' && (matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduce-motion'))
  const roll = over > 2 && !reduce
  return (
    <span ref={box} className={cx('block min-w-0 overflow-hidden whitespace-nowrap', roll ? 'marquee-mask' : 'text-ellipsis', className)}>
      <span className={cx(roll ? 'marquee inline-block pr-1' : 'inline')}
        style={roll ? { ['--mq' as string]: `-${over + 4}px`, animationDuration: `${Math.max(6, (over + 4) / 18 + 4)}s` } : undefined}>
        {children}
      </span>
    </span>
  )
}

/**
  把元素挪到整设备像素上：标题栏里的东西是居中排的，左右邻居（STOAT 字样、延迟、搜索框的 40vw）宽度都不是整数，
  125% 这类缩放下它会落在半个像素上，图标和角标发虚。这里量出离最近整像素差多少，用相对定位的 left / top 补上（最多半个设备像素，不影响别的元素）。
  元素必须是 relative。不能用 translate：内核先把框和图标对齐到整像素再整体平移小数，反而把边线、图标、角标都弄虚。
  网页端「界面大小」是 --ui-zoom 缩放，量到的是放大后的像素，写回去要除掉它。
  窗口大小、缩放、父级和祖父级尺寸（延迟数字变宽、更新提示出现）变了都重算。只用在一两个固定元素上，别大面积用
*/
export function usePixelSnap<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let dx = 0, dy = 0, raf = 0
    const snap = () => {
      raf = 0
      const d = window.devicePixelRatio || 1
      const r = el.getBoundingClientRect()
      const z = parseFloat(document.documentElement.style.getPropertyValue('--ui-zoom')) || 1
      const x = r.left - dx * z, y = r.top - dy * z
      const nx = (Math.round(x * d) / d - x) / z, ny = (Math.round(y * d) / d - y) / z
      if (Math.abs(nx - dx) < 1e-3 && Math.abs(ny - dy) < 1e-3) return
      dx = nx; dy = ny
      el.style.left = dx ? `${dx}px` : ''; el.style.top = dy ? `${dy}px` : ''
    }
    const later = () => { if (!raf) raf = requestAnimationFrame(snap) }
    snap()
    const ro = new ResizeObserver(later)
    for (let p = el.parentElement, i = 0; p && i < 2; p = p.parentElement, i++) ro.observe(p)
    window.addEventListener('resize', later)
    let mq: MediaQueryList | undefined
    const watchDpr = () => { mq?.removeEventListener('change', onDpr); mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`); mq.addEventListener('change', onDpr) }
    const onDpr = () => { watchDpr(); later() }
    watchDpr()
    document.fonts?.ready.then(later)
    return () => { ro.disconnect(); window.removeEventListener('resize', later); mq?.removeEventListener('change', onDpr); if (raf) cancelAnimationFrame(raf); el.style.left = ''; el.style.top = '' }
  }, [])
  return ref
}
