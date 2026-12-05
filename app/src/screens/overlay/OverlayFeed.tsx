import { useEffect } from 'react'
import { useClient } from '../../lib/client'
import { isTauri } from '../../lib/native'
import { pushOverlay, startOverlayWatch } from '../../lib/overlay'
import { ACCENTS, useSettings } from '../../lib/settings'
import { useVoice } from '../../lib/voice/voice'
import { useVoicePeople } from '../voice/people'

/* 主窗口里不显示东西：在语音里时把频道里的人推给覆盖层窗口，并开始看前台是不是游戏 */

export function OverlayFeed() {
  const v = useVoice()
  const s = useSettings()
  if (!isTauri || !s.overlay || !v.channelId || v.status === 'idle') return null
  return <Feed key={v.channelId} channelId={v.channelId} />
}

function Feed({ channelId }: { channelId: string }) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const s = useSettings()
  const server = useVoicePeople(channelId, c.channels.get(channelId)?.serverId)
  const meId = c.user?.id
  // 自己的麦克风、关闭声音按本机状态，比服务器推送快（和频道列表里的一样）
  const people = server.map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    speaking: v.speaking.includes(p.id),
    micOff: p.id === meId ? !v.micLive : v.micOff.includes(p.id) || p.micOff,
    deaf: p.id === meId ? v.deafened : p.deaf,
  }))
  const accent = ACCENTS.find((a) => a.id === s.accent)?.hex ?? ACCENTS[0].hex
  const state = { people, corner: s.overlayCorner, opacity: s.overlayOpacity, speakingOnly: s.overlaySpeakingOnly, accent }
  const key = JSON.stringify(state)
  useEffect(() => { pushOverlay(state) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => startOverlayWatch(), [])
  return null
}
