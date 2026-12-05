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
  private generation = 0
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
  async destroy() { this.ctx = undefined; this.teardown(); this.onState('off') }

  /** 输入音量（设置里拖动时实时生效） */
  setGain(v: number) { if (this.gain) this.gain.gain.value = v }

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
    if (opts.audioContext) this.ctx = opts.audioContext
    const ctx = this.ctx
    if (!ctx) return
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
