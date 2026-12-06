import { useSyncExternalStore } from 'react'
import { createComputed, createRoot, untrack } from 'solid-js'
import type {
  Room, LocalTrackPublication, RemoteAudioTrack, RemoteParticipant, RemoteTrackPublication, ScreenShareCaptureOptions, VideoEncoding,
} from 'livekit-client'
import { VoiceParticipant, type Client } from '../../stoat'
import { errorText } from '../client'
import { getSettings, setSettings, subscribeSettings, type Settings, type ShareQuality } from '../settings'
import { chooseShare, nativeShareAvailable, onShareStop, setChoice } from './nativeShare'
import { VoiceProcessor, type DfnState } from './processor'
import { setCueContext, sounds } from './sounds'

/*
  语音通话。整个应用同时只在一个语音频道里，所以这里是模块级的单例，界面用 useVoice() 读快照。

  - 进频道：挑延迟最低的 LiveKit 节点 → POST /channels/:id/join_call 拿 token → 连 LiveKit
  - 麦克风：经过 VoiceProcessor（DeepFilterNet 降噪 + 输入音量）再发出去
  - 别人的声音：只订阅音频；屏幕共享和摄像头的画面在界面上要看时才订阅
  - 麦克风开不开由「静音、关闭声音、按键说话」一起决定，见 micShouldBeOn()
*/

export type VoiceStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting'

export type VoiceSnap = {
  status: VoiceStatus
  channelId?: string
  /** 连上的时间，算通话时长 */
  since?: number
  /** 自己点了静音 */
  muted: boolean
  /** 自己点了关闭声音（听不到别人，麦克风也关） */
  deafened: boolean
  /** 按键说话：正按着 */
  talking: boolean
  /** 麦克风现在真的在发声音 */
  micLive: boolean
  sharing: boolean
  /** 自己的摄像头开着 */
  camera: boolean
  dfn: DfnState
  error?: string
  /** 正在说话的人（用户 ID，包括自己） */
  speaking: string[]
  /** 在这个频道里麦克风关着的人 */
  micOff: string[]
  /** 在共享屏幕的人 */
  streams: string[]
  /** 开着摄像头的人（包括自己） */
  cams: string[]
  /** 这个频道里能不能说话（没有 Speak 权限就只能听） */
  canSpeak: boolean
  /** 这个频道里能不能开摄像头、共享屏幕（Video 权限） */
  canVideo: boolean
  /** 这个频道里能不能听别人（Listen 权限） */
  canListen: boolean
}

// channelId、since、error 也要写出来：set() 是合并，不写的话挂断后还留着上一次的
const IDLE: VoiceSnap = { status: 'idle', channelId: undefined, since: undefined, error: undefined, muted: false, deafened: false, talking: false, micLive: false, sharing: false, camera: false, dfn: 'off', speaking: [], micOff: [], streams: [], cams: [], canSpeak: true, canVideo: true, canListen: true }

/*
  LiveKit 的库很大（占了主包一半），只在第一次进语音时才加载，启动更快。
  下面用到 LK 的地方都在连上房间之后，那时它一定已经加载好了。
*/
let LK: typeof import('livekit-client')
const loadLiveKit = async () => (LK ??= await import('livekit-client'))

let snap: VoiceSnap = IDLE
const subs = new Set<() => void>()
let room: Room | null = null
let processor: VoiceProcessor | null = null
let myId = ''
let cli: Client | null = null
/** 每次 join 加一，旧的 join 还在等网络时用来判断自己是不是过期了 */
let attempt = 0
const audioBox = typeof document !== 'undefined' ? Object.assign(document.createElement('div'), { hidden: true }) : null
if (audioBox) document.body.appendChild(audioBox)

function set(patch: Partial<VoiceSnap>) {
  snap = { ...snap, ...patch }
  subs.forEach((f) => f())
}

export function getVoice() { return snap }
export function getRoom() { return room }
/** 自己麦克风处理后的声音（别人听到的），画频谱用；没在通话就是 undefined */
export function micAnalyser() { return processor?.analyser }

/** 通话状态变了就调用 fn（来电铃声用来判断自己是不是已经进了这个通话） */
export function subscribeVoice(fn: () => void) { subs.add(fn); return () => { subs.delete(fn) } }

export function useVoice(): VoiceSnap {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => snap)
}

/*
  通话用的 AudioContext 自己建，固定 48 kHz。LiveKit 默认用系统默认采样率建，
  很多 Windows 声卡默认是 44.1 kHz，DeepFilterNet 只能跑 48 kHz，降噪就会直接「失败」。
  交给 LiveKit 的 context 它不会关，所以整个页面复用一个，退出通话时挂起。
*/
let callCtx: AudioContext | null = null
function callAudioContext() {
  if (!callCtx || callCtx.state === 'closed') callCtx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
  return callCtx
}

/* ---------- 进出频道 ---------- */

/** 挑一个能连上、最快回应的节点；都测不出来（或者 3 秒还没有一个回应）就用第一个。挑好了剩下的请求取消 */
async function pickNode(nodes: { name: string; public_url: string }[]) {
  if (nodes.length <= 1) return nodes[0]?.name
  const abort = new AbortController()
  const timeout = new Promise<string>((done) => setTimeout(() => done(nodes[0].name), 3000))
  try {
    return await Promise.race([
      Promise.any(nodes.map((n) => fetch(n.public_url.replace(/^ws/, 'http'), { mode: 'no-cors', cache: 'no-store', signal: abort.signal }).then(() => n.name))),
      timeout,
    ])
  } catch {
    return nodes[0].name
  } finally {
    abort.abort()
  }
}

export async function joinVoice(c: Client, channelId: string) {
  if (snap.channelId === channelId && snap.status !== 'idle') return
  const channel = c.channels.get(channelId)
  if (!channel) return
  // 进不去的先说清楚，别把现在的通话挂掉
  const nodes = c.configuration?.features.livekit?.nodes ?? []
  const why = !channel.havePermission('Connect') ? '没有加入这个语音频道的权限'
    : !c.configuration?.features.livekit?.enabled || !nodes.length ? '这个服务器没有开启语音' : null
  if (why) { set({ error: why }); return }
  disconnect(false)
  const mine = ++attempt
  myId = c.user?.id ?? ''
  cli = c
  set({ ...IDLE, muted: snap.muted, deafened: snap.deafened, status: 'connecting', channelId, ...permsOf(c, channelId) })
  watchPerms(c, channelId)

  try {
    const node = await pickNode(nodes)
    if (mine !== attempt) return
    const [auth] = await Promise.all([channel.joinCall(node), loadLiveKit()])
    if (mine !== attempt) return

    const s = getSettings()
    const r = new LK.Room({
      adaptiveStream: true,
      dynacast: true,
      // 每个人的音量走 WebAudio，才能调到 100% 以上；48 kHz 是为了 DeepFilterNet（见 callAudioContext）
      webAudioMix: { audioContext: callAudioContext() },
      audioCaptureDefaults: captureOptions(s),
      audioOutput: s.speakerId ? { deviceId: s.speakerId } : undefined,
      videoCaptureDefaults: { deviceId: s.camId || undefined, resolution: LK.VideoPresets.h720.resolution },
      publishDefaults: { dtx: true, red: true, screenShareEncoding: LK.ScreenSharePresets.h1080fps30.encoding },
    })
    room = r
    bindRoom(r)
    await r.connect(auth.url, auth.token, { autoSubscribe: false })
    if (mine !== attempt || room !== r) { r.disconnect(); return }

    set({ status: 'connected', since: Date.now() })
    r.startAudio().catch(() => {})
    // 提示音从现在起走通话那一路；它刚开始出声，先让它稳一会儿（开麦克风的这段时间正好）
    setCueContext(callAudioContext())
    for (const p of r.remoteParticipants.values()) subscribeAudio(p)
    fillFromRoom(r)
    recompute()
    await syncMic()
    // 提示音等麦克风和降噪都开好再放：开麦克风那一下（打开设备、加载 DeepFilterNet、
    // 蓝牙耳机切通话模式）会让同时在放的声音卡顿、出现齿音。退出时没有这一步，所以退出音一直是好的
    if (mine === attempt && room === r) sounds.join()
  } catch (e) {
    if (mine !== attempt) return
    console.error('[voice] 加入失败', e)
    disconnect(false)
    const msg = (e as Error)?.name === 'ConnectionError' ? '连不上语音服务器，稍后再试'
      : e instanceof Error && !(e as { type?: string }).type ? e.message : errorText(e)
    set({ ...IDLE, muted: snap.muted, deafened: snap.deafened, error: msg })
  }
}

export function leaveVoice() {
  if (snap.status === 'idle') { if (snap.error) set({ error: undefined }); return }
  disconnect(true)
}

/* ---------- 频道权限 ---------- */

type Perms = Pick<VoiceSnap, 'canSpeak' | 'canVideo' | 'canListen'>
let unwatchPerms: (() => void) | null = null

function permsOf(c: Client, channelId: string): Perms {
  const ch = c.channels.get(channelId)
  return { canSpeak: !!ch?.havePermission('Speak'), canVideo: !!ch?.havePermission('Video'), canListen: !!ch?.havePermission('Listen') }
}

/** 通话期间跟着频道权限走：身份组、频道覆盖一变就重新算，被收回的马上停（摄像头、共享、麦克风、听别人） */
function watchPerms(c: Client, channelId: string) {
  unwatchPerms?.()
  unwatchPerms = createRoot((dispose) => {
    createComputed(() => {
      const next = permsOf(c, channelId)
      untrack(() => applyPerms(next))
    })
    return dispose
  })
}

function applyPerms(p: Perms) {
  if (snap.status === 'idle') return
  if (p.canSpeak === snap.canSpeak && p.canVideo === snap.canVideo && p.canListen === snap.canListen) return
  const was = snap
  set(p)
  const r = room
  if (!r) return
  const lp = r.localParticipant
  if (!p.canVideo) {
    const cam = lp.getTrackPublication(LK.Track.Source.Camera)
    if (cam?.track) lp.unpublishTrack(cam.track).catch(() => {})
    if (lp.isScreenShareEnabled) lp.setScreenShareEnabled(false).catch(() => {}).finally(() => { if (room === r) recompute() })
  }
  if (p.canSpeak !== was.canSpeak) void syncMic()
  if (p.canListen !== was.canListen) for (const remote of r.remoteParticipants.values()) subscribeAudio(remote)
  recompute()
}

function disconnect(withSound: boolean) {
  attempt++
  filled.clear()
  unwatchPerms?.()
  unwatchPerms = null
  clearTimeout(releaseTimer)
  // 麦克风队列跟着房间走：旧房间还卡在等设备的操作不会挡住新房间
  micBusy = Promise.resolve()
  const r = room
  room = null
  processor = null
  // 退出音不走通话那一路了（它马上要挂起）
  setCueContext(null)
  if (r) {
    r.removeAllListeners()
    // 断开后挂起共用的 AudioContext（下次加入时 LiveKit 会自己 resume）
    r.disconnect().catch(() => {}).finally(() => { if (!room && callCtx?.state === 'running') callCtx.suspend().catch(() => {}) })
  }
  if (audioBox) audioBox.replaceChildren()
  if (snap.status !== 'idle') {
    if (withSound) sounds.leave()
    set({ ...IDLE, muted: snap.muted, deafened: snap.deafened })
  }
}

/* ---------- 房间事件 ---------- */

/*
  频道列表、语音页的名单来自服务器推送。万一漏了人（断线时漏收事件之类），进了通话以后
  按 LiveKit 房间里实际在的人补上；补上的人离开房间时也由这里去掉（服务器的离开事件可能同样漏了）
*/
const filled = new Set<string>()
function fillFromRoom(r: Room) {
  const ch = cli && snap.channelId ? cli.channels.get(snap.channelId) : undefined
  if (!ch || !cli) return
  for (const p of r.remoteParticipants.values()) {
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(p.identity) || ch.voiceParticipants.has(p.identity)) continue
    filled.add(p.identity)
    ch.voiceParticipants.set(p.identity, new VoiceParticipant(cli, {
      id: p.identity, joined_at: (p.joinedAt ?? new Date()).getTime(),
      is_receiving: true, is_publishing: p.isMicrophoneEnabled, screensharing: p.isScreenShareEnabled, camera: p.isCameraEnabled,
    }))
  }
}
function dropFilled(id: string) {
  if (!filled.delete(id)) return
  const ch = cli && snap.channelId ? cli.channels.get(snap.channelId) : undefined
  ch?.voiceParticipants.delete(id)
}

function bindRoom(r: Room) {
  const live = () => room === r
  r.on(LK.RoomEvent.Reconnecting, () => live() && set({ status: 'reconnecting' }))
  // 重连好了按现在的状态重新对一次麦克风（重连期间松开了按键说话、点了静音，都在这里补上）
  r.on(LK.RoomEvent.Reconnected, () => { if (live()) { set({ status: 'connected' }); recompute(); void syncMic() } })
  r.on(LK.RoomEvent.Disconnected, (reason) => {
    // 连接过程中失败由 joinVoice 的 catch 报错
    if (!live() || snap.status === 'connecting') return
    const why = reason === LK.DisconnectReason.DUPLICATE_IDENTITY ? '你在别的地方加入了语音，这边断开了'
      : reason === LK.DisconnectReason.PARTICIPANT_REMOVED ? '你被移出了语音频道'
      : reason === LK.DisconnectReason.ROOM_DELETED ? undefined
      : reason === LK.DisconnectReason.CLIENT_INITIATED ? undefined
      : '语音连接断开了'
    disconnect(true)
    if (why) set({ error: why })
  })
  r.on(LK.RoomEvent.ParticipantConnected, (p) => { if (!live()) return; subscribeAudio(p); recompute(); sounds.someoneJoined(); setTimeout(() => live() && fillFromRoom(r), 3000) })
  r.on(LK.RoomEvent.ParticipantDisconnected, (p) => { if (!live()) return; dropFilled(p.identity); recompute(); sounds.someoneLeft() })
  r.on(LK.RoomEvent.TrackPublished, (pub, p) => {
    if (!live()) return
    if (pub.kind === LK.Track.Kind.Audio) pub.setSubscribed(snap.canListen)
    if (pub.source === LK.Track.Source.ScreenShare) sounds.streamStart()
    recompute(); void p
  })
  r.on(LK.RoomEvent.TrackUnpublished, (pub) => { if (!live()) return; if (pub.source === LK.Track.Source.ScreenShare) sounds.streamEnd(); recompute() })
  r.on(LK.RoomEvent.TrackMuted, () => live() && recompute())
  r.on(LK.RoomEvent.TrackUnmuted, () => live() && recompute())
  r.on(LK.RoomEvent.TrackSubscribed, (track, _pub, p) => {
    if (!live() || track.kind !== LK.Track.Kind.Audio) return
    const el = track.attach()
    audioBox?.appendChild(el)
    applyVolume(p)
  })
  r.on(LK.RoomEvent.TrackUnsubscribed, (track) => { track.detach().forEach((el) => el.remove()) })
  r.on(LK.RoomEvent.ActiveSpeakersChanged, (speakers) => live() && set({ speaking: speakers.map((p) => p.identity) }))
  r.on(LK.RoomEvent.LocalTrackPublished, (pub: LocalTrackPublication) => {
    if (!live()) return
    if (pub.source === LK.Track.Source.Microphone && pub.audioTrack && !pub.audioTrack.getProcessor()) {
      processor = new VoiceProcessor((dfn) => live() && set({ dfn }))
      pub.audioTrack.setProcessor(processor).catch((e) => console.error('[voice] 麦克风处理链失败', e))
    }
    recompute()
  })
  r.on(LK.RoomEvent.LocalTrackUnpublished, (pub) => {
    if (!live()) return
    if (pub.source === LK.Track.Source.ScreenShare) {
      // 在系统的共享条上点了「停止共享」：把系统声音也一起停掉
      const a = r.localParticipant.getTrackPublication(LK.Track.Source.ScreenShareAudio)
      if (a?.track) r.localParticipant.unpublishTrack(a.track).catch(() => {})
      sounds.streamEnd()
    }
    recompute()
  })
  r.on(LK.RoomEvent.MediaDevicesError, (e, kind) => live() && set({ error: kind === 'videoinput' ? camError(e) : micError(e) }))
}

function micError(e: unknown) {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError') return '没有麦克风权限：Windows 设置 → 隐私和安全性 → 麦克风'
  if (name === 'NotFoundError') return '找不到麦克风'
  if (name === 'NotReadableError') return '麦克风被别的程序占用了'
  return '麦克风打不开'
}

export function camError(e: unknown) {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError') return '没有摄像头权限：Windows 设置 → 隐私和安全性 → 相机'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '找不到摄像头'
  // 被占用、或者是没开的虚拟摄像头（OBS、远程软件装的那种）都是这个错
  if (name === 'NotReadableError') return '摄像头打不开：可能被别的程序占用，或者是没有画面的虚拟摄像头'
  return '摄像头打不开'
}

/** 订阅（或者没有 Listen 权限时退订）一个人的声音 */
function subscribeAudio(p: RemoteParticipant) {
  p.trackPublications.forEach((pub) => { if (pub.kind === LK.Track.Kind.Audio) (pub as RemoteTrackPublication).setSubscribed(snap.canListen) })
}

function recompute() {
  const r = room
  if (!r) return
  const remotes = [...r.remoteParticipants.values()]
  const lp = r.localParticipant
  set({
    micOff: [...remotes.filter((p) => !p.isMicrophoneEnabled).map((p) => p.identity), ...(snap.micLive ? [] : [lp.identity || myId])],
    streams: [...(lp.isScreenShareEnabled ? [lp.identity || myId] : []), ...remotes.filter((p) => p.getTrackPublication(LK.Track.Source.ScreenShare)).map((p) => p.identity)],
    sharing: lp.isScreenShareEnabled,
    cams: [...(lp.isCameraEnabled ? [lp.identity || myId] : []), ...remotes.filter((p) => { const c = p.getTrackPublication(LK.Track.Source.Camera); return c && !c.isMuted }).map((p) => p.identity)],
    camera: lp.isCameraEnabled,
  })
}

/* ---------- 音量、设备 ---------- */

function volumeFor(id: string, s = getSettings()) {
  if (snap.deafened || s.userMutes[id]) return 0
  return s.outputVolume * (s.userVolumes[id] ?? 1)
}

function applyVolume(p: RemoteParticipant) {
  const v = volumeFor(p.identity)
  p.audioTrackPublications.forEach((pub) => (pub.track as RemoteAudioTrack | undefined)?.setVolume(v))
}

function applyVolumes() {
  room?.remoteParticipants.forEach(applyVolume)
}

function captureOptions(s: Settings) {
  return {
    deviceId: s.micId || undefined,
    echoCancellation: s.echoCancellation,
    autoGainControl: s.autoGain,
    noiseSuppression: s.noise === 'browser',
    voiceIsolation: s.noise === 'browser',
  }
}

let last = getSettings()
subscribeSettings(() => {
  const s = getSettings()
  const prev = last
  last = s
  if (!room) return
  if (s.outputVolume !== prev.outputVolume || s.userVolumes !== prev.userVolumes || s.userMutes !== prev.userMutes) applyVolumes()
  if (s.inputVolume !== prev.inputVolume) processor?.setGain(s.inputVolume)
  if (s.speakerId !== prev.speakerId) room.switchActiveDevice('audiooutput', s.speakerId || 'default').catch(() => {})
  const mic = room.localParticipant.getTrackPublication(LK.Track.Source.Microphone)?.audioTrack
  if (s.micId !== prev.micId) room.switchActiveDevice('audioinput', s.micId || 'default').catch(() => {})
  if (s.camId !== prev.camId && room.localParticipant.isCameraEnabled) room.switchActiveDevice('videoinput', s.camId || 'default').catch(() => {})
  if (mic && (s.noise !== prev.noise || s.echoCancellation !== prev.echoCancellation || s.autoGain !== prev.autoGain)) {
    // 浏览器自带的降噪要重新打开麦克风才生效；DeepFilterNet 只要重接处理链
    mic.restartTrack(captureOptions(s)).catch(() => {})
    if (s.noise !== prev.noise) processor?.refresh()
  }
  if (s.ptt !== prev.ptt) { set({ talking: false }); void syncMic() }
})

/* ---------- 麦克风、关闭声音、按键说话 ---------- */

function micShouldBeOn() {
  const s = getSettings()
  return snap.status === 'connected' && snap.canSpeak && !snap.muted && !snap.deafened && (!s.ptt || snap.talking)
}

let micBusy: Promise<void> = Promise.resolve()
/** 麦克风开关串行执行，连点也不会乱 */
function syncMic() {
  const r = room
  const next = micBusy.then(async () => {
    if (!r || room !== r || snap.status !== 'connected') return
    const on = micShouldBeOn()
    let failed = false
    // 第一次要先发布轨道（开麦克风设备）；之后只是静音 / 取消静音，几乎没有延迟
    if (on !== r.localParticipant.isMicrophoneEnabled) {
      try {
        await r.localParticipant.setMicrophoneEnabled(on)
      } catch (e) {
        failed = true
        if (room === r) set({ error: micError(e) })
      }
    }
    if (room === r) {
      // 等设备的时候想要的状态又变了（比如松开了按键），再对一次。
      // 设备打不开（没插、被占用、没权限）时不自己重试，等用户再点或者换设备，免得一直刷
      const want = micShouldBeOn()
      if (want !== r.localParticipant.isMicrophoneEnabled && !(failed && want === on)) void syncMic()
      set({ micLive: r.localParticipant.isMicrophoneEnabled }); recompute()
    }
  })
  micBusy = next
  return next
}

export function toggleMute() {
  // 关闭声音时点麦克风：等于同时打开声音和麦克风
  if (snap.deafened) { set({ deafened: false, muted: false }); applyVolumes(); return afterMic(sounds.undeafen) }
  set({ muted: !snap.muted })
  return afterMic(snap.muted ? sounds.mute : sounds.unmute)
}

export function toggleDeafen() {
  set({ deafened: !snap.deafened })
  applyVolumes()
  return afterMic(snap.deafened ? sounds.deafen : sounds.undeafen)
}

/** 提示音等麦克风开关做完再放（和加入音一样）：开关麦克风的那一下（打开设备、蓝牙耳机切通话模式、
    降噪链路重接）会让同时在放的声音卡顿。只是静音 / 取消静音时几乎没有等待 */
function afterMic(cue: () => void) {
  const done = syncMic()
  // 设备很慢（第一次打开、蓝牙切换）时最多等 0.8 秒，不然按了半天没反应
  void Promise.race([done.catch(() => {}), new Promise((r) => setTimeout(r, 800))]).then(cue)
  return done
}

let releaseTimer: ReturnType<typeof setTimeout> | undefined
export function pushToTalk(down: boolean) {
  // 重连中也要记下按键状态（不然重连时松开的那一下丢了，连好后麦克风一直开着）；真正开关麦克风等连上再做
  if (!getSettings().ptt || snap.status === 'idle') return
  clearTimeout(releaseTimer)
  if (down) {
    if (!snap.talking) { set({ talking: true }); void syncMic() }
  } else if (snap.talking) {
    // 松开后稍等一下再关，最后一个字不会被吃掉
    releaseTimer = setTimeout(() => { set({ talking: false }); void syncMic() }, getSettings().pttRelease)
  }
}

/* ---------- 屏幕共享 ---------- */

const QUALITY_LABEL: Record<ShareQuality, string> = { low: '720p · 30 帧', high: '1080p · 30 帧', text: '原画 · 5 帧（看文字）' }
function quality(q: ShareQuality): { capture: ScreenShareCaptureOptions['resolution']; encoding: VideoEncoding; hint: 'motion' | 'detail' } {
  const P = LK.ScreenSharePresets
  return q === 'low' ? { capture: P.h720fps30.resolution, encoding: P.h720fps30.encoding, hint: 'motion' }
    : q === 'high' ? { capture: P.h1080fps30.resolution, encoding: P.h1080fps30.encoding, hint: 'motion' }
    : { capture: { width: 3840, height: 2160, frameRate: 5 }, encoding: P.original.encoding, hint: 'detail' }
}
export const shareQualities = Object.entries(QUALITY_LABEL).map(([k, label]) => ({ id: k as ShareQuality, label }))

export async function toggleShare() {
  const r = room
  if (!r || snap.status !== 'connected') return
  if (r.localParticipant.isScreenShareEnabled) {
    await r.localParticipant.setScreenShareEnabled(false).catch(() => {})
    recompute()
    return
  }
  if (!snap.canVideo) { set({ error: '这里没有共享屏幕的权限' }); return }
  // 桌面版：先弹我们自己的选择窗，选好的来源由 getDisplayMedia（sysaudio.ts 里替换过的）接走
  if (await nativeShareAvailable()) {
    const c = await chooseShare()
    if (!c || room !== r || snap.status !== 'connected' || r.localParticipant.isScreenShareEnabled) return
    setSettings({ shareQuality: c.quality, shareAudio: c.audio })
    setChoice(c)
  }
  const s = getSettings()
  const q = quality(s.shareQuality)
  try {
    await r.localParticipant.setScreenShareEnabled(true, {
      audio: s.shareAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
      resolution: q.capture,
      contentHint: q.hint,
      selfBrowserSurface: 'exclude',
      systemAudio: s.shareAudio ? 'include' : 'exclude',
    }, { screenShareEncoding: q.encoding })
    sounds.streamStart()
  } catch (e) {
    // 在选择窗口里点了取消
    if ((e as Error)?.name !== 'NotAllowedError' && (e as Error)?.name !== 'AbortError') set({ error: '共享屏幕失败：' + ((e as Error)?.message ?? '') })
  } finally {
    setChoice(null)
  }
  recompute()
}

/** 停止共享（顶部小条上点「停止」、被共享的窗口关掉了） */
export async function stopShare() {
  const r = room
  if (!r || !r.localParticipant.isScreenShareEnabled) return
  await r.localParticipant.setScreenShareEnabled(false).catch(() => {})
  if (room === r) recompute()
}
onShareStop(() => void stopShare())

/* ---------- 摄像头 ---------- */

let camBusy = false
export async function toggleCamera() {
  const r = room
  if (!r || snap.status !== 'connected' || camBusy) return
  camBusy = true
  try {
    const lp = r.localParticipant
    if (lp.isCameraEnabled) {
      // 关的时候直接取消发布：摄像头灯会灭，服务器上的「开着摄像头」状态也会跟着变
      const pub = lp.getTrackPublication(LK.Track.Source.Camera)
      if (pub?.track) await lp.unpublishTrack(pub.track).catch(() => {})
    } else {
      if (!snap.canVideo) { set({ error: '这里没有开摄像头的权限' }); return }
      const s = getSettings()
      await lp.setCameraEnabled(true, { deviceId: s.camId || undefined, resolution: LK.VideoPresets.h720.resolution })
    }
  } catch (e) {
    set({ error: camError(e) })
  } finally {
    camBusy = false
    if (room === r) recompute()
  }
}

/** 视频的来源：屏幕共享还是摄像头 */
export type VideoKind = 'screen' | 'camera'

/** 把某人的屏幕共享或摄像头画面挂到 <video> 上（看的时候才订阅，不看就退订，省流量） */
export function watchVideo(identity: string, kind: VideoKind, el: HTMLVideoElement) {
  const r = room
  if (!r) return () => {}
  const source = kind === 'camera' ? LK.Track.Source.Camera : LK.Track.Source.ScreenShare
  if (identity === (r.localParticipant.identity || myId)) {
    const t = r.localParticipant.getTrackPublication(source)?.videoTrack
    t?.attach(el)
    return () => { t?.detach(el) }
  }
  const p = r.getParticipantByIdentity(identity) as RemoteParticipant | undefined
  const pub = p?.getTrackPublication(source) as RemoteTrackPublication | undefined
  if (!p || !pub) return () => {}
  pub.setSubscribed(true)
  const attach = () => pub.videoTrack?.attach(el)
  attach()
  const onSub = (t: { kind: string }) => { if (t.kind === LK.Track.Kind.Video) attach() }
  pub.on('subscribed', onSub)
  return () => {
    pub.off('subscribed', onSub)
    pub.videoTrack?.detach(el)
    if (room === r) pub.setSubscribed(false)
  }
}

export function clearVoiceError() { if (snap.error) set({ error: undefined }) }

/** 退出登录、换账号时 */
export function resetVoice() { disconnect(false); set(IDLE) }

// 开发模式下给自动化测试用：不连 LiveKit 也能把界面切到「已连接」各种状态
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __voice: unknown }).__voice = { set, get: () => snap }
