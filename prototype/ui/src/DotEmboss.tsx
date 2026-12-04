import { useEffect, useRef } from 'react'

/*
  点阵光影掠过：点的位置固定，每个点是一颗小凸点。
  一束光从左上斜向右下扫过，靠近光的点凸起更高、高光散开、投影拉长。
*/
const GAP = 9

export function DotEmboss({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current!
    const ctx = cv.getContext('2d')!
    let w = 0, h = 0, cols = 0, rows = 0, ox = 0, oy = 0, raf = 0
    const resize = () => {
      const r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2)
      w = r.width; h = r.height
      cv.width = Math.round(w * d); cv.height = Math.round(h * d)
      ctx.setTransform(d, 0, 0, d, 0, 0)
      cols = Math.floor(w / GAP); rows = Math.floor(h / GAP)
      ox = (w - (cols - 1) * GAP) / 2; oy = (h - (rows - 1) * GAP) / 2
    }
    const ro = new ResizeObserver(resize); ro.observe(cv); resize()
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const t0 = performance.now()
    const draw = (now: number) => {
      const t = reduce ? 1.6 : (now - t0) / 1000
      ctx.clearRect(0, 0, w, h)
      const s = (t * 0.3 + 0.3) % 1.6 - 0.3
      const lx = s * w, ly = -0.45 * h + s * 1.9 * h
      const R = Math.max(w, h) * 0.36
      for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
        const x = ox + q * GAP, y = oy + r * GAP
        const dx = x - lx, dy = y - ly, d = Math.hypot(dx, dy) || 1
        const lift = Math.exp(-(d * d) / (2 * R * R * 0.32))
        const ux = dx / d, uy = dy / d, lean = Math.min(1, d / R)
        const rad = 1.45 + lift * 1.55
        if (lift < 0.03) {
          ctx.fillStyle = 'rgba(224,86,122,0.2)'
          ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.2832); ctx.fill()
          continue
        }
        const so = 0.5 + lift * 2.8, sr = rad * (1.05 + lift * 0.45)
        const sh = ctx.createRadialGradient(x + ux * so, y + uy * so, 0, x + ux * so, y + uy * so, sr)
        sh.addColorStop(0, `rgba(110,35,55,${lift * 0.3})`); sh.addColorStop(1, 'rgba(110,35,55,0)')
        ctx.fillStyle = sh; ctx.beginPath(); ctx.arc(x + ux * so, y + uy * so, sr, 0, 6.2832); ctx.fill()
        const hx = x - ux * rad * 0.5 * lean, hy = y - uy * rad * 0.5 * lean, a = 0.2 + lift * 0.8
        const body = ctx.createRadialGradient(hx, hy, 0, x, y, rad)
        body.addColorStop(0, `rgba(240,130,158,${a})`); body.addColorStop(1, `rgba(196,52,92,${a})`)
        ctx.fillStyle = body; ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.2832); ctx.fill()
        const hr = rad * (0.35 + lift * 0.75)
        const hl = ctx.createRadialGradient(hx, hy, 0, hx, hy, hr)
        hl.addColorStop(0, `rgba(255,255,255,${lift * 0.95})`)
        hl.addColorStop(0.45, `rgba(255,255,255,${lift * 0.45})`)
        hl.addColorStop(1, 'rgba(255,255,255,0)')
        ctx.fillStyle = hl; ctx.beginPath(); ctx.arc(hx, hy, hr, 0, 6.2832); ctx.fill()
      }
      if (!reduce) raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); ro.disconnect() }
  }, [])
  return <canvas ref={ref} className={className} />
}
