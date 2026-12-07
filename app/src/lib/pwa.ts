import { useSyncExternalStore } from 'react'
import { isWeb } from './native'

/*
  网页端装成 App（PWA）：
  - Service Worker 是 /sw.js（web/sw.js）：只管「断网时打开页面给一张离线提示页」，不缓存程序文件（那些靠浏览器自己的缓存）。
    /serviceWorker.js 是给旧网页端老用户自注销用的，别动。
  - 安卓、电脑上的 Chrome / Edge 会发 beforeinstallprompt：先收着，用户点我们的「安装」时再弹浏览器的安装框。
  - iPhone / iPad 的 Safari 没有一键安装，只能教用户点「分享 → 添加到主屏幕」（lib 里只判断，说明面板在 screens/mobile/Install.tsx）。
  - 已经装好、从桌面图标打开的（display-mode: standalone）不再提示。
  - 未读数写到 App 图标上（Badging API，装好以后才有效；iPhone 还要先允许通知）。
*/

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const standaloneQ = typeof matchMedia !== 'undefined' ? matchMedia('(display-mode: standalone)') : null
const nav = typeof navigator !== 'undefined' ? navigator as Navigator & { standalone?: boolean } : undefined
/** 是不是从主屏幕图标打开的（没有浏览器地址栏） */
export const isStandalone = () => !!standaloneQ?.matches || nav?.standalone === true
/** iPhone、iPad（新的 iPad 自称 Mac，靠触屏认出来） */
export const isIOS = !!nav && (/iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1))
// iPhone 上只教 Safari 的「分享 → 添加到主屏幕」。微信、QQ、夸克这些 App 自带的浏览器里没有这个入口，
// 别的浏览器（Chrome、Edge…）入口不一样：都不显示。真 Safari 的 UA 带「Version/… Safari/…」，App 内置浏览器一般没有 Safari/，有的也带自己的名字
const iosSafari = isIOS && /Version\/[\d.]+.*Safari\//.test(nav?.userAgent ?? '')
  && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|MicroMessenger|WeChat|QQ\/|MQQBrowser|Quark|UCBrowser|baiduboxapp|Weibo|DingTalk|AliApp|Lark|Feishu/i.test(nav?.userAgent ?? '')
/** iPad（分享键在地址栏旁边，不在底部） */
export const isIPad = !!nav && (/iPad/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1))

let deferred: PromptEvent | null = null
let installed = isStandalone()
const subs = new Set<() => void>()
const emit = () => { snap = read(); subs.forEach((f) => f()) }

const DISMISS = 'stoat:pwa-dismissed'
/** 横幅点了 × 以后 30 天不再出来（「我」页面和设置里的入口一直在） */
const dismissedAt = () => { try { return +(localStorage.getItem(DISMISS) ?? 0) } catch { return 0 } }
export function dismissInstall() {
  try { localStorage.setItem(DISMISS, String(Date.now())) } catch { /* 隐私模式存不了就算了 */ }
  emit()
}

export type InstallState = {
  /** 能装：浏览器给了安装框，或者是 iPhone Safari（教步骤） */
  can: boolean
  /** 用哪种方式：直接弹浏览器的安装框，还是给 iPhone 的步骤说明 */
  how: 'prompt' | 'ios' | null
  /** 顶上的横幅要不要出来 */
  banner: boolean
}
function read(): InstallState {
  const how = installed ? null : deferred ? 'prompt' : iosSafari ? 'ios' : null
  return { can: !!how, how, banner: !!how && Date.now() - dismissedAt() > 30 * 86400_000 }
}
let snap = read()

if (isWeb && typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as PromptEvent; emit() })
  window.addEventListener('appinstalled', () => { deferred = null; installed = true; emit() })
  standaloneQ?.addEventListener('change', () => { installed = isStandalone(); emit() })
}

export const useInstall = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => snap)

/** 弹浏览器自己的安装框；返回装没装。连点两下只弹一次（同一个事件第二次 prompt() 会报错） */
let prompting = false
export async function promptInstall(): Promise<boolean> {
  const e = deferred
  if (!e || prompting) return false
  prompting = true
  let outcome: 'accepted' | 'dismissed' = 'dismissed'
  try { await e.prompt(); outcome = (await e.userChoice).outcome } catch { /* 浏览器不让弹（比如刚弹过），当作没装 */ } finally { prompting = false }
  // 安装框只能弹一次，用过就扔掉（浏览器之后可能再发一次 beforeinstallprompt）
  deferred = null
  if (outcome === 'accepted') installed = true
  emit()
  return outcome === 'accepted'
}

/** 注册 /sw.js（只在正式构建的网页端；开发时不挡在 Vite 前面） */
export function registerServiceWorker() {
  if (!isWeb || !import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const go = () => { navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service Worker 注册失败', e)) }
  // 页面加载完再注册，不和首屏抢网络；调用时已经加载完（程序是分块异步加载的）就直接注册
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true })
}

/** App 图标上的未读数（装成 App 才看得到；浏览器不支持就什么都不做） */
export function setAppBadge(n: number) {
  const b = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  if (!isWeb || !b.setAppBadge) return
  void (n > 0 ? b.setAppBadge(n) : b.clearAppBadge?.())?.catch(() => {})
}

/** 地址栏 / 状态栏的颜色跟着界面的浅色、深色走（不只看系统设置：用户可以在外观里自己选） */
export function setThemeColor(dark: boolean) {
  if (!isWeb || typeof document === 'undefined') return
  const color = dark ? '#181716' : '#e6e4e0' // 和 --color-body 一样（页面最底下那层的颜色）
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) { m.content = color; m.removeAttribute('media') }
}
