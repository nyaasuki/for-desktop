import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Eraser, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { Block, Seg, btn, field } from '../components/form'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { apiUrl } from '../lib/session'
import { PixelBadge, artOf, badgeApi, builtin, encodePixel, reloadBadges, useBadgeDefs, type Badge, type Fx, type ServerBadge, type Shown } from '../lib/badges'
import { Confirm } from './server/dialogs'
import { Avatar, Tip, cx } from '../ui'

/*
  设置 → 徽章。徽章是整个实例共用的（nyaasuki/stoatchat 的 custom_badges），不属于某个服务器。
  - 所有人：看自己有哪些徽章
  - 实例管理员（privileged 账号）：画新徽章、改名字和图案、删掉、发给别人、收回
  像素图存在 icon_url 里（见 lib/badges.tsx 的 encodePixel）；内置的六个 ID 用内置图案，可以一键加到服务器上。
  服务器不提供「谁有这个徽章」的列表，只能列出本机见过的人里戴着的。
*/

const palette = ['#e0567a', '#ff3b5c', '#f2902f', '#ffcf3f', '#3aa57a', '#7cc6e8', '#3b6bb0', '#b79cf0', '#4a4240', '#ffffff']
const keys = 'abcdefghij'
const PAL = Object.fromEntries(palette.map((c, i) => [keys[i], c]))
const fxLabel: Record<Fx, string> = { shine: '闪光', twinkle: '星星', blink: '闪烁', bob: '跳动', none: '无' }
const blank = () => Array.from({ length: 12 }, () => '.'.repeat(12))
const heart = ['............', '............', '..aa...aa...', '.aaaa.aaaa..', '.aajaaaaaa..', '.aaaaaaaaa..', '..aaaaaaa...', '...aaaaa....', '....aaa.....', '.....a......', '............', '............']

type Holder = { id: string; name: string; avatar?: string; badges: string[] }

export function BadgeSettings() {
  const { client, instance } = useClient()
  const c = client!
  const defs = useBadgeDefs()
  const me = useSnapshot(() => ({ id: c.user?.id ?? '', badges: c.user?.customBadges ?? [], admin: !!c.user?.privileged }))
  const mine = (defs ?? []).filter((b) => me.badges.includes(b._id)).map(artOf)
  const [sel, setSel] = useState<string | null>(null)
  const selected = sel && sel !== 'new' ? defs?.find((b) => b._id === sel) : undefined
  useEffect(() => { if (sel && sel !== 'new' && defs && !selected) setSel(null) }, [sel, defs, selected])

  return (
    <>
      <Block title="我的徽章">
        {mine.length ? (
          <div className="grid grid-cols-2 gap-2 py-3">
            {mine.map((b) => <BadgeTile key={b.id} b={b} />)}
          </div>
        ) : <div className="py-3.5 text-[13px] text-faint">{defs === null ? '正在读取…' : '还没有徽章。'}</div>}
      </Block>
      {me.admin ? (
        <Admin defs={defs ?? []} sel={sel} setSel={setSel} selected={selected} base={`${apiUrl(instance).replace(/^http:/, 'https:')}/custom/badges`} />
      ) : (
        <div className="mt-2 text-[12.5px] leading-relaxed text-faint">徽章是全站共用的（不属于某个服务器）。画新徽章、发给别人要全站管理员账号。</div>
      )}
    </>
  )
}

function BadgeTile({ b, onClick, active, holders }: { b: Shown; onClick?: () => void; active?: boolean; holders?: Holder[] }) {
  const art = b.pixel ? <PixelBadge b={b.pixel} size={34} /> : <img src={b.img} alt="" className="size-[34px] object-contain [image-rendering:pixelated]" />
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag onClick={onClick} className={cx('raised flex min-w-0 items-center gap-3 rounded-[16px] p-2.5 text-left', onClick && 'transition-shadow hover:shadow-[0_0_0_2px_var(--color-rose-line)]', active && 'shadow-[0_0_0_2px_var(--color-rose)]')}>
      <span className="lcd grid size-12 shrink-0 place-items-center rounded-[12px]">{art}</span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[13.5px] font-bold">{b.name}</span>
        <span className="mt-0.5 line-clamp-2 block text-[11.5px] text-faint">{b.desc || b.id}</span>
        {holders && holders.length > 0 && (
          <span className="mt-1 flex">{holders.slice(0, 6).map((h, i) => <span key={h.id} className={cx('rounded-full ring-2 ring-surface', i > 0 && '-ml-1.5')}><Avatar id={h.id} name={h.name} src={h.avatar} size={18} /></span>)}</span>
        )}
      </span>
    </Tag>
  )
}

/* ---------- 管理员 ---------- */

function Admin({ defs, sel, setSel, selected, base }: { defs: ServerBadge[]; sel: string | null; setSel: (v: string | null) => void; selected?: ServerBadge; base: string }) {
  const { client } = useClient()
  const c = client!
  // 本机见过的人：用来列出谁戴着、选人发徽章
  const people = useSnapshot(() => c.users.toList().filter((u) => !u.bot).map((u): Holder => ({ id: u.id, name: u.displayName, avatar: u.avatar ? u.avatarURL : undefined, badges: u.customBadges })))
  const missing = builtin.filter((b) => !defs.some((d) => d._id === b.id))
  const [err, setErr] = useState('')
  const enable = async (list: Badge[]) => {
    setErr('')
    try {
      // 按内置的顺序排在现有徽章后面
      let order = nextOrder(defs)
      for (const b of list) await badgeApi(c, 'PUT', `/custom/badges/${b.id}`, { name: b.name, description: b.desc, order: order++ })
      await reloadBadges()
      if (list.length === 1) setSel(list[0].id)
    } catch (e) { setErr(errorText(e)); void reloadBadges() }
  }
  return (
    <>
      <Block title="全站徽章（管理员）">
        <div className="grid grid-cols-2 gap-2 py-3">
          {defs.map((b) => <BadgeTile key={b._id} b={artOf(b)} active={sel === b._id} onClick={() => setSel(sel === b._id ? null : b._id)} holders={people.filter((p) => p.badges.includes(b._id))} />)}
          <button onClick={() => setSel(sel === 'new' ? null : 'new')}
            className={cx('flex min-h-[70px] items-center justify-center gap-2 rounded-[16px] border-2 border-dashed text-[13px] font-semibold transition-colors', sel === 'new' ? 'border-rose text-rose-deep' : 'border-line text-faint hover:border-rose-line hover:text-sub')}>
            <Plus size={16} />画一个新徽章
          </button>
        </div>
        {missing.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line py-3">
            <span className="text-[12px] text-faint">内置图案，还没加到全站：</span>
            {missing.length > 1 && <button onClick={() => enable(missing)} className="h-8 rounded-[10px] bg-rose px-3 text-[12.5px] font-bold text-white hover:brightness-105">全部加上</button>}
            {missing.map((b) => (
              <Tip key={b.id} label={`把「${b.name}」加到服务器`}>
                <button onClick={() => enable([b])} className="well flex h-8 items-center gap-1.5 rounded-[10px] px-2 text-[12.5px] font-semibold text-sub hover:text-ink">
                  <PixelBadge b={b} size={18} />{b.name}
                </button>
              </Tip>
            ))}
          </div>
        )}
        {err && <div className="pb-3 text-[12.5px] font-semibold text-rose-deep">{err}</div>}
      </Block>
      <AnimatePresence mode="wait">
        {sel && (
          <motion.div key={sel} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
            <Editor badge={selected} defs={defs} base={base} people={people} done={(id) => setSel(id)} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

const nextOrder = (defs: ServerBadge[]) => defs.reduce((m, b) => Math.max(m, (b.order ?? 0) + 1), 0)

/** 新建（badge 为空）或者改一个已有的徽章，下面是发给谁 */
function Editor({ badge, defs, base, people, done }: { badge?: ServerBadge; defs: ServerBadge[]; base: string; people: Holder[]; done: (id: string | null) => void }) {
  const { client } = useClient()
  const c = client!
  const art = badge ? artOf(badge) : undefined
  const isBuiltin = !!badge && builtin.some((b) => b.id === badge._id)
  // 能画：新的，或者原来就是画的；内置图案和图片地址的不改图
  const drawable = !badge || (!isBuiltin && !!art?.pixel && !!badge.icon_url)
  const start = drawable && art?.pixel ? art.pixel : undefined
  const [rows, setRows] = useState<string[]>(() => start?.rows ?? heart)
  const [pal] = useState<Record<string, string>>(() => ({ ...PAL, ...(start?.pal ?? {}) }))
  const [fx, setFx] = useState<Fx>(start?.fx ?? 'shine')
  const [name, setName] = useState(badge?.name ?? '小心心')
  const [desc, setDesc] = useState(badge?.description ?? '')
  const [color, setColor] = useState('a')
  const [erase, setErase] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [del, setDel] = useState(false)
  const down = useRef(false)
  const id = useMemo(() => badge?._id ?? 'b' + Date.now().toString(36), [badge])

  // 画布上的颜色：调色板 + 原图里有、调色板没有的颜色
  const colours = Object.entries(pal)
  const paint = (x: number, y: number) => setRows((rs) => rs.map((r, j) => (j !== y ? r : r.slice(0, x) + (erase ? '.' : color) + r.slice(x + 1))))
  const preview: Badge = drawable ? { id: 'draft', name, desc, rows, pal, fx, blink: 'b' } : { ...(art?.pixel ?? builtin[0]), name }
  const empty = drawable && rows.every((r) => /^\.+$/.test(r))

  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null)
    try { await f(); setMsg({ ok: true, text: ok }) } catch (e) { setMsg({ ok: false, text: errorText(e) }) } finally { setBusy(false) }
  }
  const save = () => run(async () => {
    const body: Record<string, unknown> = { name: name.trim(), order: badge?.order ?? nextOrder(defs) }
    if (desc.trim()) body.description = desc.trim()
    if (drawable) body.icon_url = encodePixel(`${base}/${id}`, { rows, pal, fx, blink: fx === 'blink' ? 'b' : undefined })
    else if (badge?.icon_url) body.icon_url = badge.icon_url
    await badgeApi(c, 'PUT', `/custom/badges/${id}`, body)
    await reloadBadges()
    if (!badge) done(id)
  }, badge ? '已保存' : '已创建，可以在下面发给别人了')

  return (
    <Block title={badge ? `编辑「${badge.name}」` : '画一个新徽章'}>
      <div className="flex gap-6 py-4">
        {drawable ? (
          <div className="shrink-0">
            <div className="lcd grid w-fit grid-cols-12 gap-px rounded-[16px] p-3 select-none" onMouseLeave={() => (down.current = false)} onMouseUp={() => (down.current = false)}>
              {rows.flatMap((r, y) => [...r].map((ch, x) => (
                <span key={x + '-' + y} onMouseDown={() => { down.current = true; paint(x, y) }} onMouseEnter={() => down.current && paint(x, y)}
                  className="block size-[20px] cursor-crosshair rounded-[3px] transition-colors hover:ring-2 hover:ring-rose/40"
                  style={{ background: pal[ch] ?? 'rgb(60 50 40 / .06)' }} />
              )))}
            </div>
            <div className="mt-3 flex max-w-[268px] flex-wrap items-center gap-1.5">
              {colours.map(([k, cl]) => (
                <button key={k} aria-label={`颜色 ${cl}`} onClick={() => { setColor(k); setErase(false) }}
                  className={cx('size-[22px] rounded-[6px] ring-1 ring-black/10', !erase && color === k && 'ring-2 ring-ink ring-offset-2 ring-offset-surface')} style={{ background: cl }} />
              ))}
              <span className="mx-0.5 h-5 w-px bg-line" />
              <Tip label="橡皮擦"><button aria-label="橡皮擦" onClick={() => setErase(!erase)} className={cx('grid size-7 place-items-center rounded-[8px]', erase ? 'bg-rose-soft text-rose-deep' : 'text-sub hover:bg-black/[0.05]')}><Eraser size={15} /></button></Tip>
              <Tip label="清空"><button aria-label="清空" onClick={() => setRows(blank())} className="grid size-7 place-items-center rounded-[8px] text-sub hover:bg-black/[0.05]"><RotateCcw size={16} /></button></Tip>
            </div>
            <div className="mt-2 text-[11.5px] text-faint">12×12 像素，按住拖动可以连续涂</div>
          </div>
        ) : (
          <div className="lcd grid size-[150px] shrink-0 place-items-center rounded-[16px]">
            {art?.pixel ? <PixelBadge b={preview} size={72} /> : <img src={art?.img} alt="" className="size-[72px] object-contain [image-rendering:pixelated]" />}
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-3.5">
          {(drawable || art?.pixel) && (
            <div className="raised flex items-center gap-5 rounded-[18px] p-3.5">
              <PixelBadge b={preview} size={44} />
              <PixelBadge b={preview} size={22} />
              <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-bold"><span className="truncate">{c.user?.displayName}</span><PixelBadge b={preview} size={16} /></span>
            </div>
          )}
          <label className="block"><span className="mb-1.5 block text-[12.5px] font-semibold text-sub">名字</span>
            <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} className={field} /></label>
          <label className="block"><span className="mb-1.5 block text-[12.5px] font-semibold text-sub">说明（悬停时显示，可以不填）</span>
            <input value={desc} maxLength={128} onChange={(e) => setDesc(e.target.value)} placeholder="比如：早期测试者" className={field} /></label>
          {drawable ? (
            <div><span className="mb-1.5 block text-[12.5px] font-semibold text-sub">特效</span>
              <Seg<Fx> id="badge-fx" value={fx} set={setFx} options={(Object.keys(fxLabel) as Fx[]).map((k) => ({ v: k, label: fxLabel[k] }))} />
              {fx === 'blink' && <div className="mt-1.5 text-[11.5px] text-faint">「闪烁」让第二个颜色（红色）的像素一闪一闪。</div>}
            </div>
          ) : (
            <div className="text-[12px] text-faint">{isBuiltin ? '这是内置图案，只能改名字和说明。' : '这个徽章用的是图片地址，只能改名字和说明。'}</div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={busy || !name.trim() || empty} onClick={save} className="flex h-9 items-center gap-1.5 rounded-[11px] bg-rose px-4 text-[13px] font-bold text-white hover:brightness-105 disabled:opacity-50">
              {badge ? '保存' : <><Plus size={15} />创建徽章</>}
            </button>
            {badge && <button disabled={busy} onClick={() => setDel(true)} className={cx(btn, 'flex items-center gap-1.5 hover:text-rose-deep')}><Trash2 size={14} />删除</button>}
            {msg && <span className={cx('text-[12.5px] font-semibold', msg.ok ? 'text-mint' : 'text-rose-deep')}>{msg.text}</span>}
          </div>
        </div>
      </div>
      {badge && <Grant badgeId={badge._id} badgeName={badge.name} people={people} />}
      {badge && (
        <Confirm open={del} setOpen={setDel} title={`删除「${badge.name}」？`} action="删除"
          desc="会从所有人身上收回这个徽章，删了不能恢复。"
          onConfirm={async () => { await badgeApi(c, 'DELETE', `/custom/badges/${badge._id}`); await reloadBadges(); done(null) }} />
      )}
    </Block>
  )
}

/** 谁戴着（本机见过的人里）、发给某人、收回 */
function Grant({ badgeId, badgeName, people }: { badgeId: string; badgeName: string; people: Holder[] }) {
  const { client } = useClient()
  const c = client!
  const holders = people.filter((p) => p.badges.includes(badgeId))
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const found = useSnapshot(() => {
    const t = q.trim().toLowerCase().replace(/^@/, '')
    if (!t) return []
    return c.users.toList()
      .filter((u) => !u.bot && !u.customBadges.includes(badgeId))
      .filter((u) => u.id.toLowerCase() === t || u.displayName.toLowerCase().includes(t) || `${u.username}#${u.discriminator}`.toLowerCase().includes(t))
      .slice(0, 6).map((u) => ({ id: u.id, name: u.displayName, tag: `${u.username}#${u.discriminator}`, avatar: u.avatar ? u.avatarURL : undefined }))
  }, [q, badgeId])
  const act = async (uid: string, name: string, give: boolean) => {
    setBusy(uid); setMsg(null)
    try {
      await badgeApi(c, give ? 'PUT' : 'DELETE', `/users/${uid}/custom_badges/${badgeId}`)
      setMsg({ ok: true, text: give ? `已发给 ${name}` : `已从 ${name} 身上收回` })
      if (give) setQ('')
    } catch (e) { setMsg({ ok: false, text: errorText(e) }) } finally { setBusy(null) }
  }
  return (
    <div className="border-t border-line py-4">
      <div className="mb-2 text-[12.5px] font-semibold text-sub">谁有「{badgeName}」</div>
      {holders.length ? (
        <div className="flex flex-wrap gap-1.5">
          {holders.map((h) => (
            <span key={h.id} className="well flex h-8 items-center gap-1.5 rounded-full pr-1 pl-1">
              <Avatar id={h.id} name={h.name} src={h.avatar} size={22} />
              <span className="text-[12.5px] font-semibold">{h.name}</span>
              <Tip label="收回"><button aria-label={`从 ${h.name} 身上收回`} disabled={busy === h.id} onClick={() => act(h.id, h.name, false)} className="grid size-6 place-items-center rounded-full text-faint hover:bg-rose-soft hover:text-rose-deep"><X size={14} /></button></Tip>
            </span>
          ))}
        </div>
      ) : <div className="text-[12.5px] text-faint">你见过的人里还没有人戴着。</div>}
      <div className="relative mt-3 max-w-[360px]">
        <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="发给谁？输入名字、用户名或 ID" className={cx(field, 'pl-9')} />
        {found.length > 0 && (
          <div className="raised absolute inset-x-0 top-full z-10 mt-1.5 rounded-[14px] p-1">
            {found.map((u) => (
              <button key={u.id} disabled={busy === u.id} onClick={() => act(u.id, u.name, true)} className="flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left hover:bg-black/[0.05]">
                <Avatar id={u.id} name={u.name} src={u.avatar} size={26} />
                <span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-[13px] font-semibold">{u.name}</span><span className="block font-mono text-[11px] text-faint">{u.tag}</span></span>
                <span className="text-[12px] font-semibold text-rose-deep">发给 TA</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="mt-2 text-[11.5px] text-faint">只能搜到你见过的人（好友、私信、同一个服务器里加载过的成员）。</div>
      {msg && <div className={cx('mt-2 text-[12.5px] font-semibold', msg.ok ? 'text-mint' : 'text-rose-deep')}>{msg.text}</div>}
    </div>
  )
}
