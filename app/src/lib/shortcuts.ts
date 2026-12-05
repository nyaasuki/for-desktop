import type { Client } from '../stoat'
import { getVoice, toggleDeafen, toggleMute } from './voice/voice'
import { orderedServerIds } from './ordering'

/*
  全局快捷键（设置 → 快捷键 里有完整列表）：
    Alt ↑ / ↓          同一个服务器（或私信列表）里的上一个 / 下一个文字频道
    Alt Shift ↑ / ↓    上一个 / 下一个有未读的地方（跨服务器，静音的不算）
    Alt ← / →          后退 / 前进（lib/history.ts，Shell 里接上）
    Esc                把正在看的频道标为已读；Shift Esc 把整个服务器标为已读
    Ctrl Shift M / D   语音里静音麦克风 / 关闭声音
  Ctrl K、Ctrl F、Ctrl ,、Ctrl +/-/0 在各自的地方处理。
*/

export const HOME = '@home'

export type Spot = { sid: string; id: string; unread: boolean }

/** 按界面上的顺序列出能去的地方：先私信（最近的在上面），再按服务器栏顺序列各服务器的文字频道 */
export function spots(c: Client): Spot[] {
  const out: Spot[] = []
  const dms = c.channels.filter((ch) => (ch.type === 'DirectMessage' && ch.active) || ch.type === 'Group')
    .sort((a, b) => ((a.lastMessageId ?? '') < (b.lastMessageId ?? '') ? 1 : -1))
  for (const ch of dms) out.push({ sid: HOME, id: ch.id, unread: ch.unread && !ch.muted })
  for (const sid of orderedServerIds(c.servers.toList().map((x) => x.id))) {
    const s = c.servers.get(sid)
    if (!s) continue
    for (const cat of s.orderedChannels) {
      for (const ch of cat.channels) {
        // 语音频道点了会直接进语音，快捷键跳过它们
        if (!ch || ch.isVoice || !ch.havePermission('ViewChannel')) continue
        out.push({ sid: s.id, id: ch.id, unread: ch.unread && !ch.muted })
      }
    }
  }
  return out
}

/** 有对话框、菜单开着的时候不抢按键 */
const overlayOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"][data-open]')

export function bindShortcuts(c: Client, get: () => { server: string; channel?: string }, go: (s: Spot) => void) {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return
    const { server, channel } = get()
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (overlayOpen()) return
      e.preventDefault()
      const dir = e.key === 'ArrowUp' ? -1 : 1
      const all = spots(c)
      const here = all.findIndex((x) => x.id === channel)
      if (e.shiftKey) {
        // 从当前位置往下（或往上）找下一个未读，到头了从另一头接着找
        for (let i = 1; i <= all.length; i++) {
          const x = all[(((here < 0 ? (dir > 0 ? -1 : 0) : here) + dir * i) % all.length + all.length) % all.length]
          if (x && x.unread && x.id !== channel) { go(x); return }
        }
        return
      }
      const list = all.filter((x) => x.sid === server)
      const i = list.findIndex((x) => x.id === channel)
      const next = list[i < 0 ? (dir > 0 ? 0 : list.length - 1) : i + dir]
      if (next) go(next)
      return
    }
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (overlayOpen()) return
      // 在别的输入框里（搜索框之类）按 Esc 不算；输入框是发消息那个就可以
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, [contenteditable]') && !t.closest('[data-composer]')) return
      if (e.shiftKey && server !== HOME) { void c.servers.get(server)?.ack().catch(() => {}); return }
      const ch = channel ? c.channels.get(channel) : undefined
      if (ch?.unread) void ch.ack()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && getVoice().status !== 'idle') {
      const k = e.key.toLowerCase()
      if (k === 'm') { e.preventDefault(); toggleMute() }
      else if (k === 'd') { e.preventDefault(); toggleDeafen() }
    }
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}

/** 设置里显示的列表 */
export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  { group: '导航', items: [
    ['Ctrl K', '快速跳转到频道、私信、服务器、好友'],
    ['Alt ↑ / ↓', '上一个 / 下一个频道'],
    ['Alt Shift ↑ / ↓', '上一个 / 下一个有未读的地方'],
    ['Alt ← / →', '后退 / 前进到刚才看的地方（鼠标侧键也行）'],
    ['Ctrl F', '搜这个频道的消息'],
    ['Ctrl ,', '打开设置'],
  ] },
  { group: '消息', items: [
    ['Enter', '发送'],
    ['Shift Enter', '换行'],
    ['↑', '输入框是空的时候，编辑自己的上一条消息'],
    ['Esc', '取消回复 / 编辑；没有可取消的就把这个频道标为已读'],
    ['Shift Esc', '把整个服务器标为已读'],
    ['Shift 点删除', '删除消息不用确认'],
    ['Ctrl V', '粘贴图片直接上传'],
    ['Ctrl B / I / E', '选中的文字加粗 / 斜体 / 行内代码（再按一次去掉）'],
    ['Ctrl Shift X', '选中的文字加删除线'],
  ] },
  { group: '语音', items: [
    ['Ctrl Shift M', '静音 / 取消静音麦克风'],
    ['Ctrl Shift D', '关闭 / 打开声音'],
    ['按键说话', '在 设置 → 语音和视频 里设置按哪个键'],
  ] },
  { group: '窗口', items: [
    ['Ctrl + / - / 0', '放大 / 缩小 / 恢复界面'],
  ] },
]
