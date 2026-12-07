import { useSyncExternalStore } from 'react'
import { isTauri } from './native'

/*
  三档宽度（见手机网页版设计方案）：
    phone   窄于 700：列表页 + 聊天页两层，底部标签栏
    tablet  700–1099：电脑布局压窄，成员列表、搜索、置顶这些右侧面板点了才从右边滑出（盖在聊天上面）
    desktop 1100 以上：和桌面客户端一样
  布局只看窗口宽度；长按还是右键看输入方式（touch = 主要指针是手指），两件事分开判断。
  桌面版最小窗口 940，不会进手机布局；保险起见桌面版永远不算 phone。
*/

export type Size = 'phone' | 'tablet' | 'desktop'

const phoneQ = typeof matchMedia !== 'undefined' ? matchMedia('(max-width: 699.98px)') : null
const tabletQ = typeof matchMedia !== 'undefined' ? matchMedia('(max-width: 1099.98px)') : null
const touchQ = typeof matchMedia !== 'undefined' ? matchMedia('(pointer: coarse)') : null

function read(): Size {
  if (!isTauri && phoneQ?.matches) return 'phone'
  return tabletQ?.matches ? 'tablet' : 'desktop'
}
let size = read()
let touch = !!touchQ?.matches
const subs = new Set<() => void>()
const update = () => {
  const s = read(), t = !!touchQ?.matches
  if (s === size && t === touch) return
  size = s; touch = t
  document.documentElement.dataset.size = size
  document.documentElement.toggleAttribute('data-touch', touch)
  subs.forEach((f) => f())
}
if (typeof document !== 'undefined') {
  document.documentElement.dataset.size = size
  document.documentElement.toggleAttribute('data-touch', touch)
}
phoneQ?.addEventListener('change', update)
tabletQ?.addEventListener('change', update)
touchQ?.addEventListener('change', update)

const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

/** 现在是哪一档 */
export const useSize = () => useSyncExternalStore(sub, () => size)
/** 是不是手机布局 */
export const usePhone = () => useSize() === 'phone'
/** 主要靠手指点（长按代替右键、回车换行） */
export const useTouch = () => useSyncExternalStore(sub, () => touch)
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
  new MutationObserver(fit).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  fit()
}

/*
  窄于 940：桌面版最小窗口就是 940，电脑布局里有些地方（输入框占位字、好友页第三栏）按 940 设计，
  网页端平板竖屏会比它窄。只有网页端会进来。
*/
const narrowQ = typeof matchMedia !== 'undefined' ? matchMedia('(max-width: 939.98px)') : null
const subNarrow = (f: () => void) => { narrowQ?.addEventListener('change', f); return () => narrowQ?.removeEventListener('change', f) }
export const useNarrow = () => useSyncExternalStore(subNarrow, () => !!narrowQ?.matches)
