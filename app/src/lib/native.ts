/*
  和 Tauri 外壳打交道的地方。浏览器里（npm run dev）这些都是空操作，方便直接在浏览器里调界面。
*/

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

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
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '未知系统'
  return `Stoat 桌面版 (${os})`
}

/** 外部链接用系统浏览器打开（Tauri 里 target=_blank 不会自己开） */
export async function openExternal(url: string) {
  if (!isTauri) { window.open(url, '_blank', 'noopener'); return }
  const { openUrl } = await import('@tauri-apps/plugin-opener')
  await openUrl(url)
}
