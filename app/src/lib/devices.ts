import { useEffect, useState } from 'react'

/* 本机的麦克风、扬声器、摄像头列表，插拔设备时跟着变 */

export type Dev = { id: string; label: string }

export function useDevices() {
  const [mics, setMics] = useState<Dev[]>([])
  const [outs, setOuts] = useState<Dev[]>([])
  const [cams, setCams] = useState<Dev[]>([])
  const [needPerm, setNeedPerm] = useState(false)
  const [needCamPerm, setNeedCamPerm] = useState(false)
  const load = async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const pick = (k: MediaDeviceKind) => all.filter((d) => d.kind === k && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d, i) => ({ id: d.deviceId, label: d.label || `设备 ${i + 1}` }))
      setMics(pick('audioinput'))
      setOuts(pick('audiooutput'))
      setCams(pick('videoinput'))
      setNeedCamPerm(all.some((d) => d.kind === 'videoinput' && !d.label))
      // 没给过麦克风权限时拿不到设备名
      setNeedPerm(all.some((d) => d.kind === 'audioinput' && !d.label))
    } catch { /* 没有媒体设备 */ }
  }
  useEffect(() => {
    load()
    navigator.mediaDevices?.addEventListener('devicechange', load)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', load)
  }, [])
  const ask = async () => {
    try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()) } catch { /* 拒绝了 */ }
    load()
  }
  const askCam = async () => {
    try { (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop()) } catch { /* 拒绝了 */ }
    load()
  }
  return { mics, outs, cams, needPerm, needCamPerm, ask, askCam }
}
