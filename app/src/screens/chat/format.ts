import type { CSSProperties } from 'react'

/** 消息旁边的小时间 */
export const clock = (d: Date) => d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })

/** 名字颜色：身份组颜色可能是 CSS 渐变 */
export function nameStyle(colour?: string): CSSProperties | undefined {
  if (!colour) return undefined
  if (colour.includes('gradient')) return { backgroundImage: colour, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }
  return { color: colour }
}
