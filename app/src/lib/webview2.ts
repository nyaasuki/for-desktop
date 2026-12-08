import { isTauri } from './native'

/*
  WebView2 运行库版本（桌面版的界面是它画的）。
  118 版以前的 WebView2 在中文系统上默认「最小字号 12px」：界面里 12px 以下的小字会被强行放大（LIVE 标签顶到边框那次）。
  主窗口的启动参数已经把这个限制关掉了（tauri.conf.json 的 --blink-settings=minimumFontSize=0），这里只是提醒用户更新：
  旧版本还少很多安全更新，有的电脑被「优化工具」关掉了 Edge 更新，会一直停在旧版。
  网页版不管：浏览器是用户自己的。
*/

/** 低于这个大版本就提醒 */
export const WEBVIEW2_MIN = 118
/** 自动更新失败时让用户自己下载的页面 */
export const WEBVIEW2_PAGE = 'https://developer.microsoft.com/microsoft-edge/webview2/'
/** 点了「以后再说」之后多久不再弹 */
const LATER_MS = 7 * 24 * 3600 * 1000
const LATER_KEY = 'stoat:webview2-later'

/** 开发时在浏览器里看界面用：window.__webview2 = { version: '117.0.2045.47', update: 'ok' | 'fail' | 'slow' } */
type Dev = { version?: string; update?: 'ok' | 'fail' | 'slow' }
const dev = (): Dev | undefined => (import.meta.env.DEV ? (window as unknown as { __webview2?: Dev }).__webview2 : undefined)

export const majorOf = (version: string | null | undefined) => {
  const n = parseInt(version?.split('.')[0] ?? '', 10)
  return Number.isFinite(n) ? n : null
}

/** 现在用的 WebView2 版本号；网页版、拿不到就是 null */
export async function webview2Version(): Promise<string | null> {
  const d = dev()
  if (d?.version) return d.version
  if (!isTauri) return null
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<string | null>('webview2_version').catch(() => null)
}

export const isOld = (version: string | null) => { const m = majorOf(version); return m !== null && m < WEBVIEW2_MIN }

/** 下载微软的常青引导程序来更新（会弹管理员授权），装完返回新的版本号。要重启 Stoat 才用得上 */
export async function updateWebview2(): Promise<string | null> {
  const d = dev()
  if (d?.update) {
    await new Promise((r) => setTimeout(r, d.update === 'slow' ? 60_000 : 1200))
    if (d.update === 'fail') throw new Error('没有同意管理员授权，没能更新')
    return '131.0.2903.112'
  }
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<string | null>('webview2_update')
}

/** 「以后再说」：这几天启动时不再弹（设置 → 关于里照样能看到、能更新） */
export function remindLater() {
  try { localStorage.setItem(LATER_KEY, String(Date.now())) } catch { /* 存不了就下次再弹 */ }
}

export function snoozed() {
  try { const t = Number(localStorage.getItem(LATER_KEY)); return Number.isFinite(t) && Date.now() - t < LATER_MS } catch { return false }
}
