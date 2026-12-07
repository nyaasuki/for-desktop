/*
  屏幕共享用哪种视频编码：优先显卡硬件编码，AV1（设置里打开才用，默认关）> H.264；都没有就用软件编码（界面上提示）：
  软件编码优先 H.264 受限基线档（OpenH264，实测比 VP8 省约 40% 单核，所有浏览器都能解），浏览器没有 H.264 才用 VP8。

  livekit-client 默认 VP8，而 WebView2 / Chrome 里 VP8 只有软件编码（libvpx），1080p30 要吃掉将近一个 CPU 核，
  和被共享的软件（游戏等）抢 CPU，被共享的软件就会卡。
  判断办法：浏览器说这个尺寸 / 帧率 / 码率的 WebRTC 编码「省电」（powerEfficient），基本就等于走硬件。
  查不到、查得慢都按没有硬件算。

  AV1 硬件编码要比较新的显卡（NVIDIA RTX 40 起、AMD RX 7000 起、Intel Arc / 12 代以后核显）。服务器（LiveKit）支持 AV1。

  H.264 还分档次（profile），硬件编码器不一定每档都支持：实测 RTX 3060 + WebView2 158 主档次（4d…）和高档次（6400…）
  是 powerEfficient，受限基线（42e0…）和受限高档次（640c…）不是。LiveKit 服务器（含 stoatchat 的 fork）只注册了
  受限基线 42e01f 和高档次 640032，主档次协商不出来。所以要把「走硬件、服务器又支持」的档次排到共享轨道编码偏好的最前面
  （preferProfiles），发布后再看实际协商出了什么（negotiatedCodec）、编码器有没有真的出帧（voice.ts watchShare）。
*/
import type { VideoCodec } from 'livekit-client'

// 按偏好排：服务器支持的高档次、受限基线在前，服务器不支持的主档次、受限高档次在后（万一以后服务器支持了也能用上）。
// 比较时只看前 4 位（profile_idc + 约束标志），不看级别
const H264_PROFILES = ['64001f', '42e01f', '4d001f', '640c1f']
const TIMEOUT_MS = 1500

/** av1：允许用 AV1（设置里「用 AV1 编码」，默认关） */
export type CodecQuery = { width: number; height: number; framerate: number; bitrate: number; av1?: boolean }
/**
  codec：要发布的编码；hardware：显卡会编它（还要看实际协商和出帧，见 voice.ts）；
  profiles：H.264 走硬件的档次（profile-level-id 前 4 位，小写，按偏好排），codec 为 'h264' 时非空
*/
export type CodecChoice = { codec: VideoCodec; hardware: boolean; profiles: string[] }

export const VP8: CodecChoice = { codec: 'vp8', hardware: false, profiles: [] }

/** 没有硬件编码时用的软件编码 */
export function software(): CodecChoice {
  const h264 = typeof RTCRtpSender !== 'undefined' && !!RTCRtpSender.getCapabilities?.('video')?.codecs.some((c) => c.mimeType.toLowerCase() === 'video/h264')
  return h264 ? { codec: 'h264', hardware: false, profiles: [] } : VP8
}

async function efficient(mc: MediaCapabilities, contentType: string, q: CodecQuery, scalabilityMode?: string): Promise<boolean> {
  try {
    const info = await mc.encodingInfo({
      // 'webrtc' 是较新的类型，TS 的 DOM 定义里可能还没有
      type: 'webrtc' as MediaEncodingType,
      video: { contentType, width: q.width, height: q.height, framerate: q.framerate, bitrate: q.bitrate, ...(scalabilityMode ? { scalabilityMode } : {}) },
    })
    return info.supported && info.powerEfficient
  } catch {
    // 不认识这个类型 / 参数
    return false
  }
}

async function probe(q: CodecQuery): Promise<CodecChoice> {
  const mc = typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined
  if (!mc?.encodingInfo) return software()
  // livekit-client（2.26.2）共享屏幕用 AV1 时强制 scalabilityMode L1T3（一层空间、三层时间）。按同样的参数问，
  // 不然硬件只支持不分层时会说「省电」，实际发布时却悄悄走软件 AV1
  if (q.av1 && (await efficient(mc, 'video/AV1', q, 'L1T3'))) return { codec: 'av1', hardware: true, profiles: [] }
  const profiles: string[] = []
  for (const profile of H264_PROFILES) {
    if (await efficient(mc, `video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${profile}`, q)) profiles.push(profile.slice(0, 4))
  }
  return profiles.length ? { codec: 'h264', hardware: true, profiles } : software()
}

/** 共享屏幕用的编码，最多等 1.5 秒（超时按没有硬件算） */
export function shareCodec(q: CodecQuery): Promise<CodecChoice> {
  return Promise.race([
    probe(q),
    new Promise<CodecChoice>((resolve) => setTimeout(() => resolve(software()), TIMEOUT_MS)),
  ]).catch(() => software())
}

/** 实际协商出的编码是不是 choice 里说的硬件编码 */
export function isHardware(choice: CodecChoice, got: { mime: string; profile?: string }): boolean {
  if (!choice.hardware) return false
  const mime = got.mime.toLowerCase()
  if (choice.codec === 'av1') return mime === 'video/av1'
  if (choice.codec === 'h264') return mime === 'video/h264' && !!got.profile && choice.profiles.includes(got.profile)
  return false
}

/* ---------- 让协商挑走硬件的档次 ---------- */

export function profileOf(fmtp: string | undefined): string | undefined {
  return /(?:^|;)\s*profile-level-id=([0-9a-f]{6})/i.exec(fmtp ?? '')?.[1]?.slice(0, 4).toLowerCase()
}

const packetized = (fmtp: string | undefined) => /(?:^|;)\s*packetization-mode=1/.test(fmtp ?? '')

/**
  按偏好重排编码：走硬件的 H.264 档次按 profiles 的顺序放最前（同档次打包模式 1 在前），其他 H.264 次之，
  别的编码顺序不动放后面。服务器挑 offer 里第一种它也支持的，所以 profiles 里服务器支持的要排前面
*/
export function sortCodecs(codecs: RTCRtpCodec[], profiles: string[]): RTCRtpCodec[] {
  const rank = (c: RTCRtpCodec) => {
    const other = profiles.length * 2
    if (c.mimeType.toLowerCase() !== 'video/h264') return other + 1
    const p = profileOf(c.sdpFmtpLine)
    const i = p ? profiles.indexOf(p) : -1
    if (i < 0) return other
    return i * 2 + (packetized(c.sdpFmtpLine) ? 0 : 1)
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
  核对过的版本：livekit-client 2.26.2。升级时要确认它建发送通道仍走 addTransceiver(track, …)、之后不再自己设编码偏好。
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

/** 不再给这条轨道排档次（退回 VP8 重发时） */
export function forgetProfiles(track: MediaStreamTrack) {
  preferred.delete(track)
}

/** 实际协商出的编码和 H.264 档次（还没协商完时 undefined） */
export function negotiatedCodec(sender: RTCRtpSender | undefined): { mime: string; profile?: string } | undefined {
  const c = sender?.getParameters().codecs?.[0]
  return c && { mime: c.mimeType, profile: profileOf(c.sdpFmtpLine) }
}
