import { useSyncExternalStore } from 'react'
import { createComputed, createRoot, untrack } from 'solid-js'
import type {
  Room, LocalTrackPublication, LocalVideoTrack, RemoteAudioTrack, RemoteParticipant, RemoteTrackPublication, ScreenShareCaptureOptions, VideoEncoding,
} from 'livekit-client'
import { VoiceParticipant, type Client } from '../../stoat'
import { errorText } from '../client'
import { rawResponse } from '../../stoat/lib/rawRequest'
import { isTauri, isWeb } from '../native'
import { RELAY_SERVER, relayIce, relayRtt, voiceRelayIce } from '../relay'
import { getSettings, setSettings, subscribeSettings, type Settings, type ShareQuality } from '../settings'
import { chooseShare, nativeShareAvailable, onShareHold, onShareStop, setChoice } from './nativeShare'
import { VoiceProcessor, type DfnState } from './processor'
import { VP8, forgetProfiles, isHardware, negotiatedCodec, preferProfiles, shareCodec, type CodecChoice } from './shareCodec'
import { setCueContext, sounds } from './sounds'
import { STREAM_BUFFER_MS, setReceiverBuffer } from './streamBuffer'
import { fitStream, videoLimit, type VideoLimit } from './videoLimit'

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
  /** 自己在共享，但用的是软件编码（没有硬件编码、协商不上或硬件编码器起不来），界面上给个感叹号 */
  shareSoftware: boolean
  /** 自己的摄像头开着 */
  camera: boolean
  dfn: DfnState
  error?: string
  /** 这次通话的声音、画面走国内中转（右上角延迟的点变蓝，lib/relay.ts） */
  viaRelay: boolean
  /** 不是错误的一句提示（网页端断开后自动重新连上了） */
  notice?: string
  /** 正在说话的人（用户 ID，包括自己） */
  speaking: string[]
  /** 在这个频道里麦克风关着的人 */
  micOff: string[]
  /** 在共享屏幕的人 */
  streams: string[]
  /** 共享屏幕时带着声音（发了 ScreenShareAudio）的人 */
  streamAudio: string[]
  /** 正在收听谁的直播声音。不记住：每次直播都从关开始，对方停播、自己离开通话就清掉 */
  streamOn: string[]
  /** 共享画面轨道静音着的人（多窗口顺序切换正在换窗口），直播画面上叠「正在切换窗口…」 */
  streamHold: string[]
  /** 开着摄像头的人（包括自己） */
  cams: string[]
  /** 正在放背景音乐的人（不包括自己，自己的看 bgm.ts）：发了一条来源是 unknown 的声音轨道、而且没静音 */
  music: string[]
  /** 这个频道里能不能说话（没有 Speak 权限就只能听） */
  canSpeak: boolean
  /** 这个频道里能不能开摄像头、共享屏幕（Video 权限） */
  canVideo: boolean
  /** 这个频道里能不能听别人（Listen 权限） */
  canListen: boolean
}

/* 背景音乐轨道的专属标识。LiveKit 的「来源」是协议里写死的五种（未知 / 摄像头 / 麦克风 / 屏幕 / 屏幕声音），加不了新的；
   轨道名字是随便起的，所以用名字认：名字是 bgm、来源未知、类型是声音，三样都对才算背景音乐。
   0.2.4 起发出去的背景音乐轨道就叫这个名字，老版本的人放歌也认得出。 */
export const BGM_TRACK = 'bgm'
export const isBgm = (pub: { kind: unknown; source: unknown; trackName: string }) =>
  pub.kind === LK.Track.Kind.Audio && pub.source === LK.Track.Source.Unknown && pub.trackName === BGM_TRACK

// channelId、since、error 也要写出来：set() 是合并，不写的话挂断后还留着上一次的
const IDLE: VoiceSnap = { status: 'idle', channelId: undefined, since: undefined, error: undefined, notice: undefined, muted: false, deafened: false, talking: false, micLive: false, sharing: false, shareSoftware: false, camera: false, viaRelay: false, dfn: 'off', speaking: [], micOff: [], streams: [], streamAudio: [], streamOn: [], streamHold: [], cams: [], music: [], canSpeak: true, canVideo: true, canListen: true }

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

/** 只看语音是不是走国内中转（右上角延迟的点用；不跟着说话指示等别的变化重渲染） */
export function useVoiceViaRelay(): boolean {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => snap.viaRelay)
}

/*
  通话用的 AudioContext 自己建，固定 48 kHz。LiveKit 默认用系统默认采样率建，
  很多 Windows 声卡默认是 44.1 kHz，DeepFilterNet 只能跑 48 kHz，降噪就会直接「失败」。
  交给 LiveKit 的 context 它不会关，所以整个页面复用一个，退出通话时挂起。
*/
let callCtx: AudioContext | null = null
function callAudioContext() {
  if (!callCtx || callCtx.state === 'closed') {
    const c = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    callCtx = c
    // 通话中被系统挂起（睡眠唤醒、音频设备重置、蓝牙耳机切模式）就马上叫醒，不然别人的声音全没了；
    // 设备出错（error 事件）也走一遍自愈。退出通话时是我们自己挂起的，那时 room 已经是 null，不会叫醒
    c.addEventListener('statechange', () => { if (room && c === callCtx && c.state !== 'running' && c.state !== 'closed') healSoon() })
    c.addEventListener('error', () => { if (room && c === callCtx) healSoon() })
  }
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

/**
  route：auto = 按接口走的线路，直连时进不去或进去后很卡会改走中转；
  relay = 直连进不去，用中转再进一次；direct = 改走中转后中转也断了，用直连再进一次（不再盯线路，免得来回跳）。
  后两种只在这个文件里用
*/
export async function joinVoice(c: Client, channelId: string, route: 'auto' | 'relay' | 'direct' = 'auto') {
  if (snap.channelId === channelId && snap.status !== 'idle') return
  const channel = c.channels.get(channelId)
  if (!channel) return
  // 进不去的先说清楚，别把现在的通话挂掉
  const nodes = c.configuration?.features.livekit?.nodes ?? []
  const why = !channel.havePermission('Connect') ? '没有加入这个语音频道的权限'
    : !c.configuration?.features.livekit?.enabled || !nodes.length ? '这个服务器没有开启语音' : null
  if (why) { set({ error: why }); return }
  disconnect(false)
  dropped = null
  const mine = ++attempt
  myId = c.user?.id ?? ''
  cli = c
  set({ ...IDLE, muted: snap.muted, deafened: snap.deafened, status: 'connecting', channelId, ...permsOf(c, channelId) })
  watchPerms(c, channelId)
  watchDeaf(c, channelId)

  // 直连进语音、配了中转时，先在后台把中转信息读好：进不去时马上能换（读的时候不挡着进语音）
  const fallback = route === 'auto' && !relayIce() && canRelay() ? watchPromise(voiceRelayIce()) : null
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
    // 接口走国内中转（或直连进不去在重试）时声音也绕中转：只用中转的 TURN，不试直连东京（试了只会拖慢）
    const ice = route === 'direct' ? null : relayIce() ?? (route === 'relay' ? await voiceRelayIce() : null)
    if (mine !== attempt || room !== r) { r.disconnect(); return }
    // 直连、并且中转信息已经读到：5 秒连不上就算进不去（用户定的「5 秒内没连上就走中转」），
    // 默认要等 15 秒。没读到中转的照旧等 15 秒，免得慢一点的网络白白失败
    const quick = !ice && fallback?.value() ? { peerConnectionTimeout: UDP_GRACE } : {}
    await r.connect(auth.url, auth.token, { autoSubscribe: false, ...quick, ...(ice ? { rtcConfig: relayConfig(ice) } : {}) })
    if (mine !== attempt || room !== r) { r.disconnect(); return }

    set({ status: 'connected', since: Date.now(), viaRelay: !!ice })
    // 直连的：盯着 UDP 和卡不卡，不行就换中转（startRouteWatch）
    if (!ice && route === 'auto') startRouteWatch(r)
    syncDeaf()
    r.startAudio().catch(() => {})
    startWatch()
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
    // 直连的语音服务器连不上（UDP、TCP 都不通，或 5 秒没连上）：有中转就用中转再进一次。
    // 信令连不上、被拒（没权限、令牌不对）不换：信令仍然直连，换了也一样进不去。
    // 先读好中转信息再断开，读的时候通话卡照样显示「连接中」，不会消失一下
    const retry = fallback && mediaFailed(e) ? await fallback.promise : null
    if (mine !== attempt) return
    disconnect(false)
    if (retry && mine === attempt - 1 && snap.status === 'idle') { void joinVoice(c, channelId, 'relay'); return }
    const msg = (e as Error)?.name === 'ConnectionError' ? '连不上语音服务器，稍后再试'
      : e instanceof Error && !(e as { type?: string }).type ? e.message : errorText(e)
    set({ ...IDLE, muted: snap.muted, deafened: snap.deafened, error: msg })
  }
}

export function leaveVoice() {
  dropped = null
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
  unwatchDeaf?.()
  unwatchDeaf = null
  clearTimeout(releaseTimer)
  stopWatch()
  stopRouteWatch()
  switchedRoom = null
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

/* ---------- 让别人看到「关闭了声音」 ---------- */

/*
  服务器记着每个人听不听得到（is_receiving），频道列表、语音页的耳机图标都看它；
  每次进房（包括断线重进）服务器都从「听得到」开始。本机关闭声音的状态和服务器记的不一样时
  报一次：PATCH /channels/{id}/voice_state（本站服务端自加）。进房、重连、点按钮、
  服务器推来的状态变了都走这里，所以晚进的人、没进频道的人看到的也是对的。
  服务器太旧没有这个接口时记住，这次通话不再问（只是别人看不到，自己照样关闭声音）。
*/
let unwatchDeaf: (() => void) | null = null
let deafTimer: ReturnType<typeof setTimeout> | undefined
/** 正在发的那一次属于哪次通话：换了通话不用等旧请求 */
let deafSending: number | null = null
let deafRetries = 0
let deafUnsupported = false

function watchDeaf(c: Client, channelId: string) {
  unwatchDeaf?.()
  clearTimeout(deafTimer)
  deafUnsupported = false
  deafRetries = 0
  unwatchDeaf = createRoot((dispose) => {
    createComputed(() => {
      // 跟着服务器推来的自己那一条走：加入事件到了、断线重连后重新下发、别处改了，都再对一次
      c.channels.get(channelId)?.voiceParticipants.get(c.user?.id ?? '')?.isReceiving()
      untrack(() => syncDeaf())
    })
    return dispose
  })
}

/** 自己点了关闭 / 开启声音：重新给几次重试机会 */
function deafChanged() {
  deafRetries = 0
  syncDeaf()
}

/** 稍等一下再报：连点几下只报最后的状态 */
function syncDeaf(delay = 250) {
  clearTimeout(deafTimer)
  deafTimer = setTimeout(() => void sendDeaf(), delay)
}

async function sendDeaf() {
  const c = cli
  const channelId = snap.channelId
  if (!c || !channelId || deafUnsupported || deafSending === attempt) return
  // 还没连上时服务器那边还没有这个人；连上以后加入事件一到，上面的 watchDeaf 会再叫
  if (snap.status !== 'connected') return
  const me = c.channels.get(channelId)?.voiceParticipants.get(c.user?.id ?? '')
  if (!me) return
  const want = !snap.deafened
  if (me.isReceiving() === want) return
  const mine = attempt
  deafSending = mine
  let again = false
  try {
    // 网络卡住时别一直挂着：10 秒没回当失败，稍后再试
    const r = await Promise.race([
      rawResponse(c.api, 'PATCH', `/channels/${channelId}/voice_state`, { is_receiving: want }),
      new Promise<never>((_, fail) => setTimeout(() => fail(new Error('timeout')), 10_000)),
    ])
    if (mine !== attempt) {
      // 通话已经换了，这次的结果不用管（下面会按新通话再对一次）
    } else if (r.ok) {
      deafRetries = 0
      // 服务器已经记上了；推送可能晚到，先在本地写上，免得这期间又报一次
      me.update({ is_receiving: want })
    } else if (r.status === 404 && !hasErrorType(r.text)) {
      deafUnsupported = true
    } else {
      // 限流、网关报错、服务器那边刚好还没记上这个人（NotConnected）：过一会儿再试
      again = true
    }
  } catch {
    again = mine === attempt
  } finally {
    if (deafSending === mine) deafSending = null
  }
  // 发的时候换了通话：新通话的检查可能被这次挡掉了，按新通话再对一次
  if (mine !== attempt) { syncDeaf(0); return }
  if (again) {
    // 前几次 2/4/8/16/32 秒，之后每分钟一次（服务器恢复后能自己补上）
    syncDeaf(deafRetries < 5 ? 2000 * 2 ** deafRetries++ : 60_000)
  } else {
    // 发的这段时间又点了一下：按现在的状态再对一次（一样就什么都不发）
    syncDeaf(0)
  }
}

function hasErrorType(text: string) {
  try { return !!(JSON.parse(text) as { type?: string })?.type } catch { return false }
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
      // 听不听得到 LiveKit 这边看不出来，先当听得到；服务器的状态推过来会改对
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
  // 再过一会儿自愈一次：重连后补订阅别人的声音、叫醒挂起的播放、检查麦克风（重连时缓存的事件这时也都发完了）
  r.on(LK.RoomEvent.Reconnected, () => { if (live()) { set({ status: 'connected' }); syncDeaf(); recompute(); void syncMic(); healSoon(1000) } })
  r.on(LK.RoomEvent.Disconnected, (reason) => {
    // 连接过程中失败由 joinVoice 的 catch 报错
    if (!live() || snap.status === 'connecting') return
    const why = reason === LK.DisconnectReason.DUPLICATE_IDENTITY ? '你在别的地方加入了语音，这边断开了'
      // 刚开始共享就被移出：多半是服务器嫌画面太大 / 比例不对（见 videoLimit.ts）
      : reason === LK.DisconnectReason.PARTICIPANT_REMOVED && Date.now() - sharePublishedAt < 15000 ? '共享画面大小或比例超出服务器上限，被移出了语音'
      : reason === LK.DisconnectReason.PARTICIPANT_REMOVED ? '你被移出了语音频道'
      : reason === LK.DisconnectReason.ROOM_DELETED ? undefined
      : reason === LK.DisconnectReason.CLIENT_INITIATED ? undefined
      : '语音连接断开了'
    const ch = snap.channelId
    // 通话中改走了中转、中转却连不上（LiveKit 重试到放弃）：用直连再进一次，不再盯线路
    const backDirect = why === '语音连接断开了' && switchedRoom === r && !relayIce() && !!cli && !!ch
    disconnect(true)
    if (backDirect && cli && ch) { console.warn('[voice] 中转断了，改回直连再进一次'); void joinVoice(cli, ch, 'direct'); return }
    if (why) set({ error: why })
    if (isWeb && why === '语音连接断开了' && cli && ch) {
      dropped = { c: cli, channelId: ch, at: Date.now() }
      if (document.visibilityState === 'visible') setTimeout(rejoinDropped, 2000)
    }
  })
  r.on(LK.RoomEvent.LocalTrackPublished, (pub) => { if (live() && pub.source === LK.Track.Source.ScreenShare) sharePublishedAt = Date.now() })
  r.on(LK.RoomEvent.ParticipantConnected, (p) => { if (!live()) return; subscribeAudio(p); recompute(); sounds.someoneJoined(); setTimeout(() => live() && fillFromRoom(r), 3000) })
  r.on(LK.RoomEvent.ParticipantDisconnected, (p) => { if (!live()) return; dropFilled(p.identity); dropMeter(p.identity); recompute(); sounds.someoneLeft() })
  r.on(LK.RoomEvent.TrackPublished, (pub, p) => {
    if (!live()) return
    if (pub.kind === LK.Track.Kind.Audio) pub.setSubscribed(wantAudio(pub, p.identity))
    if (pub.source === LK.Track.Source.ScreenShare) sounds.streamStart()
    if (isBgm(pub)) sounds.bgmStart()
    recompute()
  })
  r.on(LK.RoomEvent.TrackUnpublished, (pub, p) => {
    if (!live()) return
    if (pub.source === LK.Track.Source.ScreenShare) sounds.streamEnd()
    // 他离开频道时音轨也跟着撤掉，那时已经响了离开的声音（人已经从房间里删掉了），不再叠一个
    if (isBgm(pub) && r.remoteParticipants.has(p.identity)) sounds.bgmEnd()
    recompute()
  })
  r.on(LK.RoomEvent.TrackMuted, () => live() && recompute())
  r.on(LK.RoomEvent.TrackUnmuted, () => live() && recompute())
  r.on(LK.RoomEvent.TrackSubscribed, (track, pub, p) => {
    if (!live()) return
    // 直播的画面和声音多缓冲 1 秒，盖住大关键帧晚到和短暂断档；其余轨道明确交回默认（通道会被复用，见 streamBuffer.ts）
    const stream = pub.source === LK.Track.Source.ScreenShare || pub.source === LK.Track.Source.ScreenShareAudio
    setReceiverBuffer(track.receiver, stream ? STREAM_BUFFER_MS : null)
    if (track.kind !== LK.Track.Kind.Audio) return
    const el = track.attach()
    audioBox?.appendChild(el)
    applyVolume(p)
    if (pub.source === LK.Track.Source.Microphone) addMeter(p.identity, track.mediaStreamTrack)
  })
  r.on(LK.RoomEvent.TrackUnsubscribed, (track, pub, p) => {
    // 只是顺手（主播停播这条路还拿得到 receiver）；观众退订时 LiveKit 已经清过，订阅时也一定重设
    setReceiverBuffer(track.receiver, null)
    track.detach().forEach((el) => el.remove())
    if (pub.source === LK.Track.Source.Microphone) dropMeter(p.identity, track.mediaStreamTrack)
  })
  r.on(LK.RoomEvent.ActiveSpeakersChanged, (speakers) => { if (live()) { serverSpeaking = speakers.map((p) => p.identity); tickSpeaking() } })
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
    // 换编码重发（watchShare）时的那一下撤销不算停共享
    if (pub.source === LK.Track.Source.ScreenShare && !republishing) {
      // 在系统的共享条上点了「停止共享」：把系统声音也一起停掉
      const a = r.localParticipant.getTrackPublication(LK.Track.Source.ScreenShareAudio)
      if (a?.track) r.localParticipant.unpublishTrack(a.track).catch(() => {})
      sounds.streamEnd()
      // 停共享（尤其是带系统声音的）会动到系统的音频设备，过一会儿检查一遍通话的声音还通不通
      healSoon(800)
    }
    recompute()
  })
  /*
    LiveKit 的 MediaDevicesError 不再监听：麦克风、摄像头打不开的错误 syncMic、toggleCamera 自己会接住并显示。
    以前在这里把 kind 为空的错误也当成麦克风的：共享屏幕时在选择窗口里点取消（或者选择窗口自己关了）
    也是 NotAllowedError、kind 为空，于是就误报「没有麦克风权限」
  */
}

/*
  设备错误的提示：记下是谁报的，那个设备之后成功打开了就把它的提示收起来
  （以前麦克风报过一次错，后来打开成功了，红字还一直挂着，看起来像一直没权限）
*/
const shownError: { mic?: string; cam?: string; share?: string } = {}
function deviceError(kind: 'mic' | 'cam' | 'share', msg: string) { shownError[kind] = msg; set({ error: msg }) }
function deviceOk(kind: 'mic' | 'cam' | 'share') {
  const msg = shownError[kind]
  shownError[kind] = undefined
  if (msg && snap.error === msg) set({ error: undefined })
  if (kind === 'share' && shareNotice && snap.notice === shareNotice) set({ notice: undefined })
  if (kind === 'share') shareNotice = undefined
}
/*
  共享窗口关了 5 分钟自动停：这是正常结束（多半是人走了、不播了），不当错误报红字，
  只在通话卡下面留一行普通提示；点 × 或者下次共享成功就收起
*/
let shareNotice: string | undefined
function noticeShareStopped() {
  shareNotice = '共享的窗口 5 分钟都没回来，已自动停止共享'
  clearTimeout(noticeTimer)
  set({ notice: shareNotice })
}

/** Windows「隐私和安全性 → 麦克风」是不是关着（读注册表）；不是桌面版或者读不到就是 unknown */
async function micPrivacy(): Promise<'allow' | 'deny' | 'unknown'> {
  if (!isTauri) return 'unknown'
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<'allow' | 'deny' | 'unknown'>('mic_privacy')
  } catch {
    return 'unknown'
  }
}

/** 麦克风打不开的提示：被拒绝（NotAllowedError）时先看 Windows 的开关，真关着才叫用户去设置里开 */
async function micError(e: unknown) {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    // 网页端：浏览器问过、被点了「阻止」，要在地址栏左边的网站设置里改回允许
    if (!isTauri) return '浏览器没允许用麦克风：点地址栏左边的图标，把「麦克风」改成允许'
    const p = await micPrivacy()
    if (p === 'deny') return '没有麦克风权限：Windows 设置 → 隐私和安全性 → 麦克风'
    // Windows 是允许的：多半是设备正在切换之类的一下子的问题，不让用户白跑一趟去设置里找
    return p === 'allow' ? '麦克风这次没打开，再点一下麦克风试试' : '麦克风被拒绝打开，再点一下麦克风试试'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '找不到麦克风'
  if (name === 'NotReadableError') return '麦克风被别的程序占用了'
  return '麦克风打不开'
}

export function camError(e: unknown) {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError') return isTauri ? '没有摄像头权限：Windows 设置 → 隐私和安全性 → 相机' : '浏览器没允许用摄像头：点地址栏左边的图标，把「摄像头」改成允许'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '找不到摄像头'
  // 被占用、或者是没开的虚拟摄像头（OBS、远程软件装的那种）都是这个错
  if (name === 'NotReadableError') return '摄像头打不开：可能被别的程序占用，或者是没有画面的虚拟摄像头'
  return '摄像头打不开'
}

/*
  直播的声音（ScreenShareAudio）是单独的一路：观众默认不收听，要在直播画面的控制条（或右键菜单）里按直播者打开。
  关着时连这一路都不订阅，不下载、省流量，也不影响听这个人说话。
*/
function wantAudio(pub: RemoteTrackPublication, identity: string) {
  if (!snap.canListen) return false
  // 「不听他的背景音乐」也一样：不订阅（他的音符还在，变成灰色划线的）
  if (isBgm(pub) && getSettings().musicMutes[identity]) return false
  return pub.source !== LK.Track.Source.ScreenShareAudio || snap.streamOn.includes(identity)
}

/** 开关某人的直播声音（只在这次直播里有效） */
export function setStreamSound(id: string, on: boolean) {
  if (on === snap.streamOn.includes(id)) return
  set({ streamOn: on ? [...snap.streamOn, id] : snap.streamOn.filter((x) => x !== id) })
  const p = room?.getParticipantByIdentity(id) as RemoteParticipant | undefined
  if (p) subscribeAudio(p)
}

/** 订阅（或者没有 Listen 权限、直播声音关着时退订）一个人的声音 */
function subscribeAudio(p: RemoteParticipant) {
  p.trackPublications.forEach((pub) => { if (pub.kind === LK.Track.Kind.Audio) (pub as RemoteTrackPublication).setSubscribed(wantAudio(pub as RemoteTrackPublication, p.identity)) })
}

function recompute() {
  const r = room
  if (!r) return
  const remotes = [...r.remoteParticipants.values()]
  const lp = r.localParticipant
  set({
    micOff: [...remotes.filter((p) => !p.isMicrophoneEnabled).map((p) => p.identity), ...(snap.micLive ? [] : [lp.identity || myId])],
    streams: [...(lp.isScreenShareEnabled ? [lp.identity || myId] : []), ...remotes.filter((p) => p.getTrackPublication(LK.Track.Source.ScreenShare)).map((p) => p.identity)],
    streamAudio: remotes.filter((p) => p.getTrackPublication(LK.Track.Source.ScreenShareAudio)).map((p) => p.identity),
    // 停播了（或者离开了）的人：下次再直播又从关开始。画面和声音都没了才算停播：
    // 直播者那边换编码重发（republishVp8）时画面轨道会撤一下再发，声音轨道没动，不能因此把开关清掉
    streamOn: snap.streamOn.filter((id) => remotes.some((p) => p.identity === id && (p.getTrackPublication(LK.Track.Source.ScreenShare) || p.getTrackPublication(LK.Track.Source.ScreenShareAudio)))),
    streamHold: [lp, ...remotes].filter((p) => p.getTrackPublication(LK.Track.Source.ScreenShare)?.isMuted).map((p) => p.identity || myId),
    sharing: lp.isScreenShareEnabled,
    ...(lp.isScreenShareEnabled || republishing ? {} : { shareSoftware: false }),
    cams: [...(lp.isCameraEnabled ? [lp.identity || myId] : []), ...remotes.filter((p) => { const c = p.getTrackPublication(LK.Track.Source.Camera); return c && !c.isMuted }).map((p) => p.identity)],
    camera: lp.isCameraEnabled,
    music: remotes.filter((p) => [...p.trackPublications.values()].some((pub) => isBgm(pub) && !pub.isMuted)).map((p) => p.identity),
  })
}

/* ---------- 自愈：声音通路卡住时自己恢复 ---------- */

/*
  有人反馈：静音、关闭声音很久以后再打开，或者开关过带系统声音的直播之后，听不到别人、自己说话也发不出去。
  没抓到现场，就把可能卡住的地方都在这里查一遍，能恢复的直接恢复：
  - 播放：通话的 AudioContext 被系统挂起；别人声音的 <audio> 被暂停（WebRTC 的声音要挂在元素上才会流进音频图）
  - 订阅：别人的声音没订阅上（房间关了自动订阅，重连以后全靠我们自己订）
  - 麦克风：原始麦克风断了、一直没数据，或者处理链的 AudioContext 被挂起、被关
  什么时候查：打开麦克风或声音、重连好、停共享、音频设备变了、窗口回到前台、通话的 AudioContext 状态变了；
  另外通话中每 8 秒巡检一次
*/
let healTimer: ReturnType<typeof setTimeout> | undefined
let watchTimer: ReturnType<typeof setInterval> | undefined
function healSoon(delay = 0) {
  clearTimeout(healTimer)
  healTimer = setTimeout(heal, delay)
}

/** 上一次巡检时没收到声音的订阅：连着两次都没有才重新订阅（刚订阅的本来就要等一下） */
let missing = new Set<string>()
/** 自动重开麦克风：最多 30 秒一次，连着重开两次还不好、或者重开失败了，就不再自动重开，
    等用户自己点（免得一直报错，或者每 30 秒重开一次设备） */
let lastMicRestart = 0
let micRestarts = 0
let micRestartFailed = false

function heal() {
  const r = room
  if (!r || snap.status !== 'connected') return
  try {
    // 播放
    if (callCtx && callCtx.state !== 'running' && callCtx.state !== 'closed') callCtx.resume().catch(() => {})
    const paused = [...(audioBox?.querySelectorAll('audio') ?? [])].some((el) => el.paused)
    if (paused || !r.canPlaybackAudio) r.startAudio().catch(() => {})
    // 订阅
    const nowMissing = new Set<string>()
    if (snap.canListen) {
      for (const p of r.remoteParticipants.values()) {
        for (const pub of p.audioTrackPublications.values()) {
          // 关着的直播声音：不订阅，订阅着的退掉（在别处改了设置、重连后又被订上之类）
          if (!wantAudio(pub, p.identity)) { if (pub.isSubscribed) pub.setSubscribed(false); continue }
          const t = pub.track
          if (t && t.mediaStreamTrack.readyState !== 'ended') {
            // 订阅上了但没挂到元素上（极少见）：挂上
            if (!t.attachedElements.length) { audioBox?.appendChild(t.attach()); applyVolume(p) }
            continue
          }
          if (!missing.has(pub.trackSid)) { nowMissing.add(pub.trackSid); continue }
          // 连着两次都没有声音：重新订阅一次（轨道已经停了的先退订再订）
          if (t) { pub.setSubscribed(false); setTimeout(() => room === r && wantAudio(pub, p.identity) && pub.setSubscribed(true), 300) }
          else pub.setSubscribed(true)
        }
      }
    }
    missing = nowMissing
    applyVolumes()
  } catch (e) {
    console.warn('[voice] 自愈检查出错', e)
  }
  healMic(r)
}

function healMic(r: Room) {
  micBusy = micBusy.then(async () => {
    try {
      if (room !== r || snap.status !== 'connected' || !micShouldBeOn()) return
      const track = r.localParticipant.getTrackPublication(LK.Track.Source.Microphone)?.audioTrack
      if (!track || track.isMuted) return
      const h = processor ? processor.health() : track.mediaStreamTrack.readyState === 'ended' ? 'input' : 'ok'
      if (h === 'suspended') { await processor?.resume(); return }
      if (h === 'ok') { micRestarts = 0; return }
      if (micRestartFailed || micRestarts >= 2 || Date.now() - lastMicRestart < 30_000) return
      lastMicRestart = Date.now()
      micRestarts++
      try {
        // 重新打开麦克风，处理链（降噪）也跟着重建
        await track.restartTrack(captureOptions(getSettings()))
        if (room === r) deviceOk('mic')
      } catch (e) {
        micRestartFailed = true
        const msg = await micError(e)
        if (room === r) deviceError('mic', msg)
      }
    } catch (e) {
      console.warn('[voice] 麦克风自愈出错', e)
    }
  })
}

/*
  网页端：手机锁屏、切到别的 App 时浏览器会停掉麦克风，过一会儿连接也断了（iOS 更快）。
  断开时记下频道；回到前台（本来就在前台就等 2 秒）自动重新加入，连上了给一句提示。
  - 10 分钟以上没回来就不再自动加入；离开超过 2 分钟回来，先静音加入（免得一进去就开着麦克风）
  - 私信、群通话只在里面还有别人时才重新加入：没人了再进去等于重新给对方打电话（响铃、推送、系统消息）
  - 自己点了断开、加入了别的频道、退出登录都不会；5 分钟内最多自动加入 3 次，防止连上就断的死循环
*/
let dropped: { c: Client; channelId: string; at: number } | null = null
let noticeTimer: ReturnType<typeof setTimeout> | undefined
let rejoins: number[] = []
function rejoinDropped() {
  const d = dropped
  if (!d || document.visibilityState !== 'visible') return
  dropped = null
  const ch = d.c.channels.get(d.channelId)
  const away = Date.now() - d.at
  if (away > 10 * 60_000 || snap.status !== 'idle' || !ch) return
  const me = d.c.user?.id
  const call = ch.type === 'DirectMessage' || ch.type === 'Group'
  if (call && ![...ch.voiceParticipants.keys()].some((id) => id !== me)) { set({ error: '通话断开了，对方已经挂断' }); return }
  rejoins = rejoins.filter((t) => Date.now() - t < 5 * 60_000)
  if (rejoins.length >= 3) return
  rejoins.push(Date.now())
  const muted = away > 2 * 60_000
  if (muted && !snap.muted) set({ muted: true })
  void joinVoice(d.c, d.channelId).then(() => {
    if (snap.channelId !== d.channelId || snap.status !== 'connected') return
    set({ error: undefined, notice: muted ? '刚才通话断开了，已经重新连上（先帮你静音了）' : '刚才通话断开了，已经自动重新连上' })
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => { if (snap.notice) set({ notice: undefined }) }, 8000)
  })
}

function startWatch() {
  stopWatch()
  micRestartFailed = false
  micRestarts = 0
  watchTimer = setInterval(heal, 8000)
  meterTimer = setInterval(tickSpeaking, 50)
}

function stopWatch() {
  clearInterval(watchTimer)
  clearInterval(meterTimer)
  clearTimeout(healTimer)
  watchTimer = meterTimer = healTimer = undefined
  for (const id of [...meters.keys()]) dropMeter(id)
  missing = new Set()
  serverSpeaking = []
  lastLoud.clear()
  loudRun.clear()
}

/* ---------- 语音走国内中转 ---------- */

/*
  接口直连时语音也先直连。桌面版配了中转（lib/relay.ts）就盯着这条连接，三种情况改走中转：
    - 5 秒内没连上：进房失败，用中转重进（joinVoice 的 catch，这时还没进房，别人看不到）
    - 进语音满 5 秒那一次看，只靠 TCP 7881 连上、UDP 不通（只判这一次：之后选中的线路临时变成 TCP 不算，
      不然海外成员换个网络就被绕到国内）
    - 通话中连续 10 秒（每 2 秒看一次，连着 5 次）很差：往返超过 300 ms 或收到的声音丢包超过 5%，
      并且量下来经中转更快（离东京远的海外成员直连本来就慢，绕到国内只会更慢，不换；量过不换的一分钟内不再量）
    直播画面冻住不单独算：共享的画面不动时本来就不出新帧，分不清是卡了还是没变化；网络卡住时往返、丢包会先变差
  进房以后改走中转用 LiveKit 的「恢复连接」，不是重新进房：换上只用中转 TURN 的设置，信令用原来的身份重连，
  再重新协商线路（ICE 重启），服务器那边这个人一直在房间里——别人听不到离开/加入，直播和背景音乐不撤不重发，
  看直播的人不受影响。恢复不成 LiveKit 自己会改成整条重进（那时设置已经是中转）；中转也连不上、LiveKit 放弃时，
  用直连再进一次（RoomEvent.Disconnected 里）。每次通话最多换一次，换过去不再换回来。
  界面上只有右上角延迟的点变蓝（viaRelay），没有提示。
  用到 LiveKit 的内部接口：engine.rtcConfig、engine.pcManager、engine.handleDisconnect（升级 livekit-client 要核对）
*/
const canRelay = () => isTauri && !!RELAY_SERVER
const relayConfig = (ice: RTCIceServer[]): RTCConfiguration => ({ iceServers: ice, iceTransportPolicy: 'relay' })
const ROUTE_TICK = 2000
const UDP_GRACE = 5000
const BAD_TICKS = 5
const BAD_RTT = 0.3
const BAD_LOSS = 0.05
let routeTimer: ReturnType<typeof setInterval> | undefined
let routeRoom: Room | null = null
/** 进房以后改走了中转的那个房间（它断了就用直连重进） */
let switchedRoom: Room | null = null
/** 进语音满 5 秒时的 UDP 检查做过没有（只做一次） */
let udpChecked = false

type RouteSample = { udp: boolean | null; rtt?: number; lost: number; got: number }
let lastSample: RouteSample | null = null
let badTicks = 0
/** 量过经中转不更快的时间：一分钟内不再量 */
let comparedAt = 0
const COMPARE_COOLDOWN = 60_000

function stopRouteWatch() {
  clearInterval(routeTimer)
  routeTimer = undefined
  routeRoom = null
  lastSample = null
  badTicks = 0
  comparedAt = 0
  udpChecked = false
}

function startRouteWatch(r: Room) {
  stopRouteWatch()
  if (!canRelay()) return
  routeRoom = r
  const since = Date.now()
  let busy = false
  routeTimer = setInterval(() => {
    if (busy || room !== r || routeRoom !== r || snap.status !== 'connected') return
    // LiveKit 自己在重连时不算
    if (r.state !== LK.ConnectionState.Connected) { lastSample = null; return }
    busy = true
    void routeTick(r, Date.now() - since).finally(() => { busy = false })
  }, ROUTE_TICK)
}

async function routeTick(r: Room, elapsed: number) {
  const s = await sampleRoute(r).catch(() => null)
  if (!s || room !== r || routeRoom !== r) return
  const prev = lastSample
  lastSample = s
  // 第一道：进来满 5 秒时还没走 UDP 连上（只看这一次；之前已经看到 UDP 也算过了）
  if (!udpChecked && (s.udp === true || elapsed >= UDP_GRACE)) {
    udpChecked = true
    if (s.udp !== true) return switchToRelay(r, s.udp === false ? '只连上了 TCP，UDP 不通' : '5 秒还没走 UDP 连上')
  }
  if (!prev) return
  const got = s.got - prev.got, lost = s.lost - prev.lost
  const loss = got + lost >= 50 ? lost / (got + lost) : 0
  const bad = (s.rtt ?? 0) > BAD_RTT || loss > BAD_LOSS
  badTicks = bad ? badTicks + 1 : 0
  if (badTicks < BAD_TICKS || Date.now() - comparedAt < COMPARE_COOLDOWN) return
  // 换之前比一比：经中转（国内入口再到东京）要比现在直连的往返短才换
  badTicks = 0
  comparedAt = Date.now()
  const now = (s.rtt ?? 0) * 1000
  const via = await relayRtt()
  if (room !== r || routeRoom !== r) return
  if (via === null || via >= Math.max(now, BAD_RTT * 1000)) { console.info(`[voice] 直连很卡（${Math.round(now)} ms，丢包 ${(loss * 100).toFixed(1)}%），经中转 ${via === null ? '不通' : Math.round(via) + ' ms'}，不换`); return }
  return switchToRelay(r, `连续 10 秒很差（往返 ${Math.round(now)} ms，丢包 ${(loss * 100).toFixed(1)}%，经中转 ${Math.round(via)} ms）`)
}

/** 读 LiveKit 两条连接的统计：选中的线路是不是 UDP、往返、收到的声音丢包 */
async function sampleRoute(r: Room): Promise<RouteSample> {
  const pcm = r.engine.pcManager
  const out: RouteSample = { udp: null, lost: 0, got: 0 }
  for (const tp of [pcm?.subscriber, pcm?.publisher]) {
    const stats = await tp?.getStats()
    if (!stats) continue
    let pairId: string | undefined
    const pairs: RTCIceCandidatePairStats[] = []
    stats.forEach((v) => {
      if (v.type === 'transport' && v.selectedCandidatePairId) pairId = v.selectedCandidatePairId
      else if (v.type === 'candidate-pair') pairs.push(v as RTCIceCandidatePairStats)
      else if (v.type === 'inbound-rtp' && v.kind === 'audio') { out.got += v.packetsReceived ?? 0; out.lost += Math.max(0, v.packetsLost ?? 0) }
    })
    const pair = (pairId ? pairs.find((x) => x.id === pairId) : undefined) ?? pairs.find((x) => (x as { selected?: boolean }).selected)
    if (out.udp === null || out.udp === false) {
      if (pair?.state === 'succeeded') {
        const local = stats.get(pair.localCandidateId) as { protocol?: string; relayProtocol?: string } | undefined
        out.udp = local?.protocol === 'udp'
        if (pair.currentRoundTripTime !== undefined) out.rtt = Math.max(out.rtt ?? 0, pair.currentRoundTripTime)
      }
    }
  }
  return out
}

async function switchToRelay(r: Room, why: string) {
  stopRouteWatch()
  const ice = await voiceRelayIce()
  if (!ice || room !== r || snap.status !== 'connected') return
  console.warn(`[voice] 直连${why}，改走国内中转`)
  try {
    // 之后 LiveKit 每次建连接、改连接设置（包括它自己断线重连）都只用中转的 TURN
    r.engine.rtcConfig = { ...r.engine.rtcConfig, ...relayConfig(ice) }
    // 「恢复连接」，不是 engine.reconnect()（那个是整条重进：先离开房间再进，别人会听到离开/加入、看直播的被踢）。
    // 恢复时 LiveKit 用同一个身份重连信令，拿新设置 setConfiguration，再做 ICE 重启，轨道都不动
    const engine = r.engine as unknown as { handleDisconnect?: (connection: string) => void }
    if (typeof engine.handleDisconnect !== 'function') throw new Error('livekit-client 没有 handleDisconnect 了')
    switchedRoom = r
    engine.handleDisconnect('switch to relay')
    set({ viaRelay: true })
  } catch (e) {
    console.error('[voice] 换中转失败', e)
  }
}

/** 进不去语音时，哪些错误值得用中转再进一次：线路建不起来（超时、内部错误），不是信令连不上或被拒 */
function mediaFailed(e: unknown): boolean {
  const err = e as { name?: string; reason?: number } | null
  if (err?.name !== 'ConnectionError' || !LK) return false
  return err.reason === LK.ConnectionErrorReason.InternalError || err.reason === LK.ConnectionErrorReason.Timeout
}

/** 后台跑着的 promise，能随时看一眼有没有结果（不等它） */
function watchPromise<T>(promise: Promise<T>): { promise: Promise<T>; value: () => T | undefined } {
  let v: T | undefined
  void promise.then((x) => { v = x }, () => {})
  return { promise, value: () => v }
}

if (typeof window !== 'undefined') {
  // 睡眠唤醒、从托盘里拿出来、插拔耳机以后都查一遍
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    healSoon(200)
    if (dropped) setTimeout(rejoinDropped, 600)
  })
  window.addEventListener('focus', () => healSoon(200))
  navigator.mediaDevices?.addEventListener?.('devicechange', () => healSoon(1500))
}

/* ---------- 谁在说话 ---------- */

/*
  以前只用 LiveKit 服务器算的「正在说话」（ActiveSpeakersChanged）：服务器要攒一段音量再判断，门槛也偏高，
  小声说话、刚开口的那一下常常不亮。现在本地也听每个人的音量（自己听发出去的声音，别人听收到的声音）：
  连着两次（约 0.1 秒）过门槛就亮，停下后再亮 0.4 秒才灭，字和字之间的停顿不会闪。
  服务器说在说话的也算，两边谁先发现都亮。头像上的动画本身没改。
  背景音乐（来源 unknown 的 bgm 音轨）不算说话：本地只给麦克风音轨接分析器；LiveKit 服务器算说话也只看麦克风来源
  （stoatchat/livekit-server 的 UpTrackManager.GetAudioLevel，12-08 核对过），所以只放歌不说话时光圈不会亮。
*/
/** 均方根音量门槛，约 -44 dBFS：正常说话在 -35～-15 之间，降噪后的底噪、对方没说话时都在 -60 以下 */
const LEVEL_ON = 0.006
const HOLD_MS = 400
const meters = new Map<string, { track: MediaStreamTrack; src: MediaStreamAudioSourceNode; an: AnalyserNode }>()
/** 最后一次听到声音的时间（还在这里面的就是亮着的） */
const lastLoud = new Map<string, number>()
/** 连着过门槛的次数 */
const loudRun = new Map<string, number>()
let serverSpeaking: string[] = []
let meterTimer: ReturnType<typeof setInterval> | undefined
const levelBuf = new Float32Array(2048)

/** 别人的麦克风声音接一个分析器（只听，不接扬声器，不影响播放） */
function addMeter(id: string, track: MediaStreamTrack) {
  dropMeter(id)
  try {
    const ctx = callAudioContext()
    const src = ctx.createMediaStreamSource(new MediaStream([track]))
    const an = ctx.createAnalyser()
    an.fftSize = 2048
    src.connect(an)
    meters.set(id, { track, src, an })
  } catch { /* 接不上就只靠服务器的判断 */ }
}

function dropMeter(id: string, track?: MediaStreamTrack) {
  const m = meters.get(id)
  if (!m || (track && m.track !== track)) return
  m.src.disconnect()
  meters.delete(id)
  lastLoud.delete(id)
  loudRun.delete(id)
}

function loud(an: AnalyserNode) {
  const b = levelBuf.subarray(0, Math.min(an.fftSize, levelBuf.length))
  an.getFloatTimeDomainData(b)
  let sum = 0
  for (let i = 0; i < b.length; i++) sum += b[i] * b[i]
  return Math.sqrt(sum / b.length) >= LEVEL_ON
}

function mark(id: string, isLoud: boolean, now: number) {
  if (!isLoud) { loudRun.delete(id); return }
  const n = (loudRun.get(id) ?? 0) + 1
  loudRun.set(id, n)
  // 已经亮着的，一次过门槛就续上；没亮的要连着两次，键盘声、碰麦克风那一下不会亮
  if (n >= 2 || lastLoud.has(id)) lastLoud.set(id, now)
}

function tickSpeaking() {
  const r = room
  if (!r) return
  const now = performance.now()
  try {
    const an = snap.micLive ? processor?.analyser : undefined
    mark(r.localParticipant.identity || myId, !!an && loud(an), now)
    for (const [id, m] of meters) mark(id, loud(m.an), now)
  } catch { /* 音频图正在重建，下一次再算 */ }
  const next = new Set(serverSpeaking)
  for (const [id, t] of lastLoud) {
    if (now - t <= HOLD_MS) next.add(id)
    else lastLoud.delete(id)
  }
  if (next.size !== snap.speaking.length || snap.speaking.some((id) => !next.has(id))) set({ speaking: [...next] })
}

/* ---------- 音量、设备 ---------- */

type AudioKind = 'voice' | 'stream' | 'music'
const audioKind = (pub: RemoteTrackPublication): AudioKind => pub.source === LK.Track.Source.ScreenShareAudio ? 'stream' : isBgm(pub) ? 'music' : 'voice'

/** 说话声音按「每个人的音量」和本机静音；直播声音单独按「直播音量」（本机静音这个人只静他说话，直播声音有自己的开关）；
    背景音乐按「每个人的背景音乐音量」，本机静音这个人、或者单独不听他的背景音乐时都没声 */
function volumeFor(id: string, kind: AudioKind, s = getSettings()) {
  if (snap.deafened) return 0
  if (kind === 'stream') return s.outputVolume * (s.streamVolumes[id] ?? 1)
  if (s.userMutes[id]) return 0
  if (kind === 'music') return s.musicMutes[id] ? 0 : s.outputVolume * (s.musicVolumes[id] ?? 1)
  return s.outputVolume * (s.userVolumes[id] ?? 1)
}

function applyVolume(p: RemoteParticipant) {
  p.audioTrackPublications.forEach((pub) => (pub.track as RemoteAudioTrack | undefined)?.setVolume(volumeFor(p.identity, audioKind(pub))))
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
  if (s.outputVolume !== prev.outputVolume || s.userVolumes !== prev.userVolumes || s.userMutes !== prev.userMutes || s.streamVolumes !== prev.streamVolumes || s.musicVolumes !== prev.musicVolumes || s.musicMutes !== prev.musicMutes) applyVolumes()
  // 不听 / 重新听某人的背景音乐：退订或重新订阅他的那一路
  if (s.musicMutes !== prev.musicMutes) {
    for (const id of new Set([...Object.keys(s.musicMutes), ...Object.keys(prev.musicMutes)])) {
      if (!!s.musicMutes[id] === !!prev.musicMutes[id]) continue
      const p = room.remoteParticipants.get(id)
      if (p) subscribeAudio(p)
    }
  }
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
        // 被拒绝有时只是一下子的（系统音频设备正在切换），等一秒悄悄再试一次，还不行再报
        let err = e
        if (on && (e as Error)?.name === 'NotAllowedError' && room === r) {
          await new Promise((done) => setTimeout(done, 1000))
          err = room === r && micShouldBeOn() && !r.localParticipant.isMicrophoneEnabled
            ? await r.localParticipant.setMicrophoneEnabled(true).then(() => null, (e2) => e2)
            : null
        }
        if (err) {
          failed = true
          const msg = await micError(err)
          if (room === r) deviceError('mic', msg)
        }
      }
    }
    if (room === r && on && r.localParticipant.isMicrophoneEnabled) deviceOk('mic')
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
  if (snap.deafened) { set({ deafened: false, muted: false }); applyVolumes(); deafChanged(); return healAfter(afterMic(sounds.undeafen)) }
  set({ muted: !snap.muted })
  const done = afterMic(snap.muted ? sounds.mute : sounds.unmute)
  return snap.muted ? done : healAfter(done)
}

export function toggleDeafen() {
  set({ deafened: !snap.deafened })
  applyVolumes()
  deafChanged()
  const done = afterMic(snap.deafened ? sounds.deafen : sounds.undeafen)
  return snap.deafened ? done : healAfter(done)
}

/** 打开麦克风 / 声音以后检查一遍通路（静音、关闭声音很久后再打开，正是设备容易出问题的时候）；用户手动点了，允许再自动重开一次麦克风 */
function healAfter(done: Promise<void>) {
  micRestartFailed = false
  micRestarts = 0
  lastMicRestart = 0
  void done.finally(() => healSoon(300))
  return done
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

const QUALITY_LABEL: Record<ShareQuality, string> = { low: '720p · 30 帧', high: '1080p · 30 帧', text: '原画 · 5FPS' }
function quality(q: ShareQuality): { capture: ScreenShareCaptureOptions['resolution']; encoding: VideoEncoding; hint: 'motion' | 'detail' } {
  const P = LK.ScreenSharePresets
  return q === 'low' ? { capture: P.h720fps30.resolution, encoding: P.h720fps30.encoding, hint: 'motion' }
    : q === 'high' ? { capture: P.h1080fps30.resolution, encoding: P.h1080fps30.encoding, hint: 'motion' }
    : { capture: { width: 3840, height: 2160, frameRate: 5 }, encoding: P.original.encoding, hint: 'detail' }
}
export const shareQualities = Object.entries(QUALITY_LABEL).map(([k, label]) => ({ id: k as ShareQuality, label }))

// 最近一次开始共享屏幕的时间：紧接着被移出时，提示里说清是画面超限（发布前、发布后各记一次，服务器踢人可能比发布完成的事件先到）
let sharePublishedAt = 0
/*
  共享前按服务器的画面限制把流缩好、查好（服务器发现超限会直接把人移出语音，见 videoLimit.ts）。
  LiveKit 自己调 getDisplayMedia，所以在外面套一层：共享时设好 shareLimit，拿到流先过一遍 fitStream。
  第一次共享时才套，那时桌面版 sysaudio.ts 的替换早已装好，套在它外面
*/
let shareLimit: VideoLimit | null = null
// 这次共享要优先协商的 H.264 档次（走硬件的那几档，见 shareCodec.ts）
let shareProfiles: string[] = []
let displayWrapped = false
function wrapDisplayMedia() {
  const md = navigator.mediaDevices
  if (displayWrapped || !md?.getDisplayMedia) return
  displayWrapped = true
  const inner = md.getDisplayMedia.bind(md)
  md.getDisplayMedia = async (options?: DisplayMediaStreamOptions) => {
    const stream = await inner(options)
    if (shareLimit) await fitStream(stream, shareLimit)
    for (const t of stream.getVideoTracks()) preferProfiles(t, shareProfiles)
    return stream
  }
}

export async function toggleShare() {
  const r = room
  if (!r || snap.status !== 'connected') return
  // 正在换编码重发：这时候按共享键是想停，记下来重发完再停（不能当成「没在共享」去弹选择窗）
  if (republishing) { stopAfterRepublish = true; return }
  if (r.localParticipant.isScreenShareEnabled) {
    await r.localParticipant.setScreenShareEnabled(false).catch(() => {})
    recompute()
    healSoon(800)
    return
  }
  if (!snap.canVideo) { deviceError('share', '这里没有共享屏幕的权限'); return }
  const limit = videoLimit(cli)
  // 桌面版：先弹我们自己的选择窗，选好的来源由 getDisplayMedia（sysaudio.ts 里替换过的）接走
  if (await nativeShareAvailable()) {
    const c = await chooseShare()
    if (!c || room !== r || snap.status !== 'connected' || r.localParticipant.isScreenShareEnabled) return
    // 记下这次的清晰度、声音、分页；多窗口的顺序也记着（不记窗口句柄，下次按程序和类名对上开着的窗口）
    setSettings({
      shareQuality: c.quality, shareAudio: c.audio, shareTab: c.chain ? 'chain' : c.source.kind,
      ...(c.chain ? { shareChain: c.chain.map(({ id: _id, ...e }) => e) } : {}),
    })
    setChoice(c, limit)
  }
  const s = getSettings()
  const q = quality(s.shareQuality)
  // 优先显卡硬件编码（设置里开了 AV1 就 AV1 > H.264），不和被共享的软件抢 CPU（见 shareCodec.ts）
  const choice = await shareCodec({
    width: q.capture?.width ?? 1920, height: q.capture?.height ?? 1080,
    framerate: q.capture?.frameRate ?? 30, bitrate: q.encoding.maxBitrate, av1: s.shareAv1,
  })
  if (room !== r || snap.status !== 'connected' || r.localParticipant.isScreenShareEnabled) { setChoice(null); return }
  wrapDisplayMedia()
  shareLimit = limit
  shareProfiles = choice.profiles
  try {
    sharePublishedAt = Date.now()
    await r.localParticipant.setScreenShareEnabled(true, {
      audio: s.shareAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
      resolution: q.capture,
      contentHint: q.hint,
      selfBrowserSurface: 'exclude',
      systemAudio: s.shareAudio ? 'include' : 'exclude',
    }, publishOptions(choice, q.encoding))
    sounds.streamStart()
    // 共享成功了：收起上次共享失败留下的提示（比如「共享屏幕失败：抓不到画面」）
    deviceOk('share')
    set({ shareSoftware: !choice.hardware })
    const published = r.localParticipant.getTrackPublication(LK.Track.Source.ScreenShare)?.track
    if (published) void watchShare(r, published as LocalVideoTrack, choice, q.encoding)
  } catch (e) {
    // 在选择窗口里点了取消
    if ((e as Error)?.name !== 'NotAllowedError' && (e as Error)?.name !== 'AbortError') deviceError('share', '共享屏幕失败：' + ((e as Error)?.message ?? ''))
  } finally {
    setChoice(null)
    shareLimit = null
    shareProfiles = []
  }
  recompute()
}

function publishOptions(choice: CodecChoice, encoding: VideoEncoding) {
  return {
    screenShareEncoding: encoding,
    videoCodec: choice.codec,
    // 只编一路：联播会再编一路半尺寸的画面，CPU 开销多一半
    simulcast: false,
    // AV1 有观众解不了（比如老 iPhone 的 Safari）时，服务器会让这边再编一路 VP8 给他；没人需要就不编
    backupCodec: choice.codec === 'av1' ? { codec: 'vp8' as const } : false,
  }
}

// 正在换编码重发：这期间的撤销 / 发布不当成停止 / 开始共享；这期间要停共享就记下来，重发完再停
let republishing = false
let stopAfterRepublish = false
// 编码层开着（有人在看）累计多久还一帧没编出来，就算编码器没起来
const WATCH_MS = 4000

const encodedFrames = async (sender: RTCRtpSender) => {
  let frames = 0
  const stats = await sender.getStats()
  stats.forEach((x) => { if (x.type === 'outbound-rtp' && x.kind === 'video') frames += (x as RTCOutboundRtpStreamStats).framesEncoded ?? 0 })
  return frames
}

/*
  盯着这一次共享（track 绑定当次发布，停了重开不会串到新的共享上）：
  - 编码层开着累计 4 秒还一帧没编出来（硬件编码器起不来、档次不对等；原生共享每秒至少补一帧，正常一定有）：
    去掉档次偏好、改用 VP8 重发。房间开了 dynacast，没人看时服务器会让这边暂停编码（编码层 active = false），
    那段时间不计时，免得把「没人看」当成「编不出来」；
  - 编出帧以后，看实际协商出来的是不是选的那种硬件编码（服务器不支持、被退回别的编码等），不是就在界面上提示软件编码。
  控制台记一行结果，方便实机确认（WebView2 的 getStats 不给 encoderImplementation）。
*/
async function watchShare(r: Room, track: LocalVideoTrack, choice: CodecChoice, encoding: VideoEncoding) {
  const current = () => room === r && r.localParticipant.getTrackPublication(LK.Track.Source.ScreenShare)?.track === track
  let activeMs = 0
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    if (!current() || !track.sender) return
    const sender = track.sender
    let frames: number
    try { frames = await encodedFrames(sender) } catch { return }
    if (!current()) return
    const got = negotiatedCodec(sender)
    const desc = got ? `${got.mime}${got.profile ? ' ' + got.profile : ''}` : '（还没协商出编码）'
    if (frames > 0 || choice.codec === 'vp8') {
      const hw = !!got && isHardware(choice, got)
      console[hw ? 'info' : 'warn'](`[share] ${desc}，已编 ${frames} 帧，${hw ? '硬件编码' : '软件编码'}`)
      set({ shareSoftware: !hw })
      return
    }
    const active = sender.getParameters().encodings?.some((e: RTCRtpEncodingParameters) => e.active !== false) ?? true
    if (!active || track.isMuted) continue
    activeMs += 1000
    if (activeMs < WATCH_MS) continue
    console.warn(`[share] ${desc} 编码层开了 ${WATCH_MS / 1000} 秒一帧都没编出来，改用 VP8 重发`)
    await republishVp8(r, track, encoding)
    return
  }
}

async function republishVp8(r: Room, track: LocalVideoTrack, encoding: VideoEncoding) {
  const media = track.mediaStreamTrack
  forgetProfiles(media)
  republishing = true
  stopAfterRepublish = false
  let ok = false
  try {
    await r.localParticipant.unpublishTrack(track, false)
    if (room === r && media.readyState !== 'ended') {
      await r.localParticipant.publishTrack(media, { source: LK.Track.Source.ScreenShare, ...publishOptions(VP8, encoding) })
      ok = true
    }
  } catch (e) {
    console.warn('[share] 改用 VP8 重发失败', e)
  } finally {
    republishing = false
  }
  if (room !== r) { media.stop(); return }
  if (!ok) {
    // 发不出去：把抓取、顶部小条和共享声音都停掉，界面回到没在共享。
    // 用户本来就点了停止、或者被共享的窗口已经关了（画面轨道已结束），就是正常停止，不报错
    const wanted = stopAfterRepublish || media.readyState === 'ended'
    stopAfterRepublish = false
    media.stop()
    const a = r.localParticipant.getTrackPublication(LK.Track.Source.ScreenShareAudio)
    if (a?.track) await r.localParticipant.unpublishTrack(a.track).catch(() => {})
    set({ shareSoftware: false })
    if (!wanted) deviceError('share', '共享画面发不出去，已停止共享')
    recompute()
    healSoon(800)
    return
  }
  set({ shareSoftware: true })
  recompute()
  if (stopAfterRepublish) { stopAfterRepublish = false; await stopShare() }
}

/** 停止共享（顶部小条上点「停止」、被共享的窗口关掉了） */
export async function stopShare() {
  const r = room
  // 正在换编码重发：重发完再停
  if (republishing) { stopAfterRepublish = true; return }
  if (!r || !r.localParticipant.isScreenShareEnabled) return
  await r.localParticipant.setScreenShareEnabled(false).catch(() => {})
  if (room === r) { recompute(); healSoon(800) }
}
onShareStop((reason) => {
  void stopShare().then(() => {
    // 共享的窗口（多窗口时是排着的都）关了 5 分钟没回来，Rust 那边自己停了。下次共享成功会自动收起这条提示
    if (reason === 'timeout' && snap.status === 'connected') noticeShareStopped()
  })
})
/*
  多窗口顺序切换换窗口时（见 nativeShare 的 onShareHold）：共享画面轨道静音 / 取消静音。
  只是关掉轨道再发个信号（屏幕共享静音不会停掉轨道），观众端看到静音就叠点阵「正在切换窗口…」
*/
onShareHold((hold) => {
  const r = room
  const pub = r?.localParticipant.getTrackPublication(LK.Track.Source.ScreenShare) as LocalTrackPublication | undefined
  if (!r || !pub?.track || pub.isMuted === hold) return
  return (hold ? pub.mute() : pub.unmute()).catch((e) => console.warn('[share] 静音信号', e)).finally(() => { if (room === r) recompute() })
})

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
      deviceOk('cam')
    }
  } catch (e) {
    deviceError('cam', camError(e))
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

export function clearVoiceError() { shownError.mic = shownError.cam = shownError.share = undefined; if (snap.error || snap.notice) set({ error: undefined, notice: undefined }) }

/** 退出登录、换账号时 */
export function resetVoice() { dropped = null; disconnect(false); set(IDLE) }

// 开发模式下给自动化测试用：不连 LiveKit 也能把界面切到「已连接」各种状态
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __voice: unknown }).__voice = { set, get: () => snap }
