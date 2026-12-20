import { isMacApp, isTauri } from '../native'
import workletUrl from './pcmWorklet.ts?worker&url'
import type { PcmOptions, PcmStats } from './pcmWorklet'

/*
  共享屏幕时的系统声音。WebView2 的 getDisplayMedia 经常拿不到声音，而且就算拿到，
  也包含通话里别人的声音，别人会听到自己的回声。
  所以桌面版在 Windows 10 20348 / Windows 11 上改用 Rust 的 WASAPI 进程回环：
  抓电脑上所有声音，但排除 Stoat 自己。从旧的网页外壳搬过来（shim.js）。
  抓的是整台电脑的声音，所以只在共享整个屏幕时用；只共享一个窗口时不加，免得把别的程序的声音也发出去。
*/

let supported: Promise<boolean> | undefined

/** 两路原生声音（共享屏幕、背景音乐）播放缓冲的统计，每秒更新：缓冲毫秒数、断了几次、跳了几次。测卡顿时在控制台看 window.__pcmStats */
export const pcmStats: { share?: PcmStats; bgm?: PcmStats } = {}
if (typeof window !== 'undefined') (window as unknown as { __pcmStats: typeof pcmStats }).__pcmStats = pcmStats

/** 接住 worklet 每秒报的统计，顺便问一下 Rust 那边系统丢过几次声音（drops 在涨 = 卡在抓取；underruns 在涨 = 卡在主线程送数据） */
export function watchPcmStats(kind: 'share' | 'bgm', port: MessagePort, alive: () => boolean) {
  port.onmessage = (e: MessageEvent<PcmStats>) => {
    if (!alive()) return
    // 丢声数是随后异步补上的：先带上上一次的，免得每秒有一瞬间是空的
    pcmStats[kind] = { ...e.data, drops: pcmStats[kind]?.drops }
    invoke<[number, number]>('sysaudio_drops').then((d) => { if (alive() && pcmStats[kind]) pcmStats[kind].drops = d[kind === 'share' ? 0 : 1] }).catch(() => {})
  }
}

/** AudioContext 没跑起来就叫一下，最多等 1.5 秒（音频设备起不来时 resume 可能一直不返回，后面的停止都会排不上） */
export function wakeContext(ctx: AudioContext) {
  if (ctx.state === 'running') return Promise.resolve()
  return Promise.race([ctx.resume().catch(() => {}), new Promise<void>((r) => setTimeout(r, 1500))])
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

export function nativeSystemAudioSupported() {
  supported ??= isTauri ? invoke<boolean>('sysaudio_supported').catch(() => false) : Promise.resolve(false)
  return supported
}

/** 原生抓的声音轨道。retarget：换成抓另一个程序的声音（多窗口顺序切换换了窗口时），null = 先停着（窗口都关了） */
export type NativeAudioTrack = MediaStreamTrack & { retarget: (pid: number | null) => Promise<void> }

/** 原生抓的系统声音。pid：只抓这个程序（和它的子进程）的声音；不给就是整台电脑（都不含 Stoat 自己） */
export async function nativeTrack(pid?: number): Promise<NativeAudioTrack> {
  const ctx = new AudioContext({ sampleRate: 48000 })
  let id: number | undefined
  try {
    await ctx.audioWorklet.addModule(workletUrl)
    // 共享屏幕的声音要和画面对得上，缓冲比背景音乐小一点：攒 80 毫秒再播，断过就自动多攒、最多 160 毫秒（画面也走主线程，卡的时候一起卡）；堆到 400 毫秒才跳
    const node = new AudioWorkletNode(ctx, 'stoat-pcm-player', {
      numberOfInputs: 0, outputChannelCount: [2], processorOptions: { target: 3840, ceil: 7680, max: 19200 } satisfies PcmOptions,
    })
    let alive = true
    watchPcmStats('share', node.port, () => alive)
    ctx.addEventListener('statechange', () => { if (ctx.state === 'closed') { alive = false; delete pcmStats.share } })
    const dest = ctx.createMediaStreamDestination()
    node.connect(dest)
    const { Channel } = await import('@tauri-apps/api/core')
    // 每次开始抓都用新的 Channel：Tauri 的 Channel 按消息序号排队，同一个跨两次调用用，序号会对不上、后面的声音全卡住
    const begin = (p: number | undefined) => {
      const ch = new Channel<ArrayBuffer | number[]>()
      ch.onmessage = (data) => {
        const f = data instanceof ArrayBuffer ? new Float32Array(data) : new Float32Array(new Uint8Array(data).buffer)
        node.port.postMessage(f, [f.buffer])
      }
      // 每次抓取有自己的编号，停的时候只停自己这一次
      return invoke<number>('sysaudio_start', { onChunk: ch, pid: p ?? null })
    }
    id = await begin(pid)
    // 前面等了好几步，AudioContext 可能还没跑起来（没跑起来发出去的就是静音）
    await wakeContext(ctx)
    return wrap(dest.stream.getAudioTracks()[0], ctx, id, pid, begin)
  } catch (e) {
    // 半路失败：音频图和原生抓取都收掉
    if (id !== undefined) invoke('sysaudio_stop', { id }).catch(() => {})
    ctx.close().catch(() => {})
    throw e
  }
}

function wrap(track: MediaStreamTrack, ctx: AudioContext, first: number, firstPid: number | undefined, begin: (pid: number | undefined) => Promise<number>) {
  let stopped = false
  // 现在这一路抓取的编号和程序；undefined = 停着（等窗口）
  let id: number | undefined = first
  let pid = firstPid
  const stop = () => {
    if (stopped) return
    stopped = true
    if (id !== undefined) invoke('sysaudio_stop', { id }).catch(() => {})
    id = undefined
    ctx.close().catch(() => {})
  }
  const original = track.stop.bind(track)
  track.stop = () => { stop(); original() }
  track.addEventListener('ended', stop)
  /*
    换程序：同一个音频图、同一条轨道（LiveKit 不用重新发布），底下的抓取停了换新的。
    先停再起：先起新的再停旧的会有一瞬间两路声音叠在一起；先停再起的空档实机听了再说。排着队一个一个来
  */
  let queue = Promise.resolve()
  const retarget = (next: number | null) => {
    queue = queue.then(async () => {
      if (stopped || (next !== null && next === pid && id !== undefined)) return
      if (id !== undefined) { await invoke('sysaudio_stop', { id }).catch(() => {}); id = undefined }
      pid = next ?? undefined
      if (next === null) return
      try {
        const started = await begin(next)
        if (stopped) invoke('sysaudio_stop', { id: started }).catch(() => {})
        else id = started
      } catch (e) {
        console.warn('[share] 声音换不到新窗口的程序', e)
      }
    })
    return queue
  }
  return Object.assign(track, { retarget })
}

/**
  共享整个屏幕且要声音时：把流里的声音换成原生抓的（整台电脑、不含 Stoat 自己）。
  只共享一个窗口时不换（浏览器给了这个窗口的声音就用它的）；原生抓不到就保留原来的
*/
export async function addNativeAudio(stream: MediaStream, wantAudio: boolean): Promise<MediaStream> {
  if (!wantAudio || !(await nativeSystemAudioSupported())) return stream
  const surface = (stream.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface
  if (surface !== 'monitor') return stream
  try {
    const track = await nativeTrack()
    const videos = stream.getVideoTracks()
    // 等原生抓取启动的这段时间里共享已经停了（系统共享条上点了停止）：ended 事件已经错过，
    // 不查的话这一路原生抓取和它的 AudioContext 就一直留着
    if (!videos.length || videos.some((v) => v.readyState === 'ended')) {
      track.stop()
      return stream
    }
    for (const t of stream.getAudioTracks()) { t.stop(); stream.removeTrack(t) }
    stream.addTrack(track)
    // 共享的窗口关了，声音也停
    for (const v of videos) v.addEventListener('ended', () => track.stop(), { once: true })
  } catch (e) {
    console.error('[voice] 抓系统声音失败，用浏览器内核自己的', e)
  }
  return stream
}

/** 启动时调一次：替换 getDisplayMedia，要声音时换成原生抓的系统声音 */
export function installSystemAudio() {
  const md = navigator.mediaDevices
  // Mac 不套：套了以后中间有 await，点击就不算数了；Mac 在 voice.ts 里直接调 addNativeAudio（见 macPicked）
  if (!isTauri || isMacApp || !md?.getDisplayMedia) return
  const original = md.getDisplayMedia.bind(md)
  md.getDisplayMedia = async (options?: DisplayMediaStreamOptions) => {
    // 在我们自己的选择窗里选好了：不弹 WebView2 的窗口，用原生抓的画面和声音
    const { takeChoice, captureStream } = await import('./nativeShare')
    const chosen = takeChoice()
    if (chosen) return captureStream(chosen)
    return addNativeAudio(await original(options), !!options?.audio)
  }
}
