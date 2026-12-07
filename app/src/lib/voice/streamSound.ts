import { getSettings, setSettings, useSettings } from '../settings'
import { setStreamSound, useVoice } from './voice'

/*
  观众这边的直播声音：开没开、音量（0–200%，默认 100%）。
  开关不记住，每次直播都从关开始（对方停播、自己离开通话就清掉）；音量按直播者记住。
  关着时 voice.ts 不订阅那一路 ScreenShareAudio，不下载；开关、音量在直播画面的控制条和右键 / 长按菜单里改。
*/
export function useStreamSound(id: string) {
  const s = useSettings()
  const on = useVoice().streamOn.includes(id)
  const vol = s.streamVolumes[id] ?? 1
  return {
    on, vol,
    toggle: () => setStreamSound(id, !on),
    setVol: (v: number) => setSettings({ streamVolumes: { ...getSettings().streamVolumes, [id]: v } }),
  }
}
