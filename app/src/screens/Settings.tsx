import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { AppWindow, Bell, Camera, Gamepad2, Info, Laptop, LogOut, Mic, Monitor, Palette, Smartphone, Trash2, User, X } from 'lucide-react'
import { VoiceSettings } from './VoiceSettings'
import { GameSettings } from './GameSettings'
import type { Session } from '../stoat'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { uploadFile } from '../lib/upload'
import { isTauri, openExternal } from '../lib/native'
import { SCALES, setSettings, useSettings } from '../lib/settings'
import { autostart } from '../lib/desktop'
import { ding, ensurePermission, show } from '../lib/notify'
import { relative } from '../lib/markdown'
import { Avatar, cx, presenceColor, presenceText, spring, type Presence } from '../ui'

/*
  设置窗口：左边分组导航，右边内容（和原型同一个样子）。
  现在有：我的账号、登录设备、语音和视频、游戏、通知、窗口和启动、外观、关于。隐私、快捷键等后面阶段补。
*/

const nav = [
  { group: '用户设置', items: [
    { id: 'account', label: '我的账号', icon: User },
    { id: 'sessions', label: '登录设备', icon: Laptop },
  ] },
  { group: '应用设置', items: [
    { id: 'voice', label: '语音和视频', icon: Mic },
    { id: 'games', label: '游戏', icon: Gamepad2 },
    { id: 'notify', label: '通知', icon: Bell },
    { id: 'desktop', label: '窗口和启动', icon: AppWindow },
    { id: 'look', label: '外观', icon: Palette },
  ] },
  { group: '', items: [{ id: 'about', label: '关于', icon: Info }] },
]

/* ---------- 小控件 ---------- */

export function Switch({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)}
      className={cx('relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-200', on ? 'bg-rose' : 'bg-[#dcd8d3]')}>
      <motion.span layout transition={spring} className="absolute top-[3px] size-5 rounded-full bg-white shadow-[0_1px_3px_rgb(60_50_40/.3)]" style={{ left: on ? 21 : 3 }} />
    </button>
  )
}

export function Seg<T extends string | number>({ value, set, options, id }: { value: T; set: (v: T) => void; options: { v: T; label: ReactNode }[]; id: string }) {
  return (
    <LayoutGroup id={'seg-' + id}>
      <div className="well inline-flex flex-wrap gap-1 rounded-[13px] p-1">
        {options.map((o) => (
          <button key={String(o.v)} onClick={() => set(o.v)} aria-pressed={value === o.v}
            className={cx('relative h-8 rounded-[10px] px-3 text-[13px] font-semibold transition-colors', value === o.v ? 'text-rose-deep' : 'text-sub hover:text-ink')}>
            {value === o.v && <motion.span layoutId="pill" transition={spring} className="raised absolute inset-0 rounded-[10px]" />}
            <span className="relative flex items-center gap-1.5">{o.label}</span>
          </button>
        ))}
      </div>
    </LayoutGroup>
  )
}

export function Row({ title, desc, children }: { title: string; desc?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-6 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold">{title}</div>
        {desc && <div className="mt-0.5 text-[12.5px] leading-relaxed text-faint">{desc}</div>}
      </div>
      {children}
    </div>
  )
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-1 font-mono text-[11px] font-semibold tracking-wider text-faint">{title}</div>
      <div className="divide-y divide-[#ebe8e3]">{children}</div>
    </section>
  )
}

export const btn = 'well h-9 shrink-0 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub hover:text-ink disabled:opacity-50'
export const field = 'well h-10 w-full rounded-[12px] px-3 text-[13.5px] outline-none focus:shadow-[0_0_0_1.5px_#e0567a,0_0_0_5px_rgb(224_86_122/.12)]'

/* ---------- 我的账号 ---------- */

function Account() {
  const { client, logout } = useClient()
  const c = client!
  const me = useSnapshot(() => {
    const u = c.user
    return u ? { id: u.id, name: u.displayName, display: u.displayName === u.username ? '' : u.displayName, username: u.username, disc: u.discriminator, avatar: u.avatar ? u.avatarURL : undefined, presence: (u.presence ?? 'Online') as Presence, status: u.status?.text ?? '' } : null
  })
  const [display, setDisplay] = useState(me?.display ?? '')
  const [status, setStatus] = useState(me?.status ?? '')
  const [bio, setBio] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [avatarPct, setAvatarPct] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { c.user?.fetchProfile().then((p) => setBio(p.content ?? '')).catch(() => setBio('')) }, [c])
  if (!me) return null

  const run = async (fn: () => Promise<unknown>, ok = '已保存') => {
    setSaving(true); setMsg(null)
    try { await fn(); setMsg({ ok: true, text: ok }) } catch (e) { setMsg({ ok: false, text: errorText(e) }) } finally { setSaving(false) }
  }
  const dirty = display !== me.display || status !== me.status
  const save = () => run(async () => {
    const data: Record<string, unknown> = {}
    const remove: string[] = []
    if (display !== me.display) { if (display.trim()) data.display_name = display.trim(); else remove.push('DisplayName') }
    if (status !== me.status) { if (status.trim()) data.status = { text: status.trim(), presence: me.presence }; else remove.push('StatusText') }
    if (bio !== null) data.profile = { content: bio }
    if (remove.length) data.remove = remove
    await c.user!.edit(data as never)
  })
  const setPresence = (p: Presence) => run(() => c.user!.edit({ status: { presence: p, text: me.status || undefined } } as never), '状态已更新')
  const pickAvatar = async (f?: File) => {
    if (!f) return
    setAvatarPct(0)
    await run(async () => {
      const id = await uploadFile(c, f, { tag: 'avatars', onProgress: setAvatarPct })
      await c.user!.edit({ avatar: id } as never)
    }, '头像已更新')
    setAvatarPct(null)
  }

  return (
    <>
      <div className="raised mb-6 overflow-hidden rounded-[22px]">
        <div className="relative h-[84px] bg-[#f4b3c3]"><div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" /></div>
        <div className="flex items-end gap-4 px-5 pb-4">
          <button onClick={() => fileRef.current?.click()} aria-label="更换头像" className="group/av relative -mt-9 rounded-full bg-[#fbfaf8] p-1">
            <Avatar id={me.id} name={me.name} src={me.avatar} size={76} />
            <span className="absolute inset-1 grid place-items-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover/av:opacity-100">
              {avatarPct !== null ? <span className="font-mono text-[12px] font-bold">{avatarPct}%</span> : <Camera size={20} />}
            </span>
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
          <div className="min-w-0 flex-1 pb-1">
            <div className="truncate text-[19px] font-bold text-rose-deep">{me.name}</div>
            <div className="font-mono text-[12px] text-faint">{me.username}#{me.disc}</div>
          </div>
          {me.avatar && <button disabled={saving} onClick={() => run(() => c.user!.edit({ remove: ['Avatar'] } as never), '已移除头像')} className={cx(btn, 'mb-1')}>移除头像</button>}
        </div>
      </div>

      <Block title="在线状态">
        <div className="py-3.5">
          <Seg id="presence" value={me.presence} set={setPresence} options={(['Online', 'Idle', 'Focus', 'Busy', 'Invisible'] as Presence[]).map((p) => ({ v: p, label: <><i className="size-2 rounded-full" style={{ background: presenceColor[p] }} />{presenceText[p]}</> }))} />
        </div>
      </Block>

      <Block title="个人资料">
        <div className="grid grid-cols-2 gap-4 py-3.5">
          <label className="block"><div className="mb-1.5 text-[13px] font-semibold text-sub">昵称</div>
            <input className={field} value={display} maxLength={32} placeholder={me.username} onChange={(e) => setDisplay(e.target.value)} /></label>
          <label className="block"><div className="mb-1.5 text-[13px] font-semibold text-sub">状态文字</div>
            <input className={field} value={status} maxLength={128} placeholder="比如：今晚八点开黑" onChange={(e) => setStatus(e.target.value)} /></label>
        </div>
        <label className="block py-3.5"><div className="mb-1.5 text-[13px] font-semibold text-sub">个人简介</div>
          <textarea className={cx(field, 'h-24 resize-none py-2.5 leading-relaxed')} value={bio ?? ''} disabled={bio === null} maxLength={2000} placeholder={bio === null ? '加载中…' : '介绍一下自己，支持 Markdown'} onChange={(e) => setBio(e.target.value)} />
        </label>
      </Block>

      <div className="mb-8 flex items-center gap-3">
        <button disabled={saving || (!dirty && bio === null)} onClick={save} className="h-10 rounded-[12px] bg-rose px-5 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50">保存资料</button>
        <AnimatePresence>{msg && <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className={cx('text-[13px] font-semibold', msg.ok ? 'text-mint' : 'text-rose-deep')}>{msg.text}</motion.span>}</AnimatePresence>
      </div>

      <button onClick={() => logout()} className="flex h-10 items-center gap-2 rounded-[12px] px-4 text-[13.5px] font-semibold text-rose-deep ring-1 ring-[#f0b7c6] hover:bg-rose-soft">
        <LogOut size={16} />退出登录
      </button>
    </>
  )
}

/* ---------- 登录设备 ---------- */

/** 会话 id 是 ULID，里面带创建时间；解析不了就当作很早以前 */
const when = (s: Session) => { try { return s.createdAt } catch { return new Date(0) } }

function Sessions() {
  const { client } = useClient()
  const c = client!
  const [list, setList] = useState<Session[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [ask, setAsk] = useState<{ target: Session | 'others' } | null>(null)
  const load = () => c.sessions.fetch().then((s) => setList([...s].sort((a, b) => Number(b.current) - Number(a.current) || +when(b) - +when(a)))).catch((e) => { console.error('读取登录设备失败', e); setErr(errorText(e)) })
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const icon = (name: string) => /手机|Android|iOS|iPhone/i.test(name) ? <Smartphone size={18} /> : /桌面|Desktop|Windows|mac/i.test(name) ? <Monitor size={18} /> : <Laptop size={18} />
  return (
    <>
      <p className="mb-4 text-[13px] leading-relaxed text-sub">这里是用你账号登录过的设备。不认识的设备点「退出」把它踢下线；为了安全，需要输入密码（或两步验证码）确认。</p>
      {err && <div className="mb-3 rounded-xl bg-rose-soft px-3 py-2 text-[13px] text-rose-deep">{err}</div>}
      {!list ? <div className="py-8 text-center text-[13px] text-faint">加载中…</div> : (
        <>
          <Block title={`共 ${list.length} 个设备`}>
            {list.map((s) => (
              <Row key={s.id} title={s.name || '未命名设备'} desc={<span className="flex items-center gap-1.5">{icon(s.name)}登录于 {relative(when(s))}</span>}>
                {s.current ? <span className="rounded-md bg-[#e3f3ec] px-2 py-0.5 font-mono text-[11px] font-semibold text-mint">这台电脑</span>
                  : <button onClick={() => setAsk({ target: s })} className="h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-rose-deep hover:bg-rose-soft">退出</button>}
              </Row>
            ))}
          </Block>
          {list.length > 1 && <button onClick={() => setAsk({ target: 'others' })} className="flex h-10 items-center gap-2 rounded-[12px] px-4 text-[13.5px] font-semibold text-rose-deep ring-1 ring-[#f0b7c6] hover:bg-rose-soft"><Trash2 size={16} />退出其他所有设备</button>}
        </>
      )}
      <ConfirmIdentity open={!!ask} onClose={() => setAsk(null)}
        what={ask?.target === 'others' ? '退出除这台电脑以外的所有设备' : `退出「${(ask?.target as Session | undefined)?.name ?? ''}」`}
        onTicket={async (ticket) => {
          if (ask?.target === 'others') await c.sessions.deleteAll(ticket, false)
          else if (ask?.target) await ask.target.delete(ticket)
          await load()
        }} />
    </>
  )
}

/** 敏感操作前确认身份：开了两步验证就输验证码，没开就输密码 */
function ConfirmIdentity({ open, onClose, what, onTicket }: { open: boolean; onClose: () => void; what: string; onTicket: (t: Parameters<Session['delete']>[0]) => Promise<void> }) {
  const { client } = useClient()
  const [method, setMethod] = useState<'Password' | 'Totp' | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setValue(''); setErr(null); setMethod(null)
    client?.account.mfa().then((m) => setMethod(m.authenticatorEnabled ? 'Totp' : 'Password')).catch(() => setMethod('Password'))
  }, [open, client])
  const go = async () => {
    if (!client || !value) return
    setBusy(true); setErr(null)
    try {
      const mfa = await client.account.mfa()
      const ticket = await mfa.createTicket(method === 'Totp' ? { totp_code: value } : { password: value })
      await onTicket(ticket)
      onClose()
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-[#2f2c2a]/20 transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="raised fixed top-1/2 left-1/2 z-[60] w-[400px] -translate-x-1/2 -translate-y-1/2 rounded-[24px] p-5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="text-[17px] font-bold">确认是你本人</Dialog.Title>
          <Dialog.Description className="mt-1 text-[13px] text-sub">要{what}，请先{method === 'Totp' ? '输入验证器 App 里的 6 位数字' : '输入登录密码'}。</Dialog.Description>
          <input autoFocus type={method === 'Totp' ? 'text' : 'password'} inputMode={method === 'Totp' ? 'numeric' : undefined} aria-label={method === 'Totp' ? '验证码' : '密码'}
            value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} className={cx(field, 'mt-4')} />
          {err && <div className="mt-2 text-[12.5px] text-rose-deep">{err}</div>}
          <div className="mt-4 flex justify-end gap-2">
            <Dialog.Close className="h-9 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05]">取消</Dialog.Close>
            <button disabled={busy || !value || !method} onClick={go} className="h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-50">确认</button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/* ---------- 通知 ---------- */

function Notify() {
  const s = useSettings()
  const [perm, setPerm] = useState<boolean | null>(null)
  useEffect(() => { if (!isTauri && 'Notification' in window) setPerm(Notification.permission === 'granted') }, [])
  return (
    <>
      <Block title="什么时候提醒我">
        <Row title="私信和群聊" desc="收到私信或群聊消息时弹系统通知"><Switch label="私信通知" on={s.notifyDM} set={(v) => setSettings({ notifyDM: v })} /></Row>
        <Row title="有人 @ 我" desc="包括 @ 我所在的身份组"><Switch label="提及通知" on={s.notifyMention} set={(v) => setSettings({ notifyMention: v })} /></Row>
        <Row title="服务器里的所有消息" desc="消息多的时候会很吵，一般不用开"><Switch label="全部消息通知" on={s.notifyAll} set={(v) => setSettings({ notifyAll: v })} /></Row>
      </Block>
      <Block title="声音">
        <Row title="提示音" desc="弹通知时响一下"><Switch label="提示音" on={s.notifySound} set={(v) => setSettings({ notifySound: v })} /></Row>
      </Block>
      <div className="flex items-center gap-3">
        <button className={btn} onClick={async () => { const ok = await ensurePermission(); setPerm(ok); if (ok) show('Stoat 测试通知', '能看到这条，说明通知没问题'); else ding() }}>发一条测试通知</button>
        {perm === false && <span className="text-[12.5px] text-rose-deep">系统没允许通知，去系统设置里打开 Stoat 的通知权限</span>}
      </div>
      <p className="mt-6 text-[12.5px] leading-relaxed text-faint">正在看的频道不会弹通知；在频道列表里静音的频道也不会。</p>
    </>
  )
}

/* ---------- 窗口和启动 ---------- */

function DesktopSettings() {
  const s = useSettings()
  const [auto, setAuto] = useState<boolean | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { autostart.get().then(setAuto).catch((e) => setErr(String(e))) }, [])
  const toggleAuto = async (on: boolean) => {
    setErr(''); setAuto(on)
    try { setAuto(await autostart.set(on)) } catch (e) { setErr(String(e)); autostart.get().then(setAuto).catch(() => {}) }
  }
  return (
    <>
      {!isTauri && <p className="mb-5 rounded-[12px] bg-rose-soft px-3.5 py-2.5 text-[12.5px] text-rose-deep">这一页只在桌面版里有用，浏览器里改了不生效。</p>}
      <Block title="关闭窗口">
        <Row title="关闭时缩到托盘" desc="点右上角的 × 不退出，Stoat 留在任务栏右下角的托盘里，消息和通知照收。要退出就在托盘图标上点右键 → 退出">
          <Switch label="关闭时缩到托盘" on={s.closeToTray} set={(v) => setSettings({ closeToTray: v })} />
        </Row>
      </Block>
      <Block title="开机启动">
        <Row title="开机自动启动" desc="登录 Windows 后自动打开 Stoat">
          <Switch label="开机自动启动" on={!!auto} set={toggleAuto} />
        </Row>
        <Row title="启动后只放在托盘里" desc="开机自启时不弹窗口，点托盘图标再打开。自己手动打开时不受影响">
          <Switch label="启动后只放在托盘里" on={s.startHidden} set={(v) => setSettings({ startHidden: v })} />
        </Row>
        {err && <p className="py-2 text-[12.5px] text-rose-deep">没改成：{err}</p>}
      </Block>
      <Block title="任务栏">
        <Row title="显示未读数" desc="任务栏图标右下角显示有几条 @ 我的消息和未读私信">
          <Switch label="任务栏未读数" on={s.taskbarBadge} set={(v) => setSettings({ taskbarBadge: v })} />
        </Row>
      </Block>
      <p className="mt-2 text-[12.5px] leading-relaxed text-faint">窗口的位置、大小和是否最大化会自动记住，下次打开还在原来的地方。</p>
    </>
  )
}

/* ---------- 外观 ---------- */

function Look() {
  const s = useSettings()
  return (
    <>
      <Block title="缩放">
        <Row title="界面大小" desc="也可以用 Ctrl + 加号 / 减号 调，Ctrl + 0 恢复">
          <Seg id="scale" value={s.scale} set={(v) => setSettings({ scale: v })} options={SCALES.map((v) => ({ v, label: v + '%' }))} />
        </Row>
      </Block>
      <Block title="消息">
        <Row title="紧凑模式" desc="消息之间更紧，头像更小，一屏能看到更多"><Switch label="紧凑模式" on={s.compact} set={(v) => setSettings({ compact: v })} /></Row>
      </Block>
    </>
  )
}

/* ---------- 关于 ---------- */

function About() {
  const { client, instance } = useClient()
  const [tauri, setTauri] = useState<string | null>(null)
  useEffect(() => { if (isTauri) import('@tauri-apps/api/app').then((a) => a.getTauriVersion()).then(setTauri).catch(() => {}) }, [])
  const server = client?.configuration as { revolt?: string; build?: { semver?: string } } | undefined
  const rows: [string, string][] = [
    ['客户端版本', 'v' + __APP_VERSION__],
    ['运行环境', isTauri ? `Tauri ${tauri ?? ''}` : '浏览器（开发模式）'],
    ['服务器', instance.replace(/^https?:\/\//, '')],
    ['服务器版本', server?.build?.semver || server?.revolt || '未知'],
  ]
  return (
    <>
      <div className="lcd relative mb-6 overflow-hidden rounded-[22px] px-6 py-6">
        <div className="dots-rose absolute inset-0 opacity-20" />
        <div className="relative">
          <div className="font-mono text-[28px] font-bold tracking-[0.3em] text-rose">STOAT</div>
          <div className="mt-1 text-[13px] text-sub">和朋友们的小窝。原生桌面客户端，Tauri + React。</div>
        </div>
      </div>
      <Block title="版本">
        {rows.map(([k, v]) => <Row key={k} title={k}><span className="font-mono text-[12.5px] text-sub">{v}</span></Row>)}
      </Block>
      <Block title="开源">
        <Row title="客户端源码" desc="github.com/nyaasuki/for-desktop"><button className={btn} onClick={() => openExternal('https://github.com/nyaasuki/for-desktop')}>打开</button></Row>
        <Row title="Stoat 项目" desc="基于开源的 Stoat（原 Revolt）聊天平台"><button className={btn} onClick={() => openExternal('https://github.com/stoatchat')}>打开</button></Row>
      </Block>
    </>
  )
}

/* ---------- 窗口 ---------- */

export function SettingsDialog({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const [page, setPage] = useState('account')
  const title = nav.flatMap((g) => g.items).find((i) => i.id === page)!.label
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-[#d9d6d1]/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-40 flex h-[min(680px,88vh)] w-[min(960px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">设置</Dialog.Title>
          <nav className="flex w-[232px] shrink-0 flex-col gap-4 overflow-y-auto p-4">
            <div className="px-2 pt-1 font-mono text-[12px] font-bold tracking-[0.2em] text-rose">SETTINGS</div>
            <LayoutGroup id="settings-nav">
              {nav.map((g, gi) => (
                <div key={gi}>
                  {g.group && <div className="mb-1 px-2 text-[12px] font-semibold text-faint">{g.group}</div>}
                  {g.items.map((it) => (
                    <button key={it.id} onClick={() => setPage(it.id)} aria-current={page === it.id}
                      className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors', page === it.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                      {page === it.id && <motion.span layoutId="set-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                      <it.icon size={16} className={cx('relative', page === it.id ? 'text-rose' : 'text-faint')} />
                      <span className="relative">{it.label}</span>
                    </button>
                  ))}
                </div>
              ))}
            </LayoutGroup>
          </nav>
          <div className="raised m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center px-7">
              <AnimatePresence mode="wait">
                <motion.h2 key={page} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }} className="text-[18px] font-bold">{title}</motion.h2>
              </AnimatePresence>
              <div className="flex-1" />
              <Dialog.Close aria-label="关闭设置" className="flex items-center gap-2 rounded-[11px] px-2.5 py-1.5 text-sub hover:bg-black/[0.05] hover:text-ink">
                <span className="font-mono text-[11px] text-faint">ESC</span><X size={17} />
              </Dialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7">
              <AnimatePresence mode="wait">
                <motion.div key={page} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18 }}>
                  {page === 'account' ? <Account /> : page === 'sessions' ? <Sessions /> : page === 'voice' ? <VoiceSettings /> : page === 'games' ? <GameSettings /> : page === 'notify' ? <Notify /> : page === 'desktop' ? <DesktopSettings /> : page === 'look' ? <Look /> : <About />}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
