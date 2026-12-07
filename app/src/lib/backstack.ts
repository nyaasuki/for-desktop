import { useEffect, useRef } from 'react'
import { isWeb } from './native'
import { isPhone } from './layout'

/*
  手机上每弹一个面板（长按菜单、底部面板）记一条浏览器历史：安卓返回键、iPhone 右划返回、页面上的返回按钮
  都是先关面板，再退页面。
  - 面板打开：pushState 一条（地址不变）；按了返回（popstate）就关掉最上面那个面板
  - 面板自己关掉（点了遮罩、选了一项）：如果那条历史还在最上面，history.back() 把它退掉，这次 popstate 不算导航
  Shell 的地址栏同步先问 consumedPop()：是面板的就不当成换页面。
*/

type Entry = { id: number; close: () => void; path: string }
const stack: Entry[] = []
let seq = 0
/** 自己调 history.back() 退掉面板那条历史的次数（还没等到 popstate 的） */
let selfBack = 0
let consumed = false

if (isWeb && typeof window !== 'undefined') {
  // 模块加载时就注册，排在 Shell 的监听前面
  window.addEventListener('popstate', () => {
    consumed = false
    if (selfBack > 0) { selfBack--; consumed = true; return }
    const top = stack.pop()
    if (top) { consumed = true; top.close() }
  })
}

/** 刚才那次 popstate 是不是关面板用掉的（Shell 用来跳过） */
export const consumedPop = () => consumed

function push(close: () => void): number {
  const id = ++seq
  stack.push({ id, close, path: location.pathname })
  history.pushState({ ...(history.state ?? {}), overlay: id }, '')
  return id
}

function drop(id: number) {
  const i = stack.findIndex((e) => e.id === id)
  if (i < 0) return // 已经被返回键关掉了
  const [e] = stack.splice(i, 1)
  // 期间换了页面（面板里点了个频道）：那条历史已经不在最上面，不去动它
  if (i === stack.length && location.pathname === e.path && history.state?.overlay === id) { selfBack++; history.back() }
}

/** 面板开着时占一条历史，返回键关掉它。只在手机布局的网页端生效 */
export function useBackClose(open: boolean, close: () => void) {
  const ref = useRef(close)
  ref.current = close
  useEffect(() => {
    if (!open || !isWeb || !isPhone()) return
    const id = push(() => ref.current())
    return () => drop(id)
  }, [open])
}
