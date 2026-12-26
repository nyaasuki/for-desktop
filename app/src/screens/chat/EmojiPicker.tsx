import { useEffect, useMemo, useRef, useState } from 'react'
import { LayoutGroup, motion } from 'motion/react'
import { Clock, Search, Smile } from 'lucide-react'
import { useClient } from '../../lib/client'
import { isAppleWebKit } from '../../lib/native'
import { useSnapshot } from '../../lib/solid'
import { DEFAULT_RECENT, GROUPS, loadEmoji, pushRecent, recentEmoji, searchEmoji, type EmojiItem } from '../../lib/emoji'
import { cx, spring } from '../../ui'

/*
  表情面板：最近使用、本服务器的自定义表情、Unicode 分类，顶上可以搜（中文名和关键词）。
  选中返回：Unicode 表情是字符本身；自定义表情是 { id, name }。
*/

export type Picked = { kind: 'unicode'; char: string } | { kind: 'custom'; id: string; name: string }

/** 装表情面板的弹出卡片：窗口矮、上下放不下时把表情格子压矮，搜索框和分类始终看得到 */
export const EMOJI_POPUP = 'raised flex max-h-[calc(var(--available-height)/var(--ui-zoom,1))] origin-[var(--transform-origin)] flex-col rounded-[22px] p-2 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0'

/*
  苹果的 WebKit 排每一行字时，会单独拿第一个和最后一个 UTF-16 单元去查字体。多数表情由两个单元组成，半个单元没有字体认得，
  每次都把系统字体搜一遍，1900 多个表情每次打开都要卡几秒。前后各垫一个看不见、不占宽度的 U+2060，查的就是它，不再搜。
  只用在画出来的字上：选中、预览用的还是原来的表情；读屏另给 aria-label，也不让选中复制。别的平台没有这个问题，不加
*/
const cellText = (s: string) => (isAppleWebKit ? `\u2060${s}\u2060` : s)

/** full：手机底部面板里用，占满宽度、格子大一点、没有悬停预览 */
export function EmojiPicker({ serverId, onPick, autoFocus = true, full }: { serverId?: string; onPick: (p: Picked, keepOpen: boolean) => void; autoFocus?: boolean; full?: boolean }) {
  const { client } = useClient()
  const c = client!
  const [all, setAll] = useState<EmojiItem[] | null>(null)
  const [q, setQ] = useState('')
  const [tab, setTab] = useState<string>('recent')
  const setHover = useRef<(h: Hover) => void>(() => {})
  const shift = useRef(false)
  const grid = useRef<HTMLDivElement>(null)
  useEffect(() => { loadEmoji().then(setAll) }, [])

  // 自定义表情：当前服务器的排前面，其它服务器的也能用
  const customs = useSnapshot(() => {
    const autumn = c.configuration?.features.autumn.url
    return c.emojis.toList()
      .map((e) => ({ id: e.id, name: e.name, url: `${autumn}/emojis/${e.id}`, server: (e.parent as { id?: string } | undefined)?.id }))
      .sort((a, b) => Number(b.server === serverId) - Number(a.server === serverId))
  }, [serverId])
  const customById = useMemo(() => new Map(customs.map((x) => [x.id, x])), [customs])

  const recent = useMemo(() => { const r = recentEmoji(); return r.length ? r : DEFAULT_RECENT }, [])
  const pick = (p: Picked) => { pushRecent(p.kind === 'unicode' ? p.char : p.id); onPick(p, shift.current) }

  const results = useMemo(() => {
    if (!q.trim()) return null
    const s = q.trim().toLowerCase()
    return { customs: customs.filter((x) => x.name.toLowerCase().includes(s)).slice(0, 24), unicode: all ? searchEmoji(all, s, 64) : [] }
  }, [q, all, customs])

  const tabs = [
    { k: 'recent', icon: <Clock size={15} />, label: '最近' },
    ...(customs.length ? [{ k: 'custom', icon: <Smile size={15} />, label: '自定义' }] : []),
    ...GROUPS.map((g) => ({ k: String(g.id), icon: <span className="text-[15px] leading-none">{g.icon}</span>, label: g.label })),
  ]
  const jump = (k: string) => {
    setTab(k); setQ('')
    requestAnimationFrame(() => grid.current?.querySelector(`[data-sec="${k}"]`)?.scrollIntoView({ block: 'start' }))
  }

  const cell = (key: string, show: string, name: string, onClick: () => void, img?: string) => (
    <button key={key} onMouseDown={(e) => { e.preventDefault(); shift.current = e.shiftKey }} onClick={onClick} onMouseEnter={() => setHover.current({ show: img ?? show, name })} title={name} aria-label={isAppleWebKit && !img ? show : undefined}
      className={cx('grid place-items-center rounded-[10px] leading-none transition-transform', isAppleWebKit && 'select-none', full ? 'aspect-square w-full text-[26px] active:bg-rose-soft/60' : 'size-9 text-[22px] hover:scale-115 hover:bg-rose-soft/60')}>
      {img ? <img src={img} alt={name} className="size-7 object-contain" loading="lazy" draggable={false} /> : cellText(show)}
    </button>
  )
  const section = (k: string, title: string, children: React.ReactNode) => (
    <section key={k} data-sec={k}>
      <div className="sticky top-0 z-[1] bg-surface/95 px-1 pt-2 pb-1 text-[11.5px] font-semibold text-faint backdrop-blur-sm">{title}</div>
      <div className={cx('grid gap-0.5', full ? 'grid-cols-[repeat(auto-fill,minmax(42px,1fr))]' : 'grid-cols-9')}>{children}</div>
    </section>
  )

  return (
    <div className={cx('flex min-h-0 flex-col', full ? 'w-full' : 'w-[370px]')}>
      <label className={cx('well mb-2 flex shrink-0 items-center gap-2 rounded-[11px] px-3', full ? 'h-11 text-[16px]' : 'h-9 text-[13px]')}>
        <Search size={14} className="text-faint" />
        <input autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索表情，比如「笑」「猫」或 smile" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" />
      </label>
      <LayoutGroup id="emoji-tabs">
        {/* 电脑上面板固定 370 宽，有自定义表情时 11 个分类要刚好放下：间距 2 会超出 6 像素，冒出横向滚动条 */}
        <div className={cx('mb-1 flex shrink-0 overflow-x-auto px-0.5', full ? 'gap-0.5' : 'gap-px')}>
          {tabs.map((t) => (
            <button key={t.k} title={t.label} aria-label={t.label} onMouseDown={(e) => e.preventDefault()} onClick={() => jump(t.k)}
              className={cx('relative grid shrink-0 place-items-center rounded-[9px]', full ? 'size-10' : 'size-8', tab === t.k && !q ? 'text-rose-deep' : 'text-sub hover:bg-black/[0.04]')}>
              {tab === t.k && !q && <motion.span layoutId="emoji-tab" transition={spring} className="absolute inset-0 rounded-[9px] bg-rose-soft" />}
              <span className="relative">{t.icon}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>
      <div ref={grid} className={cx('shrink overflow-y-auto pr-1', full ? 'h-[min(44dvh,340px)] min-h-[76px] overscroll-contain' : 'h-[260px] min-h-[56px]')}>
        {results ? (
          results.customs.length + results.unicode.length === 0 ? <div className="grid h-full place-items-center text-[13px] text-faint">{all ? '没找到' : '加载中…'}</div> : (
            <div className={cx('grid gap-0.5 pt-1', full ? 'grid-cols-[repeat(auto-fill,minmax(42px,1fr))]' : 'grid-cols-9')}>
              {results.customs.map((x) => cell(x.id, "", `:${x.name}:`, () => pick({ kind: 'custom', id: x.id, name: x.name }), x.url))}
              {results.unicode.map((e) => cell(e.u, e.u, e.label, () => pick({ kind: 'unicode', char: e.u })))}
            </div>
          )
        ) : (
          <>
            {section('recent', '最近使用', <>
              {recent.map((r) => {
                const cu = customById.get(r)
                return cu ? cell(r, "", `:${cu.name}:`, () => pick({ kind: 'custom', id: cu.id, name: cu.name }), cu.url)
                  : /^[0-9A-Z]{26}$/.test(r) ? null : cell(r, r, r, () => pick({ kind: 'unicode', char: r }))
              })}
            </>)}
            {customs.length > 0 && section('custom', '自定义表情', <>
                {customs.map((x) => cell(x.id, "", `:${x.name}:`, () => pick({ kind: 'custom', id: x.id, name: x.name }), x.url))}
            </>)}
            {all ? GROUPS.map((g) => section(String(g.id), g.label, all.filter((e) => e.group === g.id).map((e) => cell(e.u, e.u, e.label, () => pick({ kind: 'unicode', char: e.u }))))) : <div className="py-6 text-center text-[12.5px] text-faint">加载表情…</div>}
          </>
        )}
      </div>
      {!full && <Preview bind={setHover} />}
    </div>
  )
}

type Hover = { show: string; name: string } | null

/** 底部预览条单独一个组件：鼠标划过时只刷新它，不重画整个表情网格 */
function Preview({ bind }: { bind: { current: (h: Hover) => void } }) {
  const [hover, setHover] = useState<Hover>(null)
  bind.current = setHover
  return (
    // 上下剩的地方不到 220（最小窗口放大到 150%）时整条收起，高度留给表情格子；不能压扁，图标会顶出去。
    // 收起靠外面这层裁掉：里面那条的描边是阴影，高度变 0 也会留一道线。乘 9999 是为了要么全有要么全无，不露半条。49 = 上边空 8 + 高 40 + 描边 1
    <div className="-mx-px -mb-px h-[clamp(0px,(var(--available-height,999px)/var(--ui-zoom,1)-220px)*9999,49px)] shrink-0 overflow-hidden px-px">
      <div className="lcd mt-2 flex h-10 items-center gap-2.5 rounded-[12px] px-3">
        {hover ? (hover.show.startsWith('http') ? <img src={hover.show} alt="" className="size-6 object-contain" /> : <span className="text-[20px] leading-none">{hover.show}</span>) : <Smile size={18} className="text-faint" />}
        <span className="truncate font-mono text-[11px] text-faint">{hover?.name ?? '点一下选择 · 按住 Shift 可以连续选'}</span>
      </div>
    </div>
  )
}
