import { getSettings, setSettings, useSettings } from '../settings'

/*
  观众这边按直播者记住的直播声音：开没开（默认关）、音量（0–200%，默认 100%）。
  关着时 voice.ts 不订阅那一路 ScreenShareAudio，不下载；开关、音量在直播画面的控制条和右键 / 长按菜单里改。
*/
export function useStreamSound(id: string) {
  const s = useSettings()
  const on = !!s.streamSound[id]
  const vol = s.streamVolumes[id] ?? 1
  return {
    on, vol,
    toggle: () => setStreamSound(id, !on),
    setVol: (v: number) => setSettings({ streamVolumes: { ...getSettings().streamVolumes, [id]: v } }),
  }
}

export function setStreamSound(id: string, on: boolean) {
  const next = { ...getSettings().streamSound }
  if (on) next[id] = true
  else delete next[id]
  setSettings({ streamSound: next })
}
