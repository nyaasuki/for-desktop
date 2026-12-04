import { useState, useSyncExternalStore } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { Check, Eye, Folder, Hash, Link2, Lock, Mic, MonitorUp, Plus, RefreshCw, Send, SmilePlus, Upload, Users, Volume2, X } from 'lucide-react'
import { categories } from './data'
import { cx, soft, spring } from './ui'
import { roleDefs } from './ServerSettings'

/*
  频道权限（按角色）：
  - Stoat 后端本来就支持：每个频道有 default_permissions 和 role_permissions（allow / deny）。
  - 分类在后端只是分组、不带权限。客户端补一层：分类也能设权限，里面的频道默认「和分类同步」；
    单独改了某个频道就变成「自定义」，可以一键重新同步。真实实现时，改分类 = 批量写里面每个已同步频道。
*/

export type Tri = 'allow' | 'inherit' | 'deny'
type Ov = Record<string, Record<string, Tri>> // role -> perm -> tri

export const permList = [
  { k: 'view', name: '查看频道', desc: '关掉就看不到这个频道', icon: Eye, kind: 'both' },
  { k: 'send', name: '发送消息', desc: '', icon: Send, kind: 'text' },
  { k: 'files', name: '上传文件', desc: '', icon: Upload, kind: 'text' },
  { k: 'react', name: '添加回应', desc: '', icon: SmilePlus, kind: 'text' },
  { k: 'invite', name: '创建邀请', desc: '邀请链接直达这个频道', icon: Link2, kind: 'both' },
  { k: 'connect', name: '连接语音', desc: '', icon: Volume2, kind: 'voice' },
  { k: 'speak', name: '说话', desc: '', icon: Mic, kind: 'voice' },
  { k: 'video', name: '视频和屏幕共享', desc: '', icon: MonitorUp, kind: 'voice' },
] as const

/* ---------- 全局状态 ---------- */

let st = {
  cat: { captain: { everyone: { view: 'deny' }, captain: { view: 'allow' }, admin: { view: 'allow' } } } as Record<string, Ov>,
  ch: {} as Record<string, { synced: boolean; ov: Ov }>,
}
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
export function usePerms() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => st)
}
const catOf = (chId: string) => categories.find((c) => c.channels.some((x) => x.id === chId))
/** 频道实际生效的覆盖：同步时用分类的 */
export function effective(chId: string, s = st): Ov {
  const c = s.ch[chId]
  if (c && !c.synced) return c.ov
  return s.cat[catOf(chId)?.id ?? ''] ?? {}
}
export const isPrivate = (chId: string, s = st) => effective(chId, s).everyone?.view === 'deny'
export const catPrivate = (catId: string, s = st) => s.cat[catId]?.everyone?.view === 'deny'
export function visibleTo(ov: Ov) { return roleDefs.filter((r) => r.id !== 'everyone' && ov[r.id]?.view === 'allow') }

function setTri(target: { type: 'channel' | 'category'; id: string }, role: string, perm: string, v: Tri) {
  const put = (ov: Ov): Ov => ({ ...ov, [role]: { ...(ov[role] ?? {}), [perm]: v } })
  if (target.type === 'category') st = { ...st, cat: { ...st.cat, [target.id]: put(st.cat[target.id] ?? {}) } }
  else st = { ...st, ch: { ...st.ch, [target.id]: { synced: false, ov: put(effective(target.id)) } } }
  emit()
}
function resync(chIds: string[]) {
  const ch = { ...st.ch }; chIds.forEach((id) => { ch[id] = { synced: true, ov: {} } })
  st = { ...st, ch }; emit()
}
/** 建频道 / 分类时用：只有这些角色能看到 */
export function makePrivate(type: 'channel' | 'category', id: string, roles: string[]) {
  const ov: Ov = { everyone: { view: 'deny' }, ...Object.fromEntries(roles.map((r) => [r, { view: 'allow' as Tri }])) }
  if (type === 'category') st = { ...st, cat: { ...st.cat, [id]: ov } }
  else st = { ...st, ch: { ...st.ch, [id]: { synced: false, ov } } }
  emit()
}

/* ---------- 角色选择小片（建频道也用） ---------- */

export function RolePicker({ value, set }: { value: string[]; set: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {roleDefs.filter((r) => r.id !== 'everyone').map((r) => {
        const on = value.includes(r.id)
        return (
          <motion.button key={r.id} whileTap={{ scale: 0.95 }} onClick={() => set(on ? value.filter((x) => x !== r.id) : [...value, r.id])}
            className={cx('flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] font-semibold transition-colors', on ? 'bg-white text-ink ring-2' : 'bg-black/[0.04] text-sub hover:bg-black/[0.07]')}
            style={on ? { ['--tw-ring-color' as string]: r.color + '88' } : undefined}>
            <span className="size-2.5 rounded-full" style={{ background: r.color }} />{r.name}
            {on && <Check size={13} style={{ color: r.color }} />}
          </motion.button>
        )
      })}
    </div>
  )
}

/* ---------- 权限弹窗 ---------- */

const triStyle: Record<Tri, string> = { deny: 'bg-rose text-white', inherit: 'bg-white text-sub ring-1 ring-black/10', allow: 'bg-mint text-white' }

function TriSwitch({ value, set }: { value: Tri; set: (v: Tri) => void }) {
  const opts: { v: Tri; label: string }[] = [{ v: 'deny', label: '✕' }, { v: 'inherit', label: '/' }, { v: 'allow', label: '✓' }]
  return (
    <div className="well flex rounded-[10px] p-0.5">
      {opts.map((o) => (
        <button key={o.v} onClick={() => set(o.v)} aria-label={o.v === 'deny' ? '拒绝' : o.v === 'allow' ? '允许' : '默认'}
          className={cx('relative grid h-7 w-8 place-items-center rounded-[8px] font-mono text-[12px] font-bold transition-colors', value === o.v ? '' : 'text-faint hover:text-sub')}>
          {value === o.v && <motion.span layoutId="tri" transition={spring} className={cx('absolute inset-0 rounded-[8px]', triStyle[o.v])} />}
          <span className={cx('relative', value === o.v && (o.v === 'inherit' ? 'text-sub' : 'text-white'))}>{o.label}</span>
        </button>
      ))}
    </div>
  )
}

export function PermDialog({ target, setTarget }: { target: { type: 'channel' | 'category'; id: string } | null; setTarget: (t: null) => void }) {
  const s = usePerms()
  const [role, setRole] = useState('everyone')
  const open = !!target
  const cat = target?.type === 'category' ? categories.find((c) => c.id === target.id) : target ? catOf(target.id) : undefined
  const ch = target?.type === 'channel' ? cat?.channels.find((c) => c.id === target.id) : undefined
  const ov: Ov = !target ? {} : target.type === 'category' ? s.cat[target.id] ?? {} : effective(target.id, s)
  const synced = target?.type === 'channel' ? (s.ch[target.id]?.synced ?? true) : true
  const kinds = target?.type === 'category' ? ['both', 'text', 'voice'] : ['both', ch?.kind ?? 'text']
  const perms = permList.filter((p) => kinds.includes(p.kind))
  const priv = ov.everyone?.view === 'deny'
  const vis = visibleTo(ov)
  const inCat = cat?.channels ?? []
  const custom = inCat.filter((c) => s.ch[c.id] && !s.ch[c.id].synced)

  const setPriv = (v: boolean) => {
    if (!target) return
    setTri(target, 'everyone', 'view', v ? 'deny' : 'inherit')
    if (v && !vis.length) setTri(target, 'admin', 'view', 'allow')
  }
  const setVisible = (ids: string[]) => {
    if (!target) return
    roleDefs.filter((r) => r.id !== 'everyone').forEach((r) => {
      const want = ids.includes(r.id) ? 'allow' : 'inherit'
      if ((ov[r.id]?.view ?? 'inherit') !== want) setTri(target, r.id, 'view', want)
    })
  }

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && setTarget(null)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#d9d6d1]/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex h-[min(660px,90vh)] w-[min(860px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <header className="flex shrink-0 items-center gap-3 px-7 pt-6 pb-4">
            <div className="grid size-10 place-items-center rounded-[13px] bg-rose-soft text-rose">
              {target?.type === 'category' ? <Folder size={19} /> : ch?.kind === 'voice' ? <Volume2 size={19} /> : <Hash size={19} />}
            </div>
            <div className="flex-1 leading-tight">
              <Dialog.Title className="text-[18px] font-bold">{target?.type === 'category' ? `分类「${cat?.name}」的权限` : `${ch?.kind === 'voice' ? '' : '#'}${ch?.name} 的权限`}</Dialog.Title>
              <div className="mt-0.5 text-[12.5px] text-faint">{target?.type === 'category' ? `改动会同步到分类里 ${inCat.length - custom.length} 个已同步的频道` : `在分类「${cat?.name}」里`}</div>
            </div>
            <Dialog.Close aria-label="关闭" className="grid size-8 place-items-center rounded-[10px] text-faint hover:bg-black/[0.05] hover:text-ink"><X size={17} /></Dialog.Close>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7">
            {/* 同步状态 */}
            <AnimatePresence initial={false} mode="wait">
              {target?.type === 'channel' ? (
                <motion.div key={synced ? 's' : 'c'} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
                  className={cx('mb-4 flex items-center gap-3 rounded-[16px] px-4 py-3 text-[13px]', synced ? 'bg-mint/10 text-[#2f7f5d]' : 'bg-[#f6ead2] text-[#8a5a12]')}>
                  {synced ? <RefreshCw size={16} /> : <Lock size={16} />}
                  <span className="flex-1">{synced ? `和分类「${cat?.name}」同步，改分类权限时这里跟着变。` : `已自定义，不再跟随分类「${cat?.name}」。`}</span>
                  {!synced && <button onClick={() => resync([target.id])} className="rounded-[10px] bg-white/80 px-3 py-1.5 text-[12.5px] font-semibold hover:bg-white">重新同步</button>}
                </motion.div>
              ) : target ? (
                <motion.div key="cat" className="mb-4 rounded-[16px] bg-white/55 p-3 ring-1 ring-black/[0.04]">
                  <div className="mb-2 flex items-center gap-2 px-1 text-[12.5px] text-sub">
                    <span className="flex-1">分类里的频道</span>
                    {custom.length > 0 && <button onClick={() => resync(custom.map((c) => c.id))} className="flex items-center gap-1 rounded-[9px] px-2 py-1 font-semibold text-rose-deep hover:bg-rose-soft"><RefreshCw size={12} />全部同步</button>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {inCat.length === 0 && <span className="px-1 text-[12.5px] text-faint">还没有频道</span>}
                    {inCat.map((c) => {
                      const cs = s.ch[c.id] && !s.ch[c.id].synced
                      return (
                        <span key={c.id} className={cx('flex h-7 items-center gap-1 rounded-[9px] px-2 text-[12.5px]', cs ? 'bg-[#f6ead2] text-[#8a5a12]' : 'bg-black/[0.04] text-sub')}>
                          {c.kind === 'voice' ? <Volume2 size={12} /> : <Hash size={12} />}{c.name}
                          <span className="ml-0.5 font-mono text-[10.5px] opacity-75">{cs ? '自定义' : '已同步'}</span>
                        </span>
                      )
                    })}
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>

            {/* 简单模式：谁能看到 */}
            <div className="raised mb-5 rounded-[20px] p-4">
              <div className="flex items-center gap-3">
                <span className={cx('grid size-9 place-items-center rounded-[11px]', priv ? 'bg-rose-soft text-rose' : 'bg-black/[0.04] text-faint')}>{priv ? <Lock size={17} /> : <Users size={17} />}</span>
                <span className="flex-1 leading-tight">
                  <span className="block text-[14px] font-semibold">{priv ? '只有指定角色能看到' : '所有人都能看到'}</span>
                  <span className="mt-0.5 block text-[12px] text-faint">{priv ? (vis.length ? `${vis.map((r) => r.name).join('、')} 可见，服主始终可见` : '服主始终可见') : '打开后可以选哪些角色可见'}</span>
                </span>
                <button role="switch" aria-checked={priv} aria-label="私密" onClick={() => setPriv(!priv)}
                  className={cx('relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-200', priv ? 'bg-rose' : 'bg-[#dcd8d3]')}>
                  <motion.span layout transition={spring} className={cx('absolute top-[3px] size-5 rounded-full bg-white shadow', priv ? 'right-[3px]' : 'left-[3px]')} />
                </button>
              </div>
              <AnimatePresence initial={false}>
                {priv && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
                    <div className="pt-3.5"><RolePicker value={vis.map((r) => r.id)} set={setVisible} /></div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 高级：逐个角色逐项权限 */}
            <div className="mb-2 font-mono text-[11px] font-semibold tracking-wider text-faint">高级 · 按角色逐项设置</div>
            <div className="flex gap-5">
              <LayoutGroup id="perm-roles">
                <div className="w-[180px] shrink-0 space-y-1">
                  {[...roleDefs].reverse().map((r) => {
                    const n = Object.values(ov[r.id] ?? {}).filter((v) => v !== 'inherit').length
                    return (
                      <button key={r.id} onClick={() => setRole(r.id)} className={cx('relative flex h-10 w-full items-center gap-2.5 rounded-[12px] px-3 text-left text-[13.5px]', role === r.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                        {role === r.id && <motion.span layoutId="perm-role" transition={spring} className="raised absolute inset-0 rounded-[12px]" />}
                        <span className="relative size-2.5 rounded-full" style={{ background: r.color }} />
                        <span className="relative flex-1">{r.name}</span>
                        {n > 0 && <span className="relative rounded-md bg-rose-soft px-1.5 font-mono text-[10.5px] font-bold text-rose-deep">{n}</span>}
                      </button>
                    )
                  })}
                  <button className="flex h-10 w-full items-center gap-2 rounded-[12px] px-3 text-[13px] text-faint hover:text-sub"><Plus size={15} />添加成员覆盖</button>
                </div>
              </LayoutGroup>
              <div className="min-w-0 flex-1">
                <LayoutGroup id={'tri-' + role}>
                  {perms.map((p) => (
                    <div key={p.k} className="flex items-center gap-3 border-b border-[#e6e3de] py-3 last:border-0">
                      <span className="grid size-8 place-items-center rounded-[10px] bg-black/[0.04] text-faint"><p.icon size={15} /></span>
                      <span className="flex-1 leading-tight">
                        <span className="block text-[13.5px] font-semibold">{p.name}{target?.type === 'category' && p.kind !== 'both' && <span className="ml-1.5 font-mono text-[10.5px] font-normal text-faint">{p.kind === 'text' ? '文字' : '语音'}</span>}</span>
                        {p.desc && <span className="mt-0.5 block text-[12px] text-faint">{p.desc}</span>}
                      </span>
                      <LayoutGroup id={'tri-' + role + p.k}>
                        <TriSwitch value={ov[role]?.[p.k] ?? 'inherit'} set={(v) => target && setTri(target, role, p.k, v)} />
                      </LayoutGroup>
                    </div>
                  ))}
                </LayoutGroup>
                <div className="mt-3 text-[12px] leading-relaxed text-faint">✕ 拒绝 · / 跟随上一级（角色本身的权限）· ✓ 允许。多个角色冲突时，排在上面的角色优先。</div>
              </div>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
