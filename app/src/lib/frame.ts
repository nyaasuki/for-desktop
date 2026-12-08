import { isTauri } from './native'

/*
  桌面版主窗口的大圆角（照原型：整个窗口四角 30 的圆角，外面一圈柔和投影）。
  Windows 自己给无边框窗口的圆角只有 8，改不大，所以主窗口做成透明的，圆角和投影都由页面画：
    - html.framed：body 用 clip-path 裁成离窗口边 FRAME 的圆角矩形（fixed 的弹窗、遮罩也一起被裁，不会画到圆角外面），
      #root 往里缩 FRAME，投影画在 html::before 上（在 body 后面，不被裁）。样式在 index.css。
    - 外面那一圈透明边照样收鼠标（Tauri 的透明窗口不点穿），按下就当拖窗口边改大小。
    - 最大化、全屏时去掉这一圈和圆角（html.maximized），贴满屏幕。
  只在桌面版主窗口生效；网页端、通知小窗、共享小条、游戏覆盖层不走这里。
*/

/** 透明边的宽度（CSS 像素），和 index.css 里的 --frame 一致。取 4 的倍数：125%、150%、175% 缩放下都落在整像素上 */
export const FRAME = 12
/** 角上多大一块按下算斜着拉 */
const CORNER = 22

const root = () => document.documentElement

/** 现在页面四周空出来的宽度：有圆角时是 FRAME，最大化、网页端是 0 */
export function frameInset() {
  if (typeof document === 'undefined') return 0
  const h = root()
  return h.classList.contains('framed') && !h.classList.contains('maximized') ? FRAME : 0
}

type Dir = 'North' | 'South' | 'East' | 'West' | 'NorthEast' | 'NorthWest' | 'SouthEast' | 'SouthWest'
const CURSOR: Record<Dir, string> = { North: 'n', South: 's', East: 'e', West: 'w', NorthEast: 'ne', NorthWest: 'nw', SouthEast: 'se', SouthWest: 'sw' }

/** 指针在透明边上的哪个方向（不在透明边上就是 null） */
function edgeAt(e: PointerEvent): Dir | null {
  if (e.target !== root() || !frameInset()) return null
  const w = window.innerWidth, h = window.innerHeight
  const x = e.clientX, y = e.clientY
  const n = y < CORNER, s = y > h - CORNER, west = x < CORNER, east = x > w - CORNER
  if (n && west) return 'NorthWest'
  if (n && east) return 'NorthEast'
  if (s && west) return 'SouthWest'
  if (s && east) return 'SouthEast'
  if (y < FRAME) return 'North'
  if (y > h - FRAME) return 'South'
  if (x < FRAME) return 'West'
  if (x > w - FRAME) return 'East'
  return null
}

export function installFrame() {
  if (!isTauri) return
  const h = root()
  h.classList.add('framed')
  void (async () => {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const w = getCurrentWindow()
    const sync = async () => {
      const full = await w.isMaximized().catch(() => false) || await w.isFullscreen().catch(() => false)
      h.classList.toggle('maximized', full)
    }
    await sync()
    void w.onResized(() => { void sync() })
    document.addEventListener('pointermove', (e) => {
      const d = edgeAt(e)
      if (d) h.dataset.edge = CURSOR[d]; else delete h.dataset.edge
    }, { passive: true })
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const d = edgeAt(e)
      if (!d) return
      e.preventDefault()
      void w.startResizeDragging(d)
    })
  })()
}
