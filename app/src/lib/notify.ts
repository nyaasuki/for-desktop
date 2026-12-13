import type { Client, Message } from '../stoat'
import { openPostOf } from './forum'
import { getSettings } from './settings'
import { play } from './sounds'
import { isTauri } from './native'
import { windowShown } from './attention'
import { plain } from './markdown'
import { explicitLevel } from './notifyPrefs'
import { openMessageLink, type MsgLink } from './invite'
import { dismissToast, onToastAction, showToast } from './toast'

/*
  系统通知：私信、@ 我（含 @ 我所在的身份组）、可选的全部消息。
  正在看的那个频道：窗口露着（没最小化、没收进托盘；网页端标签页在前台）就不弹也不响，聊天区自己标已读，
  人没在操作时在新消息上面画一条「新消息」分隔线（用户 2026-12-13 要的，推翻了 12-08「正在看的也弹」）。
  最小化、收进托盘、网页端切到别的标签页时照样弹。
  自己发的、静音的频道不弹；频道、服务器设成「不通知」的不弹（lib/notifyPrefs）。
  桌面版默认用客户端自己画的弹出通知（lib/toast.ts，带「已读」「打开」），设置里可以换回 Windows 系统通知；
  两种都会闪一下任务栏。浏览器里用网页通知。
  点通知：把窗口叫出来，跳到那个频道的那条消息（系统通知只有还在屏幕上时点才有效，收进通知中心后点不会回报）。
*/

let activeChannel: string | null = null
/** 正在看的频道（手机上是聊天整页开着的那个，列表页时为空） */
export const setActiveChannel = (id: string | null) => {
  activeChannel = id
  // 打开了那个频道，它的通知卡片就没用了
  if (id) dismissToast(id)
}

export async function ensurePermission(): Promise<boolean> {
  if (isTauri) {
    const n = await import('@tauri-apps/plugin-notification')
    if (await n.isPermissionGranted()) return true
    return (await n.requestPermission()) === 'granted'
  }
  if (!('Notification' in window)) return false
  if (Notification.permission === 'granted') return true
  return (await Notification.requestPermission()) === 'granted'
}

/** 点了通知：窗口拿到前台，再跳过去 */
async function openTarget(to: MsgLink) {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('show_window').catch(() => {})
  } else {
    window.focus()
  }
  openMessageLink(to)
}

let listening: Promise<void> | null = null
/** 桌面版：只有先注册了点击监听，之后发的通知被点了才会回报 */
function listenClicks() {
  return (listening ??= import('@tauri-apps/plugin-notification').then(async (n) => {
    await n.onAction((e) => {
      const x = e.notification?.extra as Partial<MsgLink> | undefined
      if (x?.cid) void openTarget({ sid: x.sid || undefined, cid: x.cid, mid: x.mid || undefined })
    })
  }).catch((e) => console.error('[notify] 监听通知点击失败', e)))
}

/** 自绘通知卡片上要的东西（只有消息通知有；测试通知之类只有标题和内容） */
export type ToastInfo = { who: string; authorId: string; avatar?: string; where: string }

/** 卡片 id（频道）对应跳到哪 */
const links = new Map<string, MsgLink>()
let actions: ((id: string, a: 'open' | 'read' | 'close') => void) | null = null
/** 卡片上的「已读」要用客户端去标记，绑定通知时设进来 */
export function setToastHandler(f: typeof actions) { actions = f }
onToastAction((id, a) => {
  const to = links.get(id)
  links.delete(id)
  if (a === 'open' && to) void openTarget(to)
  actions?.(id, a)
})

export async function show(title: string, body: string, to?: MsgLink, card?: ToastInfo) {
  // 网页端：人正看着这个页面就画在页面里。切到别的标签页，或者窗口开着但人在别的程序里（没有焦点），
  // 有浏览器通知权限就发系统通知；没权限只好还是画在页面里（showToast 在后台标签页会返回 false，那就只响一声）
  const sysOk = !isTauri && 'Notification' in window && Notification.permission === 'granted'
  const inPage = !isTauri && document.visibilityState === 'visible' && (document.hasFocus() || !sysOk)
  if ((isTauri && !getSettings().notifyNative) || inPage) {
    const id = to?.cid ?? 'test'
    if (to) links.set(id, to)
    const shown = await showToast({ id, who: card?.who ?? title, authorId: card?.authorId ?? id, avatar: card?.avatar, where: card?.where ?? '', text: body })
      .catch((e) => { console.error('[notify] 弹通知失败', e); return false })
    if (!shown && !isTauri) { links.delete(id); return showSystem(title, body, to) }
    if (shown && isTauri) {
      const { getCurrentWindow, UserAttentionType } = await import('@tauri-apps/api/window')
      getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {})
    }
    if (getSettings().notifySound) ding()
    return
  }
  return showSystem(title, body, to)
}

/** 系统通知（桌面版设置里选了用系统通知；网页端页面在后台时用浏览器通知） */
async function showSystem(title: string, body: string, to?: MsgLink) {
  // 网页端不在这里弹权限询问：浏览器只认用户点按钮时的询问（设置 → 通知 → 发一条测试通知），收消息时问会被直接拒掉
  if (!isTauri && !('Notification' in window && Notification.permission === 'granted')) { if (getSettings().notifySound) ding(); return }
  if (!(await ensurePermission())) return
  if (isTauri) {
    const n = await import('@tauri-apps/plugin-notification')
    if (to) await listenClicks()
    n.sendNotification({ title, body, extra: to ? { ...to } : undefined })
    const { getCurrentWindow, UserAttentionType } = await import('@tauri-apps/api/window')
    getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {})
  } else {
    // 安卓的 Chrome 不让直接 new Notification（要走 Service Worker，等装成 PWA 那一步再接）
    try {
      const x = new Notification(title, { body, tag: to?.cid })
      if (to) x.onclick = () => { x.close(); void openTarget(to) }
    } catch (e) { console.warn('[notify] 浏览器通知弹不出来', e) }
  }
  if (getSettings().notifySound) ding()
}

/** 消息提示音（马林巴，见 lib/sounds.ts） */
export function ding() {
  play('message_sound')
}

export function bindNotifications(c: Client) {
  if (isTauri) void listenClicks()
  setToastHandler((id, a) => { if (a === 'read') c.channels.get(id)?.ack().catch(() => {}) })
  const onMessage = (m: Message) => {
    const s = getSettings()
    const me = c.user?.id
    if (!me || m.authorId === me || m.systemMessage) return
    // 「请勿打扰」：不弹通知（未读和 @ 数照常记）
    if (c.user?.presence === 'Busy') return
    const ch = m.channel
    if (!ch || ch.muted) return
    const dm = ch.type === 'DirectMessage' || ch.type === 'Group'
    // 频道 / 服务器明确设过的级别（右键设置）说了算；没设过才看设置里的总开关（私信、全部消息、被提及）
    // 帖子的第一条 = 新帖（「有新帖提醒我」只管它）
    const firstOfPost = !!ch.post && (!ch.post.first_message || ch.post.first_message === m.id)
    const level = explicitLevel(ch, firstOfPost)
    if (level === 'none') return
    const want = level === 'all' ? true
      : level === 'mention' ? !!m.mentioned
      : dm ? s.notifyDM
      : s.notifyAll || (m.mentioned && s.notifyMention)
    if (!want || m.isSuppressed) return
    const who = m.username ?? '有人'
    const forum = ch.postForum
    const title = ch.type === 'DirectMessage' ? who : ch.type === 'Group' ? `${who} · ${ch.name}`
      : ch.post ? `${who} · ${firstOfPost ? '发了新帖' : '回复了'}「${ch.post.title}」（${forum?.name ?? ''}）`
      : `${who} · #${ch.name}（${ch.server?.name ?? ''}）`
    const body = plain(m.content, c, ch.serverId || undefined) || (m.attachments?.length ? '[图片或文件]' : '')
    const where = ch.type === 'DirectMessage' ? '私信' : ch.type === 'Group' ? ch.name ?? '群聊'
      : ch.post ? `${ch.post.title} · ${forum?.name ?? ''}`
      : `#${ch.name}${ch.server?.name ? ` · ${ch.server.name}` : ''}`
    const to = { sid: dm ? undefined : ch.serverId || undefined, cid: ch.id, mid: m.id }
    const card = { who, authorId: m.authorId ?? ch.id, avatar: m.customAvatarURL, where }
    // 正在看的频道（论坛里正开着的帖子也算）、窗口露着：不弹不响，聊天区会标已读、人不在时画分隔线
    const viewing = activeChannel === ch.id || (!!ch.post && activeChannel === ch.post.forum && openPostOf(ch.post.forum) === ch.id)
    if (!viewing) { void show(title, body.slice(0, 180), to, card); return }
    void windowShown().then((shown) => { if (!shown) void show(title, body.slice(0, 180), to, card) })
  }
  c.on('messageCreate', onMessage)
  return () => { c.off('messageCreate', onMessage) }
}
