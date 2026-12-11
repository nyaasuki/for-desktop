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

/*
  面板自己关掉时要退掉它那条历史，但不能马上退：history.back() 是异步的，同一轮里紧接着如果又有一次 pushState
  （换成另一个面板，或者 Shell 换了地址），会被这次后退冲掉，历史就错位了。
  所以先记成「待退」，这一轮的 effect 都跑完再看：那条历史还在最上面才退。
  同一轮里有人要新记一条历史（takeOver），就直接把待退的那条让给它（replaceState），不退也不再新记。
*/
const pending = new Set<number>()

/** 当前这条历史是某个刚关掉、还没退掉的面板的：交给调用的人改写（返回 true），不再退它 */
export function takeOver(): boolean {
  const cur = history.state?.overlay as number | undefined
  if (cur === undefined || !pending.has(cur)) return false
  pending.delete(cur)
  return true
}

function push(close: () => void): number {
  const id = ++seq
  stack.push({ id, close, path: location.pathname })
  const state = { ...(history.state ?? {}), overlay: id }
  if (takeOver()) history.replaceState(state, '')
  else history.pushState(state, '')
  return id
}

function drop(id: number) {
  const i = stack.findIndex((e) => e.id === id)
  if (i < 0) return // 已经被返回键关掉了
  stack.splice(i, 1)
  pending.add(id)
  setTimeout(() => {
    if (!pending.delete(id)) return // 被新面板或新地址接手了
    if (history.state?.overlay === id) { selfBack++; history.back() }
  }, 0)
}

/**
 * 面板开着时占一条历史，返回键关掉它。只在网页端生效；默认只管手机布局，anySize 时平板/电脑宽度也管（右边滑出的抽屉）。
 * 按了返回但面板没关（比如先问一句「确定不填了？」）：那条历史已经用掉了，改一下 rearm 就重新占一条，
 * 不然再按返回就把底下的页面退走了。
 */
export function useBackClose(open: boolean, close: () => void, anySize = false, rearm = 0) {
  const ref = useRef(close)
  ref.current = close
  useEffect(() => {
    if (!open || !isWeb || (!anySize && !isPhone())) return
    const id = push(() => ref.current())
    return () => drop(id)
  }, [open, rearm])
}
