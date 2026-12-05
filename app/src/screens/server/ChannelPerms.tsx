import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { Check, Folder, Hash, Lock, RefreshCw, Slash, Users, Volume2, X } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { cx, soft, spring } from '../../ui'
import { RolePicker } from './RolePicker'
import { Block, Row, Switch } from '../../components/form'
import { createSaveStore, useSaveQueue } from './savequeue'
import { hasPerm, permGroups, withPerm, type PermKey } from './perms'
import { catSetOf, chSet, isZero, pendingCat, rememberCat, sameOv, setKey, setPendingCat, zero, type Ov, type OvSet } from './catperms'

/*
  频道 / 分类权限：给某个身份组（或「@所有人」）单独允许 / 拒绝某些权限，其余跟服务器设置走（继承）。
  - 上面一张「谁能看到」的简单卡片：打开「私密」= @所有人 拒绝查看频道，再选哪些身份组允许。
  - 下面按身份组逐项设置。
  - 分类没有自己的权限（后端不支持），按 catperms.ts 的规则：分类的权限就是里面已同步频道的那一套，改分类 = 一起改这些频道。
  每次点都排队提交（savequeue.ts），按钮先在本地变。
*/

type Tri = 'deny' | 'inherit' | 'allow'
type Target = { type: 'channel'; id: string } | { type: 'category'; id: string; serverId: string }

const extra: { k: PermKey; name: string; desc?: string }[] = [
  { k: 'ManageChannel', name: '管理频道', desc: '改这个频道的名字、简介，删除频道' },
  { k: 'ManagePermissions', name: '管理权限', desc: '改这个频道的权限' },
  { k: 'InviteOthers', name: '创建邀请' },
]

function TriSwitch({ value, set, label }: { value: Tri; set: (v: Tri) => void; label: string }) {
  const opts: { v: Tri; icon: typeof X; tip: string; on: string }[] = [
    { v: 'deny', icon: X, tip: '拒绝', on: 'bg-rose text-white' },
    { v: 'inherit', icon: Slash, tip: '继承', on: 'bg-paper text-sub shadow-[0_1px_3px_rgb(60_50_40/.2)]' },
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
  return <PermsDialog target={{ type: 'channel', id: channelId }} open={open} setOpen={setOpen} />
}

export function CategoryPerms({ serverId, categoryId, open, setOpen }: { serverId: string; categoryId: string; open: boolean; setOpen: (v: boolean) => void }) {
  return <PermsDialog target={{ type: 'category', id: categoryId, serverId }} open={open} setOpen={setOpen} />
}

type Chan = { id: string; name: string; voice: boolean; set: OvSet }

/** 分类权限和频道权限改的是同一批「频道|身份组」，共用一个提交队列和本地值，互相不会拿旧值盖掉 */
const store = createSaveStore<Ov>()

/** 照分类同步后，这个频道会不会让更多人看到：任何一个对象（@所有人 或某个身份组）原来拒绝查看、之后不拒绝了，
    或者原来没有允许查看、之后允许了。看的是覆盖本身，不猜服务器的默认权限，宁可多问一次 */
const opensUp = (from: OvSet, to: OvSet) => [...new Set([...Object.keys(from), ...Object.keys(to)])].some((k) =>
  (hasPerm(from[k]?.d ?? 0, 'ViewChannel') && !hasPerm(to[k]?.d ?? 0, 'ViewChannel'))
  || (!hasPerm(from[k]?.a ?? 0, 'ViewChannel') && hasPerm(to[k]?.a ?? 0, 'ViewChannel')))

function PermsDialog({ target, open, setOpen }: { target: Target; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const data = useSnapshot(() => {
    const ch = target.type === 'channel' ? c.channels.get(target.id) : undefined
    const s = target.type === 'channel' ? ch?.server : c.servers.get(target.serverId)
    if (!s || (target.type === 'channel' && !ch)) return null
    const cats = s.orderedChannels.filter((k) => k.id !== 'default')
    const cat = target.type === 'category' ? cats.find((k) => k.id === target.id) : cats.find((k) => k.channels.some((x) => x?.id === target.id))
    if (target.type === 'category' && !cat) return null
    const pack = (x: NonNullable<typeof ch>): Chan => ({ id: x.id, name: x.name ?? '', voice: x.isVoice, set: chSet(x) })
    return {
      title: target.type === 'channel' ? ch!.name ?? '' : cat!.title,
      self: ch ? pack(ch) : null,
      cat: cat ? { id: cat.id, title: cat.title } : null,
      inCat: (cat?.channels ?? []).filter(Boolean).map(pack),
      roles: s.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined })),
    }
  }, [target.type, target.id])
  const [sel, setSel] = useState('default')
  const [pending, setPending] = useState<OvSet>(() => (target.type === 'category' ? pendingCat(target.id) : {}))

  // 队列的 key 是「频道|身份组」，分类一次改好几个频道也是一条条排队
  const roleIds = useMemo(() => ['default', ...(data?.roles.map((r) => r.id) ?? [])], [data])
  const server = useMemo(() => {
    const m: Record<string, Ov> = {}
    if (!data) return m
    for (const x of [...data.inCat, ...(data.self ? [data.self] : [])]) for (const r of roleIds) m[`${x.id}|${r}`] = x.set[r] ?? zero
    return m
  }, [data, roleIds])
  const q = useSaveQueue<Ov>(server, (key, next) => {
    const [ch, role] = key.split('|')
    return c.channels.get(ch)!.setPermissions(role, { allow: next.a, deny: next.d } as never)
  }, sameOv, store)
  // 同步会把私密频道变公开时，按钮要再点一次确认
  // 确认只对当时看到的那一批改动有效：频道或分类权限变了就要重新确认
  const [confirmKey, setConfirmKey] = useState('')
  useEffect(() => {
    if (!open) return
    q.setErr(''); setSel('default'); setConfirmKey('')
    if (target.type === 'category') setPending(pendingCat(target.id))
    // 打开时把现在的分类权限记下来，之后在这里改频道也不会把「分类」认成改过的那套
    if (data?.cat && data.inCat.length) { const cs = catSetOf(data.cat.id, data.inCat.map((x) => x.set)); if (cs) rememberCat(data.cat.id, cs) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null

  // 本地还没存上的改动叠上去，界面马上变
  const eff = (x: Chan): Chan => {
    const set: OvSet = {}
    for (const r of roleIds) { const v = q.local[`${x.id}|${r}`] ?? x.set[r]; if (v && !isZero(v)) set[r] = v }
    return { ...x, set }
  }
  const inCat = data.inCat.map(eff)
  const self = data.self ? eff(data.self) : null
  const catSet = data.cat ? (catSetOf(data.cat.id, inCat.map((x) => x.set)) ?? (target.type === 'category' ? pending : {})) : null
  const synced = (x: Chan) => !!catSet && setKey(x.set) === setKey(catSet)
  const isCat = target.type === 'category'
  const cur: OvSet = isCat ? catSet ?? {} : self?.set ?? {}
  const followers = isCat ? inCat.filter(synced) : []
  const confirmOpen = confirmKey !== ''

  const apply = (role: string, next: Ov) => {
    if (!isCat) { q.change(`${self!.id}|${role}`, next); return }
    if (!inCat.length) {
      const s = { ...pending, [role]: next }
      setPending(s); setPendingCat(target.id, s); return
    }
    // 先认定新的一套，界面上这些频道才还算「已同步」；结果出来后：一个都没改成就退回原来那套，
    // 部分没改成的那些会显示成「自定义」，提示一下，可以点「重新同步」再试
    const before = catSet
    const batch = followers.map((x) => q.change(`${x.id}|${role}`, next))
    rememberCat(target.id, { ...catSet, [role]: next })
    void Promise.all(batch).then((oks) => {
      const failed = oks.filter((ok) => !ok).length
      if (!failed) return
      // 退回以后让界面按原来那套重新算一遍（错误原因保留）
      if (failed === oks.length) { if (before) rememberCat(target.id, before); q.setErr(store.snap.err) }
      else q.setErr(`有 ${failed} 个频道没改成，它们现在算「自定义」，可以点「重新同步」再试`)
    })
  }
  const resync = (xs: Chan[]) => {
    if (!catSet) return
    const key = setKey(catSet) + '|' + xs.map((x) => x.id + setKey(x.set)).join(',')
    if (confirmKey !== key && xs.some((x) => opensUp(x.set, catSet))) { setConfirmKey(key); return }
    setConfirmKey('')
    for (const x of xs) for (const r of roleIds) {
      const want = catSet[r] ?? zero
      if (!sameOv(x.set[r] ?? zero, want)) q.change(`${x.id}|${r}`, want)
    }
  }

  const ovOf = (r: string) => cur[r] ?? zero
  const o = ovOf(sel)
  const state = (k: PermKey): Tri => (hasPerm(o.a, k) ? 'allow' : hasPerm(o.d, k) ? 'deny' : 'inherit')
  const set = (k: PermKey, v: Tri) => apply(sel, { a: withPerm(o.a, k, v === 'allow'), d: withPerm(o.d, k, v === 'deny') })
  const voice = isCat ? true : !!self?.voice
  const groups = [
    ...permGroups.filter((g) => g.title === '文字' || (voice && g.title === '语音')),
    { title: '管理', perms: extra },
  ]
  const changed = (id: string) => !isZero(cur[id])

  // 「谁能看到」
  const priv = hasPerm(ovOf('default').d, 'ViewChannel')
  const visible = data.roles.filter((r) => hasPerm(ovOf(r.id).a, 'ViewChannel')).map((r) => r.id)
  const setPriv = (v: boolean) => { const d = ovOf('default'); apply('default', { a: withPerm(d.a, 'ViewChannel', false), d: withPerm(d.d, 'ViewChannel', v) }) }
  const setVisible = (id: string, on: boolean) => { const x = ovOf(id); apply(id, { a: withPerm(x.a, 'ViewChannel', on), d: withPerm(x.d, 'ViewChannel', false) }) }
  const selName = sel === 'default' ? '@所有人' : data.roles.find((r) => r.id === sel)?.name

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-40 flex h-[min(680px,90vh)] w-[min(880px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <nav className="flex w-[220px] shrink-0 flex-col gap-1 overflow-y-auto p-4">
            <Dialog.Title className="mb-3 px-2 pt-1 leading-tight">
              <span className="flex items-center gap-1.5 truncate text-[14px] font-bold">
                {isCat ? <Folder size={14} className="shrink-0 text-faint" /> : voice ? <Volume2 size={14} className="shrink-0 text-faint" /> : <Hash size={14} className="shrink-0 text-faint" />}
                <span className="truncate">{data.title}</span>
              </span>
              <span className="font-mono text-[10.5px] font-normal text-faint">{isCat ? '分类权限' : '频道权限'}</span>
            </Dialog.Title>
            <LayoutGroup id="ch-roles">
              {[{ id: 'default', name: '@所有人', colour: '#8a847e' }, ...data.roles].map((r) => (
                <button key={r.id} onClick={() => { setSel(r.id); q.setErr('') }} aria-current={sel === r.id}
                  className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[13.5px]', sel === r.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                  {sel === r.id && <motion.span layoutId="ch-role-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                  <span className="relative size-2.5 shrink-0 rounded-full" style={{ background: r.colour ?? '#b5b0aa' }} />
                  <span className="relative min-w-0 flex-1 truncate text-left">{r.name}</span>
                  {changed(r.id) && <span className="relative size-1.5 rounded-full bg-rose" title={isCat ? '这个分类里改过' : '这个频道里改过'} />}
                </button>
              ))}
            </LayoutGroup>
            <div className="mt-3 px-2 text-[11.5px] leading-relaxed text-faint">有红点的是在{isCat ? '这个分类' : '这个频道'}里单独改过的。</div>
          </nav>
          <div className="raised m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center gap-3 px-7">
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[16px] font-bold">{isCat ? `分类「${data.title}」` : `${voice ? '' : '#'}${data.title}`}</div>
                {isCat && <div className="mt-0.5 text-[12px] text-faint">{inCat.length ? `改动会同步到里面 ${followers.length} 个已同步的频道` : '分类里还没有频道'}</div>}
              </div>
              <div className="flex-1" />
              <Dialog.Close aria-label="关闭权限设置" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><X size={17} /></Dialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7">
              {/* 和分类的同步状态 */}
              {!isCat && data.cat && self && (
                <div className={cx('mb-4 flex items-center gap-3 rounded-[16px] px-4 py-3 text-[13px]', synced(self) ? 'bg-mint-soft text-mint' : 'bg-warn-soft text-warn')}>
                  {synced(self) ? <RefreshCw size={16} /> : <Lock size={16} />}
                  <span className="flex-1">{synced(self) ? `和分类「${data.cat.title}」同步，改分类权限时这里跟着变。` : `已自定义，不再跟着分类「${data.cat.title}」。`}</span>
                  {!synced(self) && <button onClick={() => resync([self])} className={cx('rounded-[10px] px-3 py-1.5 text-[12.5px] font-semibold', confirmOpen ? 'bg-rose text-white' : 'bg-paper/80 hover:bg-paper')}>{confirmOpen ? '会让更多人看到这个频道，确定同步' : '重新同步'}</button>}
                </div>
              )}
              {isCat && (
                <div className="well mb-4 rounded-[16px] p-3">
                  <div className="mb-2 flex items-center gap-2 px-1 text-[12.5px] text-sub">
                    <span className="flex-1">分类里的频道</span>
                    {inCat.length > followers.length && <button onClick={() => resync(inCat.filter((x) => !synced(x)))} className={cx('flex items-center gap-1 rounded-[9px] px-2 py-1 font-semibold', confirmOpen ? 'bg-rose text-white' : 'text-rose-deep hover:bg-rose-soft')}><RefreshCw size={12} />{confirmOpen ? `${inCat.filter((x) => !synced(x) && opensUp(x.set, catSet ?? {})).length} 个频道会让更多人看到，确定同步` : '全部同步'}</button>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {!inCat.length && <span className="px-1 text-[12.5px] leading-relaxed text-faint">还没有频道。这里设的权限只存在这台电脑上，之后你在这台电脑上建进这个分类的频道照着用；别的管理员、别的电脑看不到。</span>}
                    {inCat.map((x) => (
                      <span key={x.id} className={cx('flex h-7 items-center gap-1 rounded-[9px] px-2 text-[12.5px]', synced(x) ? 'bg-black/[0.04] text-sub' : 'bg-warn-soft text-warn')}>
                        {x.voice ? <Volume2 size={12} /> : <Hash size={12} />}{x.name}
                        <span className="ml-0.5 font-mono text-[10.5px] opacity-75">{synced(x) ? '已同步' : '自定义'}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 谁能看到 */}
              <div className="raised mb-5 rounded-[20px] p-4">
                <div className="flex items-center gap-3">
                  <span className={cx('grid size-9 shrink-0 place-items-center rounded-[11px]', priv ? 'bg-rose-soft text-rose' : 'bg-black/[0.04] text-faint')}>{priv ? <Lock size={17} /> : <Users size={17} />}</span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-[14px] font-semibold">{priv ? '私密：只有选中的身份组能看到' : '所有人都能看到'}</span>
                    <span className="mt-0.5 block text-[12px] text-faint">{priv ? (visible.length ? `${data.roles.filter((r) => visible.includes(r.id)).map((r) => r.name).join('、')} 能看到，服主始终能看到` : '现在只有服主能看到，下面选身份组') : '打开「私密」后可以选哪些身份组能看到'}</span>
                  </span>
                  <Switch on={priv} set={setPriv} label="私密" />
                </div>
                <AnimatePresence initial={false}>
                  {priv && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
                      <div className="pt-3.5"><RolePicker roles={data.roles} value={visible} toggle={setVisible} /></div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="mb-3 flex items-center gap-3">
                <div className="font-mono text-[11px] font-semibold tracking-wider text-faint">高级 · {selName} 逐项设置</div>
                <div className="flex-1" />
                {changed(sel) && <button onClick={() => apply(sel, zero)} className="h-8 rounded-[10px] px-3 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05]">全部改回继承</button>}
              </div>
              <div className="lcd mb-5 flex items-center gap-3 rounded-[16px] p-3 text-[12.5px] leading-relaxed text-sub">
                <span className="flex shrink-0 gap-2 font-mono text-[11px]"><span className="text-rose-deep">✕ 拒绝</span><span>／ 继承</span><span className="text-mint">✓ 允许</span></span>
                <span>「继承」就是照服务器里身份组的设置。拒绝和允许只在{isCat ? '这个分类的频道里' : '这个频道'}生效。</span>
              </div>
              {q.err && <div className="mb-3 text-[12.5px] font-semibold text-rose-deep">没保存上，已经弹回去了：{q.err}</div>}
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
