import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { AtSign, Bell, BellOff, Bookmark, BookmarkX, CornerDownRight, Folder, Hash, Lock, LogOut, Volume2, X } from 'lucide-react'
import { categories, people, type Msg } from './data'
import { Avatar, cx, nameInk, soft, spring } from './ui'
import { Dropdown, Switch } from './Settings'
import { UserBadges } from './Badges'
import { RolePicker } from './Perms'

/*
  补齐的几块：
  - 已保存的消息：右键或悬停工具条「保存」，主页「已保存的消息」里集中看，可以跳回原频道、取消保存
  - 创建频道 / 创建分类
  - 服务器通知设置（也给单个频道用）
  - 离开服务器确认
*/

/* ---------- 已保存的消息：简单的全局状态 ---------- */

export type Saved = { msg: Msg; where: string; channel: string; at: number }
let saved: Saved[] = []
const subs = new Set<() => void>()
export function useSaved() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => saved)
}
export function toggleSaved(msg: Msg, where: string, channel: string) {
  saved = saved.some((s) => s.msg.id === msg.id) ? saved.filter((s) => s.msg.id !== msg.id) : [{ msg, where, channel, at: Date.now() }, ...saved]
  subs.forEach((f) => f())
}

export function SavedPage({ go }: { go: (channel: string) => void }) {
  const list = useSaved()
  return (
    <main className="flex min-w-0 flex-1 flex-col py-2">
      <div className="raised flex min-h-0 flex-1 flex-col rounded-[26px]">
        <header className="flex h-16 shrink-0 items-center gap-3 px-6">
          <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose"><Bookmark size={18} /></div>
          <div className="leading-tight">
            <div className="text-[16px] font-bold">已保存的消息</div>
            <div className="text-[12px] text-faint">只有你自己看得到，换设备也在</div>
          </div>
          <div className="flex-1" />
          <span className="font-mono text-[12px] text-faint">{String(list.length).padStart(2, '0')} 条</span>
        </header>
        <div className="flex-1 overflow-y-auto px-6 pb-6">
          {list.length === 0 ? (
            <div className="lcd relative mt-2 grid h-[260px] place-items-center overflow-hidden rounded-[22px]">
              <div className="dots-rose absolute inset-0 opacity-20" />
              <div className="relative text-center">
                <div className="mx-auto grid size-14 place-items-center rounded-[18px] bg-white text-rose shadow-sm"><Bookmark size={24} /></div>
                <div className="mt-3 text-[15px] font-bold">还没有保存的消息</div>
                <div className="mt-1 text-[12.5px] text-sub">在频道里右键消息，或者悬停点 <Bookmark size={12} className="inline -translate-y-px" />，就会出现在这里。</div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <AnimatePresence initial={false}>
                {list.map((s) => {
                  const p = people[s.msg.author]
                  return (
                    <motion.div key={s.msg.id} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20, transition: { duration: 0.18 } }} transition={soft}
                      className="group rounded-[20px] bg-white/60 p-4 ring-1 ring-black/[0.05]">
                      <div className="mb-2 flex items-center gap-2 font-mono text-[11px] text-faint">
                        <Hash size={12} />{s.where}<span>·</span>{s.msg.time}
                        <div className="flex-1" />
                        <button onClick={() => go(s.channel)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-sub opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/[0.05]"><CornerDownRight size={12} />跳到消息</button>
                        <button onClick={() => toggleSaved(s.msg, s.where, s.channel)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-rose-deep opacity-0 transition-opacity group-hover:opacity-100 hover:bg-rose-soft"><BookmarkX size={12} />取消保存</button>
                      </div>
                      <div className="flex gap-3">
                        <Avatar p={p} size={34} />
                        <div className="min-w-0 flex-1">
                          <div className="flex h-5 items-center gap-2">
                            <span className="text-[13.5px] leading-5 font-bold" style={{ color: nameInk[p.id] }}>{p.name}</span>
                            <UserBadges id={p.id} size={14} />
                          </div>
                          {s.msg.text && <div className="mt-0.5 text-[14px] leading-relaxed text-[#3a3633]">{s.msg.text}</div>}
                          {s.msg.code && <pre className="lcd mt-2 rounded-xl px-3 py-2 font-mono text-[12px] text-rose-deep">{s.msg.code}</pre>}
                          {s.msg.image && <div className="lcd mt-2 inline-block rounded-lg px-2 py-1 font-mono text-[11px] text-sub">IMG · {s.msg.image}</div>}
                        </div>
                      </div>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>
    </main>
  )
}

/* ---------- 弹窗外壳 ---------- */

function Modal({ open, setOpen, title, sub, width = 460, children }: { open: boolean; setOpen: (v: boolean) => void; title: string; sub?: string; width?: number; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#d9d6d1]/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup style={{ width }} className="fixed top-1/2 left-1/2 max-w-[94vw] -translate-x-1/2 -translate-y-1/2 rounded-[28px] bg-shell p-6 shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <div className="mb-5 flex items-start gap-3">
            <div className="flex-1">
              <Dialog.Title className="text-[18px] font-bold">{title}</Dialog.Title>
              {sub && <div className="mt-0.5 text-[12.5px] text-faint">{sub}</div>}
            </div>
            <Dialog.Close aria-label="关闭" className="grid size-8 place-items-center rounded-[10px] text-faint hover:bg-black/[0.05] hover:text-ink"><X size={17} /></Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const btn = 'flex h-10 items-center justify-center gap-1.5 rounded-[12px] px-4 text-[13.5px] font-semibold transition-colors'

/* ---------- 创建频道 / 分类 ---------- */

export function CreateDialog({ open, setOpen, mode, onCreate }: {
  open: boolean; setOpen: (v: boolean) => void; mode: 'channel' | 'category'
  onCreate: (r: { kind: 'text' | 'voice' | 'category'; name: string; cat: string; priv: boolean; roles: string[] }) => void
}) {
  const [kind, setKind] = useState<'text' | 'voice'>('text')
  const [name, setName] = useState('')
  const [cat, setCat] = useState(categories[1].name)
  const [priv, setPriv] = useState(false)
  const [roles, setRoles] = useState<string[]>(['admin'])
  const isCat = mode === 'category'
  const clean = isCat ? name.trim() : name.trim().replace(/\s+/g, '-')
  const submit = () => {
    if (!clean) return
    onCreate({ kind: isCat ? 'category' : kind, name: clean, cat, priv, roles })
    setOpen(false); setName(''); setPriv(false); setRoles(['admin']); setKind('text'); setCat('聊天')
  }
  const types = [
    { v: 'text' as const, icon: Hash, label: '文字频道', desc: '发消息、图片、表情和链接' },
    { v: 'voice' as const, icon: Volume2, label: '语音频道', desc: '语音、视频和屏幕共享' },
  ]
  return (
    <Modal open={open} setOpen={setOpen} title={isCat ? '创建分类' : '创建频道'} sub={isCat ? '把频道归到一组，可以一起折叠' : '建在「岛风的小窝」'}>
      {!isCat && (
        <div className="mb-5 space-y-2">
          {types.map((t) => (
            <button key={t.v} onClick={() => { setKind(t.v); setCat(t.v === 'voice' ? '语音' : '聊天') }}
              className={cx('relative flex w-full items-center gap-3 rounded-[16px] p-3 text-left transition-colors', kind === t.v ? 'text-ink' : 'text-sub hover:bg-black/[0.03]')}>
              {kind === t.v && <motion.span layoutId="create-kind" transition={spring} className="raised absolute inset-0 rounded-[16px] ring-1 ring-rose/30" />}
              <span className={cx('relative grid size-10 place-items-center rounded-[12px]', kind === t.v ? 'bg-rose-soft text-rose' : 'bg-black/[0.04] text-faint')}><t.icon size={19} /></span>
              <span className="relative flex-1 leading-tight"><span className="block text-[14px] font-semibold">{t.label}</span><span className="mt-0.5 block text-[12px] text-faint">{t.desc}</span></span>
              <span className={cx('relative grid size-5 place-items-center rounded-full ring-2', kind === t.v ? 'ring-rose' : 'ring-[#d5d1cb]')}>{kind === t.v && <motion.span layoutId="create-dot" className="size-2.5 rounded-full bg-rose" />}</span>
            </button>
          ))}
        </div>
      )}
      <label className="mb-4 block">
        <span className="mb-1.5 block text-[13px] font-semibold text-sub">{isCat ? '分类名称' : '频道名称'}</span>
        <span className="well flex h-11 items-center gap-2 rounded-[13px] px-3 focus-within:shadow-[0_0_0_2px_#f0b7c6]">
          {isCat ? <Folder size={16} className="text-faint" /> : kind === 'text' ? <Hash size={16} className="text-faint" /> : <Volume2 size={16} className="text-faint" />}
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder={isCat ? '比如：活动' : kind === 'text' ? '新频道' : '新语音'} className="h-full flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint" />
        </span>
      </label>
      {!isCat && (
        <div className="mb-4"><span className="mb-1.5 block text-[13px] font-semibold text-sub">放在分类</span>
          <Dropdown value={cat} set={setCat} options={categories.map((c) => c.name)} /></div>
      )}
      <div className="mb-6 rounded-[16px] bg-white/55 p-3 ring-1 ring-black/[0.04]">
        <div className="flex items-center gap-3">
          <span className={cx('grid size-9 place-items-center rounded-[11px]', priv ? 'bg-rose-soft text-rose' : 'bg-black/[0.04] text-faint')}><Lock size={16} /></span>
          <span className="flex-1 leading-tight"><span className="block text-[13.5px] font-semibold">{isCat ? '私密分类' : '私密频道'}</span><span className="mt-0.5 block text-[12px] text-faint">{priv ? '选哪些角色能看到，服主始终可见' : isCat ? '里面的频道默认跟着分类的权限走' : '只有选中的角色能看到'}</span></span>
          <Switch on={priv} set={setPriv} />
        </div>
        <AnimatePresence initial={false}>
          {priv && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
              <div className="pt-3 pl-12"><RolePicker value={roles} set={setRoles} /></div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="flex justify-end gap-2">
        <Dialog.Close className={cx(btn, 'text-sub hover:bg-black/[0.05]')}>取消</Dialog.Close>
        <motion.button whileTap={{ scale: 0.96 }} onClick={submit} disabled={!clean} className={cx(btn, 'bg-rose text-white disabled:opacity-40')}>创建</motion.button>
      </div>
    </Modal>
  )
}

/* ---------- 通知设置 ---------- */

export function NotifyDialog({ open, setOpen, target }: { open: boolean; setOpen: (v: boolean) => void; target: string }) {
  const [level, setLevel] = useState('mention')
  const [mute, setMute] = useState('不静音')
  const [everyone, setEveryone] = useState(true)
  const [roles, setRoles] = useState(false)
  const [mobile, setMobile] = useState(true)
  const isServer = !/^[#@]/.test(target)
  const levels = [
    { v: 'all', icon: Bell, label: '所有消息', desc: '每条新消息都提醒' },
    { v: 'mention', icon: AtSign, label: '只有 @我', desc: '有人提到你或回复你时提醒' },
    { v: 'none', icon: BellOff, label: '不提醒', desc: '只显示未读，不弹通知' },
  ]
  return (
    <Modal open={open} setOpen={setOpen} title="通知设置" sub={isServer ? `${target} · 整个服务器` : `${target} · ${target.startsWith('@') ? '只改这个私信' : '只改这个频道'}`} width={480}>
      <div className="mb-5 grid grid-cols-3 gap-2">
        {levels.map((l) => (
          <button key={l.v} onClick={() => setLevel(l.v)} className={cx('relative rounded-[16px] p-3 text-left transition-colors', level === l.v ? 'text-ink' : 'text-sub hover:bg-black/[0.03]')}>
            {level === l.v && <motion.span layoutId="notify-pill" transition={spring} className="raised absolute inset-0 rounded-[16px] ring-1 ring-rose/30" />}
            <span className={cx('relative mb-2 grid size-9 place-items-center rounded-[11px]', level === l.v ? 'bg-rose-soft text-rose' : 'bg-black/[0.04] text-faint')}><l.icon size={17} /></span>
            <span className="relative block text-[13.5px] font-semibold">{l.label}</span>
            <span className="relative mt-0.5 block text-[11.5px] leading-snug text-faint">{l.desc}</span>
          </button>
        ))}
      </div>
      <div className="mb-2 flex items-center gap-3 py-2">
        <span className="flex-1 leading-tight"><span className="block text-[13.5px] font-semibold">静音</span><span className="mt-0.5 block text-[12px] text-faint">静音期间连未读红点都不显示</span></span>
        <div className="w-[150px]"><Dropdown value={mute} set={setMute} options={['不静音', '15 分钟', '1 小时', '8 小时', '24 小时', '直到我打开']} /></div>
      </div>
      <div className="h-px bg-[#e6e3de]" />
      {isServer && <Line title="屏蔽 @所有人 和 @在线" desc="开着就不会被群发提醒打扰" on={everyone} set={setEveryone} />}
      {isServer && <Line title="屏蔽角色提及" desc="比如 @驱逐舰" on={roles} set={setRoles} />}
      <Line title="手机也推送" desc="桌面端在线时手机不重复提醒" on={mobile} set={setMobile} />
      <div className="mt-5 flex justify-end">
        <Dialog.Close className={cx(btn, 'bg-rose text-white')}>完成</Dialog.Close>
      </div>
    </Modal>
  )
}

function Line({ title, desc, on, set }: { title: string; desc: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 border-b border-[#e6e3de] py-3 last:border-0">
      <span className="flex-1 leading-tight"><span className="block text-[13.5px] font-semibold">{title}</span><span className="mt-0.5 block text-[12px] text-faint">{desc}</span></span>
      <Switch on={on} set={set} />
    </div>
  )
}

/* ---------- 离开服务器 ---------- */

export function LeaveDialog({ open, setOpen, name, owner, onLeave }: { open: boolean; setOpen: (v: boolean) => void; name: string; owner: boolean; onLeave: () => void }) {
  return (
    <Modal open={open} setOpen={setOpen} title={`离开「${name}」？`} width={420}>
      {owner ? (
        <div className="mb-6 rounded-[16px] bg-rose-soft/70 p-3.5 text-[13px] leading-relaxed text-rose-deep">
          你是这个服务器的服主，不能直接离开。先在「服务器设置 → 成员」里把服主转给别人，或者删除服务器。
        </div>
      ) : (
        <div className="mb-6 text-[13.5px] leading-relaxed text-sub">离开后频道和消息都看不到了，想回来需要新的邀请码。你发过的消息不会被删除。</div>
      )}
      <div className="flex justify-end gap-2">
        <Dialog.Close className={cx(btn, 'text-sub hover:bg-black/[0.05]')}>{owner ? '知道了' : '取消'}</Dialog.Close>
        {!owner && <motion.button whileTap={{ scale: 0.96 }} onClick={() => { setOpen(false); onLeave() }} className={cx(btn, 'bg-rose text-white')}><LogOut size={15} />离开</motion.button>}
      </div>
    </Modal>
  )
}
