import { useEffect, useRef, useState } from 'react'
import { Folder } from 'lucide-react'
import { ChannelGlyph } from '../../components/ChannelGlyph'
import type { Client } from '../../stoat'
import { errorText } from '../../lib/client'

/*
  频道列表里拖动排序（要有「管理频道」权限）：
    拖频道：放到另一个频道前面 / 后面，或者分类标题下面（放进这个分类的最前面）；拖到没有分类的那一段就是移出分类
    拖分类标题：调整分类顺序
  列表本身不动，用一条线表示会放到哪里；松手后改服务器的 categories。
  改的时候用服务器上原始的 categories（频道 ID 列表），看不到的频道也保留在原来的分类里。
*/

export type RawCat = { id: string; title: string; channels: string[] }
type Row = { id: string; kind: 'channel' | 'cat'; cat: string; el: HTMLElement }
export type ChannelIntent = { kind: 'channel'; cat: string; before?: string } | { kind: 'cat'; before?: string }

/** 把频道 id 放进分类 to，排在 before 前面（没有就放最后）；to 是 'default' 就只是移出分类 */
export function moveChannel(cats: RawCat[], id: string, to: string, before?: string): RawCat[] {
  return cats.map((k) => {
    const channels = k.channels.filter((x) => x !== id)
    if (k.id !== to) return { ...k, channels }
    const at = before ? channels.indexOf(before) : -1
    const i = at === -1 ? channels.length : at
    return { ...k, channels: [...channels.slice(0, i), id, ...channels.slice(i)] }
  })
}

/** 把分类 id 排到 before 前面（没有就放最后） */
export function moveCategory(cats: RawCat[], id: string, before?: string): RawCat[] {
  const moved = cats.find((k) => k.id === id)
  if (!moved) return cats
  const rest = cats.filter((k) => k.id !== id)
  const at = before ? rest.findIndex((k) => k.id === before) : -1
  const i = at === -1 ? rest.length : at
  return [...rest.slice(0, i), moved, ...rest.slice(i)]
}

const same = (a: RawCat[], b: RawCat[]) => JSON.stringify(a) === JSON.stringify(b)

export function useChannelDrag(c: Client, serverId: string, enabled: boolean) {
  const rows = useRef(new Map<string, Row>())
  const box = useRef<HTMLElement | null>(null)
  const [drag, setDrag] = useState<{ id: string; kind: Row['kind']; label: string; glyph?: 'voice' | 'ann' | 'forum'; priv?: boolean; x: number; y: number } | null>(null)
  const [intent, setIntent] = useState<ChannelIntent | null>(null)
  const swallow = useRef(false)
  /** 正在拖的那一次的收尾：取消、失焦、卸载都走它 */
  const endDrag = useRef<((ok: boolean) => void) | null>(null)
  useEffect(() => () => endDrag.current?.(false), [])
  // 存失败（比如操作太频繁）时在松手的地方提示一下，不然看起来就是拖了没反应
  const [fail, setFail] = useState<{ text: string; x: number; y: number } | null>(null)
  const failTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const reg = (id: string, kind: Row['kind'], cat: string) => (el: HTMLElement | null) => {
    const key = kind + ':' + id
    if (el) rows.current.set(key, { id, kind, cat, el }); else rows.current.delete(key)
  }

  const intentAt = (id: string, kind: Row['kind'], x: number, y: number): ChannelIntent | null => {
    const b = box.current?.getBoundingClientRect()
    if (!b || x < b.left - 60 || x > b.right + 60) return null
    const all = [...rows.current.values()].map((r) => ({ ...r, rect: r.el.getBoundingClientRect() })).sort((p, q) => p.rect.top - q.rect.top)
    if (kind === 'cat') {
      const heads = all.filter((r) => r.kind === 'cat')
      if (!heads.length) return null
      let i = -1
      for (let k = 0; k < heads.length; k++) if (heads[k].rect.top <= y) i = k
      if (i === -1) return { kind: 'cat', before: heads[0].id }
      const h = heads[i]
      return { kind: 'cat', before: y < h.rect.top + h.rect.height / 2 ? h.id : heads[i + 1]?.id }
    }
    if (!all.length) return null
    if (y < all[0].rect.top) return { kind: 'channel', cat: all[0].kind === 'cat' ? all[0].id : all[0].cat, before: all[0].kind === 'channel' ? all[0].id : undefined }
    for (let i = 0; i < all.length; i++) {
      const r = all[i]
      if (y > r.rect.bottom + 4 && i < all.length - 1) continue
      const upper = y < r.rect.top + r.rect.height / 2
      if (r.kind === 'cat') {
        // 分类标题上半：上一个分类的最后；下半：这个分类的最前
        const prev = all.slice(0, i).reverse().find((x) => x.kind === 'cat' || x.kind === 'channel')
        if (upper && prev) return { kind: 'channel', cat: prev.kind === 'cat' ? prev.id : prev.cat, before: undefined }
        const first = all[i + 1]?.kind === 'channel' && all[i + 1].cat === r.id ? all[i + 1].id : undefined
        return { kind: 'channel', cat: r.id, before: first }
      }
      if (r.id === id) return null
      if (upper) return { kind: 'channel', cat: r.cat, before: r.id }
      const next = all[i + 1]
      return { kind: 'channel', cat: r.cat, before: next?.kind === 'channel' && next.cat === r.cat ? next.id : undefined }
    }
    return null
  }

  const apply = (id: string, kind: Row['kind'], to: ChannelIntent, at: { x: number; y: number }) => {
    const s = c.servers.get(serverId)
    if (!s) return
    const raw: RawCat[] = (s.categories ?? []).map((k) => ({ id: k.id, title: k.title, channels: [...k.channels] }))
    const next = to.kind === 'cat' ? moveCategory(raw, id, to.before) : kind === 'channel' ? moveChannel(raw, id, to.cat, to.before) : raw
    if (!same(raw, next)) void s.edit({ categories: next }).catch((e) => {
      setFail({ text: '没排成：' + errorText(e), ...at })
      clearTimeout(failTimer.current)
      failTimer.current = setTimeout(() => setFail(null), 3500)
    })
  }

  const press = (id: string, kind: Row['kind'], label: string, glyph?: 'voice' | 'ann' | 'forum', priv?: boolean) => (e: React.PointerEvent) => {
    if (!enabled || e.button !== 0) return
    endDrag.current?.(false)
    const pid = e.pointerId
    const sx = e.clientX
    const sy = e.clientY
    let on = false
    let last: ChannelIntent | null = null
    let px = sx
    let py = sy
    const moveFn = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return
      if (!on && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return
      on = true
      px = ev.clientX
      py = ev.clientY
      last = intentAt(id, kind, ev.clientX, ev.clientY)
      setDrag({ id, kind, label, glyph, priv, x: ev.clientX, y: ev.clientY })
      setIntent(last)
    }
    const stop = (ok: boolean) => {
      if (endDrag.current !== stop) return
      endDrag.current = null
      window.removeEventListener('pointermove', moveFn)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
      if (on) {
        swallow.current = true
        setTimeout(() => { swallow.current = false }, 0)
        if (ok && last) apply(id, kind, last, { x: px, y: py })
      }
      setDrag(null)
      setIntent(null)
    }
    const up = (ev: PointerEvent) => { if (ev.pointerId === pid) stop(true) }
    const cancel = () => stop(false)
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); stop(false) } }
    endDrag.current = stop
    window.addEventListener('pointermove', moveFn)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
  }

  /** 拖完松手时浏览器还会补一个 click，吞掉它 */
  const onClickCapture = (e: React.MouseEvent) => { if (swallow.current) { e.stopPropagation(); e.preventDefault() } }

  const ghost = <>{drag && (
    <div className="pointer-events-none fixed z-[60] flex h-9 max-w-[220px] items-center gap-2 rounded-xl bg-card px-3 text-[14px] font-semibold opacity-90 shadow-lg ring-1 ring-black/10"
      style={{ left: drag.x + 8, top: drag.y - 18 }}>
      {drag.kind === 'cat' ? <span className="text-faint"><Folder size={15} /></span> : <ChannelGlyph className="text-faint" kind={drag.glyph === 'voice' ? 'voice' : drag.glyph === 'ann' ? 'ann' : drag.glyph === 'forum' ? 'forum' : 'text'} size={16} locked={drag.priv} />}
      <span className="truncate">{drag.label}</span>
    </div>
  )}{fail && (
    <div role="alert" className="pointer-events-none fixed z-[60] max-w-[260px] rounded-xl bg-ink px-3 py-2 text-[12.5px] text-surface shadow-lg"
      style={{ left: fail.x + 8, top: fail.y + 12 }}>{fail.text}</div>
  )}</>

  return { box, reg, press, onClickCapture, drag, intent, ghost }
}

/** 放置位置的那条线 */
export function DropLine({ className = '' }: { className?: string }) {
  return <span className={'pointer-events-none absolute right-2 left-2 z-10 h-[3px] rounded-full bg-rose ' + className} />
}
