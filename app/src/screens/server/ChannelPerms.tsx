import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { Folder, Hash, Lock, Megaphone, MessagesSquare, Plus, RefreshCw, ShieldAlert, Users, Volume2, X } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { Avatar, cx, soft, spring } from '../../ui'
import { Permission } from '../../stoat/permissions/definitions'
import { MemberPicker, useServerMembers } from './MemberPicker'
import { RolePicker } from './RolePicker'
import { Block, Row, Switch } from '../../components/form'
import { createSaveStore, useSaveQueue } from './savequeue'
import { COMMON_PERMS, fitBase, hasPerm, lacks, myRank, permGroups, permNames, reachable, simChannel, triLocks, withPerm, type PermKey } from './perms'
import { TriSwitch, lackNote, type Tri } from './TriSwitch'
import { catSetOf, chSet, isZero, pendingCat, rememberCat, sameOv, setKey, setPendingCat, zero, type Ov, type OvSet } from './catperms'

/*
  频道 / 分类权限：给某个身份组（或「@所有人」）单独允许 / 拒绝某些权限，其余跟服务器设置走（继承）。
  - 上面一张「谁能看到」的简单卡片：打开「私密」= @所有人 拒绝查看频道，再选哪些身份组允许。
  - 下面按身份组逐项设置。
  - 频道（不是分类）还可以按成员单独设置（本站服务端自加，排在身份组之后），私密频道可以直接点名哪些人能看到。
  - 分类没有自己的权限（后端不支持），按 catperms.ts 的规则：分类的权限就是里面已同步频道的那一套，改分类 = 一起改这些频道。
  每次点都排队提交（savequeue.ts），按钮先在本地变。
*/

const COMMON_LABEL = '查看频道、历史消息、发消息、回应、上传文件、链接预览、语音连接说话收听和视频'
type Target = { type: 'channel'; id: string } | { type: 'category'; id: string; serverId: string }

const extra: { k: PermKey; name: string; desc?: string }[] = [
  { k: 'ManageChannel', name: '管理频道', desc: '改这个频道的名字、简介，删除频道' },
  { k: 'ManagePermissions', name: '管理权限', desc: '改这个频道的权限' },
  { k: 'InviteOthers', name: '创建邀请' },
]

export function ChannelPerms({ channelId, open, setOpen }: { channelId: string; open: boolean; setOpen: (v: boolean) => void }) {
  return <PermsDialog target={{ type: 'channel', id: channelId }} open={open} setOpen={setOpen} />
}

export function CategoryPerms({ serverId, categoryId, open, setOpen }: { serverId: string; categoryId: string; open: boolean; setOpen: (v: boolean) => void }) {
  return <PermsDialog target={{ type: 'category', id: categoryId, serverId }} open={open} setOpen={setOpen} />
}

type Chan = { id: string; name: string; voice: boolean; ann?: boolean; forum?: boolean; set: OvSet }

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
    const pack = (x: NonNullable<typeof ch>): Chan => ({ id: x.id, name: x.name ?? '', voice: x.isVoice, ann: x.isAnnouncement, forum: x.isForum, set: chSet(x) })
    return {
      title: target.type === 'channel' ? ch!.name ?? '' : cat!.title,
      self: ch ? pack(ch) : null,
      cat: cat ? { id: cat.id, title: cat.title } : null,
      inCat: (cat?.channels ?? []).filter(Boolean).map(pack),
      roles: s.orderedRoles.filter((r) => r.id).map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined, rank: r.rank ?? 0, srvView: hasPerm(Number(r.permissions?.a ?? 0), 'ViewChannel'), base: { a: Number(r.permissions?.a ?? 0), d: Number(r.permissions?.d ?? 0) } })),
      // 服主什么身份组都能改；别人只能改排名比自己低的（服务端 permissions_set.rs 回 NotElevated），
      // 也不能挡自己有的身份组（改完自己看不到会回 CannotRemoveOwnChannelView，这里保守地都不放进按钮）
      owner: s.ownerId === c.user?.id,
      myRank: myRank(s, c.user?.id),
      // 非服主在这个频道里有的权限：服务端只让给出自己有的。分类要看改动发去的那些（已同步的）频道，在下面算
      mine: s.ownerId === c.user?.id ? null : ch ? ch.permission : null,
      chPerm: Object.fromEntries((cat?.channels ?? []).filter(Boolean).map((x) => [x!.id, x!.permission])) as Record<string, bigint>,
      myRoles: s.member?.roles ?? [],
      serverId: s.id,
      /** 按成员的覆盖：'u:用户 id' → 覆盖 */
      // 预判改完自己会不会没了某项用：服务器 @所有人、我、每个频道里单独给我的设置
      srvDef: Number(s.defaultPermissions), me: c.user?.id ?? '',
      myOv: Object.fromEntries((cat?.channels ?? [ch]).filter(Boolean).map((x) => { const v = x!.userPermissions?.[c.user?.id ?? '']; return [x!.id, v ? { a: Number(v.a), d: Number(v.d) } : undefined] })) as Record<string, Ov | undefined>,
      users: Object.fromEntries(Object.entries(ch?.userPermissions ?? {}).map(([k, v]) => ['u:' + k, { a: Number(v.a), d: Number(v.d) }])) as OvSet,
    }
  }, [target.type, target.id])
  const [sel, setSel] = useState('default')
  // 这次打开时新加进来、还没设置的成员（关掉就没了）
  const [added, setAdded] = useState<string[]>([])
  // 点过「在这里挡住」：失败原因显示在提示条里（滚动区下面那行常在可视范围外）
  const [tried, setTried] = useState(false)
  // 改完自己也会没了某项（改不回来）：第一次点只提醒，再点同一个才改。key 认是哪一次点击，row = 从哪一行点的
  const [armed, setArmed] = useState<{ key: string; row?: PermKey; names: string[]; view: boolean } | null>(null)
  const members = useServerMembers(data?.serverId ?? '', open && target.type === 'channel' && !!data)
  const [pending, setPending] = useState<OvSet>(() => (target.type === 'category' ? pendingCat(target.id) : {}))

  // 队列的 key 是「频道|身份组」，分类一次改好几个频道也是一条条排队
  const roleIds = useMemo(() => ['default', ...(data?.roles.map((r) => r.id) ?? [])], [data])
  const userKeys = useMemo(() => (data?.self ? [...new Set([...Object.keys(data.users), ...added.map((id) => 'u:' + id)])] : []), [data, added])
  const server = useMemo(() => {
    const m: Record<string, Ov> = {}
    if (!data) return m
    for (const x of [...data.inCat, ...(data.self ? [data.self] : [])]) for (const r of roleIds) m[`${x.id}|${r}`] = x.set[r] ?? zero
    if (data.self) for (const k of userKeys) m[`${data.self.id}|${k}`] = data.users[k] ?? zero
    return m
  }, [data, roleIds, userKeys])
  const q = useSaveQueue<Ov>(server, (key, next) => {
    const [ch, role] = key.split('|')
    const channel = c.channels.get(ch)!
    if (role.startsWith('u:')) {
      const uid = role.slice(2)
      return isZero(next) ? channel.removeUserPermissions(uid) : channel.setUserPermissions(uid, { allow: next.a, deny: next.d })
    }
    return channel.setPermissions(role, { allow: next.a, deny: next.d } as never)
  }, sameOv, store)
  // 同步会把私密频道变公开时，按钮要再点一次确认
  // 确认只对当时看到的那一批改动有效：频道或分类权限变了就要重新确认
  const [confirmKey, setConfirmKey] = useState('')
  useEffect(() => {
    if (!open) return
    q.setErr(''); setSel('default'); setConfirmKey(''); setAdded([]); setTried(false); setArmed(null)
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
  // 分类：改动只发给已同步的频道，所以取它们都有的那些（没有已同步的频道时什么都不发，不限制）
  const mine = data.owner ? null : !isCat ? data.mine : followers.length ? followers.reduce((m, x) => m & (data.chPerm[x.id] ?? 0n), Permission.GrantAllSafe) : null
  const confirmOpen = confirmKey !== ''

  const apply = (role: string, want: Ov) => {
    const r = data.roles.find((x) => x.id === role)
    const next = r ? fitBase(mine, r.base, want, Permission.GrantAllSafe) : want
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
    for (const x of xs) {
      if (syncBlock(x)) continue
      // 只给和分类不一样的发，发的就是分类原样那套（同步得了的原样就存得上；存不上的上面 syncBlock 已经拦下了）
      for (const r of roleIds) {
        const want = catSet[r] ?? zero
        if (!sameOv(x.set[r] ?? zero, want)) q.change(`${x.id}|${r}`, want)
      }
    }
  }

  // 成员的覆盖（只有频道有）
  const users: OvSet = {}
  if (self) for (const k of userKeys) { const v = q.local[`${self.id}|${k}`] ?? data.users[k]; if (v) users[k] = v }
  const who = (k: string) => { const id = k.slice(2); return members.find((m) => m.id === id) ?? { id, name: c.users.get(id)?.displayName ?? '未知成员', username: '', avatar: undefined, bot: false } }
  const ovOf = (r: string) => (r.startsWith('u:') ? users[r] : cur[r]) ?? zero
  const o = ovOf(sel)
  const state = (k: PermKey): Tri => (hasPerm(o.d, k) ? 'deny' : hasPerm(o.a, k) ? 'allow' : 'inherit') // 两位都开时服务器按拒绝算
  const set = (k: PermKey, v: Tri) => { if (!high) guard(`${sel}|${k}|${v}`, { a: withPerm(o.a, k, v === 'allow'), d: withPerm(o.d, k, v === 'deny') }, k) }
  // 服务端拿来比的那一套：身份组是它在服务器层的权限（channels/permissions_set.rs，上游原样），@所有人 和成员是现在这套
  const selRole = data.roles.find((r) => r.id === sel)
  const base = selRole?.base ?? o
  // 排名不比自己低的身份组，服务端整个不让改（NotElevated）
  const tooHigh = (r: { rank: number }) => !data.owner && r.rank <= data.myRank
  const high = !!selRole && tooHigh(selRole)
  // 一键：常用权限全部拒绝 / 允许（别的项不动）。语音频道外的语音权限也一起设，挪进语音分类时照样生效。自己没有的那几项跳过
  const bulk = (v: 'deny' | 'allow') => {
    let { a, d } = o
    for (const k of COMMON_PERMS) if (!lacks(mine, k)) { a = withPerm(a, k, v === 'allow'); d = withPerm(d, k, v === 'deny') }
    guard(`${sel}|bulk|${v}`, reachable(mine, base, o, { a, d }))
  }
  const voice = isCat ? true : !!self?.voice
  const groups = [
    ...permGroups.filter((g) => g.title === '文字' || (voice && g.title === '语音')),
    { title: '管理', perms: extra },
  ]
  const hidden = groups.flatMap((g) => g.perms).reduce((m, p) => m & ~Permission[p.k], Permission.GrantAllSafe)
  // 服务端拿身份组在服务器层的那套来比（不是频道里现在这套）：自己没有的项，那边拒绝了这里却没拒绝、或者那边没允许这里却允许了，
  // 这个身份组在这个频道里的任何改动都会被拒。这些项都不显示了，apply 里自动对齐，提示条说一声会顺带改哪几项
  const shown = groups.flatMap((g) => g.perms)
  const hiddenN = shown.filter((p) => lacks(mine, p.k)).length
  // 「重新同步」：照分类那套原样改回去。自己改不动的（排名、自己没有的项）先算出来，改不了就别让点
  const syncBlock = (x: Chan): string | null => {
    if (data.owner || !catSet) return null
    const mx = data.chPerm[x.id] ?? null
    let bits = 0n
    for (const r of roleIds) {
      // 拿分类那套原样比：对齐过才存得上的（要顺带改看不到的项）同步完也还是「自定义」，算同步不了
      const cur = x.set[r] ?? zero, want = catSet[r] ?? zero
      if (sameOv(cur, want)) continue
      const role = data.roles.find((y) => y.id === r)
      if (role && tooHigh(role)) return `「${role.name}」排名不比你低`
      // 身份组服务端拿它在服务器层那套比，正好是 fitBase 要对齐的那些位；@所有人 拿频道里现在这套比
      const got = role ? fitBase(mx, role.base, want, Permission.GrantAllSafe) : reachable(mx, cur, cur, want)
      bits |= (BigInt(got.a) ^ BigInt(want.a)) | (BigInt(got.d) ^ BigInt(want.d))
    }
    return bits ? `「${permNames(bits).join('、') || '一些权限'}」你自己没有` : null
  }
  // 附带的后果（上游规则逼的）：非服主改过的身份组会一直带着几位看不到的拒绝，所以它在频道里一直有红点、「全部改回继承」后红点也不消失，频道相对分类算「自定义」
  const stuckOf = (r: (typeof data.roles)[number] | undefined, x: Ov) => {
    if (!r || tooHigh(r)) return { deny: [], allow: [] }
    return {
      deny: shown.filter((p) => lacks(mine, p.k) && hasPerm(r.base.d, p.k) && !hasPerm(x.d, p.k)),
      // 同一项两边都对不上时只算进「要改成拒绝」，提示里不重复
      allow: shown.filter((p) => lacks(mine, p.k) && !hasPerm(r.base.a, p.k) && hasPerm(x.a, p.k) && !hasPerm(x.d, p.k) && !hasPerm(r.base.d, p.k)),
    }
  }
  const { deny: stuckDeny, allow: stuckAllow } = stuckOf(selRole, o)
  const stuckRole = (r: (typeof data.roles)[number]) => { const x = stuckOf(r, ovOf(r.id)); return x.deny.length + x.allow.length > 0 }
  // 改完我自己会少哪些项（只看这个弹窗里列得出的；分类看所有已同步的频道）
  const myRoles = data.roles.filter((r) => data.myRoles.includes(r.id))
  const lost = (role: string, next: Ov) => {
    if (data.owner) return 0n
    let out = 0n
    for (const x of isCat ? followers : self ? [self] : []) {
      const meOv = role === 'u:' + data.me ? users[role] : data.myOv[x.id]
      const before = simChannel(data.srvDef, myRoles, x.set, meOv)
      const after = role.startsWith('u:') ? simChannel(data.srvDef, myRoles, x.set, role === 'u:' + data.me ? next : meOv) : simChannel(data.srvDef, myRoles, { ...x.set, [role]: next }, meOv)
      out |= before & ~after
    }
    return out & ~hidden
  }
  const guard = (key: string, next: Ov, row?: PermKey) => {
    const bits = lost(sel, next)
    if (!bits) { setArmed(null); apply(sel, next); return }
    const view = (bits & Permission.ViewChannel) !== 0n
    // 看不到频道服务端直接拒（CannotRemoveOwnChannelView），只提示不提交
    if (armed?.key === key && !view) { setArmed(null); apply(sel, next); return }
    setArmed({ key, row, names: permNames(bits), view })
  }
  const armedText = armed && (armed.view ? '这样改完你自己就看不到这个频道了，服务器不让这样改。' : `这样改完你自己也会没有「${armed.names.join('、')}」，以后改不回来（服务器只让给出自己有的）。再点一次同一个才改。`)
  const unsynced = inCat.filter((x) => !synced(x))
  const canSync = unsynced.filter((x) => !syncBlock(x))
  const selfBlock = self && !isCat && data.cat ? syncBlock(self) : null
  const changed = (id: string) => !isZero(id.startsWith('u:') ? users[id] : cur[id])
  // 「全部改回继承」只动显示出来的项：自己没有的项（服主设的）看不到、去掉了也改不回来，原样留着
  const lackMask = mine === null ? 0n : Permission.GrantAllSafe & ~mine
  const keepLack = (x: Ov): Ov => ({ a: Number(BigInt(x.a) & lackMask), d: Number(BigInt(x.d) & lackMask) })
  const resettable = !sameOv(o, keepLack(o))

  // 「谁能看到」
  const priv = hasPerm(ovOf('default').d, 'ViewChannel')
  const visible = data.roles.filter((r) => hasPerm(ovOf(r.id).a, 'ViewChannel')).map((r) => r.id)
  const setPriv = (v: boolean) => { const d = ovOf('default'); apply('default', { a: withPerm(d.a, 'ViewChannel', false), d: withPerm(d.d, 'ViewChannel', v) }) }
  const setVisible = (id: string, on: boolean) => { const x = ovOf(id); apply(id, { a: withPerm(x.a, 'ViewChannel', on), d: withPerm(x.d, 'ViewChannel', false) }) }
  const visibleUsers = userKeys.filter((k) => hasPerm(ovOf(k).a, 'ViewChannel'))
  // 服务器设置里「查看频道」是允许的身份组：服务端先算频道 @所有人、再算服务器身份组，所以私密挡不住它们（上游故意的）。
  // 没在这里单独允许、也没在这里拒绝的才提示；在这里拒绝它（频道身份组排在服务器身份组之后）就挡住了
  const piercing = data.roles.filter((r) => r.srvView && !visible.includes(r.id) && !hasPerm(ovOf(r.id).d, 'ViewChannel'))
  // 自己挡得了的：服主全部；别人只有排名比自己低、自己又没有的
  const canBlock = (r: (typeof data.roles)[number]) => data.owner || (r.rank > data.myRank && !data.myRoles.includes(r.id))
  // 卡住的身份组（存的时候会顺带改看不到的项）不在这里一键改，到下面高级里选它，那里有提示条说会顺带改什么
  const blockable = piercing.filter((r) => canBlock(r) && !stuckRole(r))
  const stuckBlock = piercing.filter((r) => canBlock(r) && stuckRole(r))
  const unblockable = piercing.filter((r) => !canBlock(r))
  // 频道里身份组按排名叠，排名高的拒绝会盖过排名低的允许：同时带着被挡的身份组和某个选中的、排名更低的身份组的人也会看不到
  const sideEffect = blockable.some((b) => data.roles.some((v) => visible.includes(v.id) && v.rank > b.rank))
  const blockPiercing = () => { q.setErr(''); setTried(true); for (const r of blockable) { const x = ovOf(r.id); apply(r.id, { a: withPerm(x.a, 'ViewChannel', false), d: withPerm(x.d, 'ViewChannel', true) }) } }
  const names = (xs: { name: string }[]) => xs.map((r) => r.name).join('、')
  const addMember = (id: string, view: boolean) => {
    setAdded((xs) => (xs.includes(id) ? xs : [...xs, id]))
    if (view) setVisible('u:' + id, true)
    else { setSel('u:' + id); q.setErr(''); setArmed(null) }
  }
  const selName = sel === 'default' ? '@所有人' : sel.startsWith('u:') ? who(sel).name : data.roles.find((r) => r.id === sel)?.name

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="dlg-center z-40 flex h-[min(680px,90%)] w-[min(880px,94%)] overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <nav className="flex w-[220px] shrink-0 flex-col gap-1 overflow-y-auto p-4">
            <Dialog.Title className="mb-3 shrink-0 px-2 pt-1 leading-tight">
              <span className="flex items-center gap-1.5 truncate text-[14px] font-bold">
                {isCat ? <Folder size={14} className="shrink-0 text-faint" /> : voice ? <Volume2 size={14} className="shrink-0 text-faint" /> : self?.ann ? <Megaphone size={14} className="shrink-0 text-faint" /> : self?.forum ? <MessagesSquare size={14} className="shrink-0 text-faint" /> : <Hash size={14} className="shrink-0 text-faint" />}
                <span className="truncate">{data.title}</span>
              </span>
              <span className="font-mono text-[10.5px] font-normal text-faint">{isCat ? '分类权限' : '频道权限'}</span>
            </Dialog.Title>
            <LayoutGroup id="ch-roles">
              {[{ id: 'default', name: '@所有人', colour: '#8a847e' }, ...data.roles].map((r) => (
                <button key={r.id} onClick={() => { setSel(r.id); q.setErr(''); setArmed(null) }} aria-current={sel === r.id}
                  className={cx('relative flex h-9 w-full shrink-0 items-center gap-2.5 rounded-xl px-3 text-[13.5px]', sel === r.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                  {sel === r.id && <motion.span layoutId="ch-role-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                  <span className="relative size-2.5 shrink-0 rounded-full" style={{ background: r.colour ?? '#b5b0aa' }} />
                  <span className="relative min-w-0 flex-1 truncate text-left" title={r.name}>{r.name}</span>
                  {changed(r.id) && <span className="relative size-1.5 rounded-full bg-rose" title={isCat ? '这个分类里改过' : '这个频道里改过'} />}
                </button>
              ))}
              {self && (
                <>
                  <div className="mt-3 flex h-7 shrink-0 items-center px-3 font-mono text-[10.5px] font-semibold tracking-wider text-faint">成员</div>
                  {userKeys.map((k) => { const m = who(k); return (
                    <button key={k} onClick={() => { setSel(k); q.setErr(''); setArmed(null) }} aria-current={sel === k}
                      className={cx('relative flex h-9 w-full shrink-0 items-center gap-2.5 rounded-xl px-3 text-[13.5px]', sel === k ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                      {sel === k && <motion.span layoutId="ch-role-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                      <span className="relative"><Avatar id={m.id} name={m.name} src={m.avatar} size={20} /></span>
                      <span className="relative min-w-0 flex-1 truncate text-left" title={m.name}>{m.name}</span>
                      {changed(k) && <span className="relative size-1.5 rounded-full bg-rose" title="这个频道里单独设置过" />}
                    </button>
                  ) })}
                  <MemberPicker serverId={data.serverId} exclude={userKeys.map((k) => k.slice(2))} onPick={(id) => addMember(id, false)}
                    trigger={<button className="flex h-9 w-full shrink-0 items-center gap-2.5 rounded-xl px-3 text-[13px] text-faint hover:bg-black/[0.04] hover:text-ink"><span className="grid size-5 place-items-center rounded-full ring-1 ring-edge ring-inset"><Plus size={12} /></span>添加成员</button>} />
                </>
              )}
            </LayoutGroup>
            <div className="mt-3 shrink-0 px-2 text-[11.5px] leading-relaxed text-faint">有红点的是在{isCat ? '这个分类' : '这个频道'}里单独改过的。</div>
          </nav>
          <div className="raised shallow m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center gap-3 px-7">
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[16px] font-bold">{isCat ? `分类「${data.title}」` : `${voice ? '' : '#'}${data.title}`}</div>
                {isCat && <div className="mt-0.5 text-[12px] text-faint">{inCat.length ? `改动会同步到里面 ${followers.length} 个已同步的频道` : '分类里还没有频道'}</div>}
              </div>
              <div className="flex-1" />
              <Dialog.Close aria-label="关闭权限设置" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><X size={18} /></Dialog.Close>
            </header>
            <div className="card-scroll min-h-0 flex-1 overflow-y-auto">
              {/* 和分类的同步状态 */}
              {!isCat && data.cat && self && (
                <div className={cx('mb-4 flex min-h-[54px] items-center gap-3 rounded-[16px] px-4 py-2.5 text-[13px] leading-5', synced(self) ? 'bg-mint-soft text-mint' : 'bg-warn-soft text-warn')}>
                  {synced(self) ? <RefreshCw size={16} className="shrink-0" /> : <Lock size={16} className="shrink-0" />}
                  <span className="flex-1 [overflow-wrap:anywhere]">{synced(self) ? `和分类「${data.cat.title}」同步，改分类权限时这里跟着变。` : `已自定义，不再跟着分类「${data.cat.title}」。`}</span>
                  {/* 改不回去时不给按钮，原因放悬停提示，提示条高度和「已同步」那条一样，切换时不跳 */}
                  {!synced(self) && selfBlock && <span title={`${selfBlock}，同步不回去`} className="shrink-0 cursor-not-allowed! rounded-[10px] px-3 py-1.5 text-[12.5px] font-semibold opacity-70">要服主来同步</span>}
                  {!synced(self) && !selfBlock && <button onClick={() => resync([self])} className={cx('rounded-[10px] px-3 py-1.5 text-[12.5px] font-semibold', confirmOpen ? 'bg-rose text-white' : 'bg-paper/80 hover:bg-paper')}>{confirmOpen ? '会让更多人看到这个频道，确定同步' : '重新同步'}</button>}
                </div>
              )}
              {isCat && (
                <div className="well mb-4 rounded-[16px] p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 px-1 text-[12.5px] text-sub">
                    <span className="flex-1 whitespace-nowrap">分类里的频道</span>
                    {canSync.length < unsynced.length && <span className="cursor-not-allowed! text-[12px] text-faint" title={unsynced.filter((x) => syncBlock(x)).map((x) => `${x.name}：${syncBlock(x)}`).join('\n')}>{unsynced.length - canSync.length} 个有你改不了的项</span>}
                    {canSync.length > 0 && <button onClick={() => resync(canSync)} className={cx('flex items-center gap-1 rounded-[9px] px-2 py-1 font-semibold', confirmOpen ? 'bg-rose text-white' : 'text-rose-deep hover:bg-rose-soft')}><RefreshCw size={12} />{confirmOpen ? `${canSync.filter((x) => opensUp(x.set, catSet ?? {})).length} 个频道会让更多人看到，确定同步` : canSync.length < unsynced.length ? `同步其余 ${canSync.length} 个` : '全部同步'}</button>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {!inCat.length && <span className="px-1 text-[12.5px] leading-relaxed text-faint">还没有频道。这里设的权限只存在这台电脑上，之后你在这台电脑上建进这个分类的频道照着用；别的管理员、别的电脑看不到。</span>}
                    {inCat.map((x) => (
                      <span key={x.id} className={cx('flex h-7 max-w-full items-center gap-1 rounded-[9px] px-2 text-[12.5px] [&>svg]:shrink-0', synced(x) ? 'bg-black/[0.04] text-sub' : 'bg-warn-soft text-warn')}>
                        {x.voice ? <Volume2 size={12} /> : x.ann ? <Megaphone size={12} /> : x.forum ? <MessagesSquare size={12} /> : <Hash size={12} />}<span className="min-w-0 truncate" title={x.name}>{x.name}</span>
                        <span className="ml-0.5 shrink-0 font-mono text-[10.5px] opacity-75">{synced(x) ? '已同步' : '自定义'}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 谁能看到 */}
              <div className="raised mb-5 rounded-[20px] p-4">
                <div className="flex items-center gap-3">
                  <span className={cx('grid size-9 shrink-0 place-items-center rounded-[11px]', priv ? 'bg-rose-soft text-rose' : 'bg-black/[0.04] text-faint')}>{priv ? <Lock size={18} /> : <Users size={18} />}</span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-[14px] font-semibold">{priv ? `私密：只有选中的身份组${self ? '和成员' : ''}能看到` : '所有人都能看到'}</span>
                    <span className="mt-0.5 block text-[12px] text-faint">{priv ? (visible.length || visibleUsers.length ? `${[...data.roles.filter((r) => visible.includes(r.id)).map((r) => r.name), ...visibleUsers.map((k) => who(k).name)].join('、')} 能看到，服主始终能看到` : `现在只有服主能看到，下面选身份组${self ? '或成员' : ''}`) : `打开「私密」后可以选哪些身份组${self ? '、哪些成员' : ''}能看到`}</span>
                  </span>
                  <Switch on={priv} set={setPriv} label="私密" />
                </div>
                <AnimatePresence initial={false}>
                  {priv && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="-mx-1 -mb-1 overflow-hidden px-1 pb-1">
                      {/* 外扩 4px 再裁：选中的身份组、成员卡片的 2px 描边画在外侧，不会被裁掉 */}
                      <div className="pt-3.5"><RolePicker roles={data.roles} value={visible} toggle={setVisible} locked={data.roles.filter((r) => tooHigh(r) || stuckRole(r)).map((r) => r.id)} lockedTip={(id) => { const r = data.roles.find((x) => x.id === id)!; return tooHigh(r) ? '排名不比你低，改不了' : '改它会顺带改动你看不到的项，在下面高级里选它，那里写着会改什么' }} /></div>
                      {piercing.length > 0 && (
                        <div className="mt-3 rounded-[14px] bg-warn-soft px-3 py-2.5 text-[12.5px] leading-5 text-warn">
                          <div className="flex items-start gap-2.5">
                            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
                            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                              「{names(piercing)}」在服务器设置里「查看频道」是<b>允许</b>，私密挡不住{piercing.length > 1 ? '它们' : '它'}，照样能看到。
                              {unblockable.length > 0 && <>{blockable.length || stuckBlock.length ? `「${names(unblockable)}」` : unblockable.length > 1 ? '它们' : '它'}排名不比你低{data.myRoles.some((id) => unblockable.some((r) => r.id === id)) ? '或者你自己也有' : ''}，要服主或排名更高的人来挡。</>}
                              {stuckBlock.length > 0 && <>{blockable.length || unblockable.length ? `「${names(stuckBlock)}」` : stuckBlock.length > 1 ? '它们' : '它'}挡的时候会顺带改动你看不到的项，在下面高级里选它、把「查看频道」改成拒绝。</>}
                              {sideEffect && <>挡住后，同时带着{blockable.length > 1 ? '这些' : '这个'}身份组和上面选中身份组的人也会看不到，个别人可以用「+ 成员」单独放行。</>}
                            </span>
                            {blockable.length > 0 && <button onClick={blockPiercing} className="shrink-0 rounded-[9px] bg-paper/80 px-2.5 py-1 text-[12px] leading-5 font-semibold text-ink hover:bg-paper">{unblockable.length ? '挡住能挡的' : '在这里挡住'}</button>}
                          </div>
                          {tried && q.err && <div className="mt-1.5 pl-[26px] font-semibold text-rose-deep [overflow-wrap:anywhere]">没挡住：{q.err}</div>}
                        </div>
                      )}
                      {self && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-2.5">
                          {visibleUsers.map((k) => { const m = who(k); return (
                            <span key={k} className="flex h-8 max-w-[220px] items-center gap-1.5 rounded-[10px] bg-paper pr-1 pl-1.5 text-[12.5px] font-semibold text-ink ring-2 ring-rose-line">
                              <Avatar id={m.id} name={m.name} src={m.avatar} size={20} />
                              <span className="min-w-0 truncate">{m.name}</span>
                              <button aria-label={`不再让 ${m.name} 看到`} onClick={() => setVisible(k, false)} className="grid size-6 shrink-0 place-items-center rounded-md text-faint hover:bg-black/[0.05] hover:text-ink"><X size={14} /></button>
                            </span>
                          ) })}
                          <MemberPicker serverId={data.serverId} exclude={visibleUsers.map((k) => k.slice(2))} onPick={(id) => addMember(id, true)}
                            trigger={<button className="flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[12.5px] font-semibold text-sub ring-1 ring-edge ring-inset hover:bg-black/[0.04] hover:text-ink"><Plus size={14} />成员</button>} />
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="mb-3 flex items-center gap-3">
                <div className="min-w-0 flex-1 truncate font-mono text-[11px] font-semibold tracking-wider text-faint">高级 · {selName} 逐项设置</div>
                {!high && <>
                <button onClick={() => bulk('deny')} title={`${COMMON_LABEL}全部拒绝，做隐藏频道用`} className="h-8 shrink-0 rounded-[10px] px-3 text-[12.5px] font-semibold text-rose-deep hover:bg-rose-soft">一键关闭常用权限</button>
                <button onClick={() => bulk('allow')} title={`${COMMON_LABEL}全部允许`} className="h-8 shrink-0 rounded-[10px] px-3 text-[12.5px] font-semibold text-mint hover:bg-mint-soft">一键开启常用权限</button>
                {resettable && <button onClick={() => guard(`${sel}|reset`, reachable(mine, base, o, keepLack(o)))} className="h-8 shrink-0 rounded-[10px] px-3 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05]">{sel.startsWith('u:') && isZero(keepLack(o)) ? '去掉单独设置' : '全部改回继承'}</button>}
                </>}
              </div>
              {(stuckDeny.length > 0 || stuckAllow.length > 0) && (
                <div className="mb-5 flex items-center gap-3 rounded-[16px] bg-warn-soft px-4 py-3 text-[12.5px] leading-relaxed text-warn">
                  <ShieldAlert size={16} className="shrink-0" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    下次在这里改动时，没显示的
                    {stuckDeny.length > 0 && <>「{stuckDeny.map((p) => p.name).join('、')}」会顺带改成拒绝</>}
                    {stuckDeny.length > 0 && stuckAllow.length > 0 && '、'}
                    {stuckAllow.length > 0 && <>「{stuckAllow.map((p) => p.name).join('、')}」会顺带改回继承</>}
                    ，和这个身份组在服务器设置里的一样，服务器要求这样才让存。{!isCat && data.cat && '改完这个频道可能就和分类对不上了，要服主来同步。'}
                  </span>
                </div>
              )}
              {high && (
                <div className="mb-5 flex items-center gap-3 rounded-[16px] bg-warn-soft px-4 py-3 text-[12.5px] leading-relaxed text-warn">
                  <Lock size={16} className="shrink-0" />
                  <span className="min-w-0 flex-1">这个身份组排名不比你低，你改不了它在{isCat ? '这个分类' : '这个频道'}里的权限。只能改排在你最高身份组下面的。</span>
                </div>
              )}
              <div className="lcd mb-5 flex items-center gap-3 rounded-[16px] p-3 text-[12.5px] leading-relaxed text-sub">
                <span className="flex shrink-0 gap-2 font-mono text-[11px]"><span className="text-rose-deep">✕ 拒绝</span><span>／ 继承</span><span className="text-mint">✓ 允许</span></span>
                <span>{sel.startsWith('u:') ? '成员的设置排在身份组之后：这里拒绝或允许的，比这个人所有身份组的设置都优先。只在这个频道生效。' : <>「继承」就是照服务器里身份组的设置。拒绝和允许只在{isCat ? '这个分类的频道里' : '这个频道'}生效。</>}</span>
              </div>
              {armed && !armed.row && <div className="mb-3 rounded-[14px] bg-warn-soft px-3 py-2.5 text-[12.5px] leading-5 font-semibold text-warn [overflow-wrap:anywhere]">{armedText}</div>}
              {q.err && <div className="mb-3 text-[12.5px] font-semibold text-rose-deep">没保存上，已经弹回去了：{q.err}</div>}
              <AnimatePresence mode="wait">
                <motion.div key={sel} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }}>
                  {/* 不是服主时，自己没有的权限不显示（改不了）；底下说一句藏了几项 */}
                  {groups.map((g) => ({ ...g, perms: g.perms.filter((p) => !lacks(mine, p.k)) })).filter((g) => g.perms.length).map((g) => (
                    <Block key={g.title} title={g.title}>
                      {g.perms.map((p) => <Row key={p.k} title={p.name} desc={armed?.row === p.k ? <span className="font-semibold text-warn">{armedText}</span> : lackNote(lacks(mine, p.k) && !high, p.desc, !selRole && state(p.k) !== 'deny')}><TriSwitch label={p.name} value={state(p.k)} set={(v) => set(p.k, v)} disabled={high} locked={high ? undefined : triLocks(mine, p.k, base)} /></Row>)}
                    </Block>
                  ))}
                  {hiddenN > 0 && <div className="mt-1 mb-2 px-1 text-[12px] leading-relaxed text-faint">还有 {hiddenN} 项你自己没有的权限没有显示：服务器只让给出自己有的，这些要服主来设。</div>}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
