import { isWeb } from './native'

/*
  网页端的地址栏（桌面版不用，窗口里没有地址栏）。地址和旧网页端（for-web）一样，旧链接、邮件里的链接都能直接用：
    /                                  上次看的地方
    /friends                           私信主页的好友页
    /home                              私信主页（手机上是私信列表页）
    /inbox、/me                         手机底部的「提醒」「我」标签页（电脑上当成 /）
    /channel/:频道                      私信、群聊（后面可以再跟 /:消息，跳到那条消息）
    /server/:服务器                     服务器（上次在这个服务器看的频道）
    /server/:服务器/channel/:频道[/:消息] 服务器里的频道
    /invite/:邀请码                     登录后弹出加入服务器的窗口
    /login/create/:邀请码               注册页，注册邀请码填好
    /login/verify/:令牌                 邮件里的「验证邮箱」
    /login/reset/:令牌                  邮件里的「重设密码」
    /delete/:令牌、/login/delete/:令牌    邮件里的「确认删除账号」
  切频道时记一条浏览器历史（浏览器的后退、前进、刷新都管用）；没登录时地址不动，登录后直接去地址里的那个频道。
*/

export type Place = { server: string; channel?: string; mid?: string }

export type Route =
  | { kind: 'place'; place: Place }
  | { kind: 'friends' }
  | { kind: 'home' }
  | { kind: 'tab'; tab: 'inbox' | 'me' }
  | { kind: 'invite'; code: string }
  | { kind: 'register'; code: string }
  | { kind: 'verify'; token: string }
  | { kind: 'reset'; token: string }
  | { kind: 'delete'; token: string }

/** Shell 里私信主页的服务器 id、好友页的频道 id */
export const HOME = '@home'
export const FRIENDS = 'friends'

const ID = '([0-9A-Za-z]+)'
const TOKEN = '([^/?#]+)'
// 地址里坏掉的百分号编码（%FF 之类）不能让整页崩掉：解不开就整个当成主页
const dec = (s: string) => { try { return decodeURIComponent(s) } catch { return null } }

export function parseRoute(pathname: string): Route {
  const p = pathname.replace(/\/+$/, '') || '/'
  const m = (re: string) => new RegExp(`^${re}$`).exec(p)
  let x: RegExpExecArray | null
  if ((x = m(`/server/${ID}/channel/${ID}(?:/${ID})?`))) return { kind: 'place', place: { server: x[1], channel: x[2], mid: x[3] } }
  if ((x = m(`/server/${ID}`))) return { kind: 'place', place: { server: x[1] } }
  if ((x = m(`/channel/${ID}(?:/${ID})?`))) return { kind: 'place', place: { server: HOME, channel: x[1], mid: x[2] } }
  if (m('/friends')) return { kind: 'friends' }
  if (m('/home')) return { kind: 'place', place: { server: HOME } }
  if (m('/inbox')) return { kind: 'tab', tab: 'inbox' }
  if (m('/me')) return { kind: 'tab', tab: 'me' }
  if ((x = m(`/invite/${TOKEN}`))) { const v = dec(x[1]); return v === null ? { kind: 'home' } : { kind: 'invite', code: v } }
  if ((x = m(`/login/create/${TOKEN}`))) { const v = dec(x[1]); return v === null ? { kind: 'home' } : { kind: 'register', code: v } }
  if ((x = m(`/login/verify/${TOKEN}`))) { const v = dec(x[1]); return v === null ? { kind: 'home' } : { kind: 'verify', token: v } }
  if ((x = m(`/login/reset/${TOKEN}`))) { const v = dec(x[1]); return v === null ? { kind: 'home' } : { kind: 'reset', token: v } }
  if ((x = m(`/(?:login/)?delete/${TOKEN}`))) { const v = dec(x[1]); return v === null ? { kind: 'home' } : { kind: 'delete', token: v } }
  return { kind: 'home' }
}

/** Shell 的位置 → 地址 */
export function pathOf(server: string, channel?: string): string {
  if (server === HOME) return !channel || channel === FRIENDS ? '/friends' : `/channel/${channel}`
  return channel ? `/server/${server}/channel/${channel}` : `/server/${server}`
}

/** 手机布局：在哪个标签页、看的是列表还是聊天 */
export type MobileTab = 'chats' | 'inbox' | 'me'
export type MobilePage = 'list' | 'chat'

/** 手机布局的地址：列表页只到服务器，聊天页到频道 */
export function mobilePath(tab: MobileTab, page: MobilePage, server: string, channel?: string): string {
  if (tab === 'inbox') return '/inbox'
  if (tab === 'me') return '/me'
  if (page === 'list') return server === HOME ? '/home' : `/server/${server}`
  return pathOf(server, channel)
}

/** 现在地址栏里的路由。桌面版没有地址栏：每次打开软件都先到私信主页的好友页（窗口够宽时右边能看到「正在进行」），不回上次看的频道 */
export const currentRoute = (): Route => (isWeb ? parseRoute(location.pathname) : { kind: 'friends' })

/** 换掉地址但不记历史（处理完邮件链接、邀请链接以后用） */
export function replacePath(path: string) {
  if (!isWeb || location.pathname === path) return
  history.replaceState(history.state, '', path + location.search + location.hash)
}

/** 邮件里的那几种链接：不管登没登录，先处理它 */
export const isEmailAction = (r: Route): r is Extract<Route, { kind: 'verify' | 'reset' | 'delete' }> =>
  r.kind === 'verify' || r.kind === 'reset' || r.kind === 'delete'
