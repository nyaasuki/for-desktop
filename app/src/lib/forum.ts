import { createSignal } from 'solid-js'
import { decodeTime } from 'ulid'
import type { Channel, Client, ForumTag } from '../stoat'

/*
  论坛频道（本站自加）。帖子是论坛下面的子频道：不在服务器的频道列表里，权限跟着论坛走。
  界面上「当前频道」永远是论坛本身，打开的是哪个帖子记在这里（每个论坛一个），
  这样频道列表的选中、上次看的频道、网页地址都不用认识帖子。
*/

const [opened, setOpened] = createSignal<Record<string, string | undefined>>({})

/** 这个论坛里打开着的帖子（没有就是在看帖子列表） */
export const openPostOf = (forumId: string) => opened()[forumId]
export function setOpenPost(forumId: string, postId?: string) {
  setOpened((m) => ({ ...m, [forumId]: postId }))
}

/**
  要打开的频道如果是帖子，换成「打开它所在的论坛 + 打开这个帖子」。不在本地的 id（消息链接、收件箱里点的）先问服务器。
  返回真正要切到的频道 id。
*/
export async function resolvePost(c: Client, id: string): Promise<string> {
  let ch = c.channels.get(id)
  if (!ch) ch = await c.channels.fetch(id).catch(() => undefined)
  const forum = ch?.post?.forum
  if (!forum) return id
  setOpenPost(forum, id)
  return forum
}
/** 同步版：本地已经有的帖子马上换成论坛；不认识的原样返回 */
export function resolveKnownPost(c: Client, id: string): string {
  const forum = c.channels.get(id)?.post?.forum
  if (!forum) return id
  setOpenPost(forum, id)
  return forum
}

/* 每个人自己选的布局和排序（记在本机，按论坛） */
type Local = { layout?: 'list' | 'grid'; sort?: 'activity' | 'created' }
const readLocal = (): Record<string, Local> => { try { return JSON.parse(localStorage.getItem('stoat:forum-view') ?? '{}') } catch { return {} } }
const [local, setLocalSig] = createSignal<Record<string, Local>>(readLocal())
export const forumLocal = (id: string): Local => local()[id] ?? {}
export function setForumLocal(id: string, patch: Local) {
  const next = { ...local(), [id]: { ...local()[id], ...patch } }
  setLocalSig(next)
  localStorage.setItem('stoat:forum-view', JSON.stringify(next))
}

/** 多久没人回就收起：服务端只认这几档（分钟） */
export const AUTO_HIDE: { v: number; label: string }[] = [
  { v: 60, label: '1 小时' }, { v: 1440, label: '1 天' }, { v: 4320, label: '3 天' }, { v: 10080, label: '1 周' },
]
export const autoHideLabel = (m?: number) => AUTO_HIDE.find((x) => x.v === m)?.label

/** 帖子最后有动静的时间（ULID 里带时间） */
export function lastActive(ch: Channel): number {
  const id = ch.lastMessageId ?? ch.id
  try { return decodeTime(id) } catch { return 0 }
}

/** 按自动收起的设置，这个帖子现在是不是收起了 */
export function isHidden(ch: Channel, autoHide?: number, now = Date.now()) {
  return !!autoHide && !ch.post?.pinned && lastActive(ch) < now - autoHide * 60_000
}

/** 「3 分钟前」「昨天」「12 月 3 日」 */
export function ago(t: number, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000)
  if (s < 60) return '刚刚'
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`
  const d = new Date(t), today = new Date(now)
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400_000)
  if (days === 1) return '昨天'
  if (days < 7) return `${days} 天前`
  return d.getFullYear() === today.getFullYear() ? `${d.getMonth() + 1} 月 ${d.getDate()} 日` : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`
}

/** 本地已有的这个论坛的帖子（还没有第一条消息的不算，那是别人正在发、或者发失败的） */
export function postsOf(c: Client, forumId: string): Channel[] {
  return c.channels.filter((ch) => ch.post?.forum === forumId && !!ch.post.first_message)
}

/** 帖子标签 id → 论坛里的标签（论坛里删掉了的标签不显示） */
export function tagsOf(forum: Channel | undefined, ids: string[] = []): ForumTag[] {
  const all = forum?.forum?.tags ?? []
  return ids.map((id) => all.find((t) => t.id === id)).filter((t): t is ForumTag => !!t)
}

/** 新标签的 id：名字里的字母数字，撞了加序号 */
export function newTagId(name: string, taken: string[]) {
  const base = (name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'tag')
  let id = base, n = 2
  while (taken.includes(id)) id = `${base}${n++}`
  return id
}

/** 这个论坛下所有本地帖子里 @ 我的条数（论坛那一行显示用） */
export function forumMentions(c: Client, forumId: string, count: (ch: Channel) => number) {
  return postsOf(c, forumId).reduce((n, ch) => n + count(ch), 0)
}
