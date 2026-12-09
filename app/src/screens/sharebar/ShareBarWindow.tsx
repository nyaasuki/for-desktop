import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useNow } from '../../ui'
import { MORPH_MS, ShareIsland, type IslandSizes, type ShareBarState, type Size } from './ShareBarView'
// 加载设置模块就会套上和主窗口一样的深浅色、强调色
import '../../lib/settings'

/*
  共享小条窗口的整个页面：透明底，只听主窗口推过来的 sharebar-state。
  一出来是展开的，3 秒后自己收成小圆点（红点 + 时长），点一下再展开；展开后 3 秒没碰它又收起。
  窗口大小固定（Rust 按展开最宽的样子留够，摆在屏幕顶部正中），展开↔收起的伸缩动画全在窗口里做，窗口本身不动。
  窗口里小条以外的透明地方要让鼠标穿过去：把小条占的区域（含阴影）告诉 Rust（sharebar_hit），Rust 把窗口裁成那一块。
  变大时先报大区域、等裁好了再开始动画；变小时等动画做完再报小区域。这样区域总盖得住小条，不会把正在变的小条裁掉。
*/

type Pushed = Omit<ShareBarState, 'collapsed'>
const AUTO_COLLAPSE = 3000
// 小条四周留给阴影的透明边（CSS 像素）：上 4，左右 10，下 16；回弹多出来的几像素也在这里面
const PAD = { top: 4, side: 10, bottom: 16 }

const isTauri = () => '__TAURI_INTERNALS__' in window

/** 告诉 Rust 小条现在占哪一块（含阴影），这块以外鼠标穿过去 */
function hit(z: Size): Promise<unknown> {
  if (!isTauri()) return Promise.resolve()
  const width = z.w + PAD.side * 2, height = PAD.top + z.h + PAD.bottom
  const x = (window.innerWidth - z.w) / 2 - PAD.side
  return import('@tauri-apps/api/core').then(({ invoke }) => invoke('sharebar_hit', { x, y: 0, width, height })).catch(() => {})
}

function Root() {
  const [s, setS] = useState<Pushed | null>(() => (window as { __sharebarDemo?: Pushed }).__sharebarDemo ?? null)
  const [collapsed, setCollapsed] = useState(false)
  const [hover, setHover] = useState(false)
  const now = useNow(1000)
  // 画出来的样子：展开时要等区域裁大了才变，所以和 collapsed 分开
  const [shown, setShown] = useState(false)
  const [sizes, setSizes] = useState<IslandSizes | null>(null)
  const onSizes = useCallback((z: IslandSizes) => setSizes(z), [])

  useEffect(() => {
    let off: (() => void) | undefined
    let dead = false
    let got = false
    let timer: ReturnType<typeof setTimeout> | undefined
    if ('__TAURI_INTERNALS__' in window) {
      Promise.all([import('@tauri-apps/api/event'), import('@tauri-apps/api/core')]).then(async ([{ listen }, { invoke }]) => {
        const un = await listen<Pushed>('sharebar-state', (e) => { got = true; setS(e.payload) })
        if (dead) { un(); return }
        off = un
        const ask = () => { if (dead || got) return; invoke('sharebar_ready').catch(() => {}); timer = setTimeout(ask, 1000) }
        ask()
      }).catch((e) => console.error('[sharebar]', e))
    }
    return () => { dead = true; clearTimeout(timer); off?.() }
  }, [])

  // 多窗口顺序切换：换了窗口（「已切换到」）、开始等窗口时自己展开一下，让人看到；3 秒后照常收起
  const phase = s?.chain?.phase
  const index = s?.chain?.index
  // 每次「要人看一眼」加一，收起的计时从这时重新算（只认展开的那一下，主窗口之后再推状态不会把计时拖长）
  const [poke, setPoke] = useState(0)
  useEffect(() => {
    if (phase === 'switched' || phase === 'waiting') { setCollapsed(false); setPoke((n) => n + 1) }
  }, [phase, index])

  // 展开着、鼠标不在上面：3 秒后收起
  const has = !!s
  useEffect(() => {
    if (!has || collapsed || hover) return
    const t = setTimeout(() => setCollapsed(true), AUTO_COLLAPSE)
    return () => clearTimeout(t)
  }, [has, collapsed, hover, poke])

  // 裁能点的区域，和画出来的样子按顺序来（见文件开头）
  const fw = sizes?.full.w, fh = sizes?.full.h, dw = sizes?.dot.w, dh = sizes?.dot.h
  useEffect(() => {
    if (fw == null || fh == null || dw == null || dh == null) return
    let dead = false
    if (!collapsed) {
      hit({ w: fw, h: fh }).then(() => { if (!dead) setShown(false) })
      return () => { dead = true }
    }
    setShown(true)
    const t = setTimeout(() => void hit({ w: dw, h: dh }), MORPH_MS + 80)
    return () => clearTimeout(t)
  }, [collapsed, fw, fh, dw, dh])

  if (!s) return null
  const stop = () => import('@tauri-apps/api/core').then(({ invoke }) => invoke('sharebar_action', { action: 'stop' })).catch(() => {})
  return (
    // 小条贴着上边（留 4 给阴影）水平居中；窗口宽度和小条宽度的物理像素都是偶数，居中正好落在整像素上。
    // 下边一定要留出阴影那 16：html/body/#root 是 overflow: hidden、高度跟内容走，不留的话阴影被切掉
    <div className="flex w-full justify-center" style={{ paddingTop: PAD.top, paddingBottom: PAD.bottom }}>
      <ShareIsland s={{ ...s, collapsed: shown }} now={now} collapsed={shown} onStop={stop} onToggle={() => setCollapsed((c) => !c)}
        onSizes={onSizes} onHover={setHover} />
    </div>
  )
}

/** 独立的透明小窗口四周给投影留的位置是按浅投影定的：这里不用加重的那层（不然被窗口边切出直边） */
const NO_DEPTH = ' :root, :root.dark, .dark { --raised-depth: 0 0 #0000 !important; --well-depth: 0 0 #0000 !important; --lcd-depth: 0 0 #0000 !important; }'

export function mountShareBar(el: HTMLElement) {
  const css = document.createElement('style')
  css.textContent = 'html, body, #root { background: transparent !important; overflow: hidden; user-select: none; height: auto; }' + NO_DEPTH
  document.head.appendChild(css)
  document.title = 'Stoat 正在共享'
  createRoot(el).render(<StrictMode><Root /></StrictMode>)
}
