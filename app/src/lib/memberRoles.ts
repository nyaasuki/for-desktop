import { createSignal } from 'solid-js'
import type { Client } from '../stoat'

/*
  给成员加、去身份组。接口只能整表写（PATCH roles），连点几下时每次都用「当时缓存里的表」算，
  前一个请求还没回来就会互相盖掉（先去掉 A 再去掉 B，结果 A 又回来了）。
  所以按成员排队：记下想加/想去的身份组，一条发完再发下一条；算整表时，在缓存的表上叠上
  已经成功、但网关还没推回来的改动，再叠上新的。网关推回来以后，那些改动就不用再叠了。
*/

type Queue = {
  chain: Promise<unknown>
  /** 排着、还没开始发的那一批：这期间的点击都并进它 */
  next: Promise<void> | null
  /** 还没发的：身份组 → 要不要有 */
  want: Map<string, boolean>
  /** 正在发的那一批（界面上照样算上） */
  inflight: Map<string, boolean>
  /** 发成功了、缓存里还没变过来的 */
  applied: Map<string, boolean>
}

const queues = new Map<string, Queue>()
const [tick, setTick] = createSignal(0)
const bump = () => setTick((n) => n + 1)

const keyOf = (server: string, user: string) => `${server}:${user}`

function base(c: Client, server: string, user: string, q?: Queue): Set<string> {
  const roles = new Set(c.serverMembers.getByKey({ server, user })?.roles ?? [])
  if (!q) return roles
  // 缓存已经跟上的就不用再叠
  for (const [role, on] of [...q.applied]) {
    if (roles.has(role) === on) q.applied.delete(role)
    else if (on) roles.add(role)
    else roles.delete(role)
  }
  return roles
}

/** 界面上显示的身份组：缓存的表，加上排着队的和已经发出去的改动。在 useSnapshot 里读会跟着变 */
export function memberRoles(c: Client, server: string, user: string): string[] {
  tick()
  const q = queues.get(keyOf(server, user))
  const roles = base(c, server, user, q)
  for (const [role, on] of [...(q?.inflight ?? []), ...(q?.want ?? [])]) {
    if (on) roles.add(role)
    else roles.delete(role)
  }
  return [...roles]
}

/** 加上或者去掉一个身份组。失败时 Promise 失败，排着的改动退回去 */
export function setMemberRole(c: Client, server: string, user: string, role: string, on: boolean): Promise<void> {
  const key = keyOf(server, user)
  let q = queues.get(key)
  if (!q) {
    q = { chain: Promise.resolve(), next: null, want: new Map(), inflight: new Map(), applied: new Map() }
    queues.set(key, q)
  }
  const queue = q
  queue.want.set(role, on)
  bump()
  if (queue.next) return queue.next
  const run = queue.chain.then(async () => {
    queue.next = null
    if (!queue.want.size) return
    const want = new Map(queue.want)
    queue.want.clear()
    queue.inflight = want
    const roles = base(c, server, user, queue)
    for (const [r, v] of want) {
      if (v) roles.add(r)
      else roles.delete(r)
    }
    const member = c.serverMembers.getByKey({ server, user })
    if (!member) throw new Error('这个成员已经不在服务器里了')
    const list = [...roles]
    try {
      await member.edit(list.length ? { roles: list } : { remove: ['Roles'] })
      for (const [r, v] of want) queue.applied.set(r, v)
    } finally {
      queue.inflight = new Map()
      bump()
    }
  })
  queue.next = run
  queue.chain = run.catch(() => {})
  return run
}

/** 换账号时清掉 */
export function resetMemberRoles() {
  queues.clear()
  bump()
}
