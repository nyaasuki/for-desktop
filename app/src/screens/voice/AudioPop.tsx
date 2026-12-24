import { isMacApp } from '../../lib/native'
import { Popover } from '@base-ui/react/popover'
import { cloneElement, useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { Check, Headphones, Mic, Settings2 } from 'lucide-react'
import { useDevices, type Dev } from '../../lib/devices'
import { setSettings, useSettings } from '../../lib/settings'
import { micAnalyser } from '../../lib/voice/voice'
import { cx } from '../../ui'

/* 通话卡上麦克风 / 耳机按键的面板：选设备、调音量（0–200%），麦克风还有实时电平。
   左键点按键本身还是静音 / 关闭声音，面板用右键打开（鼠标放上去只弹一个文字提示）。 */

export function MicPop({ trigger, openSettings }: { trigger: ReactElement; openSettings?: () => void }) {
  const s = useSettings()
  const d = useDevices()
  return (
    <Pop trigger={trigger} icon={<Mic size={14} />} title="麦克风" value={s.inputVolume}>
      <Volume label="输入音量" value={s.inputVolume} set={(x) => setSettings({ inputVolume: x })} />
      <Level />
      <Devices list={d.mics} value={s.micId} set={(id) => setSettings({ micId: id })} needPerm={d.needPerm} ask={d.ask} />
      {openSettings && <More onClick={openSettings} />}
    </Pop>
  )
}

export function SpeakerPop({ trigger, openSettings }: { trigger: ReactElement; openSettings?: () => void }) {
  const s = useSettings()
  const d = useDevices()
  return (
    <Pop trigger={trigger} icon={<Headphones size={14} />} title="扬声器" value={s.outputVolume}>
      <Volume label="输出音量" value={s.outputVolume} set={(x) => setSettings({ outputVolume: x })} />
      <Devices list={d.outs} value={s.speakerId} set={(id) => setSettings({ speakerId: id })} />
      {openSettings && <More onClick={openSettings} />}
    </Pop>
  )
}

export const RIGHT_CLICK_HINT = '右键：设备和音量'

/** 现在开着的那个面板的「收起」。同一时间只开一个：打开新的会先收起旧的 */
let closeOpen: (() => void) | null = null
const openSubs = new Set<() => void>()
const setCloseOpen = (f: (() => void) | null) => { closeOpen = f; openSubs.forEach((x) => x()) }
/** 通话卡上有没有面板开着：开着时整排按键都不弹悬停提示（提示会盖住面板的下边） */
export const usePopOpen = () => useSyncExternalStore((f) => { openSubs.add(f); return () => { openSubs.delete(f) } }, () => closeOpen !== null)

/** 通话卡按键的面板。右键按键打开 / 收起；点面板外面或按 Esc 收起。
 *  右键或焦点去了面板和它的按键以外的地方（比如打开了设置、Ctrl+K）也收起，免得面板留着盖在别的窗口上。
 *  trigger 必须是 <Key>：有面板开着时会给它传 tipOff，免得悬停提示盖住面板 */
export function Pop({ trigger, icon, title, value, children, open, onOpenChange, width = 256, pressOpens = false }: {
  trigger: ReactElement; icon: ReactNode; title: string; value?: number; children: ReactNode
  /** 想自己控制开关时传（比如点按键时要弹出来） */
  open?: boolean; onOpenChange?: (v: boolean) => void; width?: number
  /** 按键自己没有动作（比如「⋯」）：左键点一下也能开关面板 */
  pressOpens?: boolean
}) {
  const [inner, setInner] = useState(false)
  const isOpen = open ?? inner
  const set = (v: boolean) => { if (open === undefined) setInner(v); onOpenChange?.(v) }
  const id = useId()
  const close = useRef(() => set(false))
  close.current = () => set(false)
  useEffect(() => {
    if (!isOpen) return
    const me = () => close.current()
    if (closeOpen !== me) closeOpen?.()
    setCloseOpen(me)
    // 右键点了面板和按键以外的地方、或者焦点去了别处（打开了设置、Ctrl K 这些弹窗）：收起
    // 自己的面板和自己的按键不算（右键自己的按键由下面的 onContextMenu 收起）
    const shut = (e: Event) => { const t = e.target as Element | null; if (!t?.closest?.(`[data-voice-pop="${id}"], [data-voice-key="${id}"]`)) me() }
    document.addEventListener('contextmenu', shut, true)
    document.addEventListener('focusin', shut)
    return () => { document.removeEventListener('contextmenu', shut, true); document.removeEventListener('focusin', shut); if (closeOpen === me) setCloseOpen(null) }
  }, [isOpen, id])
  const anyOpen = usePopOpen()
  return (
    <Popover.Root open={isOpen} onOpenChange={(v, details) => {
      // 按键本身有动作（静音、关闭声音、放背景音乐）时，左键点它只做那个动作，不开关面板
      if (!pressOpens && details.reason === 'trigger-press') { details.cancel(); return }
      set(v)
    }}>
      <Popover.Trigger render={cloneElement(trigger as ReactElement<{ tipOff?: boolean; onContextMenu?: (e: MouseEvent) => void; 'data-voice-key'?: string }>, {
        'data-voice-key': id,
        tipOff: anyOpen,
        // 右键（或键盘的菜单键 / Shift+F10）打开面板，再右键一次收起
        onContextMenu: (e: MouseEvent) => { e.preventDefault(); set(!isOpen) },
      })} />
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={12} collisionPadding={10} className="z-50">
          <Popover.Popup data-voice-pop={id} style={{ width }} className="raised max-h-[calc(var(--available-height)/var(--ui-zoom,1))] origin-[var(--transform-origin)] overflow-y-auto overscroll-contain rounded-[18px] p-3 outline-none transition-[scale,opacity,translate] duration-200 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:translate-y-1.5 data-starting-style:scale-[.94] data-starting-style:opacity-0 data-ending-style:translate-y-1 data-ending-style:scale-[.97] data-ending-style:opacity-0 data-ending-style:duration-120 data-ending-style:ease-out">
            <div className="mb-2.5 flex items-center gap-2 px-0.5">
              <span className="grid size-6 place-items-center rounded-full bg-rose-soft text-rose-deep">{icon}</span>
              <span className="flex-1 text-[13.5px] font-semibold text-ink">{title}</span>
              {value !== undefined && <span className="font-mono text-[12px] font-bold text-rose-deep tabular-nums">{Math.round(value * 100)}%</span>}
            </div>
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** 粉色音量条：已填部分实心，100% 处有个小刻度；双击回到 100% */
function Volume({ label, value, set }: { label: string; value: number; set: (v: number) => void }) {
  const pct = (value / 2) * 100
  return (
    <div className="relative px-0.5 py-1.5">
      <input type="range" aria-label={label} min={0} max={2} step={0.01} value={value}
        onChange={(e) => set(+e.target.value)} onDoubleClick={() => set(1)}
        className="crop-range relative z-[1] h-1.5 w-full cursor-pointer"
        style={{ background: `linear-gradient(to right, var(--color-rose) ${pct}%, var(--color-rose-pale) ${pct}%)` }} />
      <i className="pointer-events-none absolute top-[3px] left-1/2 h-3 w-px -translate-x-1/2 bg-dim" />
      {/* 三等分，中间那个才正对 100% 的刻度（两头字数不一样，justify-between 会偏） */}
      <div className="mt-1 grid grid-cols-3 font-mono text-[10px] text-faint"><span>0</span><span className="text-center">100%</span><span className="text-right">200%</span></div>
    </div>
  )
}

/** 麦克风实时电平：一排小格，跟着说话亮起来（经过输入音量之后的声音） */
function Level({ cells = 24 }: { cells?: number }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const dots = box.current ? [...box.current.children] as HTMLElement[] : []
    let buf: Float32Array<ArrayBuffer> | null = null
    let shown = 0
    let raf = 0
    const tick = () => {
      const a = micAnalyser()
      let level = 0
      if (a) {
        if (!buf || buf.length !== a.fftSize) buf = new Float32Array(a.fftSize)
        a.getFloatTimeDomainData(buf)
        let sum = 0
        for (const x of buf) sum += x * x
        const db = 20 * Math.log10(Math.sqrt(sum / buf.length) || 1e-8)
        level = Math.max(0, Math.min(1, (db + 60) / 50))
      }
      // 上升快、回落慢，看着不抖
      shown = level > shown ? level : shown * 0.9 + level * 0.1
      const lit = Math.round(shown * cells)
      dots.forEach((el, i) => { el.dataset.on = i < lit ? (i >= cells * 0.85 ? 'hot' : 'on') : '' })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [cells])
  return (
    <div className="mt-1 mb-3 px-0.5">
      <div ref={box} className="flex gap-[3px]">
        {Array.from({ length: cells }, (_, i) => (
          <i key={i} className="h-2 flex-1 rounded-full bg-dim/60 transition-colors duration-75 data-[on=hot]:bg-rose-deep data-[on=on]:bg-mint" />
        ))}
      </div>
    </div>
  )
}

function Devices({ list, value, set, needPerm, ask }: { list: Dev[]; value: string; set: (id: string) => void; needPerm?: boolean; ask?: () => void }) {
  const all = [{ id: '', label: '系统默认' }, ...list]
  return (
    <div className="border-t border-edge pt-2">
      <div className="mb-1 px-1 text-[11px] font-semibold tracking-wide text-faint">设备</div>
      <div className="max-h-[min(188px,30vh)] overflow-y-auto">
        {all.map((m) => (
          <button key={m.id || 'default'} onClick={() => set(m.id)} title={m.label}
            className={cx('flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[12.5px] outline-none transition-colors hover:bg-black/[0.05]', value === m.id ? 'font-semibold text-ink' : 'text-sub')}>
            <span className="min-w-0 flex-1 truncate">{m.label}</span>
            {value === m.id && <Check size={14} className="shrink-0 text-rose" />}
          </button>
        ))}
      </div>
      {needPerm && ask && <button onClick={ask} className="mt-1 px-2 text-[11.5px] text-link hover:underline">{isMacApp ? '显示设备名' : '允许麦克风权限以显示设备名'}</button>}
    </div>
  )
}

function More({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="mt-1.5 flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-[12.5px] text-faint outline-none transition-colors hover:bg-black/[0.05] hover:text-ink">
      <Settings2 size={14} />语音设置
    </button>
  )
}
