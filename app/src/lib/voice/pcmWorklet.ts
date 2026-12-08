/**
 * 把 Rust 抓到的系统声音（48 kHz 双声道 f32 交错）播进音频图，变成一个 MediaStreamTrack。
 *
 * 声音一块一块从 Rust 经过页面主线程送过来（Tauri Channel，每块要 eval + fetch 一次），
 * 主线程一忙（渲染、加载消息、垃圾回收）就会晚到几十上百毫秒，然后一下子来好几块。
 * 以前来一块播一块、不留余量，晚到一下就断一下，堆多了又直接扔掉最老的一块，听起来就是一卡一卡的。
 * 现在：
 * - 先攒够 target 帧（背景音乐 200 毫秒，共享屏幕的声音 80 毫秒）再开始播，主线程卡这么久以内都不会断；
 * - 真断了（程序暂停、或者卡得太久）先淡出，攒够了再淡入，不会「咔」一声；
 * - 抓声音的声卡时钟和这里的 AudioContext 时钟会有一点点快慢差，靠极轻微地变速（最多 ±0.2%，听不出来）
 *   把缓冲稳在 target 附近，不会越积越多或者越播越空；
 * - 只有堆到 max（主线程卡死很久又一下子全来了）才跳到最新，跳的时候也淡入。
 * 每秒往外报一次统计（缓冲多少、断了几次、跳了几次），给测试看。
 */
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: { processorOptions?: unknown })
}
declare function registerProcessor(name: string, ctor: new (options?: { processorOptions?: unknown }) => AudioWorkletProcessor): void
declare const sampleRate: number

export type PcmOptions = { target?: number; max?: number }
export type PcmStats = { level: number; underruns: number; jumps: number; ratio: number }

/** 环形缓冲 2^16 帧（48 kHz 下约 1.36 秒），比 max 大就行 */
const CAP = 1 << 16
const MASK = CAP - 1
/** 淡入淡出 5 毫秒 */
const FADE = 240
/** 变速上限 */
const MAX_SKEW = 0.002

class PcmPlayer extends AudioWorkletProcessor {
  private buf = new Float32Array(CAP * 2)
  /** 已经写进来的总帧数（只增不减） */
  private w = 0
  /** 播到哪一帧（带小数，变速时用） */
  private r = 0
  private playing = false
  /** 淡入进度 0–1 */
  private gain = 0
  private avg = 0
  private ratio = 1
  private target: number
  private max: number
  private underruns = 0
  private jumps = 0
  private sinceReport = 0

  constructor(options?: { processorOptions?: unknown }) {
    super(options)
    const o = (options?.processorOptions ?? {}) as PcmOptions
    this.target = Math.max(256, Math.min(CAP / 4, o.target ?? 9600))
    this.max = Math.max(this.target * 2, Math.min(CAP - 4096, o.max ?? 28800))
    this.avg = this.target
    this.port.onmessage = (e: MessageEvent<Float32Array>) => this.push(e.data)
  }

  private push(d: Float32Array) {
    const n = d.length >> 1
    // 一次来得比整个环还多（不会发生，保险）：只留最后一段
    const skip = Math.max(0, n - (CAP - 1))
    for (let i = skip; i < n; i++) {
      const j = ((this.w + i - skip) & MASK) << 1
      this.buf[j] = d[i << 1]
      this.buf[j + 1] = d[(i << 1) + 1]
    }
    this.w += n - skip
    // 写的追上了读的（环满了）：丢最老的
    if (this.w - this.r > CAP - 2) this.r = this.w - (CAP - 2)
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const out = outputs[0]
    const l = out[0]
    const rr = out[1] ?? out[0]
    const frames = l.length
    let level = this.w - this.r

    this.sinceReport += frames
    if (this.sinceReport >= sampleRate) {
      this.sinceReport = 0
      this.port.postMessage({ level: Math.round((level / sampleRate) * 1000), underruns: this.underruns, jumps: this.jumps, ratio: this.ratio } satisfies PcmStats)
    }

    if (!this.playing) {
      l.fill(0)
      if (rr !== l) rr.fill(0)
      if (level >= this.target) {
        this.playing = true
        this.gain = 0
        this.avg = level
        this.ratio = 1
        // 攒的时候可能远超 target（比如一下来了一大堆）：只留 target 那么多
        if (level > this.target * 1.5) this.r = this.w - this.target
      }
      return true
    }

    // 堆太多了：跳到只剩 target，淡入
    if (level > this.max) {
      this.r = this.w - this.target
      level = this.target
      this.avg = level
      this.gain = 0
      this.jumps++
    }

    // 缓冲平均水位慢慢跟（约 1 秒），按它离 target 多远轻微变速
    this.avg += (level - this.avg) * (frames / sampleRate)
    const skew = ((this.avg - this.target) / this.target) * MAX_SKEW * 2
    this.ratio = 1 + Math.max(-MAX_SKEW, Math.min(MAX_SKEW, skew))

    // 这一块要读 frames × ratio 帧，再多一帧给插值
    const need = Math.ceil(frames * this.ratio) + 2
    const short = level < need
    // 不够了：剩下的淡出播完，然后重新攒
    const avail = short ? Math.max(0, Math.floor(level) - 2) : frames
    const fadeOut = short ? Math.max(1, avail) : 0
    const buf = this.buf
    let i = 0
    for (; i < avail && i < frames; i++) {
      const p = Math.floor(this.r)
      const f = this.r - p
      const a = (p & MASK) << 1
      const b = ((p + 1) & MASK) << 1
      if (this.gain < 1) this.gain = Math.min(1, this.gain + 1 / FADE)
      let g = this.gain
      if (short) g *= 1 - i / fadeOut
      l[i] = (buf[a] + (buf[b] - buf[a]) * f) * g
      if (rr !== l) rr[i] = (buf[a + 1] + (buf[b + 1] - buf[a + 1]) * f) * g
      this.r += this.ratio
    }
    for (; i < frames; i++) {
      l[i] = 0
      if (rr !== l) rr[i] = 0
    }
    if (short) {
      this.playing = false
      this.underruns++
      // 读的位置别越过写的位置
      if (this.r > this.w) this.r = this.w
    }
    return true
  }
}

registerProcessor('stoat-pcm-player', PcmPlayer)
