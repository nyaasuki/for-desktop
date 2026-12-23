import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { AppWindow, Award, Bell, Bot as BotIcon, Camera, Check, Gamepad2, Globe, ImagePlus, Info, Keyboard, Laptop, ShieldCheck, LogOut, Mic, Monitor, Palette, Smartphone, Trash2, User, X } from 'lucide-react'
import { Block, Row, Seg, Switch, btn, field } from '../components/form'
import { VoiceSettings } from './VoiceSettings'
import { GameSettings } from './GameSettings'
import type { Session } from '../stoat'
import { errorText, useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { uploadFile } from '../lib/upload'
import { isMac, isMacApp, isTauri, isWeb, keyCaps, openExternal } from '../lib/native'
import { ACCENTS, FONT_SIZES, SCALES, setSettings, useSettings, type Theme } from '../lib/settings'
import { autostart } from '../lib/desktop'
import { ding, ensurePermission, show } from '../lib/notify'
import { relative } from '../lib/markdown'
import { SHORTCUTS } from '../lib/shortcuts'
import { ConfirmIdentity, Security } from './Security'
import { Bots } from './Bots'
import { BadgeSettings } from './BadgeSettings'
import { UpdateBlock, Webview2Row } from './Update'
import { Avatar, StatusIcon, Tip, cx, presenceText, spring, type Presence } from '../ui'
import { setPresence as savePresence } from '../lib/presence'
import { cropImage, imageSize } from '../components/Crop'
import { usePhone, useTouch } from '../lib/layout'
import { isStandalone } from '../lib/pwa'
import { useInstallAction } from './mobile/Install'

/** 改状态被后来点的顶掉了：不报成功也不报错 */
const SUPERSEDED = Symbol('superseded')

/*
  设置窗口：左边分组导航，右边内容（和原型同一个样子）。
  现在有：我的账号、徽章、账号安全、登录设备、我的机器人、语音和视频、游戏、通知、窗口和启动、外观、语言、快捷键、关于。
*/

/** 只在桌面版有用的页面：网页端不显示（游戏检测、托盘和开机自启都要桌面版） */
const DESKTOP_ONLY = new Set(['games', 'desktop'])

const allNav = [
  { group: '用户设置', items: [
    { id: 'account', label: '我的账号', icon: User },
    { id: 'badges', label: '徽章', icon: Award },
    { id: 'security', label: '账号安全', icon: ShieldCheck },
    { id: 'sessions', label: '登录设备', icon: Laptop },
    { id: 'bots', label: '我的机器人', icon: BotIcon },
  ] },
  { group: '应用设置', items: [
    { id: 'voice', label: '语音和视频', icon: Mic },
    { id: 'games', label: '游戏', icon: Gamepad2 },
    { id: 'notify', label: '通知', icon: Bell },
    { id: 'desktop', label: '窗口和启动', icon: AppWindow },
    { id: 'look', label: '外观', icon: Palette },
    { id: 'lang', label: '语言', icon: Globe },
    { id: 'keys', label: '快捷键', icon: Keyboard },
  ] },
  { group: '', items: [{ id: 'about', label: '关于', icon: Info }] },
]
const nav = isWeb ? allNav.map((g) => ({ ...g, items: g.items.filter((i) => !DESKTOP_ONLY.has(i.id)) })) : allNav

/* ---------- 我的账号 ---------- */

function Account() {
  const { client, logout } = useClient()
  const c = client!
  const me = useSnapshot(() => {
    const u = c.user
    return u ? { id: u.id, name: u.displayName, display: u.displayName === u.username ? '' : u.displayName, username: u.username, disc: u.discriminator, avatar: u.avatar ? u.avatarURL : undefined, presence: (u.presence ?? 'Online') as Presence, status: u.status?.text ?? '', pronouns: u.pronouns ?? '' } : null
  })
  const [display, setDisplay] = useState(me?.display ?? '')
  const [status, setStatus] = useState(me?.status ?? '')
  const [pronouns, setPronouns] = useState(me?.pronouns ?? '')
  const [bio, setBio] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  // 改在线状态被服务器限流、正在等着自动再发：还要等几秒（0 = 没在等）
  const [presenceWait, setPresenceWait] = useState(0)
  const [avatarPct, setAvatarPct] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [banner, setBanner] = useState<string | undefined>()
  const [bannerPct, setBannerPct] = useState<number | null>(null)
  const bannerRef = useRef<HTMLInputElement>(null)
  useEffect(() => { c.user?.fetchProfile().then((p) => { setBio(p.content ?? ''); setBanner(p.bannerURL) }).catch(() => setBio('')) }, [c])
  const phone = usePhone()
  if (!me) return null

  const run = async (fn: () => Promise<unknown>, ok = '已保存') => {
    setSaving(true); setMsg(null)
    try { await fn(); setMsg({ ok: true, text: ok }) } catch (e) { if (e !== SUPERSEDED) setMsg({ ok: false, text: errorText(e) }) } finally { setSaving(false) }
  }
  const dirty = display !== me.display || status !== me.status || pronouns !== me.pronouns
  const save = () => run(async () => {
    const data: Record<string, unknown> = {}
    const remove: string[] = []
    if (display !== me.display) { if (display.trim()) data.display_name = display.trim(); else remove.push('DisplayName') }
    if (status !== me.status) { if (status.trim()) data.status = { text: status.trim(), presence: me.presence }; else remove.push('StatusText') }
    if (pronouns !== me.pronouns) { if (pronouns.trim()) data.pronouns = pronouns.trim(); else remove.push('Pronouns') }
    if (bio !== null) data.profile = { content: bio }
    if (remove.length) data.remove = remove
    await c.user!.edit(data as never)
  })
  // 被顶掉（等着重发时又点了别的）的那次不报「已更新」，后点的那次会报
  const setPresence = (p: Presence) => run(async () => { if (!await savePresence(c, p, undefined, (w) => setPresenceWait(Math.ceil(w / 1000)))) throw SUPERSEDED }, '状态已更新')
  const pickAvatar = async (pick?: File) => {
    const f = pick && await cropImage(pick, 'avatar')
    if (!f) return
    setAvatarPct(0)
    await run(async () => {
      const id = await uploadFile(c, f, { tag: 'avatars', onProgress: setAvatarPct })
      await c.user!.edit({ avatar: id } as never)
    }, '头像已更新')
    setAvatarPct(null)
  }
  // 资料卡顶上的背景图（服务器会裁到 1280×720 以内，最大 6 MB）
  const pickBanner = async (pick?: File) => {
    const f = pick && await cropImage(pick, 'background')
    if (!f) return
    setBannerPct(0)
    await run(async () => {
      const id = await uploadFile(c, f, { tag: 'backgrounds', onProgress: setBannerPct })
      await c.user!.edit({ profile: { background: id } } as never)
      setBanner((await c.user!.fetchProfile()).bannerURL)
    }, '背景图已更新')
    setBannerPct(null)
  }
  const dropBanner = () => run(async () => { await c.user!.edit({ remove: ['ProfileBackground'] } as never); setBanner(undefined) }, '已移除背景图')

  return (
    <>
      <div className="raised mb-6 overflow-hidden rounded-[22px]">
        <div className="group/bn relative h-[110px] bg-rose-pale bg-cover bg-center" style={banner ? { backgroundImage: `url("${banner}")` } : undefined}>
          {!banner && <div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" />}
          {banner && <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-shade/50 to-transparent" />}
          <span className={cx('absolute right-4 bottom-2.5 left-[120px] truncate text-right font-mono text-[11px]', banner ? 'text-white/75' : 'text-rose-deep/70')}>{phone ? `背景推荐 ${imageSize('background')}` : `资料背景 · 推荐 ${imageSize('background')} · 6 MB 以内`}</span>
          <div className="absolute top-3 right-3 flex gap-2 opacity-0 transition-opacity group-hover/bn:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
            {banner && <button disabled={saving} onClick={dropBanner} className="h-8 rounded-[10px] bg-shade/45 px-3 text-[12.5px] font-semibold text-white backdrop-blur hover:bg-shade/60">移除背景</button>}
            <button disabled={saving} onClick={() => bannerRef.current?.click()} className="flex h-8 items-center gap-1.5 rounded-[10px] bg-shade/45 px-3 text-[12.5px] font-semibold text-white backdrop-blur hover:bg-shade/60">
              <ImagePlus size={14} />{bannerPct !== null ? `${bannerPct}%` : banner ? '换背景图' : '加背景图'}
            </button>
          </div>
          <input ref={bannerRef} type="file" accept="image/*" hidden onChange={(e) => { pickBanner(e.target.files?.[0]); e.target.value = '' }} />
        </div>
        <div className="flex items-end gap-4 px-5 pb-4">
          <button onClick={() => fileRef.current?.click()} aria-label="更换头像" className="group/av relative -mt-9 rounded-full bg-surface p-1">
            <Avatar id={me.id} name={me.name} src={me.avatar} size={76} />
            <span className="absolute inset-1 grid place-items-center rounded-full bg-shade/45 text-white opacity-0 transition-opacity group-hover/av:opacity-100">
              {avatarPct !== null ? <span className="font-mono text-[12px] font-bold">{avatarPct}%</span> : <Camera size={20} />}
            </span>
            {/* 手指设备没有悬停：右下角常驻一个小相机，看得出头像能点 */}
            <span className="absolute right-0 bottom-0 hidden size-7 place-items-center rounded-full bg-surface text-sub shadow-[0_1px_4px_rgb(0_0_0/.2)] pointer-coarse:grid"><Camera size={14} /></span>
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
          <div className="min-w-0 flex-1 pb-1">
            <div className="truncate text-[19px] font-bold text-rose-deep">{me.name}</div>
            <div className="truncate font-mono text-[12px] text-faint">{me.username}#{me.disc}{!phone && <span className="ml-2 text-[11px] text-faint/80">· 头像推荐 {imageSize('avatar')}</span>}</div>
          </div>
          {me.avatar && <button disabled={saving} onClick={() => run(() => c.user!.edit({ remove: ['Avatar'] } as never), '已移除头像')} className={cx(btn, 'mb-1')}>移除头像</button>}
        </div>
      </div>

      {/* 手机上「我」页面顶上就有在线状态（带持续时间），这里不再放一份 */}
      {!phone && <Block title="在线状态">
        <div className="py-3.5">
          <Seg id="presence" value={me.presence} set={setPresence} options={(['Online', 'Idle', 'Focus', 'Busy', 'Invisible'] as Presence[]).map((p) => ({ v: p, label: <><StatusIcon p={p} size={10} />{p === 'Invisible' ? '隐身' : presenceText[p]}</> }))} />
          {presenceWait > 0 && <div className="mt-2 truncate text-[12.5px] leading-[18px] text-faint">改得有点快，{presenceWait} 秒后自动提交</div>}
        </div>
      </Block>}

      <Block title="个人资料">
        <div className={cx('grid gap-4 py-3.5', phone ? 'grid-cols-1' : 'grid-cols-2')}>
          <label className="block"><div className="mb-1.5 text-[13px] font-semibold text-sub">昵称</div>
            <input className={field} value={display} maxLength={32} placeholder={me.username} onChange={(e) => setDisplay(e.target.value)} /></label>
          <label className="block"><div className="mb-1.5 text-[13px] font-semibold text-sub">状态文字</div>
            <input className={field} value={status} maxLength={128} placeholder="比如：今晚八点开黑" onChange={(e) => setStatus(e.target.value)} /></label>
          <label className="block"><div className="mb-1.5 text-[13px] font-semibold text-sub">代词（可以不填）</div>
            <input className={field} value={pronouns} maxLength={32} placeholder="比如：她 / 他 / TA" onChange={(e) => setPronouns(e.target.value)} /></label>
        </div>
        <label className="block py-3.5"><div className="mb-1.5 text-[13px] font-semibold text-sub">个人简介</div>
          <textarea className={cx(field, 'h-24 resize-none py-2.5 leading-relaxed')} value={bio ?? ''} disabled={bio === null} maxLength={2000} placeholder={bio === null ? '加载中…' : '介绍一下自己，支持 Markdown'} onChange={(e) => setBio(e.target.value)} />
        </label>
      </Block>

      <div className="mb-8 flex items-center gap-3">
        <button disabled={saving || (!dirty && bio === null)} onClick={save} className={cx('rounded-[12px] bg-rose px-5 font-bold text-white hover:brightness-105 disabled:opacity-50', phone ? 'h-11 text-[15px]' : 'h-10 text-[13.5px]')}>保存资料</button>
        <AnimatePresence>{msg && <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className={cx('text-[13px] font-semibold', msg.ok ? 'text-mint' : 'text-rose-deep')}>{msg.text}</motion.span>}</AnimatePresence>
      </div>

      {/* 手机上「我」页面最下面有退出登录 */}
      {!phone && <button onClick={() => logout()} className="flex h-10 items-center gap-2 rounded-[12px] px-4 text-[13.5px] font-semibold text-rose-deep ring-1 ring-rose-line hover:bg-rose-soft">
        <LogOut size={16} />退出登录
      </button>}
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

  // 网页端可能是手机、平板，不一定是电脑
  const here = isWeb ? '这台设备' : '这台电脑'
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
                {s.current ? <span className="shrink-0 rounded-md bg-mint-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-mint">{here}</span>
                  : <button onClick={() => setAsk({ target: s })} className="h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-rose-deep hover:bg-rose-soft">退出</button>}
              </Row>
            ))}
          </Block>
          {list.length > 1 && <button onClick={() => setAsk({ target: 'others' })} className="flex h-10 items-center gap-2 rounded-[12px] px-4 text-[13.5px] font-semibold text-rose-deep ring-1 ring-rose-line hover:bg-rose-soft"><Trash2 size={16} />退出其他所有设备</button>}
        </>
      )}
      <ConfirmIdentity open={!!ask} onClose={() => setAsk(null)}
        what={ask?.target === 'others' ? `退出除${here}以外的所有设备` : `退出「${(ask?.target as Session | undefined)?.name ?? ''}」`}
        onTicket={async (ticket) => {
          if (ask?.target === 'others') await c.sessions.deleteAll(ticket, false)
          else if (ask?.target) await ask.target.delete(ticket)
          await load()
        }} />
    </>
  )
}

/* ---------- 通知 ---------- */

function Notify() {
  const s = useSettings()
  const touch = useTouch(), phone = usePhone()
  const [perm, setPerm] = useState<boolean | null>(null)
  useEffect(() => { if (!isTauri && 'Notification' in window) setPerm(Notification.permission === 'granted') }, [])
  return (
    <>
      <Block title="什么时候提醒我">
        <Row title="私信和群聊" desc="收到私信或群聊消息时弹通知"><Switch label="私信通知" on={s.notifyDM} set={(v) => setSettings({ notifyDM: v })} /></Row>
        <Row title="有人 @ 我" desc="包括 @ 我所在的身份组"><Switch label="提及通知" on={s.notifyMention} set={(v) => setSettings({ notifyMention: v })} /></Row>
        <Row title="服务器里的所有消息" desc="我不推荐你打开"><Switch label="全部消息通知" on={s.notifyAll} set={(v) => setSettings({ notifyAll: v })} /></Row>
      </Block>
      <Block title="样式和声音">
        {isTauri && <Row title={isMacApp ? '用 macOS 系统通知' : '用 Windows 系统通知'} desc="改成系统自带更丑的通知"><Switch label="用系统通知" on={s.notifyNative} set={(v) => setSettings({ notifyNative: v })} /></Row>}
        <Row title="提示音" desc="弹通知时响一下"><Switch label="提示音" on={s.notifySound} set={(v) => setSettings({ notifySound: v })} /></Row>
        {/* 桌面版这个开关在「窗口和启动」里（任务栏角标）；网页端没有那一页，放这里 */}
        {isWeb && <Row title="标签页标题显示提醒数" desc="浏览器标签页上显示「(3) Stoat」：只算 @ 我、私信和群聊"><Switch label="标签页提醒数" on={s.taskbarBadge} set={(v) => setSettings({ taskbarBadge: v })} /></Row>}
      </Block>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button className={cx(btn, 'pointer-coarse:h-10')} onClick={async () => {
          if ((isTauri && !s.notifyNative) || isWeb) { if (isWeb) { const ok = await ensurePermission(); setPerm(ok) } show('Stoat 测试通知', '能看到这条，说明通知没问题', undefined, { who: 'Stoat', authorId: 'stoat', where: '测试通知' }); return }
          const ok = await ensurePermission(); setPerm(ok); if (ok) show('Stoat 测试通知', '能看到这条，说明通知没问题'); else ding()
        }}>发一条测试通知</button>
        {perm === false && <span className="text-[12.5px] text-rose-deep">{!isWeb ? '系统没允许通知，去系统设置里打开 Stoat 的通知权限' : touch ? '浏览器没允许通知：在浏览器的网站设置里把「通知」改成允许' : '浏览器没允许通知：点地址栏左边的图标，把「通知」改成允许'}</span>}
      </div>
      <p className="mt-6 text-[12.5px] leading-relaxed text-faint">{isWeb
        ? phone
          ? '正在看的频道、在频道列表里静音的频道不弹通知。页面开着时通知从顶上滑下来；切到别的 App 或锁屏以后，浏览器一般收不到新消息，回来时再看未读。'
          : '正在看的频道、在频道列表里静音的频道不弹通知（切到别的标签页时正在看的频道也弹）。页面开着时通知显示在页面右上角；切到别的标签页或窗口时用浏览器的系统通知（要先允许）。关掉标签页就收不到了。'
        : '正在看的频道只在最小化或缩到托盘时才弹；在频道列表里静音的频道不会；全屏玩游戏、演示的时候也不弹（只响提示音）。'}</p>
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
        <Row title={isMacApp ? '关闭窗口后继续运行' : '关闭时缩到托盘'} desc={isMacApp ? '保持在线喵，点程序坞或菜单栏的图标再打开' : '保持在线喵'}>
          <Switch label={isMacApp ? '关闭窗口后继续运行' : '关闭时缩到托盘'} on={s.closeToTray} set={(v) => setSettings({ closeToTray: v })} />
        </Row>
      </Block>
      <Block title="开机启动">
        <Row title="开机自动启动" desc={isMacApp ? '登录 Mac 后自动打开 Stoat' : '登录 Windows 后自动打开 Stoat'}>
          <Switch label="开机自动启动" on={!!auto} set={toggleAuto} />
        </Row>
        <Row title={isMacApp ? '启动后不弹窗口' : '启动后只放在托盘里'} desc={isMacApp ? '开机自启时不弹窗口，点程序坞或菜单栏的图标再打开' : '开机自启时不弹窗口，点托盘图标再打开'}>
          <Switch label={isMacApp ? '启动后不弹窗口' : '启动后只放在托盘里'} on={s.startHidden} set={(v) => setSettings({ startHidden: v })} />
        </Row>
        {err && <p className="py-2 text-[12.5px] text-rose-deep">没改成：{err}</p>}
      </Block>
      <Block title="任务栏">
        <Row title="有人 @ 我时提示" desc="当有人 @ 你时，图标发生变化">
          <Switch label="任务栏 @ 我提示" on={s.taskbarBadge} set={(v) => setSettings({ taskbarBadge: v })} />
        </Row>
      </Block>
      <p className="mt-2 text-[12.5px] leading-relaxed text-faint">窗口位置会被自动记忆</p>
    </>
  )
}

/* ---------- 外观 ---------- */

function Look() {
  const s = useSettings()
  const phone = usePhone(), touch = useTouch()
  return (
    <>
      <Block title="主题">
        <Row title="颜色" desc={s.theme === 'system' ? (isWeb || isMacApp ? '跟着系统的浅色、深色模式变' : '跟着 Windows 的「选择你的模式」变') : s.theme === 'dark' ? '暖灰色的深色界面，晚上不刺眼' : '默认的浅色界面'}>
          <Seg<Theme> id="theme" value={s.theme} set={(v) => setSettings({ theme: v })} options={[{ v: 'light', label: '浅色' }, { v: 'dark', label: '深色' }, { v: 'system', label: '跟随系统' }]} />
        </Row>
      </Block>
      <Block title="强调色">
        <Row title="颜色" desc="按钮、未读、@ 提醒、说话波纹都用这个颜色">
          <div role="radiogroup" aria-label="强调色" className={cx('flex shrink-0', phone ? 'w-full justify-between' : 'gap-2')}>
            {ACCENTS.map((a) => (
              <Tip key={a.id} label={a.name}>
                <button role="radio" aria-checked={s.accent === a.id} aria-label={a.name} onClick={() => setSettings({ accent: a.id })}
                  className={cx('grid place-items-center rounded-full text-white ring-offset-2 ring-offset-card transition-shadow', phone ? 'size-10' : 'size-8', s.accent === a.id ? 'ring-2 ring-ink/40' : 'hover:ring-2 hover:ring-ink/15')}
                  style={{ background: a.hex }}>
                  {s.accent === a.id && <Check size={phone ? 20 : 16} strokeWidth={2.6} />}
                </button>
              </Tip>
            ))}
          </div>
        </Row>
      </Block>
      <Block title="缩放">
        <Row title="界面大小" desc={touch ? '整个界面一起放大缩小' : <>也可以用 <span className="whitespace-nowrap">{isMac ? '⌘ + 加号 / 减号' : 'Ctrl + 加号 / 减号'}</span> 调，<span className="whitespace-nowrap">{isMac ? '⌘ + 0' : 'Ctrl + 0'} 恢复</span></>}>
          <Seg id="scale" value={s.scale} set={(v) => setSettings({ scale: v })} options={SCALES.map((v) => ({ v, label: v + '%' }))} />
        </Row>
      </Block>
      <Block title="消息">
        <Row title="字号" desc="聊天消息的文字大小，只改消息，不改界面">
          <Seg id="fontSize" value={s.fontSize} set={(v) => setSettings({ fontSize: v })} options={FONT_SIZES.map((v) => ({ v, label: v === 14.5 ? '默认' : v < 14.5 ? '小' : v === 16 ? '大' : '特大' }))} />
        </Row>
        <div className="py-3.5"><div className="well rounded-[14px] px-4 py-3 leading-relaxed text-text"><span className="msg-text">预览：今晚九点老地方集合，记得开降噪 😆</span></div></div>
        <Row title="紧凑模式" desc="消息之间更紧，头像更小，一屏能看到更多"><Switch label="紧凑模式" on={s.compact} set={(v) => setSettings({ compact: v })} /></Row>
      </Block>
      <Block title="动效">
        <Row title="界面动画" desc={s.reduceMotion ? '已关掉：切换和弹出都没有动画，直接出现' : '切换频道、弹出菜单时的滑动和缩放'}>
          <Switch label="界面动画" on={!s.reduceMotion} set={(v) => setSettings({ reduceMotion: !v })} />
        </Row>
      </Block>
    </>
  )
}

/* ---------- 语言 ---------- */

const LANGS = [
  { id: 'zh-CN', name: '简体中文', native: '简体中文', ready: true },
  { id: 'zh-TW', name: '繁体中文', native: '繁體中文', ready: false },
  { id: 'en', name: '英语', native: 'English', ready: false },
  { id: 'ja', name: '日语', native: '日本語', ready: false },
]

function Lang() {
  return (
    <>
      <Block title="界面语言">
        <div role="radiogroup" aria-label="界面语言" className="space-y-1.5 py-2">
          {LANGS.map((l) => (
            <button key={l.id} role="radio" aria-checked={l.id === 'zh-CN'} disabled={!l.ready}
              className={cx('flex h-12 w-full items-center gap-3 rounded-[14px] px-4 text-left transition-colors', l.id === 'zh-CN' ? 'raised' : 'text-faint')}>
              <span className="flex-1 leading-tight">
                <span className={cx('block text-[14px] font-semibold', l.ready && 'text-ink')}>{l.native}</span>
                {l.native !== l.name && <span className="text-[11.5px] text-faint">{l.name}</span>}
              </span>
              {l.ready ? <Check size={16} className="text-rose" /> : <span className="font-mono text-[11px]">没翻译喵</span>}
            </button>
          ))}
        </div>
      </Block>
      <div className="px-1 text-[12.5px] leading-relaxed text-faint">UI语言设置</div>
    </>
  )
}

/* ---------- 快捷键 ---------- */

/** 网页端：后退前进、缩放用浏览器自己的，这几条不列 */
const WEB_SKIP = new Set(['Alt ← / →', 'Ctrl + / - / 0'])
const shortcuts = isWeb ? SHORTCUTS.map((g) => ({ ...g, items: g.items.filter(([k]) => !WEB_SKIP.has(k)) })).filter((g) => g.items.length) : SHORTCUTS

function Keys() {
  return (
    <>
      {isWeb && <p className="mb-5 text-[12.5px] leading-relaxed text-faint">网页里只有页面在前台时快捷键才有效；后退、前进和缩放用浏览器自己的。</p>}
      {shortcuts.map((g) => (
        <Block key={g.group} title={g.group}>
          {g.items.map(([k, what]) => (
            <Row key={k} title={what}>
              <span className="flex shrink-0 gap-1">{keyCaps(k).split(' ').map((part, i) => part === '/' ? <span key={i} className="self-center text-faint">/</span>
                : <kbd key={i} className="well min-w-7 rounded-[8px] px-2 py-1 text-center font-mono text-[11.5px] font-semibold text-sub">{part}</kbd>)}</span>
            </Row>
          ))}
        </Block>
      ))}
    </>
  )
}

/* ---------- 关于 ---------- */

function About() {
  const { client, instance } = useClient()
  const [tauri, setTauri] = useState<string | null>(null)
  useEffect(() => { if (isTauri) import('@tauri-apps/api/app').then((a) => a.getTauriVersion()).then(setTauri).catch(() => {}) }, [])
  const server = client?.configuration as { revolt?: string; build?: { semver?: string } } | undefined
  // 电脑浏览器上装成 App 的入口（手机上在「我」页面里）
  const inst = useInstallAction()
  const phone = usePhone()
  const rows: [string, string][] = [
    ['客户端版本', 'v' + __APP_VERSION__],
    ['运行环境', isTauri ? `Tauri ${tauri ?? ''}` : import.meta.env.DEV ? '浏览器（开发模式）' : isStandalone() ? '网页版（已装成 App）' : '网页版'],
    ['服务器', instance.replace(/^https?:\/\//, '')],
    ['服务器版本', server?.build?.semver || server?.revolt || '未知'],
  ]
  return (
    <>
      <div className="lcd relative mb-6 overflow-hidden rounded-[22px] px-6 py-6">
        <div className="dots-rose absolute inset-0 opacity-20" />
        <div className="relative">
          <div className="font-mono text-[28px] font-bold tracking-[0.3em] text-rose">STOAT</div>
          <div className="mt-1 text-[13px] text-sub">{isWeb ? '和朋友们的小窝。网页版，和桌面客户端同一套界面。' : '和朋友们的小窝。原生桌面客户端，Tauri + React。'}</div>
        </div>
      </div>
      {/* 网页端刷新就是最新版，没有更新可管 */}
      {!isWeb && <UpdateBlock />}
      {isWeb && !phone && inst.can && <Block title="装成 App">
        {inst.how === 'ios'
          ? <Row title="装到主屏幕" desc="从主屏幕的图标打开，没有地址栏，用起来和 App 一样"><button className={btn} onClick={inst.run}>怎么装</button></Row>
          : <Row title="装到电脑上" desc="从桌面或开始菜单的图标打开，单独一个窗口，没有地址栏"><button className={btn} onClick={inst.run}>安装</button></Row>}
      </Block>}
      {inst.sheet}
      <Block title="版本">
        {rows.map(([k, v]) => <Row key={k} title={k}><span className="font-mono text-[12.5px] text-sub">{v}</span></Row>)}
        <Webview2Row />
      </Block>
      <Block title="开源">
        <Row title="客户端源码" desc="github.com/nyaasuki/for-desktop"><button className={btn} onClick={() => openExternal('https://github.com/nyaasuki/for-desktop')}>打开</button></Row>
        <Row title="Stoat 项目" desc="基于开源的 Stoat（原 Revolt）聊天平台"><button className={btn} onClick={() => openExternal('https://github.com/stoatchat')}>打开</button></Row>
      </Block>
    </>
  )
}

/* ---------- 窗口 ---------- */


/** 一页设置的内容（窗口和手机整页共用） */
export function SettingsBody({ page }: { page: string }) {
  return page === 'account' ? <Account /> : page === 'badges' ? <BadgeSettings /> : page === 'security' ? <Security /> : page === 'sessions' ? <Sessions /> : page === 'bots' ? <Bots /> : page === 'voice' ? <VoiceSettings /> : page === 'games' ? <GameSettings /> : page === 'notify' ? <Notify /> : page === 'desktop' ? <DesktopSettings /> : page === 'look' ? <Look /> : page === 'lang' ? <Lang /> : page === 'keys' ? <Keys /> : <About />
}

/**
  onPage：换页时告诉 Shell。网页端在设置里改界面大小、正好跨进 / 跨出手机档时，Shell 换了一棵界面树，
  这个窗口会重新挂一次；Shell 记着当前页再传回 page，就不会跳回「我的账号」
*/
export function SettingsDialog({ open, setOpen, page: start, onPage }: { open: boolean; setOpen: (v: boolean) => void; page?: string; onPage?: (p: string) => void }) {
  const [page, setShown] = useState(start && !(isWeb && DESKTOP_ONLY.has(start)) ? start : 'account')
  const setPage = (p: string) => { setShown(p); onPage?.(p) }
  // 从别处点进来指定了页面（比如个人卡片的「编辑个人资料」）就跳过去；网页端没有的页面不跳
  useEffect(() => { if (open && start && !(isWeb && DESKTOP_ONLY.has(start))) setShown(start) }, [open, start])
  const title = nav.flatMap((g) => g.items).find((i) => i.id === page)?.label ?? ''
  const scrollRef = useRef<HTMLDivElement>(null)
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="dlg-center z-40 flex h-[min(680px,88%)] w-[min(960px,92%)] narrow:h-[min(900px,calc(100%-32px))] narrow:w-[min(960px,calc(100%-32px))] overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">设置</Dialog.Title>
          {/* 窄于 940（网页端平板竖屏）左栏收窄，右边内容多留点地方 */}
          <nav className="flex w-[232px] shrink-0 flex-col gap-4 overflow-y-auto p-4 narrow:w-[176px] narrow:p-3">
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
          <div className="raised shallow m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center px-7">
              <AnimatePresence mode="wait">
                <motion.h2 key={page} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }} className="text-[18px] font-bold">{title}</motion.h2>
              </AnimatePresence>
              <div className="flex-1" />
              <Dialog.Close aria-label="关闭设置" className="flex items-center gap-2 rounded-[11px] px-2.5 py-1.5 text-sub hover:bg-black/[0.05] hover:text-ink">
                <span className="font-mono text-[11px] text-faint">ESC</span><X size={17} />
              </Dialog.Close>
            </header>
            {/* 各分页共用一个滚动区：旧页淡出完、新页刚挂上还没显示时回到顶部，不然新页停在上一页滚到的位置 */}
            <div ref={scrollRef} className="card-scroll min-h-0 flex-1 overflow-y-auto">
              <AnimatePresence mode="wait" onExitComplete={() => scrollRef.current?.scrollTo(0, 0)}>
                <motion.div key={page} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18 }}>
                  <SettingsBody page={page} />
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
