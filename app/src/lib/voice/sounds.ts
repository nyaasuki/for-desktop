import { getSettings } from '../settings'
import { play, type SoundName } from '../sounds'

/* 语音提示音（马林巴音效，见 lib/sounds.ts）；设置里关了「语音提示音」就不响 */

const cue = (name: SoundName) => () => { if (getSettings().voiceSounds) play(name) }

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
