import { Gavel, Link2, Settings2, Shield, Smile, Sparkles, Users } from 'lucide-react'
import type { Server } from '../../stoat'
import { Permission } from '../../stoat/permissions/definitions'

/* 服务器设置的页面列表（每页要什么权限）和权限开关的分组。单独放一个文件，菜单判断能不能打开设置时不用加载整个设置窗口 */

export type ServerPage = 'overview' | 'onboarding' | 'roles' | 'emojis' | 'members' | 'bans' | 'invites'

export const pages: { id: ServerPage; label: string; icon: typeof Users; need: (keyof typeof Permission)[] }[] = [
  { id: 'overview', label: '概览', icon: Settings2, need: ['ManageServer'] },
  { id: 'onboarding', label: '新成员引导', icon: Sparkles, need: ['ManageServer'] },
  { id: 'roles', label: '身份组与权限', icon: Shield, need: ['ManageRole', 'ManagePermissions'] },
  { id: 'emojis', label: '表情', icon: Smile, need: ['ManageCustomisation'] },
  { id: 'members', label: '成员', icon: Users, need: ['KickMembers', 'BanMembers', 'AssignRoles'] },
  { id: 'bans', label: '封禁', icon: Gavel, need: ['BanMembers'] },
  { id: 'invites', label: '邀请码', icon: Link2, need: ['ManageServer'] },
]

export const allowed = (s: Server, need: (keyof typeof Permission)[]) => (!!s.member && s.ownerId === s.member.id.user) || need.some((k) => s.havePermission(k))
export const canOpenSettings = (s: Server) => pages.some((p) => allowed(s, p.need))


export type PermKey = keyof typeof Permission
export const permGroups: { title: string; perms: { k: PermKey; name: string; desc?: string }[] }[] = [
  { title: '服务器', perms: [
    { k: 'ManageServer', name: '管理服务器', desc: '改名字、简介、图标、横幅，管理邀请码' },
    { k: 'ManageChannel', name: '管理频道', desc: '创建、编辑、删除频道和分类' },
    { k: 'ManageRole', name: '管理身份组', desc: '只能管理比自己低的身份组' },
    { k: 'ManagePermissions', name: '管理权限', desc: '改身份组和频道的权限' },
    { k: 'ManageCustomisation', name: '管理表情' },
    { k: 'ViewAuditLogs', name: '查看审计日志' },
  ] },
  { title: '成员', perms: [
    { k: 'InviteOthers', name: '创建邀请' },
    { k: 'KickMembers', name: '踢出成员' },
    { k: 'BanMembers', name: '封禁成员' },
    { k: 'TimeoutMembers', name: '禁言成员' },
    { k: 'AssignRoles', name: '分配身份组' },
    { k: 'ChangeNickname', name: '改自己的昵称' },
    { k: 'ManageNicknames', name: '改别人的昵称' },
    { k: 'ChangeAvatar', name: '改自己在服务器里的头像' },
    { k: 'RemoveAvatars', name: '移除别人的头像' },
  ] },
  { title: '文字', perms: [
    { k: 'ViewChannel', name: '查看频道' },
    { k: 'ReadMessageHistory', name: '查看历史消息' },
    { k: 'SendMessage', name: '发送消息' },
    { k: 'ManageMessages', name: '管理消息', desc: '删除别人的消息、置顶' },
    { k: 'SendEmbeds', name: '发送链接预览' },
    { k: 'UploadFiles', name: '上传文件' },
    { k: 'React', name: '添加回应' },
    { k: 'MentionEveryone', name: '@所有人 和 @在线' },
    { k: 'MentionRoles', name: '@身份组' },
    { k: 'UseExternalEmojis', name: '使用其他服务器的表情' },
    { k: 'Masquerade', name: '伪装', desc: '用别的名字和头像发消息（给机器人用）' },
    { k: 'ManageWebhooks', name: '管理 Webhook' },
  ] },
  { title: '语音', perms: [
    { k: 'Connect', name: '连接' },
    { k: 'Speak', name: '说话' },
    { k: 'Listen', name: '收听' },
    { k: 'Video', name: '摄像头和屏幕共享' },
    { k: 'MuteMembers', name: '让别人静音' },
    { k: 'DeafenMembers', name: '让别人听不到' },
    { k: 'MoveMembers', name: '移动成员', desc: '把人移到别的语音频道' },
  ] },
]
/** 身份组颜色的预设 */
/** 「常用权限」：一键全部拒绝 / 允许用（做隐藏频道、只读频道）。看、读、发、回应、传文件、链接预览、进语音说话听 */
export const COMMON_PERMS: PermKey[] = ['ViewChannel', 'ReadMessageHistory', 'SendMessage', 'React', 'UploadFiles', 'SendEmbeds', 'Connect', 'Speak', 'Listen', 'Video']

/** 身份组常用色：和 Discord 那套差不多的鲜亮色（大家认得、在深浅色背景上都看得清），加上我们自己的粉色 */
export const COLOURS = ['#e0567a', '#e74c3c', '#e67e22', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#5865f2', '#9b59b6', '#95a5a6']

/*
  权限是 64 位的位图，JS 的 & | ~ 只算低 32 位：Video（2^32）以上的权限（语音管理、@所有人、查看审计日志、外部表情…）
  用普通数字算会全丢。这里转成 BigInt 再算，存回普通数字（最高用到 2^41，在安全整数范围内）。
*/
export const hasPerm = (v: number, k: PermKey) => (BigInt(v) & Permission[k]) !== 0n
export const withPerm = (v: number, k: PermKey, on: boolean) => Number(on ? BigInt(v) | Permission[k] : BigInt(v) & ~Permission[k])

/** 可自领的身份组只能开这些权限（和后端 SELF_ASSIGNABLE_PERMISSIONS 一致），别的开关在它身上是锁着的 */
export const SELF_SAFE: PermKey[] = ['ViewChannel', 'ReadMessageHistory', 'SendMessage', 'InviteOthers', 'SendEmbeds', 'UploadFiles', 'React',
  'Connect', 'Speak', 'Video', 'Listen', 'ChangeNickname', 'ChangeAvatar', 'UseExternalEmojis']
/** 这个「允许」位图在可自领的身份组上能不能用 */
export const selfSafe = (a: number) => (BigInt(a) & ~SELF_SAFE.reduce((m, k) => m | Permission[k], 0n)) === 0n

/*
  非服主改权限时服务端只放行「自己有的」（core/permissions throw_permission_override(base, next)）：
  比 base 新加的「允许」、比 base 去掉的「拒绝」都要自己有这项；加拒绝、去掉允许随便。没满足就回 CannotGiveMissingPermissions，开关静默弹回去。
  base 一般是现在存着的那套；频道里给身份组设权限时，服务端拿的是这个身份组在服务器层的那套（channels/permissions_set.rs，上游原样）。
  这里提前把做不到的那几格锁住。mine = null 表示服主，不限制
*/
type AD = { a: number; d: number }
export const LACK = '你自己没有这个权限'
export const lacks = (mine: bigint | null, k: PermKey) => mine !== null && (mine & Permission[k]) === 0n
/** 三档开关里哪几格锁住（值是悬停提示）；当前选中的那格不会锁 */
export function triLocks(mine: bigint | null, k: PermKey, base: AD) {
  if (!lacks(mine, k)) return undefined
  const l: Partial<Record<'deny' | 'inherit' | 'allow', string>> = {}
  if (!hasPerm(base.a, k)) l.allow = LACK
  if (hasPerm(base.d, k)) { l.inherit = LACK + '，只能选拒绝'; l.allow = LACK + '，只能选拒绝' }
  return Object.keys(l).length ? l : undefined
}
/** 从 cur 改成 want 时，只做自己改得动的那部分，改不动的位保持 cur（一键开启、全部改回继承用） */
export function reachable(mine: bigint | null, base: AD, cur: AD, want: AD): AD {
  if (mine === null) return want
  const ba = BigInt(base.a), bd = BigInt(base.d), ca = BigInt(cur.a), cd = BigInt(cur.d), wa = BigInt(want.a), wd = BigInt(want.d)
  const a = (wa & ca) | (wa & ~ca & (ba | mine))
  const d = wd | (cd & ~wd & bd & ~mine)
  return { a: Number(a), d: Number(d) }
}
/**
  频道里给身份组设权限：服务端拿这个身份组在服务器层的那套比（见上），自己没有、那边拒绝了的位这里也得拒绝，那边没允许的这里不能允许。
  弹窗里看不到的那些位（踢人封禁这类服务器层权限、文字频道里的语音权限）在频道里不起作用，提交时顺手对齐，免得整条被拒
*/
export function fitBase(mine: bigint | null, base: AD, next: AD, hidden: bigint): AD {
  if (mine === null) return next
  const ba = BigInt(base.a), bd = BigInt(base.d)
  const a = BigInt(next.a) & ~(~ba & ~mine & hidden)
  const d = BigInt(next.d) | (bd & ~mine & hidden)
  return { a: Number(a), d: Number(d) }
}
/*
  预判「改完我自己还剩什么」：照服务端的叠法算一遍。改掉的是自己本来有的项，改完就成了「自己没有」，再也改不回来，所以点之前要提醒
*/
type MyRole = { id: string; rank: number; base: AD }
const ap = (p: bigint, o?: AD) => (o ? (p | BigInt(o.a)) & ~BigInt(o.d) : p)
/** 服务器层：@所有人 → 我的身份组（排名数字大的先叠，排名高的最后叠） */
export function simServer(def: number, mine: MyRole[]) {
  let p = BigInt(def)
  for (const r of [...mine].sort((a, b) => b.rank - a.rank)) p = ap(p, r.base)
  return p
}
/** 频道里：服务器 @所有人 → 频道 @所有人 → 我的服务器身份组 → 频道里我的身份组 → 频道里单独给我的；看不到频道就什么都没有 */
export function simChannel(def: number, mine: MyRole[], set: Record<string, AD>, me?: AD) {
  let p = ap(BigInt(def), set.default)
  const rs = [...mine].sort((a, b) => b.rank - a.rank)
  for (const r of rs) p = ap(p, r.base)
  for (const r of rs) p = ap(p, set[r.id])
  p = ap(p, me)
  return (p & Permission.ViewChannel) ? p : 0n
}
/** 一组位对应的权限名（界面上列得出的那些） */
export const permNames = (bits: bigint) => permGroups.flatMap((g) => g.perms).filter((p) => (bits & Permission[p.k]) !== 0n).map((p) => p.name)

/**
  自己在服务器里的排名（越小越高），和服务端 Member::get_ranking 一样：可自领的身份组不算排名。
  服主 -Infinity，没有身份组 Infinity。身份组排名 <= 这个数的，服务端都回 NotElevated
*/
export function myRank(s: Server, me: string | undefined) {
  if (s.ownerId === me) return -Infinity
  const mine = new Set(s.member?.roles ?? [])
  return Math.min(Infinity, ...s.orderedRoles.filter((r) => mine.has(r.id) && !r.selfAssignable).map((r) => r.rank ?? Infinity))
}
