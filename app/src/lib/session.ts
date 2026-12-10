import { invoke } from '@tauri-apps/api/core'
import { isTauri, isWeb } from './native'
import { transportOrigin } from './relay'

/*
  实例地址和登录会话的本地存储。
  - 实例地址不敏感，放 localStorage
  - 登录会话（token）在桌面版里存系统钥匙串（Windows 凭据管理器）；钥匙串写不进去就只放在内存里（这次能用，下次要重新登录），
    不往 localStorage 里写明文。浏览器里调界面时才用 localStorage。
  - 会话记着是哪个服务器发的（instance），启动时连那个服务器，不会拿着 A 的 token 去连 B
  - 退出登录时钥匙串删不掉：记下这个会话的 ID，下次启动不再用它
*/

const K_INSTANCE = 'stoat:instance'

/**
  网页端连的服务器就是页面所在的域名（API 在同域名的 /api 下），不让用户填。
  开发时可以用 VITE_WEB_INSTANCE 指到别处；开发模式下 localStorage 里记着的地址也认（界面检查脚本连假服务器用）
*/
const WEB_INSTANCE: string = (() => {
  if (!isWeb || typeof location === 'undefined') return ''
  if (import.meta.env.DEV) { const dev = localStorage.getItem(K_INSTANCE); if (dev) return dev }
  const env = (import.meta.env.VITE_WEB_INSTANCE as string | undefined)?.trim()
  try { return env ? new URL(env).origin : location.origin } catch { return location.origin }
})()

/** 构建时配置的默认服务器（stoat.config.json / STOAT_DEFAULT_SERVER）；仓库里不写死，没配就是空的，登录页让用户填。网页端就是当前域名 */
export const DEFAULT_INSTANCE: string = (() => {
  if (isWeb) return WEB_INSTANCE
  const v = __DEFAULT_SERVER__.trim()
  if (!v) return ''
  try { return new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v).origin } catch { return '' }
})()

export type StoredSession = { _id: string; token: string; user_id: string; instance?: string }

const K_SESSION = 'stoat:session'
const K_DEAD = 'stoat:logged-out'

/** 用户可能输入 chat.example.com、https://chat.example.com/ 之类，统一成 https://host；空的就用默认的，也没有默认就报错 */
export function normalizeInstance(input: string): string {
  let s = input.trim()
  if (!s) {
    if (DEFAULT_INSTANCE) return DEFAULT_INSTANCE
    throw new Error('先填服务器地址')
  }
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  const u = new URL(s)
  return u.origin
}

/** 自建实例的 API 在 /api 下（stoatchat/self-hosted 的 Caddy 配置）。默认服务器走国内中转时换成中转入口（lib/relay.ts） */
export const apiUrl = (instance: string) => transportOrigin(instance) + '/api'
/** 给别人用的接口地址（比如 Webhook 链接）：永远是服务器自己的域名，不是中转 */
export const publicApiUrl = (instance: string) => instance + '/api'

export function getInstance(): string {
  if (isWeb) return WEB_INSTANCE
  return localStorage.getItem(K_INSTANCE) ?? DEFAULT_INSTANCE
}
/** 本机记着的服务器（用户选过、或者连过的），不算构建自带的默认地址。网页端没有「选过的」，只有当前域名 */
export function storedInstance(): string | null {
  if (isWeb) return null
  return localStorage.getItem(K_INSTANCE)
}
export function setInstance(v: string) {
  if (isWeb) return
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

let memory: StoredSession | null = null
const dead = (s: StoredSession | null) => !!s && localStorage.getItem(K_DEAD) === s._id ? null : s

export async function getSession(): Promise<StoredSession | null> {
  if (!isTauri) return dead(readLocal())
  if (memory) return memory
  try {
    const raw = await invoke<string | null>('secret_get', { account: K_ACCOUNT })
    if (raw) return dead(JSON.parse(raw))
    // 老版本存在 localStorage 里的会话：搬进钥匙串
    const legacy = readLocal()
    if (legacy) { await invoke('secret_set', { account: K_ACCOUNT, value: JSON.stringify(legacy) }); localStorage.removeItem(K_SESSION) }
    return dead(legacy)
  } catch (e) {
    console.warn('钥匙串读取失败', e)
    return null
  }
}

export async function setSession(s: StoredSession | null): Promise<void> {
  const old = memory ?? (isTauri ? null : readLocal())
  memory = null
  if (isTauri) {
    localStorage.removeItem(K_SESSION)
    try {
      // 新会话写进去（替换掉旧的）以后才撤掉「这个旧会话不要再用」的标记；写失败时旧的还在钥匙串里，标记要留着
      if (s) { await invoke('secret_set', { account: K_ACCOUNT, value: JSON.stringify(s) }); localStorage.removeItem(K_DEAD) }
      else await invoke('secret_delete', { account: K_ACCOUNT })
    } catch (e) {
      console.warn('钥匙串写入失败', e)
      if (s) memory = s
      else {
        // 删不掉：记下来，下次启动不再用这个会话
        const left = old ?? await invoke<string | null>('secret_get', { account: K_ACCOUNT }).then((r) => (r ? JSON.parse(r) as StoredSession : null)).catch(() => null)
        if (left) localStorage.setItem(K_DEAD, left._id)
      }
    }
    return
  }
  if (s) { localStorage.setItem(K_SESSION, JSON.stringify(s)); localStorage.removeItem(K_DEAD) }
  else localStorage.removeItem(K_SESSION)
}
