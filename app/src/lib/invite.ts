import { useSyncExternalStore } from 'react'
import { PublicChannelInvite, type Client, type ServerPublicInvite } from '../stoat'
import { getInstance } from './session'

/*
  邀请链接：消息里的「https://服务器/invite/邀请码」显示成卡片，点链接也不去浏览器，直接在客户端里看、加入。
  认自己服务器的地址，也认官方的 stoat.chat、旧的 revolt 域名和 rvlt.gg 短链。
*/

const KNOWN = ['stoat.chat', 'app.stoat.chat', 'revolt.chat', 'app.revolt.chat', 'rvlt.gg']

/** 是邀请链接就返回邀请码 */
export function inviteCode(url: string): string | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  let host = ''
  try { host = new URL(getInstance()).host } catch { /* 地址不对就只认官方域名 */ }
  if (u.host !== host && !KNOWN.includes(u.host)) return null
  const m = u.host === 'rvlt.gg' ? /^\/([A-Za-z0-9]{4,})\/?$/.exec(u.pathname) : /^\/invite\/([A-Za-z0-9]{4,})\/?$/.exec(u.pathname)
  return m ? m[1] : null
}

/** 一段文字里的邀请码（去重，最多 3 个） */
export function inviteCodes(text?: string | null): string[] {
  if (!text) return []
  const out: string[] = []
  for (const m of text.matchAll(/https?:\/\/[^\s<>()]+/g)) {
    const code = inviteCode(m[0])
    if (code && !out.includes(code)) out.push(code)
    if (out.length >= 3) break
  }
  return out
}

/** 同一个邀请码只查一次 */
const cache = new Map<string, Promise<ServerPublicInvite | null>>()
export function fetchInvite(c: Client, code: string) {
  let p = cache.get(code)
  if (!p) {
    p = c.api.get(`/invites/${code as ''}`)
      .then((r) => { const i = PublicChannelInvite.from(c, r); return i.type === 'Server' ? (i as ServerPublicInvite) : null })
      .catch(() => null)
    cache.set(code, p)
    // 失效的邀请过一会儿可以再查
    void p.then((v) => { if (!v) setTimeout(() => cache.delete(code), 60_000) })
  }
  return p
}

/* 点了邀请链接：Shell 弹出加入窗口 */
let pending: string | null = null
const subs = new Set<() => void>()
export function openInvite(code: string | null) { pending = code; subs.forEach((f) => f()) }
export function usePendingInvite() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => pending)
}
