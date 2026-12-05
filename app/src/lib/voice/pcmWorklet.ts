/**
 * 把 Rust 抓到的系统声音（48 kHz 双声道 f32 交错）播进音频图，变成一个 MediaStreamTrack。
 * 缓冲超过约 200 毫秒就丢最老的，延迟不会越积越大。
 */
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor()
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void

class PcmPlayer extends AudioWorkletProcessor {
  private queue: Float32Array[] = []
  private offset = 0
  private buffered = 0

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<Float32Array>) => {
      this.queue.push(e.data)
      this.buffered += e.data.length / 2
      while (this.buffered > 9600 && this.queue.length > 1) {
        const old = this.queue.shift()!
        this.buffered -= (old.length - this.offset) / 2
        this.offset = 0
      }
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const out = outputs[0]
    const l = out[0]
    const r = out[1] ?? out[0]
    for (let i = 0; i < l.length; i++) {
      const chunk = this.queue[0]
      if (!chunk) { l[i] = 0; r[i] = 0; continue }
      l[i] = chunk[this.offset]
      r[i] = chunk[this.offset + 1]
      this.offset += 2
      this.buffered -= 1
      if (this.offset >= chunk.length) { this.queue.shift(); this.offset = 0 }
    }
    return true
  }
}

registerProcessor('stoat-pcm-player', PcmPlayer)
