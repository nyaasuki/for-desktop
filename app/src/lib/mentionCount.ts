import { createSignal } from 'solid-js'
import type { Channel, Client } from '../stoat'
import { levelFor, mentionSuppressed, serverFlag } from './notifyPrefs'

/*
  @ 我的数量（频道、服务器图标、任务栏角标、快速切换、收件箱都用这里）。
  服务器给的未读记录里只有消息 ID，屏蔽了 @所有人 / 身份组提及的服务器要知道每条是为什么提到我：
  缓存里有的直接看，没有的（上线前就在的未读）去拉一次，记下原因。直接 @ 我的永远算。
  新来的消息本来就按屏蔽设置判断（Message.mentioned），不会进未读记录。
*/

type Reason = 'direct' | 'everyone' | 'roles'
const [reasons, setReasons] = createSignal<Record<string, Reason[]>>({})
const asking = new Set<string>()

function hidden(sid: string, rs: Reason[] | undefined) {
  return !!rs && rs.length > 0 && !rs.includes('direct') && rs.every((r) => mentionSuppressed(sid, r as 'everyone' | 'roles'))
}

/** 这个频道里还算数的 @ 我的消息 ID */
export function mentionIds(c: Client, ch: Channel): string[] {
  const ids = ch.mentions
  if (!ids?.size || levelFor(ch) === 'none') return []
  const sid = ch.serverId
  if (!sid || !(serverFlag(sid, 'everyone') || serverFlag(sid, 'roles'))) return [...ids]
  const known = reasons()
  return [...ids].filter((id) => !hidden(sid, known[id] ?? c.messages.get(id)?.mentionReasons))
}

export const mentionCount = (c: Client, ch: Channel) => mentionIds(c, ch).length

/** 开了屏蔽的服务器里，不知道原因的未读 @ 去拉消息看一眼。连上时、改屏蔽开关时调用 */
export async function resolveMentionReasons(c: Client) {
  const known = reasons()
  const todo: [Channel, string][] = []
  for (const s of c.servers.values()) {
    if (!serverFlag(s.id, 'everyone') && !serverFlag(s.id, 'roles')) continue
    for (const ch of s.channels) for (const id of ch.mentions ?? []) {
      if (known[id] || asking.has(id)) continue
      const m = c.messages.get(id)
      if (m) setReasons((r) => ({ ...r, [id]: m.mentionReasons }))
      else todo.push([ch, id])
    }
  }
  for (const [ch, id] of todo.slice(0, 50)) {
    asking.add(id)
    try { const m = await ch.fetchMessage(id); setReasons((r) => ({ ...r, [id]: m.mentionReasons })) } catch { /* 删掉了之类，照旧算 */ } finally { asking.delete(id) }
  }
}

export function resetMentionReasons() { setReasons({}); asking.clear() }
