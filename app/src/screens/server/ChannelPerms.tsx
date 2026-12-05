import { useEffect, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { Check, Slash, X } from 'lucide-react'
import { Permission } from '../../stoat/permissions/definitions'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { cx, spring } from '../../ui'
import { Block, Row } from '../../components/form'
import { permGroups, type PermKey } from './perms'
import { useAction } from './dialogs'

/*
  频道权限：在这个频道里给某个身份组（或「@所有人」）单独允许 / 拒绝某些权限，其余跟服务器设置走（继承）。
  每次点都直接存到服务器，按钮先在本地变，避免等事件时跳回去。
*/

type Tri = 'deny' | 'inherit' | 'allow'
type Ov = { a: number; d: number }

const extra: { k: PermKey; name: string; desc?: string }[] = [
  { k: 'ManageChannel', name: '管理频道', desc: '改这个频道的名字、简介，删除频道' },
  { k: 'ManagePermissions', name: '管理权限', desc: '改这个频道的权限' },
  { k: 'InviteOthers', name: '创建邀请' },
]

function TriSwitch({ value, set, label }: { value: Tri; set: (v: Tri) => void; label: string }) {
  const opts: { v: Tri; icon: typeof X; tip: string; on: string }[] = [
    { v: 'deny', icon: X, tip: '拒绝', on: 'bg-rose text-white' },
    { v: 'inherit', icon: Slash, tip: '继承', on: 'bg-white text-sub shadow-[0_1px_3px_rgb(60_50_40/.2)]' },
    { v: 'allow', icon: Check, tip: '允许', on: 'bg-mint text-white' },
  ]
  return (
    <div role="radiogroup" aria-label={label} className="well flex shrink-0 gap-0.5 rounded-[11px] p-[3px]">
      {opts.map((o) => (
        <button key={o.v} role="radio" aria-checked={value === o.v} aria-label={`${label}：${o.tip}`} title={o.tip} onClick={() => set(o.v)}
          className={cx('grid h-7 w-8 place-items-center rounded-[8px] transition-colors', value === o.v ? o.on : 'text-faint hover:text-ink')}>
          <o.icon size={14} strokeWidth={2.4} />
        </button>
      ))}
    </div>
  )
}

export function ChannelPerms({ channelId, open, setOpen }: { channelId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const data = useSnapshot(() => {
    const ch = c.channels.get(channelId)
    const s = ch?.server
    if (!ch || !s) return null
    const num = (o?: { a: bigint; d: bigint }): Ov => ({ a: Number(o?.a ?? 0n), d: Number(o?.d ?? 0n) })
    return {
      name: ch.name ?? '', voice: ch.isVoice,
      roles: s.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined })),
      over: { default: num(ch.defaultPermissions), ...Object.fromEntries(Object.entries(ch.rolePermissions ?? {}).map(([k, v]) => [k, num(v)])) } as Record<string, Ov>,
    }
  }, [channelId])
  const [sel, setSel] = useState('default')
  const [local, setLocal] = useState<Record<string, Ov>>({})
  useEffect(() => setLocal({}), [data])
  const { err, setErr, run } = useAction()
  useEffect(() => { if (open) { setErr(''); setSel('default') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null

  const cur = local[sel] ?? data.over[sel] ?? { a: 0, d: 0 }
  const state = (k: PermKey): Tri => { const b = Number(Permission[k]); return cur.a & b ? 'allow' : cur.d & b ? 'deny' : 'inherit' }
  const set = (k: PermKey, v: Tri) => {
    const b = Number(Permission[k])
    const next = { a: v === 'allow' ? cur.a | b : cur.a & ~b, d: v === 'deny' ? cur.d | b : cur.d & ~b }
    setLocal((m) => ({ ...m, [sel]: next }))
    void run(() => c.channels.get(channelId)!.setPermissions(sel, { allow: next.a, deny: next.d } as never))
  }
  const groups = [
    ...permGroups.filter((g) => g.title === '文字' || (data.voice && g.title === '语音')),
    { title: '管理', perms: extra },
  ]
  const changed = (id: string) => { const o = local[id] ?? data.over[id]; return !!o && (o.a !== 0 || o.d !== 0) }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-[#d9d6d1]/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-40 flex h-[min(640px,90vh)] w-[min(860px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <nav className="flex w-[220px] shrink-0 flex-col gap-1 overflow-y-auto p-4">
            <Dialog.Title className="mb-3 px-2 pt-1 leading-tight">
              <span className="block truncate text-[14px] font-bold">{data.voice ? '🔊' : '#'} {data.name}</span>
              <span className="font-mono text-[10.5px] font-normal text-faint">频道权限</span>
            </Dialog.Title>
            <LayoutGroup id="ch-roles">
              {[{ id: 'default', name: '@所有人', colour: '#8a847e' }, ...data.roles].map((r) => (
                <button key={r.id} onClick={() => { setSel(r.id); setErr('') }} aria-current={sel === r.id}
                  className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[13.5px]', sel === r.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                  {sel === r.id && <motion.span layoutId="ch-role-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                  <span className="relative size-2.5 shrink-0 rounded-full" style={{ background: r.colour ?? '#b5b0aa' }} />
                  <span className="relative min-w-0 flex-1 truncate text-left">{r.name}</span>
                  {changed(r.id) && <span className="relative size-1.5 rounded-full bg-rose" title="这个频道里改过" />}
                </button>
              ))}
            </LayoutGroup>
            <div className="mt-3 px-2 text-[11.5px] leading-relaxed text-faint">有红点的是在这个频道里单独改过的。</div>
          </nav>
          <div className="raised m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center gap-3 px-7">
              <div className="text-[16px] font-bold">{sel === 'default' ? '@所有人' : data.roles.find((r) => r.id === sel)?.name}</div>
              <div className="flex-1" />
              {changed(sel) && <button onClick={() => { setLocal((m) => ({ ...m, [sel]: { a: 0, d: 0 } })); void run(() => c.channels.get(channelId)!.setPermissions(sel, { allow: 0, deny: 0 } as never)) }}
                className="h-8 rounded-[10px] px-3 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05]">全部改回继承</button>}
              <Dialog.Close aria-label="关闭频道权限" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><X size={17} /></Dialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7">
              <div className="lcd mb-5 flex items-center gap-3 rounded-[16px] p-3 text-[12.5px] leading-relaxed text-sub">
                <span className="flex gap-2 font-mono text-[11px]"><span className="text-rose-deep">✕ 拒绝</span><span>／ 继承</span><span className="text-mint">✓ 允许</span></span>
                <span>「继承」就是照服务器里身份组的设置。拒绝和允许只在这个频道生效。</span>
              </div>
              {err && <div className="mb-3 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
              <AnimatePresence mode="wait">
                <motion.div key={sel} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }}>
                  {groups.map((g) => (
                    <Block key={g.title} title={g.title}>
                      {g.perms.map((p) => <Row key={p.k} title={p.name} desc={p.desc}><TriSwitch label={p.name} value={state(p.k)} set={(v) => set(p.k, v)} /></Row>)}
                    </Block>
                  ))}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
