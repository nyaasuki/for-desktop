import { useEffect, useMemo, useRef, useState } from 'react'
import { Select } from '../../components/Select'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { Popover } from '@base-ui/react/popover'
import { Menu } from '@base-ui/react/menu'
import { ArrowDown, ArrowUp, Ban, Check, Copy, Image, Lock, MoreHorizontal, Plus, Search, Sparkles, Trash2, Upload, UserMinus, X } from 'lucide-react'
import type { Server } from '../../stoat'
import { errorText, useClient } from '../../lib/client'
import { memberRoles, setMemberRole } from '../../lib/memberRoles'
import { useSnapshot } from '../../lib/solid'
import { uploadFile } from '../../lib/upload'
import { Avatar, cx, spring } from '../../ui'
import { Block, Row, Switch } from '../../components/form'
import { Confirm, Field, copyText, input, useAction } from './dialogs'
import { useSaveQueue } from './savequeue'
import { TriSwitch, lackNote, type Tri } from './TriSwitch'
import { ColourPicker } from './ColourPicker'
import { LACK, SELF_SAFE, allowed, hasPerm, lacks, myRank, pages, permGroups, permNames, reachable, simServer, triLocks, withPerm, type PermKey, type ServerPage } from './perms'
import { OnboardingSettings } from './OnboardingSettings'
import { Permission } from '../../stoat/permissions/definitions'
import { cropImage, imageSize } from '../../components/Crop'
export type { ServerPage } from './perms'

/*
  服务器设置窗口（照原型）：概览、身份组与权限、表情、成员、封禁、邀请码，左下角删除服务器（只有所有者）。
  每一页按自己的权限显示，没权限的页不出现。
*/

const day = (d?: Date) => (d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-') : '')

/* ---------- 概览 ---------- */

type SysKey = 'user_joined' | 'user_left' | 'user_kicked' | 'user_banned'
/** 系统消息的四种事件：服务器上可以各发到一个频道 */
const SYS_EVENTS: [SysKey, string, string][] = [
  ['user_joined', '新成员加入', '每次换一句欢迎语，大家可以点一下打个招呼'],
  ['user_left', '成员离开', '有人自己退出服务器时'],
  ['user_kicked', '成员被踢出', '被管理员请出去时'],
  ['user_banned', '成员被封禁', '可以单独发到管理员频道留个记录'],
]

function Overview({ serverId }: { serverId: string }) {
  const { client } = useClient()
  const c = client!
  const s = useSnapshot(() => {
    const x = c.servers.get(serverId)!
    return {
      name: x.name, desc: x.description ?? '', icon: x.iconURL, banner: x.bannerURL,
      sys: x.systemMessages ?? {},
      texts: x.channels.filter((ch) => !ch.isVoice).map((ch) => ({ id: ch.id, name: ch.name })),
    }
  }, [serverId])
  const [name, setName] = useState(s.name)
  const [desc, setDesc] = useState(s.desc)
  // 系统消息频道：只记这里动过的事件，没动的照服务器现在的值显示和提交（别的管理员刚改的不会被这里的旧值盖掉）
  const [sysEdit, setSysEdit] = useState<Partial<Record<SysKey, string>>>({})
  const sysNow = (k: SysKey) => s.sys[k] ?? ''
  const sys = Object.fromEntries(SYS_EVENTS.map(([k]) => [k, sysEdit[k] ?? sysNow(k)])) as Record<SysKey, string>
  const setSys = (f: (cur: Record<SysKey, string>) => Record<SysKey, string>) => {
    const next = f(sys)
    setSysEdit((e) => ({ ...e, ...Object.fromEntries(SYS_EVENTS.filter(([k]) => next[k] !== sys[k]).map(([k]) => [k, next[k]])) }))
  }
  const sysChanged = SYS_EVENTS.some(([k]) => sysEdit[k] !== undefined && sysEdit[k] !== sysNow(k))
  const { busy, err, run } = useAction()
  const [saved, setSaved] = useState(false)
  const dirty = name.trim() !== s.name || desc !== s.desc || sysChanged
  const server = () => c.servers.get(serverId)!
  const save = () => run(async () => {
    // 系统消息频道只在这里改过才提交，改名不会动它们。四种事件分开设；全都「不发送」就整个去掉。
    // 以服务器上最新的值为底，只换这里动过的
    const latest = server().systemMessages ?? {}
    const merged = Object.fromEntries(SYS_EVENTS.map(([k]) => [k, sysEdit[k] ?? latest[k] ?? '']))
    const set = Object.fromEntries(SYS_EVENTS.filter(([k]) => merged[k]).map(([k]) => [k, merged[k]]))
    const any = Object.keys(set).length > 0
    await server().edit({
      name: name.trim(), ...(desc.trim() ? { description: desc } : {}), ...(sysChanged && any ? { system_messages: set } : {}),
      remove: [...(desc.trim() ? [] : ['Description' as const]), ...(sysChanged && !any ? ['SystemMessages' as const] : [])],
    } as never)
    setSysEdit({})
    setSaved(true); setTimeout(() => setSaved(false), 1500)
  })
  const iconRef = useRef<HTMLInputElement>(null)
  const bannerRef = useRef<HTMLInputElement>(null)
  const upload = (tag: 'icons' | 'banners') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) void run(async () => {
      const cut = await cropImage(f, tag === 'icons' ? 'icon' : 'banner')
      if (!cut) return
      const id = await uploadFile(c, cut, { tag })
      await server().edit(tag === 'icons' ? { icon: id } : { banner: id })
    })
  }
  return (
    <>
      <div className="mb-6 flex gap-5">
        <div className="flex shrink-0 flex-col items-center gap-1.5">
          <button onClick={() => iconRef.current?.click()} aria-label="更换图标" className="group relative grid size-[104px] shrink-0 place-items-center overflow-hidden rounded-[30px] bg-rose-soft text-[36px] font-bold text-rose-deep ring-1 ring-black/5">
            {s.icon ? <img src={s.icon} alt="" className="size-full object-cover" /> : [...s.name][0]}
            <span className="absolute inset-0 grid place-items-center bg-shade/35 text-white opacity-0 transition-opacity group-hover:opacity-100"><Image size={18} /></span>
          </button>
          <span className="font-mono text-[10.5px] text-faint">图标 · {imageSize('icon')}</span>
        </div>
        <input ref={iconRef} type="file" accept="image/*" hidden onChange={upload('icons')} />
        <div className="flex-1">
          <Field label="服务器名称"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} className={input} /></Field>
          <Field label="简介"><textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} maxLength={1024} className={cx(input, 'h-auto resize-none py-2 text-[13.5px] leading-relaxed')} /></Field>
          {s.icon && <button onClick={() => run(() => server().edit({ remove: ['Icon'] }))} className="text-[12.5px] font-semibold text-faint hover:text-rose-deep">移除图标</button>}
        </div>
      </div>
      <div className="raised relative mb-6 h-[120px] overflow-hidden rounded-[20px]">
        {s.banner ? <img src={s.banner} alt="" className="absolute inset-0 size-full object-cover" />
          : <><div className="absolute inset-0 bg-gradient-to-r from-rose-soft to-rose-pale" /><div className="dots-rose fade-l absolute inset-0 opacity-60" /></>}
        {/* 有图时底部渐变压暗、白字直接写在图上；没图时粉色字 */}
        {s.banner && <div className="absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-shade/60 to-transparent" />}
        <div className="relative flex h-full items-end justify-between gap-3 p-4">
          <div className={cx('min-w-0', s.banner ? 'text-white' : 'text-rose-deep')}>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold"><Image size={14} className="shrink-0" />服务器横幅</div>
            <div className={cx('mt-0.5 truncate font-mono text-[11px]', s.banner ? 'text-white/70' : 'text-rose-deep/70')}>推荐 {imageSize('banner')} · 可以用 GIF · 6 MB 以内</div>
          </div>
          <span className="flex shrink-0 gap-2">
            {s.banner && <button onClick={() => run(() => server().edit({ remove: ['Banner'] }))} className="rounded-[10px] bg-shade/45 px-3 py-1.5 text-[12.5px] font-semibold text-white backdrop-blur hover:bg-shade/60">移除</button>}
            <button onClick={() => bannerRef.current?.click()} className={cx('rounded-[10px] px-3 py-1.5 text-[12.5px] font-semibold', s.banner ? 'bg-shade/45 text-white backdrop-blur hover:bg-shade/60' : 'bg-paper/85 text-sub hover:text-ink')}>{s.banner ? '更换' : '上传'}</button>
          </span>
        </div>
        <input ref={bannerRef} type="file" accept="image/*" hidden onChange={upload('banners')} />
      </div>
      <Block title="欢迎和系统消息">
        {SYS_EVENTS.map(([k, title, desc]) => (
          <Row key={k} title={title} desc={desc}>
            <Select label={title} value={sys[k]} onChange={(v) => setSys((cur) => ({ ...cur, [k]: v }))} className="w-[220px] shrink-0"
              options={[{ value: '', label: '不发送' }, ...s.texts.map((ch) => ({ value: ch.id, label: ch.name, hash: true }))]} />
          </Row>
        ))}
        <div className="flex justify-end px-1 pt-1">
          <button type="button" onClick={() => setSys((cur) => Object.fromEntries(SYS_EVENTS.map(([k]) => [k, cur.user_joined])) as Record<SysKey, string>)}
            disabled={SYS_EVENTS.every(([k]) => sys[k] === sys.user_joined)} className="text-[12.5px] font-semibold text-rose-deep hover:underline disabled:opacity-0">都用「新成员加入」的频道</button>
        </div>
      </Block>
      <div className="flex items-center justify-end gap-3">
        {err && <span className="text-[12.5px] font-semibold text-rose-deep">{err}</span>}
        {saved && <span className="flex items-center gap-1 text-[12.5px] font-semibold text-mint"><Check size={14} />已保存</span>}
        <button disabled={!dirty || busy || !name.trim()} onClick={save} className="h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white disabled:opacity-40">{busy ? '保存中…' : '保存'}</button>
      </div>
    </>
  )
}

/* ---------- 身份组与权限 ---------- */

function Roles({ serverId }: { serverId: string }) {
  const { client } = useClient()
  const c = client!
  const data = useSnapshot(() => {
    const s = c.servers.get(serverId)!
    return {
      roles: s.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? undefined, hoist: r.hoist, a: Number(r.permissions.a), d: Number(r.permissions.d), rank: r.rank, self: r.selfAssignable, managed: !!r.owner })),
      def: Number(s.defaultPermissions),
      canRole: allowed(s, ['ManageRole']), canPerm: allowed(s, ['ManagePermissions']),
      // 非服主：自己在服务器里有的权限（服务端拿它判断能不能给出去）和排名；服主 null / -Infinity
      mine: s.ownerId === c.user?.id ? null : s.permission, myRank: myRank(s, c.user?.id), myRoles: s.member?.roles ?? [],
      counts: Object.fromEntries(s.orderedRoles.map((r) => [r.id, c.serverMembers.filter((m) => m.id.server === serverId && m.roles?.includes(r.id)).length])),
    }
  }, [serverId])
  const [sel, setSel] = useState<string>('default')
  const { err, setErr, run } = useAction()
  const role = data.roles.find((r) => r.id === sel)
  useEffect(() => { if (sel !== 'default' && !role) setSel('default') }, [sel, role])
  const server = () => c.servers.get(serverId)!

  // 权限：界面马上变，后台排队提交（见 savequeue.ts），失败了弹回去。
  // 身份组每项三种状态（允许 / 继承 / 拒绝），@所有人 是最底下一层，没有可继承的，只有开关
  type AD = { a: number; d: number }
  const serverAD = useMemo(() => ({ default: { a: data.def, d: 0 }, ...Object.fromEntries(data.roles.map((r) => [r.id, { a: r.a, d: r.d }])) }) as Record<string, AD>, [data])
  const perms = useSaveQueue<AD>(serverAD, (id, next) => server().setPermissions(id, id === 'default' ? next.a : { allow: next.a, deny: next.d }),
    (x, y) => x.a === y.a && x.d === y.d)
  const cur = perms.local[sel] ?? (role ? { a: role.a, d: role.d } : { a: data.def, d: 0 })
  // 排名不比自己低的身份组服务端整个不让改（NotElevated）；@所有人 每次都按整套重新检查，里面有一项自己没有的就整页改不了
  const above = !!role && role.rank <= data.myRank
  const defLack = permGroups.flatMap((g) => g.perms).filter((p) => hasPerm(perms.local.default?.a ?? data.def, p.k) && lacks(data.mine, p.k))
  const frozen = !data.canPerm || above || (sel === 'default' && defLack.length > 0)
  // 「全部改回继承」只动显示出来的项：自己没有的项（服主设的）不显示、去掉了也给不回来，原样留着
  const lackMask = data.mine === null ? 0n : Permission.GrantAllSafe & ~data.mine
  const keepLack = (x: AD): AD => ({ a: Number(BigInt(x.a) & lackMask), d: Number(BigInt(x.d) & lackMask) })
  const sameAd = (x: AD, y: AD) => x.a === y.a && x.d === y.d
  // 改完我自己也会没了某项（自己没有就给不回来）：第一次点只提醒，再点同一个才改
  const [armed, setArmed] = useState<{ key: string; row?: PermKey; text: string } | null>(null)
  const lost = (id: string, next: AD) => {
    if (data.mine === null) return 0n
    const ad = (rid: string) => perms.local[rid] ?? serverAD[rid]
    const mineRoles = (over: boolean) => data.roles.filter((r) => data.myRoles.includes(r.id)).map((r) => ({ id: r.id, rank: r.rank, base: over && r.id === id ? next : ad(r.id) }))
    const before = simServer(ad('default').a, mineRoles(false))
    const after = simServer(id === 'default' ? next.a : ad('default').a, mineRoles(true))
    return before & ~after
  }
  const guard = (key: string, next: AD, row?: PermKey) => {
    const bits = lost(sel, next)
    const names = permNames(bits)
    // 服务器层改完自己没了「查看频道」，服务端直接拒（throw_if_would_lose_server_channel_view），只提醒不提交
    const view = (bits & Permission.ViewChannel) !== 0n
    if (!names.length || (armed?.key === key && !view)) { setArmed(null); void perms.change(sel, next); return }
    setArmed({ key, row, text: view ? '这样改完你自己就看不到频道了，服务器不让这样改。' : `这样改完你自己也会没有「${names.join('、')}」，以后改不回来（服务器只让给出自己有的）。再点一次同一个才改。` })
  }
  const hiddenN = permGroups.flatMap((g) => g.perms).filter((p) => lacks(data.mine, p.k)).length
  const toggle = (k: PermKey) => { if (!frozen) guard(`${sel}|${k}`, { a: withPerm(cur.a, k, !hasPerm(cur.a, k)), d: 0 }, k) }
  const tri = (k: PermKey): Tri => (hasPerm(cur.d, k) ? 'deny' : hasPerm(cur.a, k) ? 'allow' : 'inherit') // 两位都开时服务器按拒绝算（先允许、后拒绝）
  // 服务端只查「新的整套里每一项我都有」，所以把自己没有的那几项一次都关掉是放行的
  const dropDefLack = () => { let a = perms.local.default?.a ?? data.def; for (const p of defLack) a = withPerm(a, p.k, false); perms.setErr(''); void perms.change('default', { a, d: 0 }) }
  const setTri = (k: PermKey, v: Tri) => { if (!frozen) guard(`${sel}|${k}|${v}`, { a: withPerm(cur.a, k, v === 'allow'), d: withPerm(cur.d, k, v === 'deny') }, k) }
  const create = () => run(async () => {
    const r = await server().createRole('新身份组')
    setSel(r.id); setArmed(null)
  })
  const move = (dir: -1 | 1) => {
    const ids = data.roles.map((r) => r.id)
    const i = ids.indexOf(sel)
    const j = i + dir
    if (i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    void run(() => server().setRoleOrdering(ids))
  }
  const [del, setDel] = useState(false)

  return (
    <div className="flex gap-5">
      {/* 身份组多的时候名单自己滚动、停在顶上，右边的权限往下翻时名单不跟着翻走 */}
      {/* 四周留 8px 再用负外边距收回：选中卡片的投影画在外面，滚动区会把它裁掉 */}
      <div className="sticky top-0 -mx-2 -mb-2 max-h-[calc(min(700px,var(--app-h,100vh)*0.9)-110px+8px)] w-[216px] shrink-0 self-start overflow-y-auto px-2 pb-2 narrow:w-[166px] narrow:max-h-[calc(min(900px,var(--app-h,100vh)-32px)-110px+8px)]">
        {data.canRole && <button onClick={create} className="mb-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-[11px] bg-rose text-[13px] font-semibold text-white"><Plus size={15} />新建身份组</button>}
        <LayoutGroup id="roles">
          {[...data.roles, { id: 'default', name: '@所有人', colour: '#8a847e' }].map((r) => (
            <button key={r.id} onClick={() => { setSel(r.id); setErr(''); perms.setErr(''); setArmed(null) }} className={cx('relative flex h-10 w-full shrink-0 items-center gap-2.5 rounded-[12px] px-3 text-[13.5px]', sel === r.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
              {sel === r.id && <motion.span layoutId="role-pill" transition={spring} className="raised absolute inset-0 rounded-[12px]" />}
              <span className="relative size-2.5 shrink-0 rounded-full" style={{ background: r.colour ?? '#b5b0aa' }} />
              <span className="relative min-w-0 flex-1 truncate text-left">{r.name}</span>
              {r.id !== 'default' && <span className="relative font-mono text-[11px] text-faint">{data.counts[r.id] ?? 0}</span>}
            </button>
          ))}
        </LayoutGroup>
        <div className="mt-3 px-1 text-[11.5px] leading-relaxed text-faint">上面的身份组优先级更高。「@所有人」是每个成员都有的基础权限。</div>
      </div>
      <div className="min-w-0 flex-1">
        <AnimatePresence mode="wait">
          <motion.div key={sel} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }}>
            {role && <RoleHead key={role.id} serverId={serverId} role={role} canEdit={data.canRole && !above} onDelete={() => setDel(true)}
              onMove={move} first={data.roles[0]?.id === role.id} last={data.roles.at(-1)?.id === role.id} />}
            {sel === 'default' && <div className="lcd mb-5 rounded-[16px] p-3 text-[12.5px] leading-relaxed text-sub">这里的权限每个成员都有。给某些人更多权限，就新建一个身份组再分给他们。</div>}
            {role && (
              // 放不下时（说明不到 240px 宽）图例单独一行、说明占满整行，不把说明挤成窄窄一列
              <div className="lcd mb-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[16px] p-3 text-[12.5px] leading-relaxed text-sub">
                <span className="flex shrink-0 gap-2 font-mono text-[11px]"><span className="text-rose-deep">✕ 拒绝</span><span>／ 继承</span><span className="text-mint">✓ 允许</span></span>
                <span className="min-w-0 flex-1 basis-[240px]">「继承」就是这个身份组不管这项，照比它低的身份组和「@所有人」来。拒绝会把低一层给的收回。</span>
                {!sameAd(cur, keepLack(cur)) && !frozen && <button onClick={() => guard(`${sel}|reset`, reachable(data.mine, cur, cur, keepLack(cur)))} className="ml-auto h-8 shrink-0 rounded-[10px] px-3 text-[12.5px] font-semibold text-sub hover:bg-black/[0.05]">全部改回继承</button>}
              </div>
            )}
            {role?.self && (
              <div className="mb-5 flex items-center gap-3 rounded-[16px] bg-mint-soft px-4 py-3 text-[12.5px] leading-relaxed text-mint">
                <Sparkles size={16} className="shrink-0" />
                <span className="flex-1">成员可以自己领取这个身份组，所以它只能开基础权限（看频道、发消息、语音这些）。管理类的开关锁住了，要开先在上面关掉「成员可以自己领取」。</span>
              </div>
            )}
            {(above ? data.canPerm || data.canRole : data.canPerm && sel === 'default' && defLack.length > 0) && (
              <div className={cx('mb-5 flex gap-3 rounded-[16px] bg-warn-soft px-4 py-3 text-[12.5px] leading-relaxed text-warn', above ? 'items-center' : 'items-start')}>
                <Lock size={16} className={cx('shrink-0', !above && 'mt-[3px]')} />
                {/* 按钮放在文字下面：窄窗口里放右边会把文字挤成一行几个字 */}
                <div className="min-w-0 flex-1">
                <span className="block [overflow-wrap:anywhere]">{above
                  ? '这个身份组排名不比你低，你改不了它（名字、颜色、权限都不行）。只能改排在你最高身份组下面的。'
                  : `「@所有人」里开着你自己没有的权限（${defLack.map((p) => p.name).join('、')}）。服务器每次按整页检查，这几项开着时这一页别的都存不上；可以先把它们一起关掉，但关了你就开不回来，要服主来开。`}</span>
                {!above && <button onClick={dropDefLack} className="mt-2 rounded-[9px] bg-paper/80 px-2.5 py-1 text-[12px] leading-5 font-semibold text-ink hover:bg-paper">把这几项关掉</button>}
                </div>
              </div>
            )}
            {armed && !armed.row && <div className="mb-3 rounded-[14px] bg-warn-soft px-3 py-2.5 text-[12.5px] leading-5 font-semibold text-warn [overflow-wrap:anywhere]">{armed.text}</div>}
            {(err || perms.err) && <div className="mb-3 text-[12.5px] font-semibold text-rose-deep">{err || `没保存上，开关已经弹回去了：${perms.err}`}</div>}
            {/* 不是服主时，自己没有的权限不显示（改不了，用户 12-09 要求隐藏）；只在底下说一句藏了几项 */}
            {permGroups.map((g) => ({ ...g, perms: g.perms.filter((p) => !lacks(data.mine, p.k)) })).filter((g) => g.perms.length).map((g) => (
              <Block key={g.title} title={g.title + '权限'}>
                {g.perms.map((p) => (
                  <Row key={p.k} title={p.name} desc={armed?.row === p.k ? <span className="font-semibold text-warn">{armed.text}</span> : lackNote(lacks(data.mine, p.k) && !frozen, sel !== 'default' && p.k === 'ViewChannel' ? '「允许」= 所有频道都能看，私密频道也挡不住；一般选「继承」，在频道里单独放行' : p.desc, sel !== 'default' && tri(p.k) !== 'deny')}>
                    {sel === 'default'
                      ? <Switch on={hasPerm(cur.a, p.k)} set={() => toggle(p.k)} label={p.name} disabled={frozen || (!hasPerm(cur.a, p.k) && lacks(data.mine, p.k))}
                          tip={!data.canPerm ? undefined : frozen ? '这一页现在存不上，看上面的说明' : lacks(data.mine, p.k) ? LACK : undefined} />
                      : <TriSwitch value={tri(p.k)} set={(v) => setTri(p.k, v)} label={p.name} disabled={frozen || (!!role?.self && !SELF_SAFE.includes(p.k))} locked={frozen ? undefined : triLocks(data.mine, p.k, cur)} />}
                  </Row>
                ))}
              </Block>
            ))}
            {hiddenN > 0 && <div className="mt-1 mb-2 px-1 text-[12px] leading-relaxed text-faint">还有 {hiddenN} 项你自己没有的权限没有显示：服务器只让给出自己有的，这些要服主来设。</div>}
          </motion.div>
        </AnimatePresence>
      </div>
      {role && <Confirm open={del} setOpen={setDel} title={`删除身份组「${role.name}」？`} desc="有这个身份组的成员会失去它带来的权限。" action="删除" onConfirm={async () => { await server().deleteRole(role.id); setSel('default') }} />}
    </div>
  )
}

function RoleHead({ serverId, role, canEdit, onDelete, onMove, first, last }: {
  serverId: string; role: { id: string; name: string; colour?: string; hoist: boolean; self: boolean; managed: boolean }; canEdit: boolean
  onDelete: () => void; onMove: (d: -1 | 1) => void; first: boolean; last: boolean
}) {
  const { client } = useClient()
  const c = client!
  const [name, setName] = useState(role.name)
  const { err, run } = useAction()
  const edit = (data: Parameters<Server['editRole']>[1]) => run(() => c.servers.get(serverId)!.editRole(role.id, data))
  // 颜色：拖动取色时界面马上变，停手 400 ms 才提交一次（savequeue），不会被限流；没存上就弹回去
  const colourQ = useSaveQueue<string>(useMemo(() => ({ c: role.colour ?? '' }), [role.colour]),
    (_, v) => c.servers.get(serverId)!.editRole(role.id, v ? { colour: v } : { remove: ['Colour'] }), (x, y) => x === y)
  const colour = colourQ.local.c ?? role.colour ?? ''
  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-1">
        <Field label="名称">
          <input value={name} disabled={!canEdit} onChange={(e) => setName(e.target.value)} maxLength={32}
            onBlur={() => { if (name.trim() && name !== role.name) void edit({ name: name.trim() }) }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            className={cx(input, 'w-[220px] font-semibold disabled:opacity-60')} style={{ color: colour.includes('gradient') ? undefined : colour || undefined }} />
        </Field>
        <div className="mb-3">
          <span className="mb-1.5 block text-[13px] font-semibold text-sub">颜色</span>
          <ColourPicker value={colour || undefined} disabled={!canEdit} name={name} onChange={(v) => { if (canEdit) void colourQ.change('c', v ?? '') }} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        {/* 两个开关之间的间距放在前一个的右边：窄的时候第二个折到下一行，和第一个左边对齐 */}
        <span className="mr-3 flex items-center gap-2 text-[13px] whitespace-nowrap text-sub"><Switch on={role.hoist} set={(v) => { if (canEdit) void edit({ hoist: v }) }} label="在成员栏单独显示" disabled={!canEdit} />在成员栏单独显示</span>
        {!role.managed && (
          <span className="flex items-center gap-2 text-[13px] whitespace-nowrap text-sub" title="成员可以在「频道和身份组」里自己拿或放下，新成员引导里也能选。只能开基础权限。关掉时，已经领了的成员会失去这个身份组。">
            <Switch on={role.self} set={(v) => {
              if (!canEdit) return
              void run(async () => {
                const r = await c.servers.get(serverId)!.editRole(role.id, { self_assignable: v } as never)
                // 服务器没有这个功能时会忽略这个字段、照样返回成功
                if (r.selfAssignable !== v) throw { type: 'SelfRolesUnsupported' }
              })
            }} label="成员可以自己领取" disabled={!canEdit} />成员可以自己领取
          </span>
        )}
        {/* 三个键绑在一起：放不下就整组换到下一行靠右，不会只把「删除」掉下去 */}
        {canEdit && <span className="ml-auto flex shrink-0 items-center gap-2">
          <button disabled={first} onClick={() => onMove(-1)} aria-label="上移" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05] disabled:opacity-30"><ArrowUp size={16} /></button>
          <button disabled={last} onClick={() => onMove(1)} aria-label="下移" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05] disabled:opacity-30"><ArrowDown size={16} /></button>
          <button onClick={onDelete} className="flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 whitespace-nowrap text-[12.5px] font-semibold text-rose-deep hover:bg-rose-soft"><Trash2 size={14} />删除</button>
        </span>}
      </div>
      {(err || colourQ.err) && <div className="mt-2 text-[12.5px] font-semibold text-rose-deep">{err || `颜色没保存上，已经改回去了：${colourQ.err}`}</div>}
    </div>
  )
}

/* ---------- 成员 ---------- */

const menuItem = 'flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] outline-none select-none data-highlighted:bg-rose-soft data-highlighted:text-rose-deep'

function Members({ serverId }: { serverId: string }) {
  const { client } = useClient()
  const c = client!
  useEffect(() => { c.servers.get(serverId)?.syncMembers().catch(() => {}) }, [c, serverId])
  const data = useSnapshot(() => {
    const s = c.servers.get(serverId)!
    const roles = s.orderedRoles.map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? '#8a847e', rank: r.rank }))
    const myRank = s.member?.ranking ?? Infinity
    return {
      roles, owner: s.ownerId,
      canAssign: allowed(s, ['AssignRoles']), canKick: allowed(s, ['KickMembers']), canBan: allowed(s, ['BanMembers']),
      myRank: s.ownerId === c.user?.id ? -Infinity : myRank,
      list: c.serverMembers.filter((m) => m.id.server === serverId).map((m) => ({
        id: m.id.user, name: m.nickname ?? m.user?.displayName ?? '未知用户', username: m.user ? `${m.user.username}#${m.user.discriminator}` : '',
        avatar: m.avatar ? m.avatarURL : m.user?.avatar ? m.user.avatarURL : undefined, roles: memberRoles(c, serverId, m.id.user), joined: m.joinedAt, rank: m.ranking,
      })).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    }
  }, [serverId])
  const [q, setQ] = useState('')
  const [act, setAct] = useState<{ kind: 'kick' | 'ban'; id: string; name: string } | null>(null)
  const [reason, setReason] = useState('')
  const { err, run } = useAction()
  const me = c.user?.id
  const list = data.list.filter((m) => !q.trim() || (m.name + m.username).toLowerCase().includes(q.trim().toLowerCase()))
  const toggleRole = (id: string, role: string, on: boolean) => run(() => setMemberRole(c, serverId, id, role, on))
  const roleOf = (id: string) => data.roles.find((r) => r.id === id)
  return (
    <>
      <label className="well mb-4 flex h-10 items-center gap-2 rounded-[12px] px-3 text-[13px] text-faint focus-within:shadow-[0_0_0_2px_var(--color-rose-line)]">
        <Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`搜索 ${data.list.length} 位成员`} className="h-full flex-1 bg-transparent text-ink outline-none placeholder:text-faint" />
      </label>
      {err && <div className="mb-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_96px_40px] gap-2 px-3 pb-2 font-mono text-[10.5px] tracking-wider text-faint"><span>成员</span><span>身份组</span><span>加入时间</span><span /></div>
      {list.slice(0, 500).map((m) => {
        const higher = m.id === data.owner || (m.rank ?? Infinity) <= data.myRank
        const editable = data.canAssign && m.id !== data.owner
        return (
          <div key={m.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_96px_40px] items-center gap-2 rounded-[14px] px-3 py-2 hover:bg-paper/70">
            <span className="flex min-w-0 items-center gap-2.5">
              <Avatar id={m.id} name={m.name} src={m.avatar} size={30} />
              <span className="min-w-0 leading-tight"><span className="block truncate text-[13.5px] font-semibold">{m.name}{m.id === data.owner && <span className="ml-1.5 font-mono text-[10px] text-amber">所有者</span>}</span><span className="block truncate font-mono text-[10.5px] text-faint">{m.username}</span></span>
            </span>
            <span className="flex flex-wrap items-center gap-1">
              {m.roles.map(roleOf).filter(Boolean).map((r) => (
                <span key={r!.id} className="flex items-center gap-1 rounded-md bg-paper px-1.5 py-0.5 text-[11.5px] font-semibold text-sub ring-1 ring-edge">
                  <span className="size-1.5 rounded-full" style={{ background: r!.colour }} />{r!.name}
                  {editable && (r!.rank ?? 0) > data.myRank && <button aria-label={`去掉 ${r!.name}`} onClick={() => toggleRole(m.id, r!.id, false)} className="-mr-0.5 text-faint hover:text-rose-deep"><X size={11} /></button>}
                </span>
              ))}
              {editable && <RolePicker roles={data.roles.filter((r) => !m.roles.includes(r.id) && (r.rank ?? 0) > data.myRank)} onPick={(id) => toggleRole(m.id, id, true)} />}
            </span>
            <span className="font-mono text-[11.5px] text-faint">{day(m.joined)}</span>
            {m.id !== me && !higher && (data.canKick || data.canBan) ? (
              <Menu.Root>
                <Menu.Trigger aria-label="更多" className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><MoreHorizontal size={16} /></Menu.Trigger>
                <Menu.Portal className="relative z-50">
                  <Menu.Positioner className="z-[70] outline-none" align="end" sideOffset={4}>
                    <Menu.Popup className="raised w-44 rounded-[14px] p-1.5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
                      {data.canKick && <Menu.Item onClick={() => setAct({ kind: 'kick', id: m.id, name: m.name })} className={cx(menuItem, 'text-rose-deep')}><UserMinus size={15} />踢出</Menu.Item>}
                      {data.canBan && <Menu.Item onClick={() => { setReason(''); setAct({ kind: 'ban', id: m.id, name: m.name }) }} className={cx(menuItem, 'text-rose-deep')}><Ban size={15} />封禁</Menu.Item>}
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            ) : <span />}
          </div>
        )
      })}
      <Confirm open={!!act} setOpen={(v) => { if (!v) setAct(null) }} title={act?.kind === 'ban' ? `封禁 ${act?.name}？` : `踢出 ${act?.name}？`}
        desc={act?.kind === 'ban' ? '封禁后对方会被移出服务器，也不能再用邀请码加入，直到你解除封禁。' : '对方会被移出服务器，之后还能用邀请码重新加入。'}
        action={act?.kind === 'ban' ? '封禁' : '踢出'}
        onConfirm={() => act!.kind === 'ban' ? c.servers.get(serverId)!.banUser(act!.id, reason.trim() ? { reason: reason.trim() } : {}) : c.servers.get(serverId)!.kickUser(act!.id)}>
        {act?.kind === 'ban' && <div className="mt-3"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="原因（可以不填）" maxLength={1024} className={input} /></div>}
      </Confirm>
    </>
  )
}

function RolePicker({ roles, onPick }: { roles: { id: string; name: string; colour: string }[]; onPick: (id: string) => void }) {
  if (!roles.length) return null
  return (
    <Popover.Root>
      <Popover.Trigger aria-label="添加身份组" className="grid size-[22px] place-items-center rounded-md text-faint ring-1 ring-edge hover:text-rose"><Plus size={12} /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-[70]">
          <Popover.Popup className="raised max-h-64 w-48 overflow-y-auto rounded-[14px] p-1.5 outline-none">
            {roles.map((r) => (
              <Popover.Close key={r.id} onClick={() => onPick(r.id)} className="flex h-8 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] hover:bg-rose-soft">
                <span className="size-2 shrink-0 rounded-full" style={{ background: r.colour }} /><span className="truncate">{r.name}</span>
              </Popover.Close>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/* ---------- 封禁 ---------- */

function Bans({ serverId }: { serverId: string }) {
  const { client } = useClient()
  const c = client!
  const [list, setList] = useState<{ id: string; name: string; avatar?: string; reason?: string }[] | null>(null)
  const { err, setErr, run } = useAction()
  useEffect(() => {
    c.servers.get(serverId)!.fetchBans()
      .then((b) => setList(b.map((x) => ({ id: x.id.user, name: x.user?.username ?? x.id.user, reason: x.reason }))))
      .catch((e) => { setErr(errorText(e)); setList([]) })
  }, [c, serverId, setErr])
  if (!list) return <div className="lcd grid h-40 place-items-center rounded-[20px] font-mono text-[12px] text-faint">读取中…</div>
  return (
    <>
      {err && <div className="mb-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
      <AnimatePresence initial={false}>
        {list.map((b) => (
          <motion.div key={b.id} layout exit={{ opacity: 0, x: -16 }} className="flex items-center gap-3 rounded-[16px] px-3 py-3 hover:bg-paper/70">
            <span className="grid size-9 place-items-center rounded-full bg-edge text-faint"><Ban size={16} /></span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate font-mono text-[13.5px] font-semibold">{b.name}</div>
              <div className="mt-0.5 truncate text-[12px] text-faint">{b.reason ? `原因：${b.reason}` : '没有写原因'}</div>
            </div>
            <button onClick={() => run(async () => { await c.servers.get(serverId)!.unbanUser(b.id); setList((l) => l!.filter((x) => x.id !== b.id)) })}
              className="h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-rose-deep ring-1 ring-rose-line hover:bg-rose-soft">解除封禁</button>
          </motion.div>
        ))}
      </AnimatePresence>
      {list.length === 0 && <div className="lcd grid h-40 place-items-center rounded-[20px] font-mono text-[12px] text-faint">没有被封禁的人</div>}
    </>
  )
}

/* ---------- 表情 ---------- */

/** 表情名字只能是小写字母、数字、下划线，最长 32 个字 */
const emojiName = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)
const EMOJI_MAX = 100

function Emojis({ serverId }: { serverId: string }) {
  const { client } = useClient()
  const c = client!
  const list = useSnapshot(() => c.emojis.filter((e) => e.parent.type === 'Server' && (e.parent as { id: string }).id === serverId)
    .map((e) => ({ id: e.id, name: e.name, url: e.url, by: e.creator?.displayName ?? '', animated: e.animated }))
    .sort((a, b) => a.id.localeCompare(b.id)), [serverId])
  useEffect(() => { void c.servers.get(serverId)?.fetchEmojis().catch(() => {}) }, [c, serverId])
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [name, setName] = useState('')
  const [pct, setPct] = useState<number | null>(null)
  const [del, setDel] = useState<{ id: string; name: string } | null>(null)
  const { busy, err, setErr, run } = useAction()
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!file) { setPreview(''); return } const u = URL.createObjectURL(file); setPreview(u); return () => URL.revokeObjectURL(u) }, [file])
  const pick = (f?: File) => {
    if (!f) return
    setErr('')
    if (f.size > 500_000) { setErr('图片不能超过 500 KB'); return }
    setFile(f); setName(emojiName(f.name) || 'emoji')
  }
  const taken = list.some((e) => e.name === name)
  const upload = () => run(async () => {
    setPct(0)
    try {
      const id = await uploadFile(c, file!, { tag: 'emojis', onProgress: setPct })
      await c.servers.get(serverId)!.createEmoji(id, { name })
      setFile(null); setName('')
    } finally { setPct(null) }
  })
  const rename = (id: string, next: string) => {
    const n = emojiName(next)
    const e = c.emojis.get(id)
    if (!e || !n || n === e.name) return
    void run(() => e.edit({ name: n }))
  }
  return (
    <>
      <div className="lcd mb-6 flex items-center gap-4 rounded-[20px] p-4">
        <button onClick={() => fileRef.current?.click()} aria-label="选择图片"
          className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-[16px] border-2 border-dashed border-dim bg-paper/60 text-faint hover:border-rose/60 hover:text-rose">
          {preview ? <img src={preview} alt="" className="size-12 object-contain" /> : <Upload size={20} />}
        </button>
        <input ref={fileRef} type="file" accept="image/png,image/gif,image/webp,image/jpeg" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
        <div className="min-w-0 flex-1">
          {file ? (
            <>
              <div className="flex items-center gap-1 font-mono text-[14px]">
                <span className="text-faint">:</span>
                <input autoFocus value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 32))} maxLength={32} aria-label="表情名字"
                  className="well h-9 min-w-0 flex-1 rounded-[10px] px-2.5 outline-none focus:shadow-[0_0_0_1.5px_var(--color-rose)]" />
                <span className="text-faint">:</span>
              </div>
              <div className={cx('mt-1 text-[12px]', taken ? 'text-rose-deep' : 'text-faint')}>{taken ? '这个名字已经有了' : '只能用小写字母、数字和下划线'}</div>
            </>
          ) : (
            <>
              <div className="text-[14px] font-semibold">上传表情</div>
              <div className="mt-0.5 text-[12px] text-faint">PNG、GIF（动图）、WebP 或 JPG，不超过 500 KB，会缩成 128×128。最多 {EMOJI_MAX} 个，现在 {list.length} 个</div>
            </>
          )}
        </div>
        {file && <button onClick={() => setFile(null)} className="h-10 rounded-[12px] px-3 text-[13px] font-semibold text-sub hover:bg-black/[0.05]">取消</button>}
        <motion.button whileTap={{ scale: 0.96 }} onClick={file ? upload : () => fileRef.current?.click()} disabled={busy || (!!file && (!name || taken)) || list.length >= EMOJI_MAX}
          className="flex h-10 items-center gap-1.5 rounded-[12px] bg-rose px-4 text-[13px] font-semibold text-white disabled:opacity-50">
          <Plus size={15} />{pct !== null ? `${pct}%` : file ? '上传' : '选择图片'}
        </motion.button>
      </div>
      {err && <div className="mb-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-2">
        <AnimatePresence initial={false}>
          {list.map((e) => (
            <motion.div key={e.id} layout initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={spring}
              className="group flex items-center gap-2.5 rounded-[14px] px-2.5 py-2 hover:bg-paper/70">
              <img src={e.url} alt={e.name} className="size-9 shrink-0 object-contain" />
              <div className="min-w-0 flex-1 leading-tight">
                <input defaultValue={e.name} key={e.name} aria-label={`表情 ${e.name} 的名字`} maxLength={32}
                  onBlur={(ev) => rename(e.id, ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur() }}
                  className="w-full rounded-md bg-transparent px-1 font-mono text-[13px] font-semibold outline-none focus:bg-paper focus:shadow-[0_0_0_1.5px_var(--color-rose)]" />
                <div className="truncate px-1 text-[11px] text-faint">{e.by ? `${e.by} 上传` : ''}{e.animated ? ' · 动图' : ''}</div>
              </div>
              <button aria-label={`删除 ${e.name}`} onClick={() => setDel({ id: e.id, name: e.name })} className="grid size-8 shrink-0 place-items-center rounded-[10px] text-faint opacity-0 group-hover:opacity-100 hover:bg-rose-soft hover:text-rose-deep focus:opacity-100"><Trash2 size={16} /></button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      {list.length === 0 && <div className="lcd grid h-32 place-items-center rounded-[20px] font-mono text-[12px] text-faint">还没有表情，传一个吧</div>}
      <Confirm open={!!del} setOpen={(v) => { if (!v) setDel(null) }} title={`删除表情 :${del?.name}:？`} desc="删除后就不能再用了。已经发出去的消息里还会照常显示。" action="删除"
        onConfirm={async () => { await c.emojis.get(del!.id)?.delete() }} />
    </>
  )
}

/* ---------- 邀请码 ---------- */

function Invites({ serverId }: { serverId: string }) {
  const { client } = useClient()
  const c = client!
  type Inv = { code: string; by: string; byName: string; byAvatar?: string; channel: string; uses?: number }
  const [list, setList] = useState<Inv[] | null>(null)
  const [copied, setCopied] = useState('')
  const { err, setErr, run } = useAction()
  const load = useMemo(() => () => c.servers.get(serverId)!.fetchInvites()
    .then((l) => setList(l.map((i) => {
      const x = i as unknown as { id: string; creatorId: string; channelId: string; uses?: number }
      const u = c.users.get(x.creatorId)
      return { code: x.id, by: x.creatorId, byName: u?.displayName ?? '未知用户', byAvatar: u?.avatar ? u.avatarURL : undefined, channel: c.channels.get(x.channelId)?.name ?? '', uses: x.uses }
    })))
    .catch((e) => { setErr(errorText(e)); setList([]) }), [c, serverId, setErr])
  useEffect(() => { void load() }, [load])
  const create = () => run(async () => {
    const s = c.servers.get(serverId)!
    const ch = s.channels.find((x) => !x.isVoice && x.havePermission('InviteOthers')) ?? s.channels[0]
    await ch.createInvite()
    await load()
  })
  return (
    <>
      <div className="lcd mb-6 flex items-center gap-4 rounded-[20px] p-4">
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold">新邀请码永不过期、不限次数</div>
          <div className="mt-0.5 text-[12px] text-faint">把邀请码发给对方，在「加入服务器」里输入就能进来</div>
        </div>
        <motion.button whileTap={{ scale: 0.96 }} onClick={create} className="flex h-10 items-center gap-1.5 rounded-[12px] bg-rose px-4 text-[13px] font-semibold text-white"><Plus size={15} />创建邀请</motion.button>
      </div>
      {err && <div className="mb-2 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
      <div className="grid grid-cols-[minmax(84px,1fr)_minmax(0,130px)_minmax(0,110px)_80px] items-center gap-2 px-3 pb-2 font-mono text-[10.5px] tracking-wider whitespace-nowrap text-faint"><span>邀请码</span><span>创建人</span><span>频道</span><span /></div>
      <AnimatePresence initial={false}>
        {(list ?? []).map((i) => (
          <motion.div key={i.code} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -16 }} transition={spring}
            className="grid grid-cols-[minmax(84px,1fr)_minmax(0,130px)_minmax(0,110px)_80px] items-center gap-2 rounded-[14px] px-3 py-2.5 hover:bg-paper/70">
            <span className="font-mono text-[14px] font-bold tracking-[0.15em] text-rose-deep">{i.code}{i.uses !== undefined && <span className="ml-2 text-[11px] font-normal tracking-normal text-faint">用了 {i.uses} 次</span>}</span>
            <span className="flex min-w-0 items-center gap-2 text-[13px]"><Avatar id={i.by} name={i.byName} src={i.byAvatar} size={22} /><span className="truncate">{i.byName}</span></span>
            <span className="truncate text-[12.5px] text-sub"># {i.channel}</span>
            <span className="flex justify-end gap-1">
              <button aria-label="复制邀请码" title="复制邀请码" onClick={() => { void copyText(i.code); setCopied(i.code); setTimeout(() => setCopied(''), 1400) }} className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]">
                {copied === i.code ? <Check size={16} className="text-mint" /> : <Copy size={16} />}
              </button>
              <button aria-label="删除" onClick={() => run(async () => { await c.api.delete(`/invites/${i.code as ''}`); setList((l) => l!.filter((x) => x.code !== i.code)) })} className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-rose-soft hover:text-rose-deep"><Trash2 size={16} /></button>
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
      {list && list.length === 0 && <div className="lcd grid h-32 place-items-center rounded-[20px] font-mono text-[12px] text-faint">还没有邀请码</div>}
    </>
  )
}

/* ---------- 窗口 ---------- */

export function ServerSettings({ serverId, open, setOpen, page, setPage }: { serverId: string; open: boolean; setOpen: (v: boolean) => void; page: ServerPage; setPage: (p: ServerPage) => void }) {
  const { client } = useClient()
  const c = client!
  const s = useSnapshot(() => {
    const x = c.servers.get(serverId)
    return x ? { name: x.name, icon: x.iconURL, owner: x.ownerId === c.user?.id, pages: pages.filter((p) => allowed(x, p.need)).map((p) => p.id) } : null
  }, [serverId])
  const [del, setDel] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const shown = pages.filter((p) => s?.pages.includes(p.id))
  const cur = shown.find((p) => p.id === page) ?? shown[0]
  // 服务器没了（被删、被踢）就关掉
  useEffect(() => { if (open && !s) setOpen(false) }, [open, s, setOpen])
  if (!s || !cur) return null
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="dlg-center z-40 flex h-[min(700px,90%)] w-[min(1000px,94%)] narrow:h-[min(900px,calc(100%-32px))] narrow:w-[min(1000px,calc(100%-32px))] overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">服务器设置</Dialog.Title>
          {/* 窄于 940（网页端平板竖屏）左栏收窄，右边内容多留点地方 */}
          <nav className="flex w-[232px] shrink-0 flex-col gap-1 overflow-y-auto p-4 narrow:w-[176px] narrow:p-3">
            <div className="mb-3 flex items-center gap-2.5 px-2 pt-1">
              <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-rose-soft font-bold text-rose-deep">{s.icon ? <img src={s.icon} alt="" className="size-full object-cover" /> : [...s.name][0]}</span>
              <div className="min-w-0 leading-tight"><div className="truncate text-[14px] font-bold">{s.name}</div><div className="font-mono text-[10.5px] text-faint">服务器设置</div></div>
            </div>
            <LayoutGroup id="srv-nav">
              {shown.map((it) => (
                <button key={it.id} onClick={() => setPage(it.id)} aria-current={cur.id === it.id}
                  className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors', cur.id === it.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                  {cur.id === it.id && <motion.span layoutId="srv-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                  <it.icon size={16} className={cx('relative', cur.id === it.id ? 'text-rose' : 'text-faint')} />
                  <span className="relative">{it.label}</span>
                </button>
              ))}
            </LayoutGroup>
            <div className="flex-1" />
            {s.owner && <button onClick={() => setDel(true)} className="flex h-9 items-center gap-2.5 rounded-xl px-3 text-[13.5px] font-semibold text-rose-deep hover:bg-rose-soft"><Trash2 size={16} />删除服务器</button>}
          </nav>
          <div className="raised shallow m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center px-7">
              <AnimatePresence mode="wait">
                <motion.h2 key={cur.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }} className="text-[18px] font-bold">{cur.label}</motion.h2>
              </AnimatePresence>
              <div className="flex-1" />
              <Dialog.Close aria-label="关闭服务器设置" className="flex items-center gap-2 rounded-[11px] px-2.5 py-1.5 text-sub hover:bg-black/[0.05] hover:text-ink">
                <span className="font-mono text-[11px] text-faint">ESC</span><X size={17} />
              </Dialog.Close>
            </header>
            {/* 各分页共用一个滚动区：旧页淡出完、新页刚挂上还没显示时回到顶部 */}
            <div ref={scrollRef} className="card-scroll min-h-0 flex-1 overflow-y-auto">
              <AnimatePresence mode="wait" onExitComplete={() => scrollRef.current?.scrollTo(0, 0)}>
                <motion.div key={cur.id} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18 }}>
                  {cur.id === 'overview' ? <Overview serverId={serverId} /> : cur.id === 'onboarding' ? <OnboardingSettings serverId={serverId} goRoles={() => setPage('roles')} /> : cur.id === 'roles' ? <Roles serverId={serverId} /> : cur.id === 'members' ? <Members serverId={serverId} /> : cur.id === 'emojis' ? <Emojis serverId={serverId} />
                    : cur.id === 'bans' ? <Bans serverId={serverId} /> : <Invites serverId={serverId} />}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
          <Confirm open={del} setOpen={setDel} title={`删除「${s.name}」？`} desc="所有频道和消息都会被删除，找不回来。" action="永久删除"
            onConfirm={async () => { await c.servers.get(serverId)!.delete(); setOpen(false) }} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

