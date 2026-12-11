import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Check, Plus } from 'lucide-react'
import { cx } from '../../ui'
import { COLOURS } from './perms'

/*
  身份组颜色：一排常用色 + 「+」打开自己画的取色面板（色块 + 色相条 + 十六进制），没有系统取色笔。
  拖动时只改本地，调用方负责延迟提交（RoleHead 用 savequeue，停手 400 ms 才发）。
*/

type HSV = { h: number; s: number; v: number }

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n))
const isHex = (x?: string | null): x is string => !!x && /^#[0-9a-f]{6}$/i.test(x)

function toHsv(hex: string): HSV {
  const n = parseInt(hex.slice(1), 16)
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let h = 0
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max }
}

function toHex({ h, s, v }: HSV) {
  const f = (k: number) => {
    const x = (k + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1))
  }
  return '#' + [f(5), f(3), f(1)].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')
}

/** 按住拖动：把指针位置换成 0–1 的比例 */
function useDrag(onMove: (x: number, y: number) => void) {
  return (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const at = (ev: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect()
      onMove(clamp((ev.clientX - r.left) / r.width), clamp((ev.clientY - r.top) / r.height))
    }
    at(e)
    const move = (ev: PointerEvent) => at(ev)
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up) }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
}

function Panel({ value, onChange, name }: { value: string; onChange: (hex: string) => void; name: string }) {
  // 色相单独记：拖到灰色（饱和度 0）时颜色里已经看不出色相，不能让色相条跳回红色
  const [hsv, setHsv] = useState(() => toHsv(value))
  const [text, setText] = useState(value.slice(1))
  const mine = useRef(value)
  useEffect(() => {
    if (value === mine.current) return
    mine.current = value
    setHsv(toHsv(value)); setText(value.slice(1))
  }, [value])
  const set = (next: HSV) => {
    setHsv(next)
    const hex = toHex(next)
    mine.current = hex
    setText(hex.slice(1))
    onChange(hex)
  }
  const sv = useDrag((x, y) => set({ ...hsv, s: x, v: 1 - y }))
  const hue = useDrag((x) => set({ ...hsv, h: x * 360 }))
  const hex = toHex(hsv)
  return (
    <div className="w-[256px]">
      <div onPointerDown={sv} role="slider" aria-label="饱和度和亮度" aria-valuetext={hex}
        className="relative h-36 cursor-crosshair touch-none rounded-[14px]"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}>
        <span className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_1px_4px_rgb(0_0_0/.35)] ring-[3px] ring-white"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>
      <div onPointerDown={hue} role="slider" aria-label="色相" aria-valuenow={Math.round(hsv.h)} aria-valuemin={0} aria-valuemax={360}
        className="relative mt-3 h-3.5 cursor-pointer touch-none rounded-full"
        style={{ background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}>
        <span className="pointer-events-none absolute top-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_1px_4px_rgb(0_0_0/.35)] ring-[3px] ring-white"
          style={{ left: `${(hsv.h / 360) * 100}%`, background: `hsl(${hsv.h} 100% 50%)` }} />
      </div>
      <div className="mt-3 flex items-center gap-2">
        <label className="well flex h-9 flex-1 items-center rounded-[11px] px-2.5 font-mono text-[13px]">
          <span className="text-faint">#</span>
          <input value={text} spellCheck={false} aria-label="十六进制颜色"
            onChange={(e) => {
              // 先去掉 # 之类再截六位：粘贴 #34a853 不会丢最后一位
              const t = e.target.value.replace(/[^0-9a-f]/gi, '').toLowerCase().slice(0, 6)
              setText(t)
              if (t.length === 6) { const h = '#' + t; mine.current = h; setHsv(toHsv(h)); onChange(h) }
            }}
            className="w-full bg-transparent pl-1 outline-none" />
        </label>
        <span className="flex h-9 max-w-[120px] items-center truncate rounded-[11px] bg-paper px-3 text-[13px] font-semibold" style={{ color: hex }}>{name || '身份组'}</span>
      </div>
    </div>
  )
}

export function ColourPicker({ value, onChange, disabled, name }: { value?: string; onChange: (hex: string | null) => void; disabled?: boolean; name: string }) {
  const custom = !!value && !COLOURS.includes(value)
  return (
    // 窄的时候（最小窗口 + 界面大小 125%）一排放不下就换行；行距留够选中色块的外圈（ring 2 + offset 2）
    <div className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2.5 py-1.5">
      {COLOURS.map((col) => (
        <button key={col} type="button" disabled={disabled} aria-label={col} aria-pressed={value === col} onClick={() => onChange(col)}
          className={cx('grid size-7 place-items-center rounded-full transition-transform hover:scale-110 disabled:opacity-60 disabled:hover:scale-100', value === col && 'ring-2 ring-offset-2 ring-offset-paper')}
          style={{ background: col, ['--tw-ring-color' as string]: col }}>
          {value === col && <Check size={14} className="text-white" strokeWidth={3} />}
        </button>
      ))}
      <Popover.Root>
        <Popover.Trigger disabled={disabled} aria-label="自定义颜色" title="自定义颜色"
          className={cx('grid size-7 place-items-center rounded-full transition-transform hover:scale-110 disabled:opacity-60', custom ? 'ring-2 ring-offset-2 ring-offset-paper' : 'ring-1 ring-edge')}
          style={custom ? { background: value, ['--tw-ring-color' as string]: value } : { background: 'conic-gradient(from 90deg, #f87171, #fbbf24, #4ade80, #38bdf8, #a78bfa, #f472b6, #f87171)' }}>
          {custom ? <Check size={14} className="text-white" strokeWidth={3} /> : <span className="grid size-4 place-items-center rounded-full bg-paper"><Plus size={12} className="text-sub" strokeWidth={2.6} /></span>}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="end" sideOffset={8} className="z-[70]">
            <Popover.Popup className="raised rounded-[20px] p-3.5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
              <div className="mb-2.5 flex items-center justify-between px-0.5">
                <span className="text-[13px] font-bold">自定义颜色</span>
                {value && <button type="button" onClick={() => onChange(null)} className="text-[12px] font-semibold text-faint hover:text-ink">去掉颜色</button>}
              </div>
              <Panel value={isHex(value) ? value : '#e0567a'} onChange={onChange} name={name} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {value && <button type="button" disabled={disabled} onClick={() => onChange(null)} className="ml-1 text-[12px] font-semibold text-faint hover:text-ink">去掉颜色</button>}
    </div>
  )
}
