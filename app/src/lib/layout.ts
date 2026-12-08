import { useSyncExternalStore } from 'react'
import { isTauri } from './native'
import { frameInset } from './frame'

/*
  三档宽度（见手机网页版设计方案）：
    phone   窄于 700：列表页 + 聊天页两层，底部标签栏
            手指设备的屏幕短边不到 500（手机横过来，宽 740–932、高 360–430）也算手机，不然电脑布局挤得没法用。
            看屏幕短边而不是窗口高度：安卓平板横屏弹出键盘时窗口会变矮，不能因此跳成手机布局；转屏也不改短边
    tablet  700–1099：电脑布局压窄，成员列表、搜索、置顶这些右侧面板点了才从右边滑出（盖在聊天上面）
    desktop 1100 以上：和桌面客户端一样
  布局只看排版宽度（窗口宽度 ÷ 界面大小，见下）；长按还是右键看输入方式（touch = 主要指针是手指），两件事分开判断。
  桌面版永远不算 phone（界面大小 150% 的最小窗口排版宽度只有 627，也还是电脑布局 + 抽屉）。
*/

export type Size = 'phone' | 'tablet' | 'desktop'

const touchQ = typeof matchMedia !== 'undefined' ? matchMedia('(pointer: coarse)') : null

/*
  排版宽度：窗口宽度 ÷ 「界面大小」。网页端的界面大小是给 html 加 CSS zoom，媒体查询看不到它，
  所以 1100 宽、150% 时实际只排得下 733 宽的东西；这里按实际排得下的宽度选档。
  桌面版用 WebView 自己的缩放，innerWidth 已经是缩放后的宽度（style.zoom 为空，除以 1）。
*/
const zoomOf = () => (typeof document !== 'undefined' && parseFloat(document.documentElement.style.zoom || '1')) || 1
// 桌面版窗口四周有一圈透明边（大圆角，lib/frame.ts），排得下的宽度要减掉它
const layoutWidth = () => (typeof window !== 'undefined' ? (window.innerWidth - 2 * frameInset()) / zoomOf() : 1280)
const smallScreen = () => typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 500
function read(): Size {
  const w = layoutWidth()
  if (!isTauri && (w < 700 || (touchQ?.matches && smallScreen()))) return 'phone'
  return w < 1100 ? 'tablet' : 'desktop'
}
/*
  比桌面版最小窗口（940）还窄：网页端平板竖屏，或者桌面版 / 网页端把界面大小调大以后。
  这时成员栏也改成抽屉（桌面版也一样），好友页、设置窗口这些收紧一点。
  html[data-narrow]（< 940）和 html[data-midw]（< 1040，好友页右栏收起）给 CSS 用，对应 Tailwind 的 narrow: / midw: 变体。
*/
let size = read()
let touch = !!touchQ?.matches
let narrow = layoutWidth() < 940
const subs = new Set<() => void>()
const paint = () => {
  const h = document.documentElement
  h.dataset.size = size
  h.toggleAttribute('data-touch', touch)
  h.toggleAttribute('data-narrow', narrow)
  h.toggleAttribute('data-midw', layoutWidth() < 1040)
}
const update = () => {
  // 双指放大页面时（Safari 会跟着改 innerWidth）不重选档，和下面算 --app-h 一样
  if (typeof window !== 'undefined' && window.visualViewport && Math.abs(window.visualViewport.scale - 1) > 0.01) return
  const s = read(), t = !!touchQ?.matches, n = layoutWidth() < 940
  if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-midw', layoutWidth() < 1040)
  if (s === size && t === touch && n === narrow) return
  size = s; touch = t; narrow = n
  paint()
  subs.forEach((f) => f())
}
if (typeof document !== 'undefined') {
  paint()
  // 窗口大小变了（拉窗口、转屏、折叠屏展开合上）或者界面大小变了（html 的 style.zoom）、窗口最大化 / 还原（html 的 maximized 类，透明边有没有）都重新选
  window.addEventListener('resize', update)
  // 双指放大着改了窗口宽度（或 iPad 放大着转屏），上面那次 update 被跳过了；放回 1 倍时 visualViewport 会 resize，补选一次
  window.visualViewport?.addEventListener('resize', update)
  new MutationObserver(update).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
}
touchQ?.addEventListener('change', update)

const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

/** 现在是哪一档 */
export const useSize = () => useSyncExternalStore(sub, () => size)
/** 是不是手机布局 */
export const usePhone = () => useSize() === 'phone'
/** 主要靠手指点（长按代替右键、回车换行） */
export const useTouch = () => useSyncExternalStore(sub, () => touch)
/** 排版宽度窄于 940（成员栏改抽屉的分界之一） */
export const useNarrowLayout = () => useSyncExternalStore(sub, () => narrow)
export const isPhone = () => size === 'phone'
export const isTouch = () => touch

/*
  手机浏览器弹出键盘：安卓 Chrome 靠 viewport 里的 interactive-widget=resizes-content 把页面变矮；
  iOS Safari 不变矮，只把页面往上推。这里按 visualViewport 的高度写 --app-h，根元素用它当高度，
  输入框就贴在键盘上面，标题栏也不会被推出屏幕。
*/
if (!isTauri && typeof window !== 'undefined' && window.visualViewport) {
  const vv = window.visualViewport
  const fit = () => {
    // 双指放大页面时 visualViewport 会变小，那不是键盘，不跟着变
    if (Math.abs(vv.scale - 1) > 0.01) return
    // 「界面大小」不是 100% 时网页端用 CSS zoom（lib/settings.ts），根元素的像素会再乘一次缩放，这里先除掉
    const zoom = parseFloat(document.documentElement.style.zoom || '1') || 1
    const h = `${Math.round(vv.height / zoom)}px`
    // 值没变不写（写 style 会触发下面的 MutationObserver，又回到这里）
    if (document.documentElement.style.getPropertyValue('--app-h') !== h) document.documentElement.style.setProperty('--app-h', h)
    // iOS 会把整页往上滚来露出输入框；页面本身不滚，滚回去
    if (window.scrollY) window.scrollTo(0, 0)
  }
  vv.addEventListener('resize', fit)
  vv.addEventListener('scroll', fit)
  // 改了「界面大小」（html 的 style.zoom）也要重算
  new MutationObserver(fit).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
  fit()
}

