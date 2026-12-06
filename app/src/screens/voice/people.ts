import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import type { Client } from '../../stoat'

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
export type VoicePerson = { id: string; name: string; avatar?: string; colour?: string; micOff: boolean; deaf: boolean; live: boolean; cam?: boolean; joinedAt: number }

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
        joinedAt: v.joinedAt.getTime(),
      }
    }).sort((a, b) => a.joinedAt - b.joinedAt)
  }, [channelId, serverId])
}
