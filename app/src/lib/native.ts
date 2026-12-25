/*
  和 Tauri 外壳打交道的地方。浏览器里（npm run dev）这些都是空操作，方便直接在浏览器里调界面。
*/

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
/** 网页端（chat2 域名直接打开的那一份）：同一套代码，不在 Tauri 里跑就是网页端 */
export const isWeb = !isTauri

/** 在 Mac 上（桌面版或者 Mac 上的浏览器；iPad 的 UA 也写 Macintosh，用触点数排除）：快捷键显示 ⌘ ⌥ ⇧ */
export const isMac = typeof navigator !== 'undefined' && /Macintosh|Mac OS X/.test(navigator.userAgent) && (navigator.maxTouchPoints ?? 0) <= 1
/** Mac 桌面版：窗口按钮用系统的红黄绿、系统设置的说法；共享屏幕、背景音乐、按键说话走 Mac 自己的做法 */
export const isMacApp = isTauri && isMac
/** 苹果的 WebKit：Mac 版、iPhone / iPad、Safari（不含 Mac 上的 Chrome）。和 index.css 里苹果那份字体表是同一个条件 */
export const isAppleWebKit = typeof CSS !== 'undefined' && CSS.supports('font', '-apple-system-body')

const MAC_KEY: Record<string, string> = { Ctrl: '⌘', Alt: '⌥', Shift: '⇧' }
/** 设置里快捷键表的写法（空格分开，每段画成一个键帽）：Mac 上换成 ⌘ ⌥ ⇧；后退、前进在 Mac 上是 ⌘ [ / ] */
export function keyCaps(k: string) {
  if (!isMac) return k
  if (k === 'Alt ← / →') return '⌘ [ / ]'
  return k.split(' ').map((p) => MAC_KEY[p] ?? p).join(' ')
}
/** 句子、提示里的快捷键：Mac 上 Ctrl K → ⌘K、Ctrl+V → ⌘V、Alt ← → ⌘[、Ctrl Shift M → ⌘⇧M */
export function kbd(s: string) {
  if (!isMac) return s
  return s.replace(/Alt ←/g, '⌘[').replace(/Alt →/g, '⌘]').replace(/Ctrl ?\+ ?(?=[A-Za-z0-9])/g, '⌘')
    .replace(/Ctrl /g, '⌘').replace(/Alt /g, '⌥').replace(/([⌘⌥])Shift /g, '$1⇧')
}

async function win() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  return getCurrentWindow()
}

export const windowControls = {
  minimize: async () => { if (isTauri) (await win()).minimize() },
  toggleMaximize: async () => { if (isTauri) (await win()).toggleMaximize() },
  close: async () => { if (isTauri) (await win()).close() },
  startDrag: async () => { if (isTauri) (await win()).startDragging() },
}

/** 登录时告诉服务器这是哪台设备，会显示在「设置 → 登录设备」里 */
export function deviceName() {
  const ua = navigator.userAgent
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '未知系统'
  if (isTauri) return `Stoat 桌面版 (${os})`
  // 网页端带上浏览器名，「登录设备」里好认是哪一个
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '浏览器'
  return `Stoat 网页版 (${browser} · ${os})`
}

/** 外部链接用系统浏览器打开（Tauri 里 target=_blank 不会自己开） */
/** 只放行能交给浏览器 / 邮件程序的地址；别的协议（file:、javascript:、自定义协议）不打开 */
export function safeExternal(url: string): boolean {
  try { return ['http:', 'https:', 'mailto:'].includes(new URL(url).protocol) } catch { return false }
}

export async function openExternal(url: string) {
  if (!safeExternal(url)) { console.warn('[link] 不打开这个地址', url); return }
  if (!isTauri) { window.open(url, '_blank', 'noopener'); return }
  const { openUrl } = await import('@tauri-apps/plugin-opener')
  await openUrl(url)
}
