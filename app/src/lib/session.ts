import { invoke } from '@tauri-apps/api/core'
import { isTauri } from './native'

/*
  实例地址和登录会话的本地存储。
  - 实例地址不敏感，放 localStorage
  - 登录会话（token）在桌面版里存系统钥匙串（Windows 凭据管理器）；
    浏览器里调界面时，或者钥匙串出错时，退回 localStorage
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

const K_ACCOUNT = 'session'

function readLocal(): StoredSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(K_SESSION) ?? 'null')
    return s && s.token && s.user_id ? s : null
  } catch {
    return null
  }
}

export async function getSession(): Promise<StoredSession | null> {
  if (!isTauri) return readLocal()
  try {
    const raw = await invoke<string | null>('secret_get', { account: K_ACCOUNT })
    if (raw) return JSON.parse(raw)
    // 老版本存在 localStorage 里的会话：搬进钥匙串
    const legacy = readLocal()
    if (legacy) { await invoke('secret_set', { account: K_ACCOUNT, value: JSON.stringify(legacy) }); localStorage.removeItem(K_SESSION) }
    return legacy
  } catch (e) {
    console.warn('钥匙串读取失败，改用本地存储', e)
    return readLocal()
  }
}

export async function setSession(s: StoredSession | null): Promise<void> {
  if (isTauri) {
    try {
      if (s) await invoke('secret_set', { account: K_ACCOUNT, value: JSON.stringify(s) })
      else await invoke('secret_delete', { account: K_ACCOUNT })
      localStorage.removeItem(K_SESSION)
      return
    } catch (e) {
      console.warn('钥匙串写入失败，改用本地存储', e)
    }
  }
  if (s) localStorage.setItem(K_SESSION, JSON.stringify(s))
  else localStorage.removeItem(K_SESSION)
}
