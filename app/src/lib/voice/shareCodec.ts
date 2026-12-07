/*
  屏幕共享用哪种视频编码。

  livekit-client 默认 VP8，而 WebView2 / Chrome 里 VP8 只有软件编码（libvpx），1080p30 要吃掉将近一个 CPU 核，
  和被共享的软件（游戏等）抢 CPU，被共享的软件就会卡。显卡有 H.264 硬件编码时改用 H.264，CPU 几乎不占。
  判断办法：浏览器说这个尺寸 / 帧率 / 码率的 H.264 WebRTC 编码「省电」（powerEfficient），基本就等于走硬件。
  查不到、查得慢或者只有软件 H.264，都留在 VP8。

  H.264 还分档次（profile），硬件编码器不一定每档都支持：实测 RTX 3060 + WebView2 158 主档次（Main，4d…）
  是 powerEfficient，受限基线（42e0…）和受限高档次（640c…）都不是。而浏览器出 offer 时默认把基线档排在前面，服务器就挑了基线档，
  走的是软件 OpenH264。所以还要把「走硬件的那几档」排到共享轨道编码偏好的最前面（preferProfiles），
  发布后再看实际协商出的档次（negotiatedCodec）。
*/
import type { VideoCodec } from 'livekit-client'

/*
  几种常见的 H.264 档次：受限基线、主档次、高档次、受限高档次。比较时只看前 4 位（profile_idc + 约束标志），不看级别。
  LiveKit 服务器（含 stoatchat 的 fork）只注册了受限基线 42e01f 和高档次 640032，主档次协商不出来；
  所以显卡支持高档次（6400）硬件编码时，排在最前的会是高档次，不用改服务器
*/
const H264_PROFILES = ['42e01f', '4d001f', '64001f', '640c1f']
const TIMEOUT_MS = 1500

export type CodecQuery = { width: number; height: number; framerate: number; bitrate: number }
/** profiles：走硬件的 H.264 档次（profile-level-id 前 4 位，小写），codec 为 'h264' 时非空 */
export type CodecChoice = { codec: VideoCodec; profiles: string[] }

const VP8: CodecChoice = { codec: 'vp8', profiles: [] }

async function probe(q: CodecQuery): Promise<CodecChoice> {
  const mc = typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined
  if (!mc?.encodingInfo) return VP8
  const profiles: string[] = []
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
      if (info.supported && info.powerEfficient) profiles.push(profile.slice(0, 4))
    } catch {
      // 不认识这个类型 / 参数：试下一个
    }
  }
  return profiles.length ? { codec: 'h264', profiles } : VP8
}

/** 共享屏幕用的编码：有 H.264 硬件编码就 'h264'（连同走硬件的档次），否则 'vp8'。最多等 1.5 秒 */
export function shareCodec(q: CodecQuery): Promise<CodecChoice> {
  return Promise.race([
    probe(q),
    new Promise<CodecChoice>((resolve) => setTimeout(() => resolve(VP8), TIMEOUT_MS)),
  ]).catch(() => VP8)
}

/* ---------- 让协商挑走硬件的档次 ---------- */

export function profileOf(fmtp: string | undefined): string | undefined {
  return /(?:^|;)\s*profile-level-id=([0-9a-f]{6})/i.exec(fmtp ?? '')?.[1]?.slice(0, 4).toLowerCase()
}

const packetized = (fmtp: string | undefined) => /(?:^|;)\s*packetization-mode=1/.test(fmtp ?? '')

/** 按偏好重排编码：走硬件的 H.264 档次（打包模式 1 优先）放最前，其他 H.264 次之，别的编码顺序不动放后面 */
export function sortCodecs(codecs: RTCRtpCodec[], profiles: string[]): RTCRtpCodec[] {
  const rank = (c: RTCRtpCodec) => {
    if (c.mimeType.toLowerCase() !== 'video/h264') return 3
    const p = profileOf(c.sdpFmtpLine)
    if (!p || !profiles.includes(p)) return 2
    return packetized(c.sdpFmtpLine) ? 0 : 1
  }
  // 稳定排序：同一档内保持浏览器原来的顺序
  return codecs
    .map((c, i) => [c, i] as const)
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
    .map(([c]) => c)
}

const preferred = new WeakMap<MediaStreamTrack, string[]>()
let installed = false

/*
  livekit-client 给共享轨道建发送通道时不设编码偏好，浏览器按默认顺序（基线档在前）出 offer，服务器挑第一种它也支持的。
  它建通道走的是 RTCPeerConnection.addTransceiver(track, …)，这里在外面套一层：认出是标过的共享轨道，
  就把走硬件的 H.264 档次排到最前面。只调顺序、不删任何编码：服务器不支持主档次时照样协商出基线档，不会发布失败。
  断线重连后 livekit 用同一条轨道重新发布，偏好会重新生效。
*/
function install() {
  if (installed || typeof RTCPeerConnection === 'undefined' || typeof RTCRtpSender === 'undefined') return
  installed = true
  const proto = RTCPeerConnection.prototype
  const inner = proto.addTransceiver
  proto.addTransceiver = function (this: RTCPeerConnection, trackOrKind: MediaStreamTrack | string, init?: RTCRtpTransceiverInit) {
    const t = inner.call(this, trackOrKind, init)
    const profiles = typeof trackOrKind === 'string' ? undefined : preferred.get(trackOrKind)
    if (profiles?.length && typeof t.setCodecPreferences === 'function') {
      try {
        t.setCodecPreferences(sortCodecs(RTCRtpSender.getCapabilities('video')?.codecs ?? [], profiles))
      } catch (e) {
        console.warn('[share] 设置 H.264 档次偏好失败，按浏览器默认顺序协商', e)
      }
    }
    return t
  } as typeof proto.addTransceiver
}

/** 这条共享轨道发布时，优先协商这些 H.264 档次（shareCodec 返回的 profiles） */
export function preferProfiles(track: MediaStreamTrack, profiles: string[]) {
  if (!profiles.length) return
  install()
  preferred.set(track, profiles)
}

/** 实际协商出的编码和 H.264 档次（还没协商完时 undefined） */
export function negotiatedCodec(sender: RTCRtpSender | undefined): { mime: string; profile?: string } | undefined {
  const c = sender?.getParameters().codecs?.[0]
  return c && { mime: c.mimeType, profile: profileOf(c.sdpFmtpLine) }
}
