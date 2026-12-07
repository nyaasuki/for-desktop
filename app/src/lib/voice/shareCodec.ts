/*
  屏幕共享用哪种视频编码。

  livekit-client 默认 VP8，而 WebView2 / Chrome 里 VP8 只有软件编码（libvpx），1080p30 要吃掉将近一个 CPU 核，
  和被共享的软件（游戏等）抢 CPU，被共享的软件就会卡。显卡有 H.264 硬件编码时改用 H.264，CPU 几乎不占。
  判断办法：浏览器说这个尺寸 / 帧率 / 码率的 H.264 WebRTC 编码「省电」（powerEfficient），基本就等于走硬件。
  查不到、查得慢或者只有软件 H.264，都留在 VP8（VP8 画质更稳，所有观众都能解）。
*/
import type { VideoCodec } from 'livekit-client'

// 几种常见的 H.264 档次：受限基线（兼容最好）、主档次、高档次。任何一种走硬件就用 H.264
const H264_PROFILES = ['42e01f', '4d001f', '640c1f']
const TIMEOUT_MS = 1500

export type CodecQuery = { width: number; height: number; framerate: number; bitrate: number }

async function probe(q: CodecQuery): Promise<VideoCodec> {
  const mc = typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined
  if (!mc?.encodingInfo) return 'vp8'
  for (const profile of H264_PROFILES) {
    try {
      const info = await mc.encodingInfo({
        // 'webrtc' 是较新的类型，TS 的 DOM 定义里可能还没有
        type: 'webrtc' as MediaEncodingType,
        video: {
          contentType: `video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${profile}`,
          width: q.width,
          height: q.height,
          framerate: q.framerate,
          bitrate: q.bitrate,
        },
      })
      if (info.supported && info.powerEfficient) return 'h264'
    } catch {
      // 不认识这个类型 / 参数：试下一个，最后留在 VP8
    }
  }
  return 'vp8'
}

/** 共享屏幕用的编码：有 H.264 硬件编码就 'h264'，否则 'vp8'。最多等 1.5 秒 */
export function shareCodec(q: CodecQuery): Promise<VideoCodec> {
  return Promise.race([
    probe(q),
    new Promise<VideoCodec>((resolve) => setTimeout(() => resolve('vp8'), TIMEOUT_MS)),
  ]).catch((): VideoCodec => 'vp8')
}
