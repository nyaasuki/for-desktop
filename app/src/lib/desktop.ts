import { isTauri } from './native'
import { getSettings } from './settings'

/*
  托盘、关窗口、开机自启、任务栏提醒角标（只在桌面版生效，浏览器里都是空操作）。
  关窗口：设置里开了「关闭时缩到托盘」就只隐藏窗口，否则先收尾（清掉「正在玩」）再退出。
  托盘的「退出」会发 quit-requested，同样先收尾再退出。
*/

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

/** 退出前要做的事（各自最多等 1.5 秒） */
const quitHooks = new Set<() => Promise<unknown>>()
export function onBeforeQuit(fn: () => Promise<unknown>) { quitHooks.add(fn); return () => { quitHooks.delete(fn) } }
export const beforeQuit = () => Promise.allSettled([...quitHooks].map((f) => Promise.race([f(), new Promise((r) => setTimeout(r, 1500))])))

let bound = false
/** 启动时调用一次 */
export function bindDesktop() {
  if (!isTauri || bound) return
  bound = true
  // 启动那一刻本机有没有用过的痕迹（别的 stoat: 开头的本地数据），要在界面写东西之前看
  const used = Object.keys(localStorage).some((k) => k.startsWith('stoat:') && k !== 'stoat:autostart-default')
  import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
    const w = getCurrentWindow()
    // 只能有一个关闭监听：Tauri 会在每个没拦下的监听之后直接销毁窗口
    await w.onCloseRequested(async (e) => {
      if (getSettings().closeToTray) { e.preventDefault(); await w.hide(); return }
      await beforeQuit()
    })
    const { listen } = await import('@tauri-apps/api/event')
    await listen('quit-requested', async () => { await beforeQuit(); await invoke('quit_app') })
    // 开机自启默认打开：只在新装后第一次启动时开一次，之后听用户的。
    // 以前用过的（本机已经有设置或登录过）不动，免得把用户自己关掉的自启又打开；开失败了下次再试。开发版不动
    if (import.meta.env.PROD && !localStorage.getItem('stoat:autostart-default')) {
      const ok = used || await invoke('autostart_set', { on: true }).then(() => true, (e) => { console.error('[autostart]', e); return false })
      if (ok) localStorage.setItem('stoat:autostart-default', '1')
    }
    // 开机自启：窗口先不显示，没开「只待在托盘里」就显示出来
    if (await invoke<boolean>('launched_by_autostart') && !getSettings().startHidden) await invoke('show_window')
  }).catch((e) => console.error('[desktop]', e))
}

/** 和托盘的「退出」一样：先收尾再退出（不管「关闭时缩到托盘」） */
export async function quitApp() {
  if (!isTauri) return
  await beforeQuit()
  await invoke('quit_app')
}

export const autostart = {
  get: () => (isTauri ? invoke<boolean>('autostart_get') : Promise.resolve(false)),
  set: (on: boolean) => invoke<boolean>('autostart_set', { on }),
}

let lastBadge = ''
/** 任务栏角标：count 是提醒数（@ 我 + 有未读的私信、群聊），0 去掉，-2 小绿点（在语音里），10 以上显示 9+。托盘图标也跟着变 */
export function setBadge(count: number, tooltip: string) {
  const key = `${count}|${tooltip}`
  if (!isTauri || key === lastBadge) return
  lastBadge = key
  invoke('set_badge', { count, tooltip }).catch(() => {})
}
