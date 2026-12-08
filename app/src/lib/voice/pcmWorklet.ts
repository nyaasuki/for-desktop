/**
 * 把 Rust 抓到的系统声音（48 kHz 双声道 f32 交错）播进音频图，变成一个 MediaStreamTrack。
 *
 * 声音一块一块从 Rust 经过页面主线程送过来（Tauri Channel，每块要 eval + fetch 一次），
 * 主线程一忙（渲染、加载消息、垃圾回收）就会晚到几十上百毫秒，然后一下子来好几块。
 * 以前来一块播一块、不留余量，晚到一下就断一下，堆多了又直接扔掉最老的一块，听起来就是一卡一卡的。
 * 现在：
 * - 先攒够 target 帧（背景音乐 200 毫秒，共享屏幕的声音 80 毫秒）再开始播，主线程卡这么久以内都不会断；
 *   因为数据晚到断过一次就多攒 20 毫秒，最多到 ceil（300 / 160 毫秒），卡得多的电脑自己找到合适的缓冲；
 *   一分钟没再断就降回 20 毫秒。声音自己停了（暂停、切歌、提示音播完）不算；
 *   攒不够但已经 100 毫秒没有新声音了（安静之后的一声提示音），就直接播掉，不扣着；
 * - 快播空了提前 5 毫秒淡出，攒够了再淡入，不会「咔」一声；淡出途中新声音到了就淡回来；
 * - 抓声音的声卡时钟和这里的 AudioContext 时钟会有一点点快慢差：缓冲离 target 不远时原样照搬样本（不变速、不插值，
 *   和原来的音质一样），偏得多了才极轻微地变速（最多 ±0.2%，听不出来；4 点三次插值，高音不发闷）把它拉回来；
 * - 只有堆到 max（主线程卡死很久又一下子全来了）才淡出、跳到最新、再淡入。
 * 每秒往外报一次统计（缓冲多少、断了几次、跳了几次），给测试看。
 */
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: { processorOptions?: unknown })
}
declare function registerProcessor(name: string, ctor: new (options?: { processorOptions?: unknown }) => AudioWorkletProcessor): void
declare const sampleRate: number

/** target：攒多少帧再播；ceil：断过之后 target 最多自动加到多少（每断一次加 20 毫秒）；max：堆到多少才跳 */
export type PcmOptions = { target?: number; ceil?: number; max?: number }
/** target：现在的目标缓冲毫秒；level：缓冲毫秒；underruns：播空停下几次（歌暂停时也算）；jumps：堆太多跳了几次；ratio：变速比；drops：系统那边丢声几次（页面从 Rust 取了补上） */
export type PcmStats = { target: number; level: number; underruns: number; jumps: number; ratio: number; drops?: number }

/** 环形缓冲 2^16 帧（48 kHz 下约 1.36 秒），比 max 大就行 */
const CAP = 1 << 16
const MASK = CAP - 1
/** 淡入淡出 5 毫秒 */
const FADE = 240
/** 变速上限 */
const MAX_SKEW = 0.002
/** 插值要往前看一帧、往后看两帧 */
const GUARD = 3
/** 没在播时，缓冲里至少有这么多（约 10 毫秒）才值得为「安静了」直接起播：再少的话一起播就要淡出，反复起停 */
const QUIET_MIN = 512

class PcmPlayer extends AudioWorkletProcessor {
  private buf = new Float32Array(CAP * 2)
  /** 已经写进来的总帧数（只增不减） */
  private w = 0
  /** 播到哪一帧：整数部分 ri 和小数部分 rf 分开记（合成一个浮点数的话，放上二十分钟帧号变大、小数精度不够，挪不回整数） */
  private ri = 0
  private rf = 0
  private playing = false
  /** 当前音量 0–1，淡入淡出都改它 */
  private gain = 0
  private avg = 0
  private ratio = 1
  /** 正在用变速把缓冲拉回 target */
  private steering = false
  /** 堆太多了，淡出完就跳 */
  private jumping = false
  /** 这次是安静后直接播掉的短声 */
  private quietRun = false
  /** 多久没来新声音了（帧） */
  private idle = 0
  private target: number
  private base: number
  private ceil: number
  /** 处理过的总帧数，当时钟用 */
  private clock = 0
  /** 上次停下是因为播空了（不是安静后播完一声短声）：恢复时看数据是不是一下子补来的 */
  private afterUnderrun = false
  /** 停下之后第一块新数据是什么时候来的（clock），-1 = 还没来 */
  private firstPush = -1
  /** 多久没因为「数据晚到」断过了（帧），够久就把多攒的慢慢降回去 */
  private sinceLate = 0
  private max: number
  private underruns = 0
  private jumps = 0
  private sinceReport = 0

  constructor(options?: { processorOptions?: unknown }) {
    super(options)
    const o = (options?.processorOptions ?? {}) as PcmOptions
    this.target = Math.max(1024, Math.min(CAP / 4, o.target ?? 9600))
    this.base = this.target
    this.ceil = Math.max(this.target, Math.min(CAP / 4, o.ceil ?? this.target))
    this.max = Math.max(this.ceil * 2, Math.min(CAP - 4096, o.max ?? 28800))
    this.avg = this.target
    this.port.onmessage = (e: MessageEvent<Float32Array>) => this.push(e.data)
  }

  private push(d: Float32Array) {
    const n = d.length >> 1
    if (n === 0) return
    this.idle = 0
    if (!this.playing && this.firstPush < 0) this.firstPush = this.clock
    // 一次来得比整个环还多（不会发生，保险）：只留最后一段
    const skip = Math.max(0, n - (CAP - 1))
    for (let i = skip; i < n; i++) {
      const j = ((this.w + i - skip) & MASK) << 1
      this.buf[j] = d[i << 1]
      this.buf[j + 1] = d[(i << 1) + 1]
    }
    this.w += n - skip
    // 写的追上了读的（环满了）：丢最老的
    if (this.w - this.ri > CAP - GUARD - 1) { this.ri = this.w - (CAP - GUARD - 1); this.rf = 0 }
  }

  private start(level: number, quiet: boolean) {
    // 断了之后，数据是一下子补来的（主线程卡住积压的，到的速度比实际播放快一倍以上）才说明缓冲不够，多攒 20 毫秒；
    // 一块一块按正常速度来的是声音自己停了又开始（暂停、切歌、提示音），不加
    if (this.afterUnderrun && this.firstPush >= 0 && this.clock - this.firstPush < level / 2) {
      this.target = Math.min(this.ceil, this.target + 960)
      this.sinceLate = 0
    }
    this.afterUnderrun = false
    this.firstPush = -1
    this.quietRun = quiet
    this.playing = true
    this.gain = 0
    this.ratio = 1
    this.steering = false
    this.jumping = false
    // 攒的时候可能远超 target（比如一下来了一大堆）：只留 target 那么多
    if (level > this.target * 1.5) { this.ri = this.w - this.target; this.rf = 0 }
    if (this.rf > 0) { this.ri += 1; this.rf = 0 }
    this.avg = this.w - this.ri
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const out = outputs[0]
    const l = out[0]
    const rr = out[1] ?? out[0]
    const frames = l.length
    let level = this.w - this.ri - this.rf
    this.idle += frames
    this.clock += frames
    // 一分钟没因为数据晚到断过：多攒的降回 20 毫秒（变速会把缓冲慢慢拉下来）
    this.sinceLate += frames
    if (this.sinceLate >= sampleRate * 60 && this.target > this.base) {
      this.target = Math.max(this.base, this.target - 960)
      this.sinceLate = 0
    }

    this.sinceReport += frames
    if (this.sinceReport >= sampleRate) {
      this.sinceReport = 0
      this.port.postMessage({
        target: Math.round((this.target / sampleRate) * 1000), level: Math.round((level / sampleRate) * 1000), underruns: this.underruns, jumps: this.jumps, ratio: this.ratio,
      } satisfies PcmStats)
    }

    if (!this.playing) {
      // 攒够了；或者攒不够但已经 100 毫秒没新声音了（一声短提示音），也直接播掉
      const quiet = this.idle >= sampleRate / 10 && level >= QUIET_MIN
      if (!(level >= this.target || quiet)) {
        l.fill(0)
        if (rr !== l) rr.fill(0)
        return true
      }
      this.start(level, level < this.target)
      level = this.w - this.ri - this.rf
    }

    // 堆太多了：先淡出，淡到 0 再跳到只剩 target
    if (level > this.max) this.jumping = true

    // 缓冲平均水位慢慢跟（约 1 秒）。离 target 超过 15% 才变速，拉回到 5% 以内就停；
    // 不变速时把读位置挪回整数（最多 +0.2% 地挪，一两块就到），之后原样照搬样本
    this.avg += (level - this.avg) * (frames / sampleRate)
    const off = (this.avg - this.target) / this.target
    if (Math.abs(off) > 0.15) this.steering = true
    else if (Math.abs(off) < 0.05) this.steering = false
    const frac = this.rf
    if (this.steering) this.ratio = 1 + Math.max(-MAX_SKEW, Math.min(MAX_SKEW, off * MAX_SKEW * 2))
    else if (frac > 0) this.ratio = 1 + Math.min(MAX_SKEW, (1 - frac) / frames)
    else this.ratio = 1

    // 剩下的不够这一块再加 5 毫秒淡出：开始淡出（淡出途中又来了声音，下一块就淡回来）
    const low = level < Math.ceil(frames * this.ratio) + Math.ceil(FADE * (1 + MAX_SKEW)) + GUARD
    const fadingOut = low || this.jumping
    const buf = this.buf
    let i = 0
    for (; i < frames; i++) {
      if (fadingOut) {
        if (this.gain <= 0) break
        this.gain = Math.max(0, this.gain - 1 / FADE)
      } else if (this.gain < 1) this.gain = Math.min(1, this.gain + 1 / FADE)
      // 保险：真的没数据了
      if (this.w - this.ri - this.rf < GUARD) { this.gain = 0; break }
      const p = this.ri
      const f = this.rf
      const g = this.gain
      if (f === 0) {
        const a = (p & MASK) << 1
        l[i] = buf[a] * g
        if (rr !== l) rr[i] = buf[a + 1] * g
      } else {
        // 4 点三次插值（Catmull-Rom）：线性插值在小数位 0.5 附近相当于低通，高音会发闷、忽明忽暗
        const a0 = ((p - 1) & MASK) << 1
        const a1 = (p & MASK) << 1
        const a2 = ((p + 1) & MASK) << 1
        const a3 = ((p + 2) & MASK) << 1
        l[i] = cubic(buf[a0], buf[a1], buf[a2], buf[a3], f) * g
        if (rr !== l) rr[i] = cubic(buf[a0 + 1], buf[a1 + 1], buf[a2 + 1], buf[a3 + 1], f) * g
      }
      if (this.ratio === 1 && this.rf === 0) this.ri += 1
      else {
        this.rf += this.ratio
        const k = Math.floor(this.rf)
        this.ri += k
        this.rf -= k
        // 挪回整数的最后一下，别因为浮点误差差一点点（小数只在 0–1 之间，精度不随播放时长变差）
        if (!this.steering) {
          if (this.rf < 1e-9) this.rf = 0
          else if (this.rf > 1 - 1e-9) { this.ri += 1; this.rf = 0 }
        }
      }
    }
    for (; i < frames; i++) {
      l[i] = 0
      if (rr !== l) rr[i] = 0
    }

    if (this.gain <= 0 && this.jumping) {
      // 淡完了，跳；之后照常淡入
      this.ri = this.w - this.target
      this.rf = 0
      this.avg = this.target
      this.jumping = false
      this.steering = false
      this.jumps++
    } else if (this.gain <= 0 && low) {
      // 淡完了还是不够：停下重新攒（剩下的几毫秒留着，接上时不缺）
      this.playing = false
      this.underruns++
      // 安静后播掉的一声短声，播完停下是正常的；别的停下等恢复时看是不是数据晚到（见 start）
      this.afterUnderrun = !this.quietRun
      this.firstPush = -1
      if (this.w - this.ri - this.rf < 0) { this.ri = this.w; this.rf = 0 }
    }
    return true
  }
}

function cubic(y0: number, y1: number, y2: number, y3: number, t: number) {
  const c1 = 0.5 * (y2 - y0)
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2)
  return ((c3 * t + c2) * t + c1) * t + y1
}

registerProcessor('stoat-pcm-player', PcmPlayer)
