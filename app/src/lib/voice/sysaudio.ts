import { isTauri } from '../native'
import workletUrl from './pcmWorklet.ts?worker&url'

/*
  共享屏幕时的系统声音。WebView2 的 getDisplayMedia 经常拿不到声音，而且就算拿到，
  也包含通话里别人的声音，别人会听到自己的回声。
  所以桌面版在 Windows 10 20348 / Windows 11 上改用 Rust 的 WASAPI 进程回环：
  抓电脑上所有声音，但排除 Stoat 自己。从旧的网页外壳搬过来（shim.js）。
  抓的是整台电脑的声音，所以只在共享整个屏幕时用；只共享一个窗口时不加，免得把别的程序的声音也发出去。
*/

let supported: Promise<boolean> | undefined

async function invoke<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

export function nativeSystemAudioSupported() {
  supported ??= isTauri ? invoke<boolean>('sysaudio_supported').catch(() => false) : Promise.resolve(false)
  return supported
}

/** 原生抓的系统声音。pid：只抓这个程序（和它的子进程）的声音；不给就是整台电脑（都不含 Stoat 自己） */
export async function nativeTrack(pid?: number): Promise<MediaStreamTrack> {
  const ctx = new AudioContext({ sampleRate: 48000 })
  let id: number | undefined
  try {
    await ctx.audioWorklet.addModule(workletUrl)
    const node = new AudioWorkletNode(ctx, 'stoat-pcm-player', { numberOfInputs: 0, outputChannelCount: [2] })
    const dest = ctx.createMediaStreamDestination()
    node.connect(dest)
    const { Channel } = await import('@tauri-apps/api/core')
    const ch = new Channel<ArrayBuffer | number[]>()
    ch.onmessage = (data) => {
      const f = data instanceof ArrayBuffer ? new Float32Array(data) : new Float32Array(new Uint8Array(data).buffer)
      node.port.postMessage(f, [f.buffer])
    }
    // 每次抓取有自己的编号，停的时候只停自己这一次
    id = await invoke<number>('sysaudio_start', { onChunk: ch, pid: pid ?? null })
    // 前面等了好几步，AudioContext 可能还没跑起来（没跑起来发出去的就是静音）
    if (ctx.state !== 'running') await ctx.resume().catch(() => {})
    return wrap(dest.stream.getAudioTracks()[0], ctx, id)
  } catch (e) {
    // 半路失败：音频图和原生抓取都收掉
    if (id !== undefined) invoke('sysaudio_stop', { id }).catch(() => {})
    ctx.close().catch(() => {})
    throw e
  }
}

function wrap(track: MediaStreamTrack, ctx: AudioContext, id: number) {
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    invoke('sysaudio_stop', { id }).catch(() => {})
    ctx.close().catch(() => {})
  }
  const original = track.stop.bind(track)
  track.stop = () => { stop(); original() }
  track.addEventListener('ended', stop)
  return track
}

/** 启动时调一次：替换 getDisplayMedia，要声音时换成原生抓的系统声音 */
export function installSystemAudio() {
  const md = navigator.mediaDevices
  if (!isTauri || !md?.getDisplayMedia) return
  const original = md.getDisplayMedia.bind(md)
  md.getDisplayMedia = async (options?: DisplayMediaStreamOptions) => {
    // 在我们自己的选择窗里选好了：不弹 WebView2 的窗口，用原生抓的画面和声音
    const { takeChoice, captureStream } = await import('./nativeShare')
    const chosen = takeChoice()
    if (chosen) return captureStream(chosen)
    const stream = await original(options)
    if (!options?.audio || !(await nativeSystemAudioSupported())) return stream
    // 只共享一个窗口：不加整机声音（WebView2 给了这个窗口的声音就用它的）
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
      console.error('[voice] 抓系统声音失败，用 WebView2 自己的', e)
    }
    return stream
  }
}
