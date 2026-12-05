import type { Client } from '../stoat'
import { syncedKey } from './synced'

/*
  看过哪些服务器的新成员引导（nyaasuki/stoatchat 的 onboarding）。存在同步设置里，换台电脑不会再弹一次。
  服务器 id → 看完（或者点了「以后再说」）的时间。
*/

type Onboarded = { servers: Record<string, number> }

function clean(input: unknown): Onboarded {
  const out: Onboarded = { servers: {} }
  const x = (input as Partial<Onboarded>)?.servers
  if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) if (typeof v === 'number') out.servers[k] = v
  return out
}

const store = syncedKey<Onboarded>('onboarded', () => ({ servers: {} }), clean)

export const bindOnboarded = (c: Client) => store.bind(c)
export const resetOnboarded = () => store.reset()
/** 同步设置拉回来了没有。没拉回来之前不要弹引导，免得在别的电脑上看过的又弹一次 */
export const onboardedLoaded = () => store.loaded()
export const isOnboarded = (serverId: string) => !!store.get().servers[serverId]
export const markOnboarded = (serverId: string) => { store.update((v) => { v.servers[serverId] = Date.now() }); store.flush() }
