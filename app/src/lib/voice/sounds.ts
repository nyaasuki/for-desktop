import { getSettings } from '../settings'

/* 语音提示音：用 WebAudio 现合成，几个短音，不带音频文件 */

let ctx: AudioContext | undefined

function tone(freqs: number[], step = 0.075, vol = 0.07) {
  if (!getSettings().voiceSounds) return
  try {
    ctx ??= new AudioContext()
    const t0 = ctx.currentTime + 0.01
    freqs.forEach((f, i) => {
      const o = ctx!.createOscillator()
      const g = ctx!.createGain()
      o.type = 'sine'
      o.frequency.value = f
      const t = t0 + i * step
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(vol, t + 0.012)
      g.gain.exponentialRampToValueAtTime(0.0001, t + step * 1.8)
      o.connect(g).connect(ctx!.destination)
      o.start(t)
      o.stop(t + step * 2)
    })
  } catch { /* 没有声卡也不影响 */ }
}

export const sounds = {
  join: () => tone([523, 784]),
  leave: () => tone([784, 523]),
  someoneJoined: () => tone([659, 880], 0.06, 0.05),
  someoneLeft: () => tone([880, 659], 0.06, 0.05),
  mute: () => tone([440], 0.06, 0.05),
  unmute: () => tone([660], 0.06, 0.05),
  streamStart: () => tone([523, 659, 784], 0.06, 0.05),
  streamEnd: () => tone([784, 659, 523], 0.06, 0.05),
}
