/*
  居中弹窗对齐到整设备像素（.dlg-center 和 .dlg-top，见 index.css）。
  inset:0 + margin:auto 居中时，窗口和弹窗的高度差是奇数（窗口内部高 601、弹窗 460），或者弹窗高宽是百分比
  （设置窗口 88% 高），弹窗左上角就落在半个像素上（top 141.5）：内核只把带底色的框、svg 对齐到设备像素，
  里面的文字、图片、阴影跟着小数位置画，125% / 150% 缩放下整个弹窗发虚。
  这里量出弹窗离最近的整设备像素差多少，写进 --snap-x / --snap-y，index.css 把它同时加到 top 和 bottom
  （left 和 right）上，整个弹窗平移这么多，大小不变（最多半个设备像素）。不能用 translate，理由同 ui.tsx 的 usePixelSnap。
  弹窗是 Base UI 挂到 body 下的 portal，到处都有（设置、服务器设置、确认框、裁剪……），所以不在每个弹窗上挂 hook，
  而是全局盯着：新出现的 .dlg-center / .dlg-top 加进来，弹窗大小、窗口大小、缩放（桌面版 WebView 缩放改的是 devicePixelRatio，
  网页端界面大小改的是 html 的 zoom）变了就重算。
*/
import { uiZoom } from './settings'

const SEL = '.dlg-center, .dlg-top'
const live = new Set<HTMLElement>()
// 已经写进去的偏移（弹窗自己的 CSS 像素），量位置时先减掉
const applied = new WeakMap<HTMLElement, [number, number]>()
let raf = 0

function snap(el: HTMLElement) {
  const d = window.devicePixelRatio || 1
  const z = uiZoom()
  const cs = getComputedStyle(el)
  const w = parseFloat(cs.width), h = parseFloat(cs.height)
  if (!w || !h) return
  // 弹窗开关时有 scale 动画（以中心为原点），所以用中心点和不受 transform 影响的宽高倒推出左上角
  const r = el.getBoundingClientRect()
  const [ax, ay] = applied.get(el) ?? [0, 0]
  const x = r.left + r.width / 2 - (w * z) / 2 - ax * z
  const y = r.top + r.height / 2 - (h * z) / 2 - ay * z
  const nx = round((Math.round(x * d) / d - x) / z), ny = round((Math.round(y * d) / d - y) / z)
  if (Math.abs(nx - ax) < 1e-3 && Math.abs(ny - ay) < 1e-3) return
  applied.set(el, [nx, ny])
  if (nx) el.style.setProperty('--snap-x', `${nx}px`); else el.style.removeProperty('--snap-x')
  if (ny) el.style.setProperty('--snap-y', `${ny}px`); else el.style.removeProperty('--snap-y')
}

// 去掉浮点尾巴（0.30000000000000004px），值本身最多半个设备像素
const round = (v: number) => Math.round(v * 1e4) / 1e4

function snapAll() {
  raf = 0
  for (const el of live) {
    if (!el.isConnected) { forget(el); continue }
    snap(el)
  }
}
const later = () => { if (!raf) raf = requestAnimationFrame(snapAll) }

const ro = new ResizeObserver(later)
function track(el: HTMLElement) {
  if (live.has(el)) return
  live.add(el)
  ro.observe(el)
  snap(el)
}
function forget(el: HTMLElement) {
  live.delete(el)
  ro.unobserve(el)
}

function scan(node: Node) {
  if (!(node instanceof HTMLElement)) return
  if (node.matches(SEL)) track(node)
  for (const el of node.querySelectorAll<HTMLElement>(SEL)) track(el)
}

let started = false
export function startDialogSnap() {
  if (started || typeof ResizeObserver === 'undefined') return
  started = true
  scan(document.body)
  new MutationObserver((records) => {
    let removed = false
    for (const m of records) {
      for (const n of m.addedNodes) scan(n)
      if (m.removedNodes.length) removed = true
    }
    if (removed && live.size) for (const el of live) if (!el.isConnected) forget(el)
  }).observe(document.body, { childList: true, subtree: true })
  window.addEventListener('resize', later)
  // 网页端界面大小：html 的 style（zoom）变了
  new MutationObserver(later).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  // 桌面版缩放、拖到另一块缩放不同的屏幕：devicePixelRatio 变了
  let mq: MediaQueryList | undefined
  const watchDpr = () => {
    mq?.removeEventListener('change', onDpr)
    mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    mq.addEventListener('change', onDpr)
  }
  const onDpr = () => { watchDpr(); later() }
  watchDpr()
}
