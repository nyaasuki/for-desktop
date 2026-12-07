import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import type { Client } from '../../stoat'
import type { VoiceSnap } from '../../lib/voice/voice'

// 语音里有不认识的人（刚能看到这个频道、或陌生人刚加入）时拉一次资料，免得显示「未知用户」
// 按客户端分开记（切换账号后是新的客户端），拉完就删：之后又不认识了（比如重连后缓存清了）还能再拉
const asked = new WeakMap<Client, Set<string>>()
function ensureUser(c: Client, id: string) {
  let set = asked.get(c)
  if (!set) asked.set(c, (set = new Set()))
  if (set.has(id)) return
  set.add(id)
  const done = set
  queueMicrotask(() => { c.users.fetch(id).catch(() => {}).finally(() => done.delete(id)) })
}

/** 语音频道里的人：名字、头像优先用服务器昵称；状态来自服务器（没加入的频道也能看到） */
export type VoicePerson = { id: string; name: string; avatar?: string; colour?: string; micOff: boolean; deaf: boolean; live: boolean; cam?: boolean; /** 正在放背景音乐 */ music?: boolean; joinedAt: number }

export function useVoicePeople(channelId: string, serverId?: string): VoicePerson[] {
  const { client } = useClient()
  const c = client!
  return useSnapshot(() => {
    const ch = c.channels.get(channelId)
    if (!ch) return []
    return [...ch.voiceParticipants.values()].map((v) => {
      const u = c.users.get(v.userId)
      if (!u) ensureUser(c, v.userId)
      const m = serverId ? c.serverMembers.getByKey({ server: serverId, user: v.userId }) : undefined
      return {
        id: v.userId,
        name: m?.nickname ?? u?.displayName ?? '未知用户',
        avatar: m?.avatar ? m.avatarURL : u?.avatar ? u.avatarURL : undefined,
        colour: m?.roleColour ?? undefined,
        micOff: !v.isPublishing(),
        deaf: !v.isReceiving(),
        live: v.isScreensharing(),
        cam: v.isCamera(),
        music: v.isMusic(),
        joinedAt: v.joinedAt.getTime(),
      }
    }).sort((a, b) => a.joinedAt - b.joinedAt)
  }, [channelId, serverId])
}

/** 自己在这个频道里时：自己的麦克风、关闭声音、直播、摄像头、背景音乐按本机状态显示（比服务器推送快），别人的按通话里实际看到的 */
export function inCall(server: VoicePerson[], v: VoiceSnap, meId: string | undefined, bgmOn: boolean): VoicePerson[] {
  return server.map((p) => p.id === meId
    ? { ...p, micOff: !v.micLive, deaf: v.deafened, live: v.sharing, cam: v.camera, music: bgmOn }
    : { ...p, micOff: v.micOff.includes(p.id) || p.micOff, live: v.streams.includes(p.id), cam: v.cams.includes(p.id), music: v.music.includes(p.id) })
}
