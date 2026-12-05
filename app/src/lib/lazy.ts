import { useState } from 'react'

/*
  不常用的大窗口（设置、服务器设置、频道权限）用 React.lazy 单独打包，第一次打开时才加载。
  useOnce：第一次 open 变成 true 之后一直是 true，之后窗口保持挂载，关闭动画照常。
*/
export function useOnce(open: boolean) {
  const [once, setOnce] = useState(open)
  if (open && !once) setOnce(true)
  return once || open
}
