/*
  提示音：自己做的马林巴音效（src/assets/sounds，和网页端同一套、同样的文件名）。
  第一次用到时下载并解码，之后用缓存；都走一个 AudioContext。没有声卡、解码失败都不影响别的。
*/

const files = import.meta.glob('../assets/sounds/*.ogg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const url = (name: SoundName) => files[`../assets/sounds/${name}.ogg`]

export type SoundName =
  | 'message_sound' | 'mute' | 'unmute' | 'deafen' | 'undeafen'
  | 'user_join_voice' | 'user_leave_voice' | 'user_moved'
  | 'stream_start' | 'stream_end' | 'stream_viewer_join' | 'stream_viewer_leave'
  | 'ringtone_incoming' | 'ringtone_outgoing'
  | 'bgm_start' | 'bgm_end'

/** 整体音量：原始文件是满幅的，提示音不该比说话声还响 */
const VOLUME = 0.6

let ctx: AudioContext | undefined
// 提示音不在乎那几十毫秒延迟：要大一点的缓冲，CPU 忙的时候（进语音、开降噪）也不容易断断续续
const newContext = () => new AudioContext({ latencyHint: 'playback' })
const buffers = new Map<SoundName, Promise<AudioBuffer | null>>()

function load(name: SoundName) {
  let p = buffers.get(name)
  if (!p) {
    p = fetch(url(name)).then((r) => r.arrayBuffer()).then((b) => (ctx ??= newContext()).decodeAudioData(b)).catch(() => null)
    buffers.set(name, p)
  }
  return p
}
/*
  普通提示音那一路输出闲着就挂起：开着的 AudioContext 会一直占着扬声器（Mac 上系统因此不自动睡眠，
  退出语音很久以后也一样）。最后一个声音放完 30 秒没有新的就 suspend，下次 play 里会恢复、等稳了再放
*/
const IDLE_MS = 30_000
let playing = 0
let idleTimer: ReturnType<typeof setTimeout> | undefined
/** 正在挂起：WebKit 的 suspend 要等回调回来才改 state，这几毫秒里来的声音要等它挂完再恢复，不然被吞、下次补放 */
let suspending: Promise<void> | undefined
function idleLater() {
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    const c = ctx
    if (playing !== 0 || !c || c.state !== 'running') return
    suspending = c.suspend().catch(() => {}).finally(() => { suspending = undefined; warm.delete(c) })
  }, IDLE_MS)
}

export function rewarm(c: AudioContext) { warm.delete(c); void warmedUp(c) }

/** 时钟从开始等的时候连续走过 0.6 秒才算输出稳定了（最多等 3 秒）。同一路输出重新开始时（又进了一次语音）用 rewarm 重新等 */
const warm = new WeakMap<AudioContext, Promise<void>>()
function warmedUp(c: AudioContext) {
  let p = warm.get(c)
  if (!p) {
    p = new Promise<void>((done) => {
      const t0 = c.currentTime
      const start = performance.now()
      const tick = () => {
        if (c.currentTime - t0 >= 0.6 || performance.now() - start > 3000 || c.state === 'closed') return done()
        setTimeout(tick, 50)
      }
      tick()
    })
    warm.set(c, p)
  }
  return p
}

/**
  放一次。返回停止函数（铃声要能马上停）。
  on：用哪个 AudioContext 放；语音里用通话自己的那个（见 lib/voice/sounds.ts），不另开一路输出
*/
export function play(name: SoundName, volume = 1, on?: AudioContext): () => void {
  let source: AudioBufferSourceNode | undefined
  let stopped = false
  void (async () => {
    try {
      const buffer = await load(name)
      if (!buffer || stopped) return
      const out = on && on.state !== 'closed' ? on : (ctx ??= newContext())
      // 等它稳下来的这段时间里别被闲置计时挂起
      if (out === ctx) { clearTimeout(idleTimer); if (suspending) await suspending }
      // 刚建好、刚从挂起恢复的输出，扬声器那边还没真正开始出声，这时放会被吞掉开头、断断续续：
      // 等它的时钟稳稳走过一段（说明在持续往扬声器送声音）再放。通话那一路、普通提示音那一路都一样
      if (out.state === 'suspended') { await out.resume().catch(() => {}); warm.delete(out) }
      await warmedUp(out)
      if (stopped) { if (out === ctx && playing === 0) idleLater(); return }
      source = out.createBufferSource()
      source.buffer = buffer
      const gain = out.createGain()
      gain.gain.value = VOLUME * volume
      source.connect(gain).connect(out.destination)
      source.start(out.currentTime + (on ? 0.08 : 0))
      if (out === ctx) {
        playing++
        clearTimeout(idleTimer)
        source.onended = () => { playing = Math.max(0, playing - 1); idleLater() }
      }
    } catch { /* 没有声卡也不影响 */ }
  })()
  return () => { stopped = true; try { source?.stop() } catch { /* 已经停了 */ } }
}

/** 循环放（铃声）：放完停 gap 毫秒再放，最长 max 毫秒。返回停止函数 */
export function loop(name: SoundName, gap = 900, max = 30_000): () => void {
  let stopCurrent = play(name)
  let timer: ReturnType<typeof setTimeout> | undefined
  let done = false
  const started = Date.now()
  const next = async () => {
    const buffer = await load(name)
    if (done) return
    timer = setTimeout(() => {
      if (done || Date.now() - started > max) return
      stopCurrent = play(name)
      void next()
    }, (buffer?.duration ?? 3) * 1000 + gap)
  }
  void next()
  return () => { done = true; clearTimeout(timer); stopCurrent() }
}

/** 提前解码几个常用的，第一次响的时候不卡；顺便把普通提示音那一路输出打开、等它稳下来 */
export function warmSounds(names: SoundName[] = ['message_sound', 'user_join_voice', 'user_leave_voice', 'mute', 'unmute', 'deafen', 'undeafen', 'stream_start', 'stream_end', 'bgm_start', 'bgm_end']) {
  names.forEach((n) => void load(n))
  void warmedUp(ctx ??= newContext()).then(idleLater)
}
