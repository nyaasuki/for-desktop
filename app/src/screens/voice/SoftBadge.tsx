/*
  共享画面在用软件编码（显卡编不了、协商不上或者硬件编码器没起来）时的小感叹号。
  放在共享 / 更多按钮的右上角（和原来小红点同一个角，离边 4px：1.25、1.5 倍缩放下都落在整像素上），代替小红点；按钮要是 relative（Key 是）。
  SVG 画的：12×12 的圆里一竖一点，按几何中心摆，高分屏缩放下也不会出现文字基线带来的半像素偏移。
*/
export function SoftBadge() {
  return (
    <svg aria-hidden viewBox="0 0 12 12" className="pointer-events-none absolute top-1 right-1 size-3 text-warn">
      <circle cx="6" cy="6" r="6" fill="currentColor" />
      <rect x="5.25" y="2.3" width="1.5" height="4.5" rx="0.75" fill="var(--color-warn-soft)" />
      <circle cx="6" cy="8.9" r="0.85" fill="var(--color-warn-soft)" />
    </svg>
  )
}

/** 按钮提示（悬停时的小气泡）里的短说明 */
export const SOFT_SHORT = '正在用软件编码'
/** 面板里的完整说明 */
export const SOFT_LONG = '共享画面正在用软件编码：这台电脑的显卡编不了，或者硬件编码没起来。会多占一些 CPU，被共享的软件可能变卡。'
