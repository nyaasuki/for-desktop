import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { BellOff, Check, CheckCheck, ChevronRight, Folder as FolderIcon, FolderOpen, FolderX, MessageCircle, PanelLeftClose, PanelLeftOpen, Palette, Pencil, Plus } from 'lucide-react'
import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { Roll, Tip, cx, spring } from '../ui'
import { editFolder, deleteFolder, entries, fold, move, toggleFolder, type Entry } from '../lib/ordering'
import { ServerRailMenu, menuItem, menuPopup } from './server/NotifyMenu'
import { AddServer, Field, FormDialog, input } from './server/dialogs'

/*
  左边的服务器栏：私信、服务器、文件夹。
  按住拖动可以排序；拖到另一个服务器正中间会合成一个文件夹，拖到文件夹上就放进去；
  拖动时栏里的东西不动，用一条线 / 一圈高亮表示会放到哪里（跟网页端一样，这样才能「拖到上面」）。
  顺序和文件夹存在服务器上（lib/ordering.ts），网页端看到的是同一套。
  最下面的按钮可以把栏拉宽，图标旁边显示服务器名（记在本机）。
*/

export const HOME = '@home'
export type RailServer = { id: string; name: string; icon?: string; unread: boolean; mentions: number; muted: boolean }

export const FOLDER_COLOURS = ['#e0567a', '#e8894f', '#d9b23a', '#3aa57a', '#3aa0b8', '#5b84e0', '#8f6fd8', '#8a847e']
const tint = (colour: string | undefined, pct: number) => colour ? `color-mix(in srgb, ${colour} ${pct}%, transparent)` : undefined

type Intent = { type: 'fold'; target: string } | { type: 'move'; before?: string; parent?: string }
type Slot = { id: string; kind: 'server' | 'folder'; parent?: string; el: HTMLElement }

export function ServerRail({ servers, active, setActive, homeBadge, phone }: {
  servers: RailServer[]; active: string; setActive: (id: string) => void; homeBadge: number
  /** 手机布局：窄一点、不能拖动排序（手指按住要能滚动），没有展开按钮 */
  phone?: boolean
}) {
  const { client } = useClient()
  const c = client!
  const list = useSnapshot(() => entries(c.servers.toList().map((s) => s.id)), [c])
  const info = new Map(servers.map((s) => [s.id, s]))
  const [add, setAdd] = useState(false)
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null)
  const [wideRaw, setWideRaw] = useState(() => localStorage.getItem('stoat:rail-wide') === '1')
  const wide = wideRaw && !phone
  const setWide = (v: boolean) => { setWideRaw(v); localStorage.setItem('stoat:rail-wide', v ? '1' : '0') }
  const cell = wide ? 'w-full justify-start gap-3 pl-4 pr-3 flex items-center touch-none' : cx(phone ? 'w-[68px] h-12' : 'w-[76px] touch-none', 'grid place-items-center')

  /* ---------- 拖动 ---------- */
  // 每个能拖、能放的格子按显示顺序登记（展开的文件夹里的服务器带 parent）
  const slots = useRef(new Map<string, Slot>())
  const groups = useRef(new Map<string, HTMLElement>())
  const nav = useRef<HTMLElement>(null)
  const [drag, setDrag] = useState<{ id: string; kind: 'server' | 'folder'; x: number; y: number } | null>(null)
  const [intent, setIntent] = useState<Intent | null>(null)
  const swallowClick = useRef(false)
  /** 正在拖的那一次的收尾：取消、失焦、卸载都走它 */
  const endDrag = useRef<((apply: boolean) => void) | null>(null)
  useEffect(() => () => endDrag.current?.(false), [])
  const reg = (id: string, kind: Slot['kind'], parent?: string) => (el: HTMLElement | null) => {
    if (el) slots.current.set(id, { id, kind, parent, el }); else slots.current.delete(id)
  }

  /** 指针在 (x, y) 时，拖着 dragId 会放到哪里 */
  const intentAt = (dragId: string, kind: Slot['kind'], x: number, y: number): Intent | null => {
    const box = nav.current?.getBoundingClientRect()
    if (!box || x < box.left - 80 || x > box.right + 80) return null
    // 拖文件夹时只看顶层（文件夹整块算一格），拖服务器时看每一格
    const order = list.flatMap((e) => e.type === 'folder' && !e.folder.collapsed ? [e.id, ...e.servers] : [e.id])
    const cells = order.map((id) => slots.current.get(id)).filter((s): s is Slot => !!s && (kind === 'server' || !s.parent))
    const rect = (s: Slot) => (kind === 'folder' && s.kind === 'folder' ? groups.current.get(s.id) ?? s.el : s.el).getBoundingClientRect()
    if (!cells.length) return null
    if (y < rect(cells[0]).top) return { type: 'move', before: cells[0].id }
    for (let i = 0; i < cells.length; i++) {
      const s = cells[i]
      const r = rect(s)
      // 格子之间有间隙，往下多算一点
      if (y > r.bottom + 8) continue
      if (s.id === dragId) return null
      const rel = (y - r.top) / r.height
      // 中间一半：合并（文件夹不能放进文件夹；展开的文件夹里的服务器不当合并目标）
      if (kind === 'server' && !s.parent && Math.abs(rel - 0.5) < 0.25) return { type: 'fold', target: s.id }
      if (rel < 0.5) return { type: 'move', before: s.id, parent: s.parent }
      // 下半：放到它后面
      if (kind === 'server' && s.kind === 'folder' && list.some((e) => e.id === s.id && e.type === 'folder' && !e.folder.collapsed)) {
        const first = cells[i + 1]
        return { type: 'move', before: first?.parent === s.id ? first.id : undefined, parent: s.id }
      }
      const next = cells.slice(i + 1).find((n) => kind === 'folder' || n.parent === s.parent || !n.parent)
      if (s.parent && next?.parent !== s.parent) return { type: 'move', before: undefined, parent: s.parent }
      // 下一个格子和它同在一个展开的文件夹里：还在这个文件夹里
      return { type: 'move', before: next?.id, parent: s.parent }
    }
    return { type: 'move', before: undefined }
  }

  const press = (id: string, kind: Slot['kind']) => (e: React.PointerEvent) => {
    if (e.button !== 0 || phone) return
    endDrag.current?.(false)
    const pid = e.pointerId
    const sx = e.clientX
    const sy = e.clientY
    let on = false
    let last: Intent | null = null
    const moveFn = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return
      if (!on && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return
      on = true
      last = intentAt(id, kind, ev.clientX, ev.clientY)
      setDrag({ id, kind, x: ev.clientX, y: ev.clientY })
      setIntent(last)
    }
    const stop = (apply: boolean) => {
      if (endDrag.current !== stop) return
      endDrag.current = null
      window.removeEventListener('pointermove', moveFn)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
      if (on) {
        swallowClick.current = true
        setTimeout(() => { swallowClick.current = false }, 0)
        const known = c.servers.toList().map((s) => s.id)
        if (apply && last?.type === 'fold') fold(known, last.target, id)
        else if (apply && last?.type === 'move') move(known, id, last.before, last.parent)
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
  const click = (fn: () => void) => () => { if (!swallowClick.current) fn() }

  const lineBefore = (id: string) => intent?.type === 'move' && intent.before === id
  const folding = (id: string) => intent?.type === 'fold' && intent.target === id
  const dim = (id: string) => drag?.id === id

  const serverBtn = (s: RailServer, parent?: string) => {
    const on = active === s.id
    const btn = (
      <button ref={reg(s.id, 'server', parent)} aria-label={s.name} aria-current={on} onClick={click(() => setActive(s.id))} onPointerDown={press(s.id, 'server')}
        className={cx('group relative', cell, dim(s.id) && 'opacity-40')}>
        {lineBefore(s.id) && <span className="absolute -top-[5px] left-1/2 h-[3px] w-10 -translate-x-1/2 rounded-full bg-rose" />}
        {on && <motion.span layoutId="rail-pill" transition={spring} className="absolute left-0 h-8 w-1 rounded-r-full bg-rose" />}
        <motion.div whileHover={{ scale: 1.06 }} transition={spring}
          className={cx('grid size-11 shrink-0 place-items-center overflow-hidden rounded-[15px] text-[16px] font-bold ring-1 ring-black/[0.06] transition-[filter,opacity] duration-200',
            !on && 'opacity-85 saturate-[.6] group-hover:opacity-100 group-hover:saturate-100',
            folding(s.id) && 'ring-[3px] ring-rose opacity-100 saturate-100',
            !s.icon && (on ? 'bg-rose-soft text-rose-deep' : 'bg-card text-sub'))}>
          {s.id === HOME ? <MessageCircle size={20} /> : s.icon ? <img src={s.icon} alt="" className="size-full object-cover" draggable={false} /> : [...s.name][0]}
        </motion.div>
        {wide && <span className={cx('min-w-0 flex-1 truncate text-left text-[13.5px]', on ? 'font-semibold text-ink' : s.unread ? 'font-semibold text-ink' : 'text-sub group-hover:text-ink')}>{s.name}</span>}
        {wide && s.muted && <BellOff size={13} className="shrink-0 text-faint" aria-label="已静音" />}
        <Badge n={s.mentions} inline={wide} phone={phone} />
        {!on && <UnreadDot show={s.unread && !s.mentions} inline={wide} phone={phone} />}
        {!wide && s.muted && <span title="已静音" className={cx('absolute grid size-[18px] place-items-center rounded-full bg-card text-faint ring-2 ring-body', phone ? 'right-[8px] bottom-[-1px]' : 'right-[12px] bottom-[-3px]')}><BellOff size={10} /></span>}
      </button>
    )
    if (wide) return <div key={s.id} className="w-full">{s.id === HOME ? btn : <ServerRailMenu serverId={s.id}>{btn}</ServerRailMenu>}</div>
    // 手机上没有悬停提示
    if (phone) return <div key={s.id}>{s.id === HOME ? btn : <ServerRailMenu serverId={s.id}>{btn}</ServerRailMenu>}</div>
    return (
      <Tip key={s.id} label={s.muted ? `${s.name}（已静音）` : s.name} side="right">
        {s.id === HOME ? btn : <ServerRailMenu serverId={s.id}>{btn}</ServerRailMenu>}
      </Tip>
    )
  }

  const folderEntry = (e: Extract<Entry, { type: 'folder' }>) => {
    const f = e.folder
    const members = e.servers.map((id) => info.get(id)).filter((s): s is RailServer => !!s)
    const name = f.name || '文件夹'
    const mentions = members.reduce((n, s) => n + s.mentions, 0)
    // 正在看的那个服务器不算（打开着就读掉了）；文件夹里别的服务器有未读照样点圆点，哪怕选中的服务器就在这个文件夹里
    const unread = members.some((s) => s.unread && s.id !== active)
    const holds = members.some((s) => s.id === active)
    const open = !f.collapsed
    const head = (
      <button ref={reg(f.id, 'folder')} aria-label={`${name}（文件夹）`} aria-expanded={open} onClick={click(() => toggleFolder(f.id))} onPointerDown={press(f.id, 'folder')}
        className={cx('group relative', cell, dim(f.id) && 'opacity-40')}>
        {lineBefore(f.id) && <span className="absolute -top-[5px] left-1/2 h-[3px] w-10 -translate-x-1/2 rounded-full bg-rose" />}
        {!open && holds && <motion.span layoutId="rail-pill" transition={spring} className="absolute left-0 h-8 w-1 rounded-r-full bg-rose" />}
        <motion.div whileHover={{ scale: 1.06 }} transition={spring}
          style={{ background: tint(f.colour, open ? 22 : 30) }}
          className={cx('grid size-11 shrink-0 place-items-center overflow-hidden rounded-[15px] ring-1 ring-black/[0.06]', !f.colour && 'bg-well', folding(f.id) && 'ring-[3px] ring-rose')}>
          {open
            ? <FolderOpen size={20} style={{ color: f.colour ?? 'var(--color-sub)' }} />
            : (
              <div className="grid size-[34px] grid-cols-2 content-center gap-[3px]">
                {members.slice(0, 4).map((s) => (
                  <div key={s.id} className="grid size-[15.5px] place-items-center overflow-hidden rounded-[5px] bg-card text-[8.5px] font-bold text-sub">
                    {s.icon ? <img src={s.icon} alt="" className="size-full object-cover" draggable={false} /> : [...s.name][0]}
                  </div>
                ))}
              </div>
            )}
        </motion.div>
        {wide && <span className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-sub group-hover:text-ink">{name}<span className="ml-1.5 font-mono text-[10.5px] font-normal text-faint">{members.length}</span></span>}
        {!open && <Badge n={mentions} inline={wide} phone={phone} />}
        {!open && <UnreadDot show={unread && !mentions} inline={wide} phone={phone} />}
      </button>
    )
    return (
      <div key={f.id} ref={(el) => { if (el) groups.current.set(f.id, el); else groups.current.delete(f.id) }}
        className={cx('flex flex-col gap-2', wide ? 'w-full items-stretch' : 'items-center', open && 'rounded-[18px] pb-2')}
        style={open ? { background: tint(f.colour, 12) ?? 'color-mix(in srgb, var(--color-ink) 4%, transparent)' } : undefined}>
        {wide || phone ? <FolderMenu id={f.id} name={name} colour={f.colour} open={open} serverIds={e.servers} onRename={() => setRename({ id: f.id, name: f.name })}>{head}</FolderMenu> : (
          <Tip label={name} side="right">
            <FolderMenu id={f.id} name={name} colour={f.colour} open={open} serverIds={e.servers} onRename={() => setRename({ id: f.id, name: f.name })}>{head}</FolderMenu>
          </Tip>
        )}
        {open && members.map((s) => serverBtn(s, f.id))}
        {open && intent?.type === 'move' && intent.parent === f.id && !intent.before && <span className="-mt-1 h-[3px] w-10 rounded-full bg-rose" />}
      </div>
    )
  }

  const dragged = drag && (drag.kind === 'server' ? info.get(drag.id) : null)
  const draggedFolder = drag?.kind === 'folder' ? list.find((e) => e.id === drag.id) : undefined
  return (
    <nav ref={nav} aria-label="服务器" className={cx('flex shrink-0 flex-col gap-2 overflow-x-hidden overflow-y-auto pt-2 pb-3 transition-[width] duration-200', wide ? 'w-[220px] items-stretch pr-2' : phone ? 'w-[68px] items-center' : 'w-[76px] items-center')}>
      <LayoutGroup id="rail">
        {serverBtn({ id: HOME, name: '私信', unread: false, mentions: homeBadge, muted: false })}
        {list.map((e) => {
          if (e.type === 'folder') return folderEntry(e)
          const s = info.get(e.id)
          return s ? serverBtn(s) : null
        })}
      </LayoutGroup>
      {intent?.type === 'move' && !intent.before && !intent.parent && <span className="-my-1 h-[3px] w-10 shrink-0 rounded-full bg-rose" />}
      {wide ? (
        <button onClick={() => setAdd(true)} className="group flex w-full shrink-0 items-center gap-3 pr-3 pl-4 text-faint hover:text-rose">
          <span className="grid size-11 shrink-0 place-items-center rounded-[15px] border border-dashed border-dim transition-colors group-hover:border-rose"><Plus size={20} /></span>
          <span className="text-[13px] font-semibold">创建或加入服务器</span>
        </button>
      ) : phone ? (
        <button onClick={() => setAdd(true)} aria-label="创建或加入服务器"
          className="grid size-11 shrink-0 place-items-center rounded-[15px] border border-dashed border-dim text-faint"><Plus size={20} /></button>
      ) : (
        <Tip label="创建或加入服务器" side="right">
          <motion.button whileHover={{ scale: 1.06 }} transition={spring} onClick={() => setAdd(true)} aria-label="创建或加入服务器"
            className="grid size-11 shrink-0 place-items-center rounded-[15px] border border-dashed border-dim text-faint transition-colors hover:border-rose hover:text-rose">
            <Plus size={20} />
          </motion.button>
        </Tip>
      )}
      <div className="min-h-2 flex-1" />
      {!phone && <div className={cx('shrink-0', wide ? 'pl-4' : '')}>
        <Tip label={wide ? '收起侧栏' : '展开侧栏，显示服务器名'} side="right">
          <button onClick={() => setWide(!wide)} aria-label={wide ? '收起侧栏' : '展开侧栏'} aria-pressed={wide}
            className="grid size-11 place-items-center rounded-[15px] text-faint transition-colors hover:bg-black/[0.05] hover:text-ink">
            {wide ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </button>
        </Tip>
      </div>}
      <AddServer open={add} setOpen={setAdd} />
      <RenameFolder target={rename} close={() => setRename(null)} />
      {drag && (dragged || draggedFolder) && (
        <div className="pointer-events-none fixed z-[60] grid size-11 place-items-center overflow-hidden rounded-[15px] bg-card text-[16px] font-bold text-sub opacity-90 shadow-lg ring-1 ring-black/10"
          style={{ left: drag.x - 22, top: drag.y - 22 }}>
          {dragged ? (dragged.icon ? <img src={dragged.icon} alt="" className="size-full object-cover" /> : [...dragged.name][0]) : <FolderIcon size={20} />}
        </div>
      )}
    </nav>
  )
}

/**
  有未读、没人 @：右上角一个主题色小圆角标（和 @ 数字角标同一个位置，原来左边那根灰短条太不显眼）。
  12 大、离格子顶 0 右 16：圆心和数字角标的圆心重合，125%、150%、175% 下都落在整像素上。
  展开侧栏时排在名字后面，同样 12 大（在 44 高的行里居中才落在整像素上）
*/
function UnreadDot({ show, inline, phone }: { show: boolean; inline?: boolean; phone?: boolean }) {
  return (
    <AnimatePresence mode="popLayout">
      {show && (
        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring} aria-label="有未读消息"
          className={cx('shrink-0 rounded-full bg-rose', inline ? 'mr-1 size-3' : cx('absolute size-3 ring-2 ring-body', phone ? 'top-[2px] right-[12px]' : 'top-0 right-[16px]'))} />
      )}
    </AnimatePresence>
  )
}

function Badge({ n, inline, phone }: { n: number; inline?: boolean; phone?: boolean }) {
  return (
    <AnimatePresence mode="popLayout">
      {n > 0 && (
        // 20 高，宽度按位数取 4 的倍数（数字是等宽字体；超过 99 显示「99+」，和频道列表、标题栏 @ 按钮一致）：右边对齐时左边、展开侧栏时在 44 高的行里居中，125%、150%、175% 下都落在整像素上。
        // 数字用 Roll center 按大写字高上下正中，不用再在底下垫像素；不认裁边的旧内核里 10.5px 的数字会偏上约 1 像素，顶上垫 1 像素补回来
        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring}
          style={{ width: n < 10 ? 20 : n < 100 ? 24 : 32 }}
          className={cx('grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-rose px-1 font-mono text-[10.5px] font-bold text-white not-supports-[text-box:trim-both_cap_alphabetic]:pt-px', inline ? 'relative z-[1]' : cx('absolute z-[1] ring-2 ring-body', phone ? 'top-[-2px] right-[8px]' : 'top-[-4px] right-[12px]'))}>
          <Roll value={n > 99 ? '99+' : n} center />
        </motion.span>
      )}
    </AnimatePresence>
  )
}

function FolderMenu({ id, name, colour, open, serverIds, onRename, children }: {
  id: string; name: string; colour?: string; open: boolean; serverIds: string[]; onRename: () => void; children: ReactNode
}) {
  const { client } = useClient()
  const c = client!
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal className="relative z-50">
        <ContextMenu.Positioner className="z-50 outline-none">
          <ContextMenu.Popup className={menuPopup}>
            <div className="truncate px-2.5 pt-1 pb-1.5 font-mono text-[11px] text-faint">{name} · {serverIds.length} 个服务器</div>
            <ContextMenu.Item onClick={() => toggleFolder(id)} className={menuItem}>{open ? <FolderIcon size={15} /> : <FolderOpen size={15} />}{open ? '收起' : '展开'}</ContextMenu.Item>
            <ContextMenu.Item onClick={() => serverIds.forEach((s) => { c.servers.get(s)?.ack().catch(() => {}) })} className={menuItem}><CheckCheck size={15} />全部标为已读</ContextMenu.Item>
            <div className="my-1 h-px bg-line" />
            <ContextMenu.Item onClick={onRename} className={menuItem}><Pencil size={15} />改名</ContextMenu.Item>
            <ContextMenu.SubmenuRoot>
              <ContextMenu.SubmenuTrigger className={menuItem}><Palette size={15} /><span className="flex-1">颜色</span><ChevronRight size={14} className="text-faint" /></ContextMenu.SubmenuTrigger>
              <ContextMenu.Portal className="relative z-50">
                <ContextMenu.Positioner className="z-50 outline-none" sideOffset={6} alignOffset={-6}>
                  <ContextMenu.Popup className={cx(menuPopup, 'min-w-0')}>
                    <div className="grid grid-cols-4 gap-1.5 p-1.5">
                      {FOLDER_COLOURS.map((col) => (
                        <ContextMenu.Item key={col} aria-label={col} onClick={() => editFolder(id, { colour: col })}
                          className="grid size-7 cursor-pointer place-items-center rounded-full text-white outline-none ring-offset-2 data-[highlighted]:ring-2 data-[highlighted]:ring-ink/30" style={{ background: col }}>
                          {colour === col && <Check size={14} />}
                        </ContextMenu.Item>
                      ))}
                    </div>
                    <ContextMenu.Item onClick={() => editFolder(id, { colour: undefined })} className={menuItem}>不用颜色</ContextMenu.Item>
                  </ContextMenu.Popup>
                </ContextMenu.Positioner>
              </ContextMenu.Portal>
            </ContextMenu.SubmenuRoot>
            <div className="my-1 h-px bg-line" />
            <ContextMenu.Item onClick={() => deleteFolder(id)} className={cx(menuItem, 'text-rose-deep')}><FolderX size={15} />解散文件夹</ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function RenameFolder({ target, close }: { target: { id: string; name: string } | null; close: () => void }) {
  const [name, setName] = useState('')
  useEffect(() => { if (target) setName(target.name) }, [target])
  return (
    <FormDialog open={!!target} setOpen={(v) => { if (!v) close() }} title="文件夹名字" action="保存" desc="只有你自己看得到，网页端也会同步。"
      onSubmit={async () => { if (target) editFolder(target.id, { name: name.trim() }) }}>
      <Field label="名字"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="文件夹" className={input} /></Field>
    </FormDialog>
  )
}
