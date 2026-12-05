import type { Channel } from '../../stoat'

/*
  分类权限。Stoat 后端的分类只是分组，不带权限，所以由客户端补一层：
  - 一个频道的「覆盖」= @所有人 和每个身份组的 allow / deny。
  - 分类的权限 = 分类里最多频道共用的那一套覆盖（一样多时取排在前面的）。不用另外存，谁打开看到的都一样。
  - 和分类那套一模一样的频道算「已同步」，改分类权限时一起改；单独改过的算「自定义」，可以一键重新同步。
  - 分类里还没有频道时，设的权限先存在这台电脑上，之后建进来的频道照着用。
*/

export type Ov = { a: number; d: number }
export type OvSet = Record<string, Ov> // 'default'（@所有人）或身份组 id → 覆盖

export const zero: Ov = { a: 0, d: 0 }
export const isZero = (o?: Ov) => !o || (o.a === 0 && o.d === 0)
export const sameOv = (x: Ov, y: Ov) => x.a === y.a && x.d === y.d

const num = (o?: { a: bigint; d: bigint }): Ov => ({ a: Number(o?.a ?? 0n), d: Number(o?.d ?? 0n) })

/** 频道现在的覆盖（只留非空的） */
export function chSet(ch: Channel): OvSet {
  const out: OvSet = {}
  const d = num(ch.defaultPermissions)
  if (!isZero(d)) out.default = d
  for (const [k, v] of Object.entries(ch.rolePermissions ?? {})) { const o = num(v); if (!isZero(o)) out[k] = o }
  return out
}

export const setKey = (s: OvSet) => JSON.stringify(Object.keys(s).filter((k) => !isZero(s[k])).sort().map((k) => [k, s[k].a, s[k].d]))

/** 最多频道共用的那一套；一样多时优先 prefer（上次认定的分类权限），再取排在前面的；没有频道时返回 null */
export function modeSet(sets: OvSet[], prefer?: string): OvSet | null {
  const count = new Map<string, { n: number; s: OvSet }>()
  for (const s of sets) { const k = setKey(s); const e = count.get(k); if (e) e.n++; else count.set(k, { n: 1, s }) }
  let best: { n: number; s: OvSet; k: string } | null = null
  for (const [k, e] of count) if (!best || e.n > best.n || (e.n === best.n && k === prefer && best.k !== prefer)) best = { ...e, k }
  return best?.s ?? null
}

const LS = 'stoat:catperms'
const LAST = 'stoat:catperms-last'
const readAll = (key = LS): Record<string, OvSet> => { try { return JSON.parse(localStorage.getItem(key) ?? '{}') } catch { return {} } }

/** 空分类先存在本机的权限 */
export const pendingCat = (id: string): OvSet => readAll()[id] ?? {}
export function setPendingCat(id: string, s: OvSet | null) {
  const all = readAll()
  if (s && Object.keys(s).some((k) => !isZero(s[k]))) all[id] = s; else delete all[id]
  localStorage.setItem(LS, JSON.stringify(all))
}

/**
  记住上次认定的分类权限。两个频道的分类里改了其中一个，两套就一样多了；
  这时还认原来那套，改过的那个才算「自定义」，不会反过来。
*/
export function rememberCat(id: string, s: OvSet) {
  const all = readAll(LAST)
  all[id] = s
  localStorage.setItem(LAST, JSON.stringify(all))
}
const lastKey = (id: string) => { const s = readAll(LAST)[id]; return s ? setKey(s) : undefined }

/** 分类的权限：里面频道最多共用的一套；没有频道就用本机存的 */
export function catSetOf(id: string, sets: OvSet[]): OvSet | null {
  return modeSet(sets, lastKey(id))
}

/** 新频道放进分类时该用的覆盖 */
export function categorySet(channels: Channel[], catId: string): OvSet {
  return catSetOf(catId, channels.map(chSet)) ?? pendingCat(catId)
}
