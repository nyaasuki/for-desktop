import { getSettings } from '../settings'
import { holdOutput, play, rewarm, type SoundName } from '../sounds'

/*
  语音提示音（马林巴音效，见 lib/sounds.ts）；设置里关了「语音提示音」就不响。
  只有「自己加入」走通话自己的 AudioContext：那一刻 Windows 正在打开通话的输出流，
  另开一路放会卡顿、发毛，而通话那一路是稳的。
  其余的（静音、关闭声音、共享、别人进出）走普通提示音那一路：它缓冲大（latencyHint: playback），
  通话那一路为了低延迟缓冲很小，还和降噪（DeepFilterNet）在同一个音频线程里算，
  按下静音、开关共享的那一下 CPU 一忙就欠载，提示音的尾音会卡。
*/

let callCtx: AudioContext | null = null
/** voice.ts 连上时设成通话的 AudioContext，断开时清掉 */
export function setCueContext(c: AudioContext | null) { callCtx = c; holdOutput(!!c); if (c) rewarm(c) }

const cue = (name: SoundName, onCall = false) => () => { if (getSettings().voiceSounds) play(name, 1, onCall ? callCtx ?? undefined : undefined) }

export const sounds = {
  join: cue('user_join_voice', true),
  leave: cue('user_leave_voice'),
  someoneJoined: cue('user_join_voice'),
  someoneLeft: cue('user_leave_voice'),
  mute: cue('mute'),
  unmute: cue('unmute'),
  deafen: cue('deafen'),
  undeafen: cue('undeafen'),
  streamStart: cue('stream_start'),
  streamEnd: cue('stream_end'),
  /** 背景音乐开 / 关（自己和别人都响）：G 大调一级级往上 / 往下四个音，和共享屏幕的分解和弦区分开 */
  bgmStart: cue('bgm_start'),
  bgmEnd: cue('bgm_end'),
}
