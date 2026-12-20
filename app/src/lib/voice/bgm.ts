import { useSyncExternalStore } from 'react'
import { isTauri } from '../native'
import { getSettings, setSettings, useSettings } from '../settings'
import { BGM_TRACK, getRoom, getVoice, subscribeVoice } from './voice'
import { nativeSystemAudioSupported, pcmStats, wakeContext, watchPcmStats } from './sysaudio'
import { sounds } from './sounds'
import workletUrl from './pcmWorklet.ts?worker&url'
import type { PcmOptions } from './pcmWorklet'
import type { LocalAudioTrack } from 'livekit-client'

/*
  背景音乐：把电脑上一个程序（网易云、QQ 音乐、Spotify…）的声音放进通话，大家都能听到。
  Rust 用 WASAPI 进程回环只抓那个程序的声音（sysaudio.rs 的 bgm_*），这里变成一条音轨发到 LiveKit（名字 bgm）。
  音量是「大家听到的」大小，默认 30%；自己照常从那个程序听，不经过这里。
  开着「共享屏幕 + 系统声音」时，系统声音里已经有这首歌了，背景音乐自动静音，免得大家听到两遍。
  离开语音就停。只有桌面版、Windows 10 20348 / Windows 11 以上能用。
*/

/** name 是程序版本信息里的说明（「Google Chrome」），icon 是 48×48 PNG 的 data URL；取不到都是 null */
export type BgmSource = { pid: number; exe: string; path: string; name?: string | null; icon?: string | null; playing: boolean }
/** away：选的程序关了，正在等它（同名程序）重新打开，这期间音轨静音。
    name：给人看的名字（和来源列表里显示的一样，见 sourceName），提示里用它，不用 exe 名 */
export type BgmSnap = { on: boolean; starting: boolean; exe: string; name: string; pid: number; held: boolean; away: boolean; error?: string }

/** 开发时在浏览器里看界面用：window.__bgm = { sources: [...] }，window.__bgm.set({ on: true, exe }) */
const dev = import.meta.env.DEV && typeof window !== 'undefined' ? ((window as unknown as { __bgm?: { sources?: BgmSource[] } }).__bgm ??= {}) : null

const OFF: BgmSnap = { on: false, starting: false, exe: '', name: '', pid: 0, held: false, away: false }
let snap: BgmSnap = OFF
const subs = new Set<() => void>()
const set = (p: Partial<BgmSnap>) => { snap = { ...snap, ...p }; subs.forEach((f) => f()) }

export function useBgm() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => snap)
}

/** 别人现在听不听得到我的背景音乐（和音轨静不静音一致）：在放、没被带系统声音的共享顶掉、程序没关、音量不是 0。自己头上的音符按这个显示 */
export function useBgmAudible() {
  const b = useBgm()
  const vol = useSettings().bgmVolume
  return b.on && !b.held && !b.away && vol > 0
}

/** 常见播放器的中文名，列表里好认；别的用程序自己写的说明，再没有就显示程序名 */
const NAMES: Record<string, string> = {
  'cloudmusic.exe': '网易云音乐', 'qqmusic.exe': 'QQ音乐', 'kugou.exe': '酷狗音乐', 'kwmusic.exe': '酷我音乐', 'spotify.exe': 'Spotify',
  'foobar2000.exe': 'foobar2000', 'roon.exe': 'Roon', 'raatserver.exe': 'Roon', 'potplayermini64.exe': 'PotPlayer', 'potplayermini.exe': 'PotPlayer', 'vlc.exe': 'VLC', 'music.ui.exe': '媒体播放器',
  'applemusic.exe': 'Apple Music', 'itunes.exe': 'iTunes', 'chrome.exe': 'Chrome', 'msedge.exe': 'Edge', 'firefox.exe': 'Firefox', 'bilibili.exe': '哔哩哔哩',
  'aimp.exe': 'AIMP', 'musicbee.exe': 'MusicBee', 'lx-music-desktop.exe': '洛雪音乐', 'yesplaymusic.exe': 'YesPlayMusic',
}
/* Mac 上 exe 是 .app 包名（Roon.app），desc 是程序自己的名字（NSRunningApplication.localizedName） */
/** 这些说明太笼统（打包工具自己的名字），不如程序名好认 */
const VAGUE = new Set(['electron', 'node.js', 'java(tm) platform se binary', 'openjdk platform binary', 'python', 'application'])
export const sourceName = (exe: string, desc?: string | null) => {
  const d = desc?.trim()
  return NAMES[exe.toLowerCase()] ?? (d && d.length <= 40 && !VAGUE.has(d.toLowerCase()) ? d : exe.replace(/\.(exe|app)$/i, ''))
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

/** 这台电脑能不能用（和共享屏幕抓系统声音是同一个系统要求） */
export const bgmSupported = () => (dev?.sources ? Promise.resolve(true) : nativeSystemAudioSupported())

export async function listBgmSources(): Promise<BgmSource[]> {
  if (dev?.sources) return dev.sources
  if (!isTauri) return []
  return invoke<BgmSource[]>('bgm_sources')
}

/** 背景音乐发送码率上限：192 kbps 立体声 Opus（livekit 自带最高一档 musicHighQualityStereo 是 128k）。
    LiveKit 服务端回的 SDP 允许到 510k，服务端配置里没有音频码率上限，不会被压回去 */
const BGM_PRESET = { maxBitrate: 192_000 }

/** name 是列表里拿到的程序说明（BgmSource.name），没有就按 exe 名找 */
type BgmStart = Pick<BgmSource, 'pid' | 'exe' | 'name'>

type Live = { id: number; ctx: AudioContext; gain: GainNode; track: MediaStreamTrack; lk: LocalAudioTrack; room: object; analyser: AnalyserNode }
let live: Live | null = null
let busy: Promise<void> = Promise.resolve()

/** 开始放某个程序的声音（已经在放别的就换过去） */
export function startBgm(src: BgmStart) {
  return (busy = busy.then(() => start(src)))
}

/** sound：响「背景音乐关了」的提示音（自己点停、没权限了）；离开频道时已经有离开的声音，不叠 */
export function stopBgm(sound = true) {
  return (busy = busy.then(() => stop(sound)))
}

/** 按键上点一下：在放就停；没在放就放上次选的那个程序（找不到就返回 false，让面板自己弹出来选） */
export async function toggleBgm(): Promise<boolean> {
  if (snap.on || snap.starting) { await stopBgm(); return true }
  const last = getSettings().bgmExe
  if (!last) return false
  const list = await listBgmSources().catch(() => [])
  const hit = list.find((s) => s.exe.toLowerCase() === last.toLowerCase())
  if (!hit) return false
  await startBgm(hit)
  return true
}

/** 正在放的背景音乐（大家听到的大小），给通话卡的频谱用 */
export const bgmAnalyser = () => live?.analyser

export function setBgmVolume(v: number) {
  const x = Math.max(0, Math.min(1, v))
  setSettings({ bgmVolume: x })
  applyGain()
}

/* 大家听不到的时候（共享屏幕带系统声音、选的程序关了在等它重开、或者音量拖到 0）把这条音轨真的静音：
   别人那边看到它静音了，音符就消失（不会「有音符没声音」）；服务端也会收到 track_muted，没进频道的人看到的音符一起消失。
   来源是 unknown 的音轨静音只是不发声，不会停掉我们自己的 MediaStreamTrack（livekit-client 只对麦克风这么做） */
const silentNow = () => snap.held || snap.away || getSettings().bgmVolume <= 0

function applyGain() {
  if (!live) return
  const v = snap.held ? 0 : getSettings().bgmVolume
  live.gain.gain.setTargetAtTime(v, live.ctx.currentTime, 0.05)
  const silent = silentNow()
  if (silent !== live.lk.isMuted) void (silent ? live.lk.mute() : live.lk.unmute()).catch(() => {})
}

async function start(src: BgmStart) {
  // 换来源、断线重连重新发布时本来就在放：不响「开始」
  const wasOn = snap.on
  await stop(false)
  const room = getRoom()
  if (!room || getVoice().status !== 'connected') { set({ error: '先进语音频道' }); return }
  // 服务端只给同时能说话和开视频的人放行背景音乐这条音轨
  if (!getVoice().canSpeak || !getVoice().canVideo) { set({ error: '这里要有说话和视频权限才能放背景音乐' }); return }
  set({ starting: true, error: undefined, exe: src.exe, name: sourceName(src.exe, src.name), pid: src.pid })
  const ctx = new AudioContext({ sampleRate: 48000 })
  let id: number | undefined
  try {
    await ctx.audioWorklet.addModule(workletUrl)
    // 背景音乐晚一点没关系，不卡最要紧：攒 200 毫秒再播，主线程卡这么久以内都不断，断过就自动多攒、最多 300 毫秒；堆到 600 毫秒才跳
    const node = new AudioWorkletNode(ctx, 'stoat-pcm-player', {
      numberOfInputs: 0, outputChannelCount: [2], processorOptions: { target: 9600, ceil: 14400, max: 28800 } satisfies PcmOptions,
    })
    let alive = true
    watchPcmStats('bgm', node.port, () => alive)
    ctx.addEventListener('statechange', () => { if (ctx.state === 'closed') { alive = false; delete pcmStats.bgm } })
    const gain = ctx.createGain()
    gain.gain.value = 0
    const dest = ctx.createMediaStreamDestination()
    node.connect(gain).connect(dest)
    // 通话卡的点阵频谱里垫一层浅色的背景音乐（音量调过之后的，就是大家听到的大小）
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.6
    gain.connect(analyser)
    const { Channel } = await import('@tauri-apps/api/core')
    const ch = new Channel<ArrayBuffer | number[]>()
    ch.onmessage = (data) => {
      const f = data instanceof ArrayBuffer ? new Float32Array(data) : new Float32Array(new Uint8Array(data).buffer)
      node.port.postMessage(f, [f.buffer])
    }
    await listenSource()
    // 带上程序名：这个程序关了以后同名程序重开，Rust 那边自动接上（见下面的 bgm-source）
    id = await invoke<number>('bgm_start', { pid: src.pid, exe: src.exe, onChunk: ch })
    // 前面等了好几步，AudioContext 可能还没跑起来（没跑起来发出去的就是静音）
    await wakeContext(ctx)
    const track = dest.stream.getAudioTracks()[0]
    // 进来的路上离开了语音
    if (getRoom() !== room) throw new Error('left')
    const LK = await import('livekit-client')
    const lk = new LK.LocalAudioTrack(track, undefined, true)
    // 一开始就该静音的（正在带系统声音共享、音量是 0、断线重连时本来就静音着）发布前先静音，免得别人那边音符闪一下
    const held = heldNow()
    // 启动时程序就已经关了（断线重连拿旧进程号重开）：Rust 在返回编号之前就发了「在等」
    const away = early.get(id) === null
    if (held || away || getSettings().bgmVolume <= 0) await lk.mute()
    await room.localParticipant.publishTrack(lk, {
      name: BGM_TRACK, source: LK.Track.Source.Unknown, audioPreset: BGM_PRESET, dtx: false, red: false, forceStereo: true,
    })
    live = { id, ctx, gain, track, lk, room, analyser }
    setSettings({ bgmExe: src.exe })
    // 发布要几百毫秒，这期间可能开 / 停了带系统声音的共享：按现在的状态记，applyGain 会把静音也对上
    const p = early.get(id)
    early.clear()
    set({ on: true, starting: false, held: heldNow(), away: p === null, ...(p ? { pid: p } : {}) })
    applyGain()
    if (!wasOn) sounds.bgmStart()
  } catch (e) {
    if (id !== undefined) invoke('bgm_stop', { id }).catch(() => {})
    ctx.close().catch(() => {})
    const msg = (e as Error)?.message
    // 服务端发的通话令牌里没放行这种音轨（stoatchat 要允许 unknown 来源）
    const denied = /permission/i.test(String(msg ?? e))
    set({ ...OFF, error: msg === 'left' ? undefined : denied ? '服务器还不支持背景音乐，要先更新服务端' : '放不了这个程序的声音' + (typeof e === 'string' ? `：${e}` : '') })
  }
}

async function stop(sound = false) {
  const l = live
  live = null
  if (l) {
    if (sound) sounds.bgmEnd()
    const room = getRoom()
    if (room) await room.localParticipant.unpublishTrack(l.lk).catch(() => {})
    l.track.stop()
    invoke('bgm_stop', { id: l.id }).catch(() => {})
    l.ctx.close().catch(() => {})
  }
  early.clear()
  if (snap.on || snap.starting || snap.away) set({ on: false, starting: false, away: false })
}

/*
  选的程序关了 / 同名程序重开接上了（Rust 的 bgm-source 事件，pid 为空 = 在等）。
  在等的时候把音轨静音：别人那边音符消失，不会「有音符没声音」；接上后按音量恢复。
  事件可能比 bgm_start 返回编号来得早，先记在 early 里，start 发布完再对上
*/
const early = new Map<number, number | null>()
let sourceListening: Promise<unknown> | null = null
/** 开始放之前先订阅好（返回订阅完成），不然程序一开始就关着时 Rust 马上发的「在等」会漏掉 */
function listenSource() {
  if (!isTauri) return Promise.resolve()
  return (sourceListening ??= import('@tauri-apps/api/event').then(({ listen }) => listen<{ id: number; pid: number | null }>('bgm-source', (e) => {
    const { id, pid } = e.payload
    if (!live || live.id !== id) { early.set(id, pid); return }
    set(pid === null ? { away: true } : { away: false, pid })
    applyGain()
  })).catch(() => { sourceListening = null }))
}

/** 共享屏幕带系统声音时，系统声音里已经有音乐了 */
const heldNow = () => getVoice().sharing && getSettings().shareAudio

export function clearBgmError() { if (snap.error) set({ error: undefined }) }

// 离开语音、换频道就停；共享屏幕（带系统声音）开关时暂停 / 恢复
let lastChannel: string | undefined
subscribeVoice(() => {
  const v = getVoice()
  if ((v.status === 'idle' || v.channelId !== lastChannel || !v.canSpeak || !v.canVideo) && (snap.on || snap.starting)) {
    // 离开、换频道：有离开的声音了；还在频道里但没了说话 / 视频权限：响一下让人知道背景音乐停了
    void stopBgm(v.status !== 'idle' && v.channelId === lastChannel)
  }
  lastChannel = v.channelId
  // 断线重连换了一个新的房间：音轨跟着旧房间没了，在新房间里重新放
  if (snap.on && live && v.status === 'connected' && getRoom() && getRoom() !== live.room) void startBgm({ pid: snap.pid, exe: snap.exe, name: snap.name })
  if (snap.on) {
    const held = heldNow()
    if (held !== snap.held) { set({ held }); applyGain() }
  }
})

if (dev) Object.assign(dev, { set })
