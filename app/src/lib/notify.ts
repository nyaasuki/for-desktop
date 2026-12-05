import type { Client, Message } from '../stoat'
import { getSettings } from './settings'
import { isTauri } from './native'
import { plain } from './markdown'
import { levelFor } from './notifyPrefs'

/*
  系统通知：私信、@ 我（含 @ 我所在的身份组）、可选的全部消息。
  正在看的那个频道、窗口在前台时不弹；静音的频道不弹；频道、服务器设成「不通知」的不弹（lib/notifyPrefs）。
  桌面版走 Windows 系统通知并闪一下任务栏；浏览器里用网页通知。
*/

let activeChannel: string | null = null
export const setActiveChannel = (id: string | null) => { activeChannel = id }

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

export async function show(title: string, body: string) {
  if (!(await ensurePermission())) return
  if (isTauri) {
    const n = await import('@tauri-apps/plugin-notification')
    n.sendNotification({ title, body })
    const { getCurrentWindow, UserAttentionType } = await import('@tauri-apps/api/window')
    getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(() => {})
  } else {
    new Notification(title, { body })
  }
  if (getSettings().notifySound) ding()
}

/** 小提示音：两声短促的正弦波，不用音频文件 */
export function ding() {
  try {
    const ctx = new AudioContext()
    const t = ctx.currentTime
    ;[880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.type = 'sine'; o.frequency.value = f
      g.gain.setValueAtTime(0, t + i * 0.09)
      g.gain.linearRampToValueAtTime(0.12, t + i * 0.09 + 0.01)
      g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.09 + 0.18)
      o.connect(g).connect(ctx.destination)
      o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.2)
    })
    setTimeout(() => ctx.close(), 600)
  } catch { /* 没有声卡就算了 */ }
}

export function bindNotifications(c: Client) {
  const onMessage = (m: Message) => {
    const s = getSettings()
    const me = c.user?.id
    if (!me || m.authorId === me || m.systemMessage) return
    const ch = m.channel
    if (!ch || ch.muted) return
    if (document.hasFocus() && activeChannel === ch.id) return
    const dm = ch.type === 'DirectMessage' || ch.type === 'Group'
    // 频道 / 服务器自己的通知级别（右键设置）优先；「全部消息」的总开关在设置里
    const level = levelFor(ch)
    if (level === 'none') return
    const want = dm ? s.notifyDM : level === 'all' || s.notifyAll || (m.mentioned && s.notifyMention)
    if (!want || m.isSuppressed) return
    const who = m.username ?? '有人'
    const title = ch.type === 'DirectMessage' ? who : ch.type === 'Group' ? `${who} · ${ch.name}` : `${who} · #${ch.name}（${ch.server?.name ?? ''}）`
    const body = plain(m.content, c, ch.serverId || undefined) || (m.attachments?.length ? '[图片或文件]' : '')
    show(title, body.slice(0, 180))
  }
  c.on('messageCreate', onMessage)
  return () => { c.off('messageCreate', onMessage) }
}
