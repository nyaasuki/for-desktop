import { useEffect, useState } from 'react'
import { createComputed, createRoot, untrack } from 'solid-js'

/**
 * 把 stoat.js（Solid signal）里的数据变成 React state。
 * fn 里读到的 signal 一变，组件就重新渲染。fn 应该返回「纯数据快照」（字符串、数字、普通对象/数组），
 * 不要直接返回 stoat.js 的类实例，否则实例内部字段变了 React 也看不出来。
 */
export function useSnapshot<T>(fn: () => T, deps: unknown[] = []): T {
  const [value, setValue] = useState<T>(() => untrack(fn))
  useEffect(
    () =>
      createRoot((dispose) => {
        createComputed(() => {
          const next = fn()
          setValue(() => next)
        })
        return dispose
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps,
  )
  return value
}
