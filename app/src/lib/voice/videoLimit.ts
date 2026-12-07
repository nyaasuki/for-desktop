/*
  服务器对通话视频画面的限制（摄像头、屏幕共享都算）。
  服务端 voice-ingress 收到「开始发视频」时检查画面：像素总量超过 video_resolution 两数之积、
  或宽高比不在 video_aspect_ratio 范围里，就直接把人移出语音频道（客户端只会收到「被移出」）。
  所以发布前先在这边缩好、查好，不让服务器去踢。
  限制来自 /api/ 根上的 features.limits（新注册的号用 new_user 那一档），任何一项是 0 / 两端相等表示不限。
*/
import type { Client } from '../../stoat'

export type VideoLimit = {
  /** 像素总量上限，0 = 不限 */
  maxPixels: number
  /** 宽 / 高 的范围 */
  minRatio: number
  maxRatio: number
}

const NONE: VideoLimit = { maxPixels: 0, minRatio: 0, maxRatio: Infinity }

export function videoLimit(c: Client | null | undefined): VideoLimit {
  let l: { video_resolution?: number[]; video_aspect_ratio?: number[] } | undefined
  try { l = c?.limits } catch { l = undefined }
  if (!l) return NONE
  const r = l.video_resolution
  const a = l.video_aspect_ratio
  const ratio = a && a.length === 2 && a[0] !== a[1]
  return {
    maxPixels: r && r.length === 2 && r[0] > 0 && r[1] > 0 ? r[0] * r[1] : 0,
    // 服务端拿 f32 比较，边上留一点余量
    minRatio: ratio ? a[0] + 0.001 : 0,
    maxRatio: ratio ? a[1] - 0.001 : Infinity,
  }
}

/** 等比缩到像素总量不超过 max（宽高取偶数，编码器要求） */
export function fitPixels(w: number, h: number, max: number): { width: number; height: number } {
  if (!max || w * h <= max) return { width: w, height: h }
  const s = Math.sqrt(max / (w * h))
  let width = Math.max(2, Math.floor(w * s) & ~1)
  let height = Math.max(2, Math.floor(h * s) & ~1)
  while (width * height > max && width > 2 && height > 2) {
    if (width >= height) width -= 2; else height -= 2
  }
  return { width, height }
}

export class VideoLimitError extends Error {
  constructor(message: string) { super(message); this.name = 'VideoLimitError' }
}

/**
  发布前检查流里的视频：太大就让浏览器缩（getDisplayMedia / 摄像头的轨道支持 applyConstraints），
  缩不下来（比如原生抓的画面）或者宽高比超范围，就停掉轨道抛 VideoLimitError，不去发布。
*/
export async function fitStream(stream: MediaStream, limit: VideoLimit): Promise<void> {
  for (const t of stream.getVideoTracks()) {
    let { width = 0, height = 0 } = t.getSettings()
    if (!width || !height) continue
    if (limit.maxPixels && width * height > limit.maxPixels) {
      const want = fitPixels(width, height, limit.maxPixels)
      await t.applyConstraints({ width: { max: want.width }, height: { max: want.height } }).catch(() => {})
      ;({ width = width, height = height } = t.getSettings())
    }
    const fail = (msg: string) => {
      stream.getTracks().forEach((x) => x.stop())
      throw new VideoLimitError(msg)
    }
    if (limit.maxPixels && width * height > limit.maxPixels) fail(`画面太大（${width}×${height}），超过了服务器允许的大小`)
    const r = width / height
    if (r < limit.minRatio || r > limit.maxRatio) fail(`画面太窄或太扁（${width}×${height}），服务器不允许这种比例`)
  }
}
