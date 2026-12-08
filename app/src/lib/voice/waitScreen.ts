/*
  直播的等待画面（多窗口顺序切换时排着的都关了 / 只共享一个窗口时窗口关了）：发送端画进视频，观众直接看到。

  样子和客户端一致：深色底上一层很淡的点阵（像 .lcd / .dots-ink），中间窗口图标的方块、两行字，
  下面一排强调色的小点从左到右依次亮起（像 DotWave / 加载点阵）。只有小点会动（用户 12-08 看效果图后去掉了图标后面的呼吸柔光）。

  为了不让码率暴涨、画面不糊：
  - 会动的只有小点那一窄条，背景点阵、图标和字每次都一样，编码器几乎不用花码率；
  - 不做满屏闪烁的点阵（满屏细小的变化最费码率，画面会糊成一片）。
  帧率：
  - 30 帧档按 15 帧画（够顺，省一半 CPU 和码率），小点平滑地亮起、熄灭；
  - 原画5FPS 档按 5 帧画，小点改成「一帧亮一个」的步进，节奏本身就是一格一格的，看起来是故意的而不是卡；
*/

export type WaitWhy = 'closed' | 'minimized' | 'unusable'

/** 等待画面上的两行字 */
export const WAIT_TEXT: Record<WaitWhy, [string, string]> = {
  closed: ['窗口关了', '重新打开后会自动继续'],
  minimized: ['窗口最小化了', '还原后会自动继续'],
  unusable: ['暂时看不到这个窗口', '恢复后会自动继续'],
}

/** 画等待画面的帧率：30 帧档画 15 帧，5 帧档画 5 帧 */
export const waitFps = (fps: number) => (fps <= 5 ? 5 : 15)

const DOTS = 7
const BG = '#1b1a19'
const ICON_RECT = 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z'
const ICON_LINES = 'M14 4v4M18 4v4M2 8h20'
const FONT = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif'

/** 强调色（设置 → 外观里选的），读不到用默认的樱粉 */
function accent(): [number, number, number] {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--color-rose').trim()
    const c = new OffscreenCanvas(1, 1).getContext('2d')!
    c.fillStyle = v || '#e8547f'
    c.fillRect(0, 0, 1, 1)
    const [r, g, b] = c.getImageData(0, 0, 1, 1).data
    return [r, g, b]
  } catch {
    return [232, 84, 127]
  }
}

export type WaitScreen = {
  canvas: OffscreenCanvas
  /** 画第 n 帧（t = 从开始等待算起的毫秒） */
  draw: (t: number, n: number) => void
}

/** 按画面大小建一张等待画面。step = 5 帧档（小点一帧亮一个） */
export function waitScreen(width: number, height: number, why: WaitWhy, step: boolean): WaitScreen {
  const [title, sub] = WAIT_TEXT[why]
  const [ar, ag, ab] = accent()
  const rgba = (a: number) => `rgba(${ar},${ag},${ab},${a.toFixed(3)})`
  /*
    按高度定比例（810 高时图标底 96、标题 34、小字 26）；很窄很高的画面再按宽度封顶，小字不贴边。
    封顶按宽 ÷ 480：最宽的一行字（10 个字 × 26）最多占画面宽的 54%，竖屏、窄画面里小字也不会小到看不清
  */
  const u = Math.min(height / 810, width / 480)
  const cx = width / 2
  // 整组内容以前按画面正中排，下面多了一排小点、上面没跟着让，看起来偏下（1080p 上边空 417、下边空 324）。
  // 整体上移 32u：只看亮的图标线条、字和小点时上下几乎一样（差 3u），把很淡的方块外框算进去时略偏上
  const cy = height / 2 - 32 * u
  const box = 96 * u
  const boxY = cy - 122 * u
  const iconCy = boxY + box / 2
  const dotY = cy + 158 * u
  const gap = 18 * u, r0 = 3.6 * u

  // 不动的底：底色、淡点阵（中间亮、四周渐隐）
  const still = new OffscreenCanvas(width, height)
  const s = still.getContext('2d')!
  s.fillStyle = BG
  s.fillRect(0, 0, width, height)
  const pitch = Math.max(6, Math.round(14 * u))
  const dotR = Math.max(0.8, 1.15 * u)
  const reach = Math.hypot(width / 2, height / 2)
  for (let y = (height % pitch) / 2; y < height; y += pitch) {
    for (let x = (width % pitch) / 2; x < width; x += pitch) {
      // 点阵的渐隐还是以画面正中为圆心
      const d = Math.hypot(x - cx, y - height / 2) / reach
      const a = 0.075 * Math.max(0, 1 - d * 1.15) ** 1.6
      if (a < 0.006) continue
      s.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`
      s.beginPath()
      s.arc(x, y, dotR, 0, Math.PI * 2)
      s.fill()
    }
  }

  // 图标方块和字：不动，直接画在底上
  s.textAlign = 'center'
  s.textBaseline = 'middle'
  s.fillStyle = '#f5f5f4'
  s.font = `700 ${Math.round(34 * u)}px ${FONT}`
  s.fillText(title, cx, cy + 28 * u)
  s.fillStyle = '#a8a29e'
  s.font = `400 ${Math.round(26 * u)}px ${FONT}`
  s.fillText(sub, cx, cy + 98 * u)
  s.fillStyle = '#2a2928'
  s.beginPath()
  s.roundRect(cx - box / 2, boxY, box, box, 28 * u)
  s.fill()
  s.strokeStyle = 'rgba(255,255,255,0.07)'
  s.lineWidth = Math.max(1, u)
  s.stroke()
  const scale = 2 * u
  s.save()
  s.translate(cx - 12 * scale, iconCy - 12 * scale)
  s.scale(scale, scale)
  s.strokeStyle = '#d6d3d1'
  s.lineWidth = 1.75
  s.lineCap = 'round'
  s.lineJoin = 'round'
  s.stroke(new Path2D(ICON_RECT))
  s.stroke(new Path2D(ICON_LINES))
  s.restore()

  // 会动的只有小点这一窄条：每帧先把这条恢复成底，再画小点
  const x0 = cx - ((DOTS - 1) * gap) / 2
  const pad = r0 * 1.22 + 2
  const dirty = {
    x: Math.max(0, Math.floor(x0 - pad)), y: Math.max(0, Math.floor(dotY - pad)),
    w: 0, h: 0,
  }
  dirty.w = Math.min(width, Math.ceil(x0 + (DOTS - 1) * gap + pad)) - dirty.x
  dirty.h = Math.min(height, Math.ceil(dotY + pad)) - dirty.y

  const canvas = new OffscreenCanvas(width, height)
  const g = canvas.getContext('2d')!
  g.drawImage(still, 0, 0)

  const draw = (t: number, n: number) => {
    g.drawImage(still, dirty.x, dirty.y, dirty.w, dirty.h, dirty.x, dirty.y, dirty.w, dirty.h)
    // 一排小点从左到右依次亮起，到头停一下再来
    let head: number
    if (step) {
      // 5 帧：一帧亮一个，亮完空两帧
      head = n % (DOTS + 2)
    } else {
      const period = 1600
      head = ((t % period) / period) * (DOTS + 2.5) - 0.5
    }
    for (let i = 0; i < DOTS; i++) {
      // 5 帧：当前这个最亮，前一个留一点余晖；15 帧：按距离平滑过渡
      const lit = step ? (i === head ? 1 : i === head - 1 ? 0.4 : 0) : Math.max(0, 1 - Math.abs(i - head) / 1.6)
      g.fillStyle = rgba(0.2 + 0.8 * lit)
      g.beginPath()
      g.arc(x0 + i * gap, dotY, r0 * (1 + 0.22 * lit), 0, Math.PI * 2)
      g.fill()
    }
  }
  draw(0, 0)
  return { canvas, draw }
}
