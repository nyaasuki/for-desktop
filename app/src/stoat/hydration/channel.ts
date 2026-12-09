import { ReactiveSet } from "@solid-primitives/set";
import type { Channel as APIChannel } from "stoat-api";

import type { Client } from "../Client.js";
import { File } from "../classes/File.js";
import type { Merge } from "../lib/merge.js";

import type { Hydrate } from "./index.js";

/** 论坛设置（本站自加，字段名和服务端一样） */
export type ForumSettings = {
  tags?: ForumTag[];
  require_tag?: boolean;
  guidelines?: string;
  sort_by_created?: boolean;
  gallery?: boolean;
  default_reaction?: string;
  /** 多少分钟没人回就收起：60 / 1440 / 4320 / 10080 */
  auto_hide?: number;
};
export type ForumTag = { id: string; name: string; emoji?: string; moderated?: boolean };
/** 帖子信息（本站自加）：帖子是论坛下面的子频道 */
export type PostInfo = {
  forum: string;
  title: string;
  tags?: string[];
  author: string;
  pinned?: boolean;
  closed?: boolean;
  answer?: string;
  first_message?: string;
};

export type HydratedChannel = {
  id: string;
  channelType: APIChannel["channel_type"];

  name: string;
  description?: string;
  icon?: File;

  active: boolean;
  typingIds: ReactiveSet<string>;
  recipientIds: ReactiveSet<string>;

  userId?: string;
  ownerId?: string;
  serverId?: string;

  permissions?: bigint;
  defaultPermissions?: { a: bigint; d: bigint };
  rolePermissions?: Record<string, { a: bigint; d: bigint }>;
  /** 按成员的权限覆盖（本站自加，私密频道用），user id → allow / deny */
  userPermissions?: Record<string, { a: bigint; d: bigint }>;
  nsfw: boolean;
  slowmode: number;

  lastMessageId?: string;

  voice?: { maxUsers?: number };
  /** 公告频道（本站自加）：只是个标记，谁能发言还是看权限 */
  announcement: boolean;
  /** 论坛频道（本站自加） */
  forum?: ForumSettings;
  /** 论坛里的帖子（本站自加） */
  post?: PostInfo;
};

export const channelHydration: Hydrate<Merge<APIChannel>, HydratedChannel> = {
  keyMapping: {
    _id: "id",
    channel_type: "channelType",
    recipients: "recipientIds",
    user: "userId",
    owner: "ownerId",
    server: "serverId",
    default_permissions: "defaultPermissions",
    role_permissions: "rolePermissions",
    // 本站自加的字段，stoat-api 的类型里没有
    ...({ user_permissions: "userPermissions", announcement: "announcement", forum: "forum", post: "post" } as object),
    last_message_id: "lastMessageId",
    slowmode: "slowmode",
  },
  functions: {
    id: (channel) => channel._id,
    channelType: (channel) => channel.channel_type,
    name: (channel) => channel.name,
    description: (channel) => channel.description!,
    icon: (channel, ctx) => new File(ctx as Client, channel.icon!),
    active: (channel) => channel.active || false,
    typingIds: () => new ReactiveSet(),
    recipientIds: (channel) => new ReactiveSet(channel.recipients),
    userId: (channel) => channel.user,
    ownerId: (channel) => channel.owner,
    serverId: (channel) => channel.server,
    permissions: (channel) => BigInt(channel.permissions!),
    defaultPermissions: (channel) => ({
      a: BigInt(channel.default_permissions?.a ?? 0),
      d: BigInt(channel.default_permissions?.d ?? 0),
    }),
    rolePermissions: (channel) =>
      Object.fromEntries(
        Object.entries(channel.role_permissions ?? {}).map(([k, v]) => [
          k,
          {
            a: BigInt(v.a),
            d: BigInt(v.d),
          },
        ]),
      ),
    userPermissions: (channel) =>
      Object.fromEntries(
        Object.entries(
          (channel as { user_permissions?: Record<string, { a: number; d: number }> })
            .user_permissions ?? {},
        ).map(([k, v]) => [k, { a: BigInt(v.a), d: BigInt(v.d) }]),
      ),
    nsfw: (channel) => channel.nsfw || false,
    lastMessageId: (channel) => channel.last_message_id!,
    slowmode: (channel) => channel.slowmode ?? 0,
    announcement: (channel) => !!(channel as { announcement?: boolean }).announcement,
    forum: (channel) => (channel as { forum?: ForumSettings }).forum,
    post: (channel) => (channel as { post?: PostInfo }).post,
    voice: (channel) =>
      !!channel.voice ||
      channel.channel_type === "DirectMessage" ||
      channel.channel_type === "Group"
        ? {
            maxUsers: channel.voice?.max_users || undefined,
          }
        : undefined,
  },
  initialHydration: () => ({
    typingIds: new ReactiveSet(),
    recipientIds: new ReactiveSet(),
  }),
};
