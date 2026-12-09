import type { Channel } from '../stoat'
import { Permission } from '../stoat/permissions/definitions'

/**
 * 私密频道：没有任何身份组的普通成员（@所有人）看不到它。
 * 按「服务器默认权限 → 频道里 @所有人 的允许/拒绝」算；帖子跟所在论坛走。
 * 整个服务器的默认权限就没有「查看频道」时不算（那样每个频道都会带锁，没意义）。
 */
export function isPrivateChannel(ch: Channel | undefined): boolean {
  if (!ch?.server) return false
  const base = BigInt(ch.server.defaultPermissions)
  if ((base & Permission.ViewChannel) === 0n) return false
  const src = ch.postForum ?? ch
  const d = src.defaultPermissions
  if (!d) return false
  const v = (base | BigInt(d.a)) & ~BigInt(d.d)
  return (v & Permission.ViewChannel) === 0n
}
