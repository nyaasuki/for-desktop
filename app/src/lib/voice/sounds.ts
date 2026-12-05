import { getSettings } from '../settings'
import { play, rewarm, type SoundName } from '../sounds'

/*
  语音提示音（马林巴音效，见 lib/sounds.ts）；设置里关了「语音提示音」就不响。
  在通话里时，提示音走通话自己的 AudioContext（48 kHz，和别人的声音同一路输出、同一个扬声器）。
  另开一路输出放的话，刚进语音那一下 Windows 正在切换 / 打开通话的输出流，加入音会卡顿、发毛；
  别人的声音一直正常，说明通话那一路是稳的，所以提示音也放进去。
*/

let callCtx: AudioContext | null = null
/** voice.ts 连上时设成通话的 AudioContext，断开时清掉 */
export function setCueContext(c: AudioContext | null) { callCtx = c; if (c) rewarm(c) }

const cue = (name: SoundName) => () => { if (getSettings().voiceSounds) play(name, 1, callCtx ?? undefined) }

export const sounds = {
  join: cue('user_join_voice'),
  leave: cue('user_leave_voice'),
  someoneJoined: cue('user_join_voice'),
  someoneLeft: cue('user_leave_voice'),
  mute: cue('mute'),
  unmute: cue('unmute'),
  deafen: cue('deafen'),
  undeafen: cue('undeafen'),
  streamStart: cue('stream_start'),
  streamEnd: cue('stream_end'),
}
