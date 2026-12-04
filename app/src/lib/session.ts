/*
  实例地址和登录会话的本地存储。
  阶段 0 先放 localStorage；之后换成系统钥匙串（Windows 凭据管理器），见 docs/next-client.md 的待办。
*/

export const DEFAULT_INSTANCE = 'https://chat2.nyaasuki.com'

export type StoredSession = { _id: string; token: string; user_id: string }

const K_INSTANCE = 'stoat:instance'
const K_SESSION = 'stoat:session'

/** 用户可能输入 chat2.nyaasuki.com、https://chat2.nyaasuki.com/ 之类，统一成 https://host */
export function normalizeInstance(input: string): string {
  let s = input.trim()
  if (!s) return DEFAULT_INSTANCE
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  const u = new URL(s)
  return u.origin
}

/** 自建实例的 API 在 /api 下（stoatchat/self-hosted 的 Caddy 配置） */
export const apiUrl = (instance: string) => instance + '/api'

export function getInstance(): string {
  return localStorage.getItem(K_INSTANCE) ?? DEFAULT_INSTANCE
}
export function setInstance(v: string) {
  localStorage.setItem(K_INSTANCE, v)
}

export function getSession(): StoredSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(K_SESSION) ?? 'null')
    return s && s.token && s.user_id ? s : null
  } catch {
    return null
  }
}
export function setSession(s: StoredSession | null) {
  if (s) localStorage.setItem(K_SESSION, JSON.stringify(s))
  else localStorage.removeItem(K_SESSION)
}
