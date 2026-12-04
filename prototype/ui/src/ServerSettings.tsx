import { useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { Popover } from '@base-ui/react/popover'
import {
  Award, Ban, Bell, Check, ChevronDown, Copy, FolderPlus, Gavel, Hash, Image, Link2, LogOut, MoreHorizontal, Plus, Search, Settings2, Shield, Smile, Trash2, UserMinus, UserPlus, Users, X,
} from 'lucide-react'
import { people, serverIcons } from './data'
import { Avatar, cx, nameInk, spring } from './ui'
import { Block, Dropdown, Row, Switch } from './Settings'
import { BadgesPage } from './Badges'

/*
  服务器管理：
  - 点频道栏顶部的服务器卡片弹出菜单（邀请、设置、建频道、通知、离开）
  - 服务器设置窗口：概览、角色与权限、邀请码、成员、封禁、自定义表情（占位）
*/

type Page = 'overview' | 'roles' | 'invites' | 'members' | 'bans' | 'badges' | 'emoji'

const nav: { id: Page; label: string; icon: typeof Hash }[] = [
  { id: 'overview', label: '概览', icon: Settings2 },
  { id: 'roles', label: '角色与权限', icon: Shield },
  { id: 'invites', label: '邀请码', icon: Link2 },
  { id: 'members', label: '成员', icon: Users },
  { id: 'bans', label: '封禁', icon: Gavel },
  { id: 'badges', label: '徽章', icon: Award },
  { id: 'emoji', label: '自定义表情', icon: Smile },
]

/* ---------- 顶部菜单 ---------- */

export function ServerMenu({ children, onOpen, onAction }: { children: ReactNode; onOpen: (p: Page) => void; onAction: (a: 'channel' | 'category' | 'notify' | 'leave') => void }) {
  const [hideMuted, setHideMuted] = useState(false)
  const item = 'flex h-9 w-full items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[13.5px] outline-none transition-colors'
  return (
    <Popover.Root>
      <Popover.Trigger className="raised relative h-[76px] w-full shrink-0 overflow-hidden rounded-[20px] px-4 text-left outline-none data-[popup-open]:[&_.chev]:rotate-180">
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={8}>
          <Popover.Popup className="raised w-[228px] origin-[var(--transform-origin)] rounded-[18px] p-1.5 outline-none transition-[scale,opacity] duration-200 ease-[cubic-bezier(.2,.9,.3,1.2)] data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
            <Popover.Close onClick={() => onOpen('invites')} className={cx(item, 'text-rose-deep hover:bg-rose-soft')}><UserPlus size={16} />邀请好友</Popover.Close>
            <Popover.Close onClick={() => onOpen('overview')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Settings2 size={16} className="text-faint" />服务器设置</Popover.Close>
            <Popover.Close onClick={() => onAction('channel')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Plus size={16} className="text-faint" />创建频道</Popover.Close>
            <Popover.Close onClick={() => onAction('category')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><FolderPlus size={16} className="text-faint" />创建分类</Popover.Close>
            <div className="my-1 h-px bg-[#ebe8e3]" />
            <Popover.Close onClick={() => onAction('notify')} className={cx(item, 'text-ink hover:bg-black/[0.04]')}><Bell size={16} className="text-faint" />通知设置</Popover.Close>
            <div className={cx(item, 'text-ink')}><span className="flex-1">隐藏静音的频道</span><span className="scale-[.8]"><Switch on={hideMuted} set={setHideMuted} /></span></div>
            <div className="my-1 h-px bg-[#ebe8e3]" />
            <Popover.Close onClick={() => onAction('leave')} className={cx(item, 'text-rose-deep hover:bg-rose-soft')}><LogOut size={16} />离开服务器</Popover.Close>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function ServerHeader({ name = '岛风的小窝' }: { name?: string }) {
  return (
    <>
      <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[60%] opacity-70" />
      <div className="relative flex h-full flex-col justify-center">
        <div className="flex items-center gap-1 text-[16px] font-bold">{name}<ChevronDown size={15} className="chev text-faint transition-transform duration-200" /></div>
        <div className="mt-1 font-mono text-[11px] text-faint">6 成员 · <span className="text-mint">4 在线</span></div>
      </div>
    </>
  )
}

/* ---------- 各页 ---------- */

function Overview() {
  const [name, setName] = useState('岛风的小窝')
  const [desc, setDesc] = useState('开黑、聊天、分享截图。新人先看 #公告。')
  const [sys, setSys] = useState('# 闲聊')
  return (
    <>
      <div className="mb-6 flex gap-5">
        <div className="group relative size-[104px] shrink-0 overflow-hidden rounded-[30px] ring-1 ring-black/5">
          <img src={serverIcons.nest} alt="" className="size-full object-cover" />
          <div className="absolute inset-0 grid place-items-center bg-black/35 text-[12px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100"><Image size={18} /></div>
        </div>
        <div className="flex-1 space-y-3">
          <label className="block"><span className="mb-1.5 block text-[13px] font-semibold text-sub">服务器名称</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="well h-10 w-full rounded-[12px] px-3 text-[14px] outline-none focus:shadow-[0_0_0_2px_#f0b7c6]" /></label>
          <label className="block"><span className="mb-1.5 block text-[13px] font-semibold text-sub">简介</span>
            <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} className="well w-full resize-none rounded-[12px] px-3 py-2 text-[13.5px] leading-relaxed outline-none focus:shadow-[0_0_0_2px_#f0b7c6]" /></label>
        </div>
      </div>
      <div className="raised relative mb-6 h-[120px] overflow-hidden rounded-[20px]">
        <div className="absolute inset-0 bg-gradient-to-r from-[#fbe4ea] to-[#f4b3c3]" />
        <div className="dots-rose fade-l absolute inset-0 opacity-60" />
        <div className="relative flex h-full items-end justify-between p-4">
          <span className="font-mono text-[11px] tracking-wider text-rose-deep">服务器横幅 · 960×240</span>
          <button className="rounded-[10px] bg-white/85 px-3 py-1.5 text-[12.5px] font-semibold text-sub">更换</button>
        </div>
      </div>
      <Block title="系统消息">
        <div className="py-3.5"><div className="mb-1.5 text-[13px] font-semibold text-sub">欢迎新成员、加速提示发到</div><div className="w-[260px]"><Dropdown value={sys} set={setSys} options={['# 闲聊', '# 公告', '不发送']} /></div></div>
      </Block>
    </>
  )
}

export const roleDefs = [
  { id: 'admin', name: '管理员', color: '#e0567a', count: 1 },
  { id: 'captain', name: '舰长', color: '#d99a2b', count: 2 },
  { id: 'streamer', name: '主播', color: '#8b6fd6', count: 1 },
  { id: 'dd', name: '驱逐舰', color: '#3aa57a', count: 4 },
  { id: 'everyone', name: '@所有人', color: '#8a847e', count: 6 },
]
const permGroups: { title: string; perms: { k: string; name: string; desc: string }[] }[] = [
  { title: '服务器', perms: [
    { k: 'manageServer', name: '管理服务器', desc: '改名字、图标、横幅，查看审计日志' },
    { k: 'manageChannels', name: '管理频道', desc: '创建、编辑、删除频道和分类' },
    { k: 'manageRoles', name: '管理角色', desc: '只能管理比自己低的角色' },
    { k: 'invite', name: '创建邀请', desc: '生成邀请码，邀请别人加入' },
  ] },
  { title: '成员', perms: [
    { k: 'kick', name: '踢出成员', desc: '' },
    { k: 'ban', name: '封禁成员', desc: '' },
    { k: 'nick', name: '修改别人的昵称', desc: '' },
  ] },
  { title: '文字', perms: [
    { k: 'send', name: '发送消息', desc: '' },
    { k: 'manageMsg', name: '管理消息', desc: '删除别人的消息、置顶' },
    { k: 'mentionAll', name: '@所有人', desc: '' },
    { k: 'upload', name: '上传文件', desc: '' },
  ] },
  { title: '语音', perms: [
    { k: 'connect', name: '连接', desc: '' },
    { k: 'speak', name: '说话', desc: '' },
    { k: 'video', name: '摄像头和屏幕共享', desc: '' },
    { k: 'muteOthers', name: '让别人静音', desc: '' },
    { k: 'move', name: '移动成员', desc: '把人拖到别的语音频道' },
  ] },
]
const defaultPerms: Record<string, string[]> = {
  admin: permGroups.flatMap((g) => g.perms.map((p) => p.k)),
  captain: ['manageChannels', 'invite', 'kick', 'send', 'manageMsg', 'mentionAll', 'upload', 'connect', 'speak', 'video', 'muteOthers', 'move'],
  streamer: ['invite', 'send', 'upload', 'connect', 'speak', 'video'],
  dd: ['invite', 'send', 'upload', 'connect', 'speak', 'video'],
  everyone: ['send', 'upload', 'connect', 'speak'],
}

function Roles() {
  const [sel, setSel] = useState('captain')
  const [perms, setPerms] = useState(defaultPerms)
  const [colors, setColors] = useState(Object.fromEntries(roleDefs.map((r) => [r.id, r.color])))
  const role = roleDefs.find((r) => r.id === sel)!
  const has = (k: string) => perms[sel].includes(k)
  const toggle = (k: string) => setPerms((p) => ({ ...p, [sel]: has(k) ? p[sel].filter((x) => x !== k) : [...p[sel], k] }))
  return (
    <div className="flex gap-5">
      <div className="w-[190px] shrink-0">
        <button className="mb-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-[11px] bg-rose text-[13px] font-semibold text-white"><Plus size={15} />新建角色</button>
        <LayoutGroup id="roles">
          {roleDefs.map((r) => (
            <button key={r.id} onClick={() => setSel(r.id)} className={cx('relative flex h-10 w-full items-center gap-2.5 rounded-[12px] px-3 text-[13.5px]', sel === r.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
              {sel === r.id && <motion.span layoutId="role-pill" transition={spring} className="raised absolute inset-0 rounded-[12px]" />}
              <span className="relative size-2.5 rounded-full" style={{ background: colors[r.id] }} />
              <span className="relative flex-1 text-left">{r.name}</span>
              <span className="relative font-mono text-[11px] text-faint">{r.count}</span>
            </button>
          ))}
        </LayoutGroup>
        <div className="mt-3 px-1 text-[11.5px] leading-relaxed text-faint">上面的角色优先级更高，拖动可以调整顺序。</div>
      </div>
      <div className="min-w-0 flex-1">
        <AnimatePresence mode="wait">
          <motion.div key={sel} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }}>
            <div className="mb-5 flex items-end gap-4">
              <label className="block flex-1"><span className="mb-1.5 block text-[13px] font-semibold text-sub">角色名称</span>
                <input defaultValue={role.name} disabled={sel === 'everyone'} className="well h-10 w-full rounded-[12px] px-3 text-[14px] font-semibold outline-none disabled:text-faint" style={{ color: colors[sel] }} /></label>
              <div>
                <span className="mb-1.5 block text-[13px] font-semibold text-sub">颜色</span>
                <div className="flex h-10 items-center gap-1.5">
                  {['#e0567a', '#d99a2b', '#3aa57a', '#4f8ac9', '#8b6fd6', '#8a847e'].map((c) => (
                    <button key={c} onClick={() => setColors((x) => ({ ...x, [sel]: c }))} className="grid size-7 place-items-center rounded-full" style={{ background: c }}>
                      {colors[sel] === c && <Check size={14} className="text-white" strokeWidth={3} />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {permGroups.map((g) => (
              <Block key={g.title} title={g.title + '权限'}>
                {g.perms.map((p) => <Row key={p.k} title={p.name} desc={p.desc || undefined}><Switch on={has(p.k)} set={() => toggle(p.k)} /></Row>)}
              </Block>
            ))}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  )
}

const code = () => Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('')

function Invites() {
  const [list, setList] = useState([
    { code: 'K7Q2WN8D', by: 'me', uses: '3 / ∞', expires: '永不过期' },
    { code: 'PX4M9TQA', by: 'yuki', uses: '1 / 5', expires: '6 天后' },
  ])
  const [copied, setCopied] = useState<string | null>(null)
  const copy = (c: string) => { navigator.clipboard?.writeText(`https://chat2.nyaasuki.com/invite/${c}`).catch(() => {}); setCopied(c); setTimeout(() => setCopied(null), 1400) }
  return (
    <>
      <div className="lcd mb-6 flex items-center gap-4 rounded-[20px] p-4">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[10.5px] tracking-wider text-faint">这个服务器只能凭邀请码加入</div>
          <div className="mt-1 text-[14px] font-semibold">新邀请码默认永不过期、不限次数</div>
        </div>
        <motion.button whileTap={{ scale: 0.96 }} onClick={() => setList((l) => [{ code: code(), by: 'me', uses: '0 / ∞', expires: '永不过期' }, ...l])}
          className="flex h-10 items-center gap-1.5 rounded-[12px] bg-rose px-4 text-[13px] font-semibold text-white"><Plus size={15} />创建邀请</motion.button>
      </div>
      <div className="grid grid-cols-[1fr_110px_80px_96px_80px] items-center gap-2 px-3 pb-2 font-mono text-[10.5px] tracking-wider text-faint">
        <span>邀请码</span><span>创建人</span><span>使用</span><span>有效期</span><span />
      </div>
      <AnimatePresence initial={false}>
        {list.map((i) => (
          <motion.div key={i.code} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -16 }} transition={spring}
            className="grid grid-cols-[1fr_110px_80px_96px_80px] items-center gap-2 rounded-[14px] px-3 py-2.5 hover:bg-white/70">
            <span className="font-mono text-[14px] font-bold tracking-[0.15em] text-rose-deep">{i.code}</span>
            <span className="flex items-center gap-2 text-[13px]"><Avatar p={people[i.by]} size={22} />{people[i.by].name}</span>
            <span className="font-mono text-[12px] text-sub">{i.uses}</span>
            <span className="text-[12.5px] text-sub">{i.expires}</span>
            <span className="flex justify-end gap-1">
              <button aria-label="复制链接" onClick={() => copy(i.code)} className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]">
                {copied === i.code ? <Check size={15} className="text-mint" /> : <Copy size={15} />}
              </button>
              <button aria-label="删除" onClick={() => setList((l) => l.filter((x) => x.code !== i.code))} className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-rose-soft hover:text-rose-deep"><Trash2 size={15} /></button>
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </>
  )
}

const memberRoles: Record<string, string[]> = { me: ['管理员', '舰长'], yuki: ['舰长', '主播'], shigure: ['驱逐舰'], yuudachi: ['驱逐舰'], hibiki: ['驱逐舰'], ikazuchi: ['驱逐舰'] }
const roleColor = Object.fromEntries(roleDefs.map((r) => [r.name, r.color]))

function Members() {
  const [open, setOpen] = useState<string | null>(null)
  const [gone, setGone] = useState<string[]>([])
  return (
    <>
      <div className="well mb-4 flex h-10 items-center gap-2 rounded-[12px] px-3 text-[13px] text-faint"><Search size={15} />搜索成员</div>
      <div className="grid grid-cols-[1fr_1fr_100px_40px] gap-2 px-3 pb-2 font-mono text-[10.5px] tracking-wider text-faint"><span>成员</span><span>角色</span><span>加入时间</span><span /></div>
      <AnimatePresence initial={false}>
        {Object.values(people).filter((p) => !gone.includes(p.id)).map((p) => (
          <motion.div key={p.id} layout exit={{ opacity: 0, x: -16 }} className="relative grid grid-cols-[1fr_1fr_100px_40px] items-center gap-2 rounded-[14px] px-3 py-2 hover:bg-white/70">
            <span className="flex items-center gap-2.5"><Avatar p={p} size={30} /><span className="text-[13.5px] font-semibold" style={{ color: nameInk[p.id] }}>{p.name}</span></span>
            <span className="flex flex-wrap gap-1">
              {memberRoles[p.id].map((r) => <span key={r} className="flex items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-[11.5px] font-semibold text-sub ring-1 ring-[#e6e3de]"><span className="size-1.5 rounded-full" style={{ background: roleColor[r] }} />{r}</span>)}
              <button className="grid size-[22px] place-items-center rounded-md text-faint ring-1 ring-[#e6e3de] hover:text-rose"><Plus size={12} /></button>
            </span>
            <span className="font-mono text-[11.5px] text-faint">2024-0{(p.id.length % 9) + 1}-1{p.id.length % 10}</span>
            {p.id !== 'me' ? (
              <button aria-label="更多" onClick={() => setOpen(open === p.id ? null : p.id)} className="grid size-8 place-items-center rounded-[10px] text-sub hover:bg-black/[0.05]"><MoreHorizontal size={16} /></button>
            ) : <span />}
            <AnimatePresence>
              {open === p.id && (
                <motion.div initial={{ opacity: 0, scale: 0.95, y: -4 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.14 }}
                  className="raised absolute top-11 right-3 z-10 w-[168px] rounded-[14px] p-1.5">
                  <button onClick={() => setOpen(null)} className="flex h-9 w-full items-center gap-2 rounded-[10px] px-2.5 text-[13px] hover:bg-black/[0.04]"><Shield size={15} className="text-faint" />编辑角色</button>
                  <button onClick={() => { setGone((g) => [...g, p.id]); setOpen(null) }} className="flex h-9 w-full items-center gap-2 rounded-[10px] px-2.5 text-[13px] text-rose-deep hover:bg-rose-soft"><UserMinus size={15} />踢出</button>
                  <button onClick={() => { setGone((g) => [...g, p.id]); setOpen(null) }} className="flex h-9 w-full items-center gap-2 rounded-[10px] px-2.5 text-[13px] text-rose-deep hover:bg-rose-soft"><Ban size={15} />封禁</button>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        ))}
      </AnimatePresence>
    </>
  )
}

function Bans() {
  const [list, setList] = useState([{ name: 'spam_bot_42', reason: '发广告', by: 'me', at: '2026-11-20' }])
  return list.length ? (
    <AnimatePresence initial={false}>
      {list.map((b) => (
        <motion.div key={b.name} layout exit={{ opacity: 0, x: -16 }} className="flex items-center gap-3 rounded-[16px] px-3 py-3 hover:bg-white/70">
          <span className="grid size-9 place-items-center rounded-full bg-[#e6e3de] text-faint"><Ban size={16} /></span>
          <div className="flex-1 leading-tight">
            <div className="font-mono text-[13.5px] font-semibold">{b.name}</div>
            <div className="mt-0.5 text-[12px] text-faint">原因：{b.reason} · {people[b.by].name} 于 {b.at}</div>
          </div>
          <button onClick={() => setList([])} className="h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-rose-deep ring-1 ring-[#f0b7c6] hover:bg-rose-soft">解除封禁</button>
        </motion.div>
      ))}
    </AnimatePresence>
  ) : <div className="lcd grid h-40 place-items-center rounded-[20px] font-mono text-[12px] text-faint">没有被封禁的人</div>
}

export function ServerSettings({ open, setOpen, page, setPage }: { open: boolean; setOpen: (v: boolean) => void; page: Page; setPage: (p: Page) => void }) {
  const title = nav.find((n) => n.id === page)!.label
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#d9d6d1]/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex h-[min(700px,90vh)] w-[min(1000px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">服务器设置</Dialog.Title>
          <nav className="flex w-[232px] shrink-0 flex-col gap-1 overflow-y-auto p-4">
            <div className="mb-3 flex items-center gap-2.5 px-2 pt-1">
              <img src={serverIcons.nest} alt="" className="size-9 rounded-[12px]" />
              <div className="leading-tight"><div className="text-[14px] font-bold">岛风的小窝</div><div className="font-mono text-[10.5px] text-faint">服务器设置</div></div>
            </div>
            <LayoutGroup id="srv-nav">
              {nav.map((it) => (
                <button key={it.id} onClick={() => setPage(it.id)}
                  className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors', page === it.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                  {page === it.id && <motion.span layoutId="srv-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                  <it.icon size={16} className={cx('relative', page === it.id ? 'text-rose' : 'text-faint')} />
                  <span className="relative">{it.label}</span>
                </button>
              ))}
            </LayoutGroup>
            <div className="flex-1" />
            <button className="flex h-9 items-center gap-2.5 rounded-xl px-3 text-[13.5px] font-semibold text-rose-deep hover:bg-rose-soft"><Trash2 size={16} />删除服务器</button>
          </nav>
          <div className="raised m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center px-7">
              <AnimatePresence mode="wait">
                <motion.h2 key={page} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }} className="text-[18px] font-bold">{title}</motion.h2>
              </AnimatePresence>
              <div className="flex-1" />
              <Dialog.Close className="flex items-center gap-2 rounded-[11px] px-2.5 py-1.5 text-sub hover:bg-black/[0.05] hover:text-ink">
                <span className="font-mono text-[11px] text-faint">ESC</span><X size={17} />
              </Dialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7">
              <AnimatePresence mode="wait">
                <motion.div key={page} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18 }}>
                  {page === 'overview' ? <Overview /> : page === 'roles' ? <Roles /> : page === 'invites' ? <Invites /> : page === 'members' ? <Members /> : page === 'bans' ? <Bans /> : page === 'badges' ? <BadgesPage />
                    : <div className="lcd grid h-[220px] place-items-center rounded-[20px] font-mono text-[12.5px] text-faint">原型里先略过这一页</div>}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export type { Page as ServerPage }
