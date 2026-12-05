import { useEffect, useRef } from 'react'

/*
  点阵随机闪烁：点的位置固定，每个点按各自的节奏随机亮起又熄灭，亮的时候稍微变大。
*/
const GAP = 7

export function DotTwinkle({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current!
    const ctx = cv.getContext('2d')!
    let w = 0, h = 0, cols = 0, rows = 0, ox = 0, oy = 0, raf = 0
    let seeds = new Float32Array(0)
    const resize = () => {
      // 用 offsetWidth/Height：不受外层缩放动画（transform）影响，画布始终按真实尺寸绘制
      const d = Math.min(window.devicePixelRatio || 1, 2)
      w = cv.offsetWidth; h = cv.offsetHeight
      cv.width = Math.round(w * d); cv.height = Math.round(h * d)
      ctx.setTransform(d, 0, 0, d, 0, 0)
      cols = Math.floor(w / GAP); rows = Math.floor(h / GAP)
      ox = (w - (cols - 1) * GAP) / 2; oy = (h - (rows - 1) * GAP) / 2
      seeds = new Float32Array(cols * rows * 2)
      for (let i = 0; i < seeds.length; i += 2) { seeds[i] = Math.random() * 6.28; seeds[i + 1] = 0.6 + Math.random() * 1.6 }
    }
    const ro = new ResizeObserver(resize); ro.observe(cv); resize()
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const t0 = performance.now()
    // 点的颜色跟着强调色（设置 → 外观）走；隔一会儿重读一次，换了颜色不用重进语音
    let colour = '', readAt = -1e9
    const draw = (now: number) => {
      if (now - readAt > 500) { colour = getComputedStyle(cv).getPropertyValue('--color-rose').trim() || '#e0567a'; readAt = now }
      const t = reduce ? 1 : (now - t0) / 1000
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = colour
      let i = 0
      for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++, i += 2) {
        const b = Math.max(0, Math.sin(t * seeds[i + 1] * 2 + seeds[i])) ** 6
        ctx.globalAlpha = 0.16 + b * 0.8
        ctx.beginPath(); ctx.arc(ox + q * GAP, oy + r * GAP, 1.0 + b * 1.1, 0, 6.2832); ctx.fill()
      }
      ctx.globalAlpha = 1
      if (!reduce) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); ro.disconnect() }
  }, [])
  return <canvas ref={ref} className={className} />
}
