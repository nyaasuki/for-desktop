import type { AudioProcessorOptions, Track, TrackProcessor } from 'livekit-client'
import { getSettings } from '../settings'
import { DeepFilterNode } from './deepfilter'

/*
  麦克风处理链：麦克风 → (高通 → DeepFilterNet → 压限) → 输入音量 → 发给 LiveKit。
  照搬网页端 VoiceProcessor，去掉了 RNNoise（要从 CDN 加载 worklet，桌面版不想依赖外网）。
  DeepFilterNet 加载要一两秒，期间先直通，不会断音。
*/

export type DfnState = 'off' | 'loading' | 'on' | 'failed'

export class VoiceProcessor implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  readonly name = 'stoat-voice-processor'
  processedTrack?: MediaStreamTrack

  private ctx?: AudioContext
  /** 自己的处理用 AudioContext（不接扬声器），见 processingContext */
  private own?: AudioContext
  private generation = 0
  private destroyed = false
  /** 原始麦克风轨道（处理前的）：看它有没有断 */
  private input?: MediaStreamTrack
  private source?: MediaStreamAudioSourceNode
  private highpass?: BiquadFilterNode
  private dfn?: DeepFilterNode
  private compressor?: DynamicsCompressorNode
  private gain?: GainNode
  private dest?: MediaStreamAudioDestinationNode
  /** 接在输入音量后面（就是别人听到的声音），给通话卡上的点阵频谱用 */
  analyser?: AnalyserNode

  constructor(private onState: (s: DfnState) => void) {}

  async init(opts: AudioProcessorOptions) { return this.build(opts) }
  async restart(opts: AudioProcessorOptions) { return this.build(opts) }
  async destroy() {
    this.destroyed = true
    this.ctx = undefined
    this.input = undefined
    this.teardown()
    this.onState('off')
    const own = this.own
    this.own = undefined
    own?.close().catch(() => {})
  }

  /** 输入音量（设置里拖动时实时生效） */
  setGain(v: number) { if (this.gain) this.gain.gain.value = v }

  /**
    处理链还能不能正常出声：
    - input：原始麦克风断了（设备被拔、系统音频重置）或者一直没有数据（muted），要重新打开麦克风
    - output：处理后的轨道停了（AudioContext 被关了），也要重新打开麦克风（会重建整条链路）
    - suspended：AudioContext 被系统挂起了（睡眠唤醒、设备切换），叫醒就行
  */
  health(): 'ok' | 'input' | 'output' | 'suspended' {
    if (!this.ctx || !this.input) return 'ok'
    if (this.input.readyState === 'ended' || this.input.muted) return 'input'
    if (this.ctx.state === 'closed' || this.processedTrack?.readyState === 'ended') return 'output'
    if (this.ctx.state !== 'running') return 'suspended'
    return 'ok'
  }

  async resume() { if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') await this.ctx.resume().catch(() => {}) }

  /** 降噪模式改了：重新接一遍链路 */
  refresh() { if (this.ctx && this.source) void this.updateChain(this.ctx) }

  private async updateChain(ctx: AudioContext) {
    const gen = ++this.generation
    let node: DeepFilterNode | undefined
    if (getSettings().noise === 'deepfilter') {
      this.onState('loading')
      try {
        node = await DeepFilterNode.create(ctx)
        await node.ready
      } catch (e) {
        console.error('[voice] DeepFilterNet 启动失败，直通', e)
        node?.disconnect()
        node = undefined
        if (gen === this.generation) this.onState('failed')
      }
    }
    // 设置又变了，或者已经拆掉了
    if (gen !== this.generation || !this.source || !this.gain) { node?.disconnect(); return }

    this.source.disconnect()
    this.highpass?.disconnect()
    this.dfn?.disconnect()
    this.compressor?.disconnect()
    this.highpass = this.dfn = this.compressor = undefined

    if (node) {
      this.highpass = ctx.createBiquadFilter()
      this.highpass.type = 'highpass'
      this.highpass.frequency.value = 50
      this.highpass.Q.value = Math.SQRT1_2
      this.dfn = node
      this.compressor = ctx.createDynamicsCompressor()
      this.compressor.threshold.value = -3
      this.compressor.knee.value = 0
      this.compressor.ratio.value = 20
      this.compressor.attack.value = 0.003
      this.compressor.release.value = 0.05
      this.source.connect(this.highpass).connect(this.dfn).connect(this.compressor).connect(this.gain)
      this.onState('on')
    } else {
      this.source.connect(this.gain)
      if (getSettings().noise !== 'deepfilter') this.onState('off')
    }
  }

  private async build(opts: AudioProcessorOptions) {
    this.teardown()
    this.destroyed = false
    // 自己的 AudioContext 被关掉了（极少见）就换一个新的
    if (!this.own || this.own.state === 'closed') {
      this.own = processingContext()
      // 被系统挂起（睡眠唤醒、音频设备重置）时自己叫醒，不然发出去的一直是静音
      this.own?.addEventListener('statechange', () => {
        const c = this.own
        if (!this.destroyed && c && c === this.ctx && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {})
      })
    }
    if (this.own) this.ctx = this.own
    else if (opts.audioContext) this.ctx = opts.audioContext
    const ctx = this.ctx
    if (ctx?.state === 'suspended') await ctx.resume().catch(() => {})
    if (!ctx) return
    this.input = opts.track
    this.source = ctx.createMediaStreamSource(new MediaStream([opts.track]))
    this.gain = ctx.createGain()
    this.gain.gain.value = getSettings().inputVolume
    this.dest = ctx.createMediaStreamDestination()
    this.gain.connect(this.dest)
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 2048
    this.analyser.smoothingTimeConstant = 0.8
    this.gain.connect(this.analyser)
    this.processedTrack = this.dest.stream.getAudioTracks()[0]
    // 降噪模型加载好之前先直通
    this.source.connect(this.gain)
    void this.updateChain(ctx)
  }

  private teardown() {
    this.generation++
    for (const n of [this.source, this.highpass, this.dfn, this.compressor, this.gain, this.dest, this.analyser]) n?.disconnect()
    this.source = this.highpass = this.dfn = this.compressor = this.gain = this.dest = this.analyser = undefined
  }
}

/*
  麦克风处理（DeepFilterNet）放在一个不接任何输出设备的 AudioContext 里（sinkId: none）。
  以前它和别人的声音、提示音共用通话那一路输出：开着回声消除时，Chromium 会把这个程序的所有输出
  混成一路给回声消除当参考，DeepFilterNet 在那一路音频线程里一忙（按静音、开关共享的那一下），
  整条输出都跟着卡，提示音的尾音就会拖、卡。分开以后，降噪再忙也只影响发出去的声音的计算，不碰扬声器。
  不支持 sinkId 的环境退回原来的做法（用 LiveKit 给的通话 AudioContext）。
*/
function processingContext(): AudioContext | undefined {
  // 不认识 sinkId 的环境会直接忽略这个选项、照样接到扬声器上，那还不如用原来的
  if (!('sinkId' in AudioContext.prototype)) return undefined
  try {
    const c = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive', sinkId: { type: 'none' } } as AudioContextOptions)
    if ((c as AudioContext & { sinkId?: unknown }).sinkId && typeof (c as AudioContext & { sinkId?: unknown }).sinkId === 'object') return c
    void c.close()
  } catch { /* 退回原来的做法 */ }
  return undefined
}
