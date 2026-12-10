import { useSyncExternalStore } from 'react'
import { PublicChannelInvite, type Client, type ServerPublicInvite } from '../stoat'
import { getInstance } from './session'
import { aliasHosts } from './relay'

/*
  邀请链接：消息里的「https://服务器/invite/邀请码」显示成卡片，点链接也不去浏览器，直接在客户端里看、加入。
  认自己服务器的地址；官方的 stoat.chat、旧的 revolt 域名和 rvlt.gg 短链只在连的就是官方服务器时才认
  （自建服务器上点官方的邀请，邀请码在这边查不到，还是去浏览器）。
*/

const KNOWN = ['stoat.chat', 'app.stoat.chat', 'revolt.chat', 'app.revolt.chat', 'rvlt.gg']

/** 是邀请链接就返回邀请码 */
export function inviteCode(url: string): string | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  let host = ''
  try { host = new URL(getInstance()).host } catch { /* 地址不对就什么都不认 */ }
  const official = /(^|\.)(stoat|revolt)\.chat$/.test(host)
  if (!host || (u.host !== host && !aliasHosts().includes(u.host) && !(official && KNOWN.includes(u.host)))) return null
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

/** 同一个客户端（一次登录、一个服务器）里同一个邀请码只查一次；换号、换服务器就是另一份缓存 */
const caches = new WeakMap<Client, Map<string, Promise<ServerPublicInvite | null>>>()
export function fetchInvite(c: Client, code: string) {
  let cache = caches.get(c)
  if (!cache) { cache = new Map(); caches.set(c, cache) }
  let p = cache.get(code)
  if (!p) {
    p = c.api.get(`/invites/${code as ''}`)
      .then((r) => { const i = PublicChannelInvite.from(c, r); return i.type === 'Server' ? (i as ServerPublicInvite) : null })
      .catch(() => null)
    cache.set(code, p)
    // 失效的邀请过一会儿可以再查
    const own = cache
    void p.then((v) => { if (!v) setTimeout(() => own.delete(code), 60_000) })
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

/* 消息链接（「复制消息链接」或笔记里的来源）：点了在客户端里跳过去，不去浏览器 */
export type MsgLink = { sid?: string; cid: string; mid?: string }
export function messageLink(c: Client | null, url: string): MsgLink | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  const hosts = new Set<string>()
  try { hosts.add(new URL(getInstance()).host) } catch { /* 忽略 */ }
  for (const h of aliasHosts()) hosts.add(h)
  try { if (c?.configuration?.app) hosts.add(new URL(c.configuration.app).host) } catch { /* 忽略 */ }
  if (!hosts.has(u.host)) return null
  const m = /^(?:\/server\/([0-9A-Z]+))?\/channel\/([0-9A-Z]+)(?:\/([0-9A-Z]+))?\/?$/.exec(u.pathname)
  if (!m || !c?.channels.get(m[2])) return null
  return { sid: m[1], cid: m[2], mid: m[3] }
}
let jump: MsgLink | null = null
const jumpSubs = new Set<(l: MsgLink) => void>()
/** Shell 负责切过去；Chat 打开后取走要跳的消息 */
export function openMessageLink(l: MsgLink) { jump = l; jumpSubs.forEach((f) => f(l)) }
export function onMessageLink(f: (l: MsgLink) => void) { jumpSubs.add(f); return () => { jumpSubs.delete(f) } }
export function takeJump(cid: string): string | undefined {
  if (!jump || jump.cid !== cid) return undefined
  const mid = jump.mid
  jump = null
  return mid
}
