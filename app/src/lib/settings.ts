import { useSyncExternalStore } from 'react'
import { isTauri } from './native'
import { setThemeColor } from './pwa'

/* 本机设置（不同步到服务器）：界面缩放、紧凑模式、通知开关、语音 */

/** 降噪：关闭 / 浏览器自带 / DeepFilterNet（默认） */
export type NoiseMode = 'off' | 'browser' | 'deepfilter'
/** 屏幕共享清晰度：720p 30 帧 / 1080p 30 帧 / 原画 5 帧（选择窗里叫「原画·5FPS」） */
export type ShareQuality = 'low' | 'high' | 'text'

/** 多窗口顺序切换里记着的一项：认窗口用程序完整路径（小写）+ 窗口类名，标题只在同程序有好几个窗口时用来挑。不存窗口句柄（关了再开会变） */
export type ShareChainEntry = { key: string; exe: string; cls: string; title: string; app?: string; icon?: string }

/** 外观：浅色 / 深色 / 跟随系统 */
export type Theme = 'light' | 'dark' | 'system'

/** 强调色：按钮、未读、说话波纹的颜色。rose 是默认的樱粉 */
export const ACCENTS = [
  { id: 'rose', name: '樱粉', hex: '#e0567a' },
  { id: 'coral', name: '珊瑚', hex: '#e2684a' },
  { id: 'amber', name: '琥珀', hex: '#c98a1c' },
  { id: 'mint', name: '薄荷', hex: '#2f9e74' },
  { id: 'sky', name: '天蓝', hex: '#3a86c8' },
  { id: 'violet', name: '紫藤', hex: '#8a6ad4' },
] as const
export type Accent = (typeof ACCENTS)[number]['id']
/** 消息文字大小（px） */
export const FONT_SIZES = [13, 14.5, 16, 18]

export type Settings = {
  theme: Theme
  accent: Accent
  /** 聊天消息的文字大小 */
  fontSize: number
  /** 关掉切换、弹出的动画 */
  reduceMotion: boolean
  scale: number
  compact: boolean
  notifyDM: boolean
  notifyMention: boolean
  notifyAll: boolean
  notifySound: boolean
  /** 用 Windows 系统通知，不用客户端自己画的弹出通知 */
  notifyNative: boolean
  /** 背景音乐：大家听到的音量（0–1），上次放的是哪个程序 */
  bgmVolume: number
  bgmExe: string
  /** 语音：设备 ID，空字符串是系统默认 */
  micId: string
  speakerId: string
  /** 摄像头设备 ID，空字符串是系统默认 */
  camId: string
  /** 通话里显示摄像头按钮（默认关；关着时通话卡上直接放共享屏幕键，不要「⋯ 更多」） */
  camera: boolean
  /** 输入、输出音量，1 是原始音量，最大 2 */
  inputVolume: number
  outputVolume: number
  noise: NoiseMode
  echoCancellation: boolean
  autoGain: boolean
  /** 按键说话 */
  ptt: boolean
  /** 按键说话的键：KeyboardEvent.code，或 Mouse4 / Mouse5 */
  pttKey: string
  /** 松开按键后多久才关麦，毫秒 */
  pttRelease: number
  /** 进出语音、静音时的提示音 */
  voiceSounds: boolean
  shareQuality: ShareQuality
  shareAudio: boolean
  /** 共享屏幕时显卡支持 AV1 硬件编码就用 AV1（默认关：AV1 有些观众解不了要多编一路，先用 H.264） */
  shareAv1: boolean
  /** 共享选择窗上次用的分页 */
  shareTab: 'window' | 'screen' | 'chain'
  /** 多窗口顺序切换上次排的顺序（图标是 32×32 的 PNG data URL，最多 6 个） */
  shareChain: ShareChainEntry[]
  /** 每个人单独的音量（用户 ID → 0..2） */
  userVolumes: Record<string, number>
  /** 在本机静音的人 */
  userMutes: Record<string, boolean>
  /** 每个直播者的直播音量（用户 ID → 0..2，默认 1），和他说话的音量分开 */
  streamVolumes: Record<string, number>
  /** 每个人的背景音乐音量（用户 ID → 0..2，默认 1），和他说话的音量分开 */
  musicVolumes: Record<string, number>
  /** 不听谁的背景音乐（只在本机） */
  musicMutes: Record<string, boolean>
  /** 自动识别正在玩的游戏，显示给别人 */
  gameDetect: boolean
  /** 自己加的游戏：可执行文件名（小写）→ 显示的名字 */
  customGames: { exe: string; name: string }[]
  /** 不想让别人看到的游戏（名字） */
  hiddenGames: string[]
  /** 游戏内语音覆盖层：在语音里、前台是游戏时，在游戏画面一角显示频道里的人 */
  overlay: boolean
  overlayCorner: 'tl' | 'tr' | 'ml' | 'mr' | 'bl' | 'br'
  /** 覆盖层整体不透明度 0.3..1 */
  overlayOpacity: number
  /** 只显示正在说话的人 */
  overlaySpeakingOnly: boolean
  /** 关闭窗口时缩到托盘，不退出 */
  closeToTray: boolean
  /** 开机自启时只待在托盘里，不弹窗口 */
  startHidden: boolean
  /** 任务栏图标上显示提醒数（@ 我、私信、群聊）/ 绿点（语音中）；托盘红点。网页端是标签页标题和 PWA 角标 */
  taskbarBadge: boolean
}

const DEFAULTS: Settings = {
  theme: 'system', accent: 'rose', fontSize: 14.5, reduceMotion: false, scale: 100, compact: false, notifyDM: true, notifyMention: true, notifyAll: false, notifySound: true, notifyNative: false, bgmVolume: 0.3, bgmExe: '',
  micId: '', speakerId: '', camId: '', camera: false, inputVolume: 1, outputVolume: 1, noise: 'deepfilter', echoCancellation: true, autoGain: true,
  ptt: false, pttKey: 'Backquote', pttRelease: 200, voiceSounds: true, shareQuality: 'high', shareAudio: true, shareAv1: false, shareTab: 'window', shareChain: [], userVolumes: {}, userMutes: {}, streamVolumes: {}, musicVolumes: {}, musicMutes: {},
  gameDetect: true, customGames: [], hiddenGames: [],
  overlay: true, overlayCorner: 'ml', overlayOpacity: 0.9, overlaySpeakingOnly: false,
  closeToTray: true, startHidden: true, taskbarBadge: true,
}
const KEY = 'stoat:settings'

/** 手指操作的浏览器（手机、平板）：不提供 DeepFilterNet，只有「系统自带」和「关闭」 */
export const noDfn = !isTauri && typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches

let state: Settings = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>
    // 0.2.1 起默认跟随系统。以前存下的「浅色」基本都是旧默认值（改别的设置时一起存进去的），换成跟随系统，只换这一次
    if (!localStorage.getItem('stoat:theme-system')) {
      localStorage.setItem('stoat:theme-system', '1')
      if (saved.theme === 'light') { saved.theme = 'system'; localStorage.setItem(KEY, JSON.stringify(saved)) }
    }
    // 0.2.3 起覆盖层默认放左中。以前存下的「左上」基本都是旧默认值（改别的设置时一起存进去的），换成左中，只换这一次
    // 旧版存设置是整份一起存的，分不出「左上」是自己选的还是旧默认值，所以统一换一次（更新说明里写了，想放回左上再选一次就行）。
    // 先写设置再记标记：写设置失败（存储满了之类）下次还会再试，不会只记了标记却没换成
    if (!localStorage.getItem('stoat:overlay-ml')) {
      if (saved.overlayCorner === 'tl') { saved.overlayCorner = 'ml'; localStorage.setItem(KEY, JSON.stringify(saved)) }
      localStorage.setItem('stoat:overlay-ml', '1')
    }
    // 手机、平板的浏览器不用 DeepFilterNet（耗电、老手机跑不动），用系统自带的降噪（见 noDfn）
    if (noDfn && (saved.noise ?? DEFAULTS.noise) === 'deepfilter') saved.noise = 'browser'
    return { ...DEFAULTS, ...saved }
  } catch { return { ...DEFAULTS, noise: noDfn ? 'browser' : DEFAULTS.noise } }
})()
const subs = new Set<() => void>()

export function getSettings() { return state }

export function setSettings(patch: Partial<Settings>) {
  state = { ...state, ...patch }
  localStorage.setItem(KEY, JSON.stringify(state))
  apply()
  subs.forEach((f) => f())
}

/** 设置变了就调用 fn（语音模块用来实时改音量、设备） */
export function subscribeSettings(fn: () => void) { subs.add(fn); return () => { subs.delete(fn) } }

export function useSettings(): Settings {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)
}

/** 只看「紧凑模式」：每条消息都要用，别的设置（音量之类）变了不用跟着重画 */
export function useCompact(): boolean {
  return useSyncExternalStore(subscribeSettings, () => state.compact)
}

export const SCALES = [80, 90, 100, 110, 125, 150]

/** 当前是哪个窗口（主窗口、共享小条、通知……）；浏览器里没有 */
const windowLabel = () => (globalThis as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata?.currentWindow?.label

/*
  浏览器里的界面大小：给 html 加 CSS zoom，同时把倍数写进 --ui-zoom。
  弹出层（资料卡、菜单、提示……）的定位库按屏幕像素算位置，在 zoom 过的页面里会再被放大一次，跑出屏幕；
  index.css 用 --ui-zoom 把弹出层的定位框缩回 1 倍、里面的内容再放大回来（见那里的「弹出层和界面大小」）
*/
function cssZoom(f: number) {
  const h = document.documentElement
  h.style.zoom = f === 1 ? '' : String(f)
  // 老内核（Safari 26.3 及更早，iOS 上的所有浏览器）量锚点和摆弹出层用的是同一套没放大的坐标，本来就对，不用修正
  const fix = f !== 1 && zoomedRects()
  // 倒数直接算好写进去（zoom 里用 calc() 有的浏览器不认，不认的话弹出层会被放大两次）
  if (!fix) { h.style.removeProperty('--ui-zoom'); h.style.removeProperty('--ui-zoom-inv') }
  else { h.style.setProperty('--ui-zoom', String(f)); h.style.setProperty('--ui-zoom-inv', String(1 / f)) }
  h.toggleAttribute('data-css-zoom', fix)
}

/*
  getBoundingClientRect 是不是按 CSS zoom 返回放大后的数值（Chrome 128+、Firefox 126+、Safari 26.4+ 是）。
  放一个 10px、zoom 2 的隐藏方块量一下：新内核量出 20（html 已经放大时更大），老内核量出 10。只量一次
*/
let zoomedRectsCache: boolean | undefined
function zoomedRects() {
  if (zoomedRectsCache === undefined) {
    const d = document.createElement('div')
    d.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:10px;height:10px;zoom:2'
    document.documentElement.appendChild(d)
    zoomedRectsCache = d.getBoundingClientRect().width > 15
    d.remove()
  }
  return zoomedRectsCache
}

/** 网页端界面大小的 CSS zoom 倍数（桌面版、100% 是 1）。弹出层的 sideOffset / collisionPadding 是屏幕像素，乘上它才和界面里的间距一样大 */
export const uiZoom = () => (typeof document !== 'undefined' && parseFloat(document.documentElement.style.getPropertyValue('--ui-zoom'))) || 1

/** 把主题、缩放和紧凑模式应用到界面上。桌面版用 WebView 自己的缩放（文字更清楚），浏览器里用 CSS zoom */
const darkQuery = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null
darkQuery?.addEventListener('change', () => { if (state.theme === 'system') apply() })
/** 现在实际是不是深色 */
export const isDark = () => state.theme === 'dark' || (state.theme === 'system' && !!darkQuery?.matches)
// 一加载就套上主题、强调色，登录页也跟着变（缩放等界面出来再套）
if (typeof document !== 'undefined') {
  document.documentElement.classList.toggle('dark', isDark())
  setThemeColor(isDark())
  const a = ACCENTS.find((x) => x.id === state.accent)
  if (a && a.id !== 'rose') { document.documentElement.dataset.accent = a.id; document.documentElement.style.setProperty('--accent', a.hex) }
  document.documentElement.toggleAttribute('data-reduce-motion', state.reduceMotion)
  // 网页端的界面大小（CSS zoom）也一加载就套上：选手机 / 平板 / 电脑布局要按放大后的宽度算，晚了会先按没放大的档排一遍
  if (!isTauri && windowLabel() !== 'sharebar' && state.scale !== 100) cssZoom(state.scale / 100)
}

export function apply() {
  const root = document.documentElement
  root.toggleAttribute('data-compact', state.compact)
  root.classList.toggle('dark', isDark())
  setThemeColor(isDark())
  // 强调色：不是默认的樱粉就把 --accent 设上，其余几档颜色在 index.css 里从它算出来
  const accent = ACCENTS.find((a) => a.id === state.accent)
  if (accent && accent.id !== 'rose') { root.dataset.accent = accent.id; root.style.setProperty('--accent', accent.hex) }
  else { delete root.dataset.accent; root.style.removeProperty('--accent') }
  root.style.setProperty('--msg-size', `${state.fontSize}px`)
  root.toggleAttribute('data-reduce-motion', state.reduceMotion)
  const f = state.scale / 100
  // 共享小条的窗口大小是固定的（按 100% 排好的），界面缩放不套到它上面，不然展开的小条会超出窗口
  if (windowLabel() === 'sharebar') return
  if (isTauri) {
    import('@tauri-apps/api/webview').then(({ getCurrentWebview }) => getCurrentWebview().setZoom(f)).catch(() => cssZoom(f))
  } else {
    cssZoom(f)
  }
}

/** Ctrl + / Ctrl - / Ctrl 0 调整缩放（网页端不抢：这几个键是浏览器自己的缩放） */
export function bindZoomKeys() {
  if (!isTauri) return () => {}
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const i = SCALES.indexOf(state.scale)
    if (e.key === '=' || e.key === '+') { e.preventDefault(); setSettings({ scale: SCALES[Math.min(SCALES.length - 1, (i < 0 ? 2 : i) + 1)] }) }
    else if (e.key === '-') { e.preventDefault(); setSettings({ scale: SCALES[Math.max(0, (i < 0 ? 2 : i) - 1)] }) }
    else if (e.key === '0') { e.preventDefault(); setSettings({ scale: 100 }) }
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}
