import { ulid } from 'ulid'
import type { Client } from '../stoat'
import { syncedKey } from './synced'

/*
  服务器栏的顺序和文件夹，格式跟网页端一样，两边互通：
    ordering.serverSidebar：顶层的服务器和文件夹 ID（文件夹后面跟着它里面的服务器，文件夹没了它们还能留在原位）；
      没有就用旧的 ordering.servers（只读，留给老客户端）
    server-folders.folders：文件夹（名字、颜色、收起、里面服务器的顺序），单独一个 key，老客户端改顺序时不会把它冲掉
  没排过的服务器放在最后。
*/

export type Folder = { id: string; name: string; colour?: string; collapsed?: boolean; servers: string[] }
export type Entry = { type: 'server'; id: string } | { type: 'folder'; id: string; folder: Folder; servers: string[] }
type Ordering = { servers: string[]; serverSidebar?: string[] }

function ids(input: unknown): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const e of Array.isArray(input) ? input : []) {
    const list = typeof e === 'string' ? [e] : Array.isArray((e as Folder)?.servers) ? (e as Folder).servers : []
    for (const id of list) if (typeof id === 'string' && id && !seen.has(id)) { seen.add(id); out.push(id) }
  }
  return out
}

export function cleanOrdering(input: unknown): Ordering {
  const x = (input ?? {}) as Partial<Ordering>
  const out: Ordering = { servers: ids(x.servers) }
  if (Array.isArray(x.serverSidebar)) out.serverSidebar = ids(x.serverSidebar)
  return out
}

export function cleanFolders(input: unknown): { folders: Folder[] } {
  const folders: Folder[] = []
  const seenF = new Set<string>()
  const seenS = new Set<string>()
  for (const e of (input as { folders?: unknown[] })?.folders ?? []) {
    const f = e as Partial<Folder> | null
    if (!f || typeof f !== 'object' || typeof f.id !== 'string' || !f.id || seenF.has(f.id)) continue
    seenF.add(f.id)
    const servers = (Array.isArray(f.servers) ? f.servers : []).filter((s): s is string => typeof s === 'string' && !seenS.has(s) && !!seenS.add(s))
    const out: Folder = { id: f.id, name: typeof f.name === 'string' ? f.name : '', servers }
    if (typeof f.colour === 'string') out.colour = f.colour
    if (f.collapsed === true) out.collapsed = true
    folders.push(out)
  }
  return { folders }
}

const ordering = syncedKey<Ordering>('ordering', () => ({ servers: [] }), cleanOrdering)
const folderStore = syncedKey<{ folders: Folder[] }>('server-folders', () => ({ folders: [] }), cleanFolders)

export function bindOrdering(c: Client) {
  const a = ordering.bind(c)
  const b = folderStore.bind(c)
  return () => { a(); b() }
}
export function resetOrdering() { ordering.reset(); folderStore.reset() }

export const folders = () => folderStore.get().folders
export const folderOf = (serverId: string) => folders().find((f) => f.servers.includes(serverId))

/** 按顺序排好、文件夹已经展开成成员的服务器栏；known 是现在加入的所有服务器 */
export function entries(known: string[]): Entry[] {
  const left = new Set(known)
  const byId = new Map<string, Folder>()
  const holder = new Map<string, Folder>()
  for (const f of folders()) {
    byId.set(f.id, f)
    for (const s of f.servers) if (!holder.has(s)) holder.set(s, f)
  }
  const out: Entry[] = []
  const drawn = new Set<string>()
  const take = (id: string) => {
    const f = byId.get(id) ?? holder.get(id)
    if (f) {
      if (drawn.has(f.id)) return
      drawn.add(f.id)
      const servers = f.servers.filter((s) => left.delete(s))
      if (servers.length) out.push({ type: 'folder', id: f.id, folder: f, servers })
      return
    }
    if (left.delete(id)) out.push({ type: 'server', id })
  }
  const { servers, serverSidebar } = ordering.get()
  ;(serverSidebar ?? servers).forEach(take)
  ;[...left].forEach(take)
  return out
}

/** 平铺的服务器顺序（快捷键、切换器用） */
export function orderedServerIds(known: string[]) {
  return entries(known).flatMap((e) => (e.type === 'folder' ? e.servers : [e.id]))
}

/** 设置顶层顺序（服务器和文件夹 ID），文件夹的成员跟在它后面 */
export function setOrder(top: string[]) {
  const byId = new Map(folders().map((f) => [f.id, f] as const))
  ordering.update((o) => { o.serverSidebar = top.flatMap((id) => { const f = byId.get(id); return f ? [id, ...f.servers] : [id] }) })
}

/** 存文件夹时丢掉空的 */
function writeFolders(fn: (list: Folder[]) => Folder[]) {
  folderStore.update((x) => ({ folders: fn(x.folders).filter((f) => f.servers.length) }))
}

export function createFolder(name: string, serverIds: string[]) {
  const id = `folder-${ulid()}`
  const claimed = new Set(serverIds)
  writeFolders((list) => [...list.map((f) => ({ ...f, servers: f.servers.filter((s) => !claimed.has(s)) })), { id, name, servers: [...serverIds] }])
  return id
}
export function editFolder(id: string, changes: Partial<Pick<Folder, 'name' | 'colour'>>) {
  writeFolders((list) => list.map((f) => (f.id === id ? { ...f, ...changes } : f)))
}
export function toggleFolder(id: string, collapsed?: boolean) {
  writeFolders((list) => list.map((f) => (f.id === id ? { ...f, collapsed: collapsed ?? !f.collapsed } : f)))
}
/** 解散文件夹：里面的服务器留在原位 */
export function deleteFolder(id: string) { writeFolders((list) => list.filter((f) => f.id !== id)) }
/** 把服务器放进文件夹的某个位置（before 是它前面那个，没有就放最后），顺便从别的文件夹拿出来 */
export function placeInFolder(folderId: string, serverId: string, before?: string) {
  writeFolders((list) => list.map((f) => {
    const servers = f.servers.filter((s) => s !== serverId)
    if (f.id !== folderId) return { ...f, servers }
    const at = before ? servers.indexOf(before) : -1
    const i = at === -1 ? servers.length : at
    return { ...f, servers: [...servers.slice(0, i), serverId, ...servers.slice(i)] }
  }))
}
export function removeFromFolder(serverId: string) {
  writeFolders((list) => list.map((f) => ({ ...f, servers: f.servers.filter((s) => s !== serverId) })))
}

/* 拖动服务器栏时的两种结果，跟网页端一样 */

/** 拖到一个服务器正中间：合成新文件夹；拖到文件夹上：放进去 */
export function fold(known: string[], target: string, incoming: string) {
  const list = entries(known)
  const t = list.find((e) => e.id === target)
  if (!t) return
  const top = list.map((e) => e.id).filter((id) => id !== incoming)
  if (t.type === 'folder') placeInFolder(t.id, incoming)
  else {
    const fid = createFolder('新文件夹', [target, incoming])
    const at = top.indexOf(target)
    if (at !== -1) top[at] = fid
  }
  setOrder(top)
}

/** 拖到两个之间：放到 before 前面（没有就是最后）；parent 是展开的文件夹 */
export function move(known: string[], moved: string, before?: string, parent?: string) {
  const current = entries(known).map((e) => e.id)
  const top = current.filter((id) => id !== moved)
  if (parent) { placeInFolder(parent, moved, before); setOrder(top); return }
  if (folderOf(moved)) removeFromFolder(moved)
  const at = before ? top.indexOf(before) : -1
  const i = at === -1 ? top.length : at
  const next = [...top.slice(0, i), moved, ...top.slice(i)]
  if (next.length === current.length && next.every((id, k) => id === current[k])) return
  setOrder(next)
}
