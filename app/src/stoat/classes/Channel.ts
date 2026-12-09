import { Accessor, Setter, batch, createSignal } from "solid-js";

import { ReactiveMap } from "@solid-primitives/map";
import type { ReactiveSet } from "@solid-primitives/set";
import type {
  Channel as APIChannel,
  Member as APIMember,
  Message as APIMessage,
  APIRoutes,
  User as APIUser,
  DataCreateInvite,
  DataEditChannel,
  DataMessageSearch,
  DataMessageSend,
  Invite,
  Override,
} from "stoat-api";
import { decodeTime, encodeTime, ulid } from "ulid";

import { ChannelCollection } from "../collections/index.js";
import { UserSlowmodes } from "../events/v1.js";
import { hydrate } from "../hydration/index.js";
import {
  bitwiseAndEq,
  calculatePermission,
} from "../permissions/calculator.js";
import { Permission } from "../permissions/definitions.js";

import type { ChannelWebhook } from "./ChannelWebhook.js";
import type { File } from "./File.js";
import type { Message } from "./Message.js";
import type { Server } from "./Server.js";
import type { ServerMember } from "./ServerMember.js";
import type { User } from "./User.js";
import { VoiceParticipant, VoiceStatus } from "./VoiceParticipant.js";
import { rawRequest } from "../lib/rawRequest.js";
import type { ForumSettings, PostInfo } from "../hydration/channel.js";

/**
 * 「从这里标为未读」选的位置，按频道记在本机（重启后还在）。
 * 只用来让语音频道的「加入服务器时间」不盖住用户自己选的位置。
 */
const manualUnread = (() => {
  const KEY = "stoat:manual-unread";
  const load = (): Record<string, string> => {
    try {
      const raw: unknown = JSON.parse(
        globalThis.localStorage?.getItem(KEY) ?? "{}",
      );
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      // 只认字符串值，存储被改坏了也不影响未读计算
      // 只认「用户ID:频道ID」的键和字符串值（开发中短暂用过只按频道记的格式，没发布过，直接丢掉）
      return Object.fromEntries(
        Object.entries(raw).filter(
          ([k, v]) => k.includes(":") && typeof v === "string",
        ),
      ) as Record<string, string>;
    } catch {
      return {};
    }
  };
  let map = load();
  const save = () => {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(map));
    } catch {
      /* 存不下就只在这次运行里记 */
    }
  };
  return {
    get: (id: string) => map[id] as string | undefined,
    set: (id: string, message: string) => {
      map = { ...map, [id]: message };
      save();
    },
    delete: (id: string) => {
      if (!(id in map)) return;
      const { [id]: _, ...rest } = map;
      map = rest;
      save();
    },
  };
})();

/**
 * Channel Class
 */
/**
 * 本站（论坛）：论坛原来是已读的、之后的新动静都来自同一个帖子时，记下「论坛 → 这个帖子」。
 * 这个帖子被标已读时论坛也一起标已读（正看着帖子时论坛不会自己变成未读）；
 * 别的帖子也来了新消息就不算了，论坛照常显示未读。
 */
const forumQuiet = new Map<string, string>();
export function noteForumActivity(forumId: string, postId: string, forumWasRead: boolean) {
  if (forumWasRead) forumQuiet.set(forumId, postId);
  else if (forumQuiet.get(forumId) !== postId) forumQuiet.delete(forumId);
}

export class Channel {
  readonly #collection: ChannelCollection;
  readonly id: string;

  _typingTimers: Record<string, number> = {};

  voiceParticipants = new ReactiveMap<string, VoiceParticipant>();
  /** 这个频道的初始语音名单（Ready 或加入服务器时的快照）已经用过了 */
  voiceSnapshotApplied = false;

  readonly userSlowmode: Accessor<UserSlowmodes | undefined>;
  readonly #setUserSlowmode: Setter<UserSlowmodes | undefined>;
  #slowmodeTimeout: NodeJS.Timeout | undefined;

  /**
   * Construct Channel
   * @param collection Collection
   * @param id Channel Id
   */
  constructor(collection: ChannelCollection, id: string) {
    this.#collection = collection;
    this.id = id;

    const [slowmode, setSlowmode] = createSignal<UserSlowmodes | undefined>();
    this.userSlowmode = slowmode;
    this.#setUserSlowmode = setSlowmode;
  }

  /**
   * Write to string as a channel mention
   * @returns Formatted String
   */
  toString(): string {
    return `<#${this.id}>`;
  }

  /**
   * Whether this object exists
   */
  get $exists(): boolean {
    return !!this.#collection.getUnderlyingObject(this.id).id;
  }

  /**
   * Time when this server was created
   */
  get createdAt(): Date {
    return new Date(decodeTime(this.id));
  }

  /**
   * Channel type
   */
  get type(): APIChannel["channel_type"] {
    return this.#collection.getUnderlyingObject(this.id).channelType;
  }

  /**
   * Absolute pathname to this channel in the client
   */
  get path(): string {
    if (this.serverId) {
      return `/server/${this.serverId}/channel/${this.id}`;
    } else {
      return `/channel/${this.id}`;
    }
  }

  /**
   * URL to this channel
   */
  get url(): string {
    return this.#collection.client.configuration?.app + this.path;
  }

  /**
   * Channel name
   */
  get name(): string {
    return this.#collection.getUnderlyingObject(this.id).name;
  }

  /**
   * Display name
   */
  get displayName(): string | undefined {
    return this.type === "SavedMessages"
      ? this.user?.username
      : this.type === "DirectMessage"
        ? this.recipient?.username
        : this.name;
  }

  /**
   * Channel description
   */
  get description(): string | undefined {
    return this.#collection.getUnderlyingObject(this.id).description;
  }

  /**
   * Channel icon
   */
  get icon(): File | undefined {
    return this.#collection.getUnderlyingObject(this.id).icon;
  }

  /**
   * Whether the conversation is active
   */
  get active(): boolean {
    return this.#collection.getUnderlyingObject(this.id).active;
  }

  /**
   * User ids of people currently typing in channel
   */
  get typingIds(): ReactiveSet<string> {
    return this.#collection.getUnderlyingObject(this.id).typingIds;
  }

  /**
   * Users currently trying in channel
   */
  get typing(): User[] {
    return [...this.typingIds.values()].map(
      (id) => this.#collection.client.users.get(id)!,
    );
  }

  /**
   * User ids of recipients of the group
   */
  get recipientIds(): ReactiveSet<string> {
    return this.#collection.getUnderlyingObject(this.id).recipientIds;
  }

  /**
   * Recipients of the group
   */
  get recipients(): User[] {
    return [
      ...this.#collection.getUnderlyingObject(this.id).recipientIds.values(),
    ].map((id) => this.#collection.client.users.get(id)!);
  }

  /**
   * Find recipient of this DM
   */
  get recipient(): User | undefined {
    return this.type === "DirectMessage"
      ? this.recipients?.find(
          (user) => user && user?.id !== this.#collection.client.user?.id,
        )
      : undefined;
  }

  /**
   * User ID
   */
  get userId(): string {
    return this.#collection.getUnderlyingObject(this.id).userId!;
  }

  /**
   * User this channel belongs to
   */
  get user(): User | undefined {
    return this.#collection.client.users.get(
      this.#collection.getUnderlyingObject(this.id).userId!,
    );
  }

  /**
   * Owner ID
   */
  get ownerId(): string {
    return this.#collection.getUnderlyingObject(this.id).ownerId!;
  }

  /**
   * Owner of the group
   */
  get owner(): User | undefined {
    return this.#collection.client.users.get(
      this.#collection.getUnderlyingObject(this.id).ownerId!,
    );
  }

  /**
   * Server ID
   */
  get serverId(): string {
    return this.#collection.getUnderlyingObject(this.id).serverId!;
  }

  /**
   * Server this channel is in
   */
  get server(): Server | undefined {
    return this.#collection.client.servers.get(
      this.#collection.getUnderlyingObject(this.id).serverId!,
    );
  }

  /**
   * Permissions allowed for users in this group
   */
  get permissions(): bigint | undefined {
    return this.#collection.getUnderlyingObject(this.id).permissions;
  }

  /**
   * Default permissions for this server channel
   */
  get defaultPermissions(): { a: bigint; d: bigint } | undefined {
    return this.#collection.getUnderlyingObject(this.id).defaultPermissions;
  }

  /**
   * Role permissions for this server channel
   */
  get rolePermissions(): Record<string, { a: bigint; d: bigint }> | undefined {
    return this.#collection.getUnderlyingObject(this.id).rolePermissions;
  }

  /**
   * 按成员的权限覆盖（本站自加）
   */
  get userPermissions(): Record<string, { a: bigint; d: bigint }> | undefined {
    return this.#collection.getUnderlyingObject(this.id).userPermissions;
  }

  /**
   * Whether this channel is marked as mature
   */
  get mature(): boolean {
    return this.#collection.getUnderlyingObject(this.id).nsfw;
  }

  /**
   * ID of the last message sent in this channel
   */
  get lastMessageId(): string | undefined {
    return this.#collection.getUnderlyingObject(this.id).lastMessageId;
  }

  /**
   * Last message sent in this channel
   */
  get lastMessage(): Message | undefined {
    return this.#collection.client.messages.get(this.lastMessageId!);
  }

  /**
   * Time when the last message was sent
   */
  get lastMessageAt(): Date | undefined {
    return this.lastMessageId && this.lastMessageId.length === 26
      ? new Date(decodeTime(this.lastMessageId))
      : undefined;
  }

  /**
   * Time when the channel was last updated (either created or a message was sent)
   */
  get updatedAt(): Date {
    return this.lastMessageAt ?? this.createdAt;
  }

  /**
   * Whether this channel is unread
   */
  get unread(): boolean {
    if (
      this.#collection.closed ||
      !this.lastMessageId ||
      this.type === "SavedMessages" ||
      this.#collection.client.options.channelExclusiveMuted(this)
    )
      return false;

    return (
      this.readMarker.localeCompare(this.lastMessageId) === -1 ||
      (this.mentions?.size ?? 0) > 0
    );
  }

  /**
   * 读到哪条（未读判断、未读条数、「新消息」分隔线都按它算）。
   * 服务器只记「看过的最后一条」；新成员从没打开过的频道没有记录，
   * 不处理的话加入前的全部历史都算未读。所以服务器里的语音频道，
   * 已读位置至少是自己加入服务器的那一刻：加入之前的消息（包括通话提示）一律当作看过。
   * 文字频道不这样算，加入前的历史照旧算未读，方便新成员去翻。
   */
  get readMarker(): string {
    return this.readMarkerFor(
      this.#collection.client.channelUnreads.get(this.id)?.lastMessageId ??
        "0",
    );
  }

  /**
   * 给定服务器记的已读 ID，算出实际的已读位置（规则同 readMarker）。
   * 聊天页用打开那一刻的已读 ID 算分隔线，不受之后自动标已读影响。
   */
  readMarkerFor(acked: string, manual = this.isManualUnread(acked)): string {
    // 自己点了「从这里标为未读」：照用户选的位置，不再被加入时间盖住（重启后也记得）
    if (manual) return acked;
    const floor = this.joinFloor;
    return floor && floor.localeCompare(acked) === 1 ? floor : acked;
  }

  /** 这个已读位置是不是自己用「从这里标为未读」选的 */
  isManualUnread(acked: string): boolean {
    return manualUnread.get(this.#manualKey) === acked;
  }

  /** 手动未读按「账号 + 频道」记，同一台电脑换号不会互相清掉 */
  get #manualKey(): string {
    return `${this.#collection.client.user?.id ?? ""}:${this.id}`;
  }

  /**
   * 服务器语音频道里「加入服务器那一刻」对应的消息 ID 下限；其它频道、或者还不知道加入时间时为 undefined。
   * 同一毫秒里最小的 ULID：加入之后发的消息都比它大，之前的都比它小（同一毫秒内的先后分不出来，按之后算）。
   */
  get joinFloor(): string | undefined {
    if (!this.server || !this.isVoice) return undefined;
    const joined = this.server.member?.joinedAt?.getTime();
    if (!joined || !Number.isFinite(joined) || joined <= 0) return undefined;
    return encodeTime(joined, 10) + "0".repeat(16);
  }

  /**
   * Whether this channel is muted
   */
  get muted(): boolean {
    return this.#collection.client.options.channelIsMuted(this);
  }

  /**
   * Get mentions in this channel for user.
   */
  get mentions(): ReadonlySet<string> | undefined {
    if (this.type === "SavedMessages") return undefined;

    const ids = this.#collection.client.channelUnreads.get(this.id)
      ?.messageMentionIds;
    // 语音频道：加入服务器之前的 @（比如退出前没看的）不算
    const floor = this.joinFloor;
    if (!ids || !floor || !ids.size) return ids;
    return new Set([...ids].filter((id) => id.localeCompare(floor) >= 0));
  }

  /**
   * Whether this is a 'voice chats v2' channel
   *
   * NB. subject to change as vc(2) goes to production
   */
  get isVoice(): boolean {
    return (
      this.type === "DirectMessage" ||
      this.type === "Group" ||
      typeof this.#collection.getUnderlyingObject(this.id).voice === "object"
    );
  }

  /**
   * URL to the channel icon
   */
  get iconURL(): string | undefined {
    return this.icon?.createFileURL() ?? this.recipient?.avatarURL;
  }

  /**
   * URL to the animated channel icon
   */
  get animatedIconURL(): string | undefined {
    return this.icon?.createFileURL(true) ?? this.recipient?.animatedAvatarURL;
  }

  /**
   * Whether this channel may be hidden to some users
   */
  get potentiallyRestrictedChannel(): string | boolean | undefined {
    if (!this.serverId) return false;
    return (
      bitwiseAndEq(this.defaultPermissions?.d ?? 0n, Permission.ViewChannel) ||
      !bitwiseAndEq(this.server!.defaultPermissions, Permission.ViewChannel) ||
      [...(this.server?.roles.keys() ?? [])].find(
        (role) =>
          bitwiseAndEq(
            this.rolePermissions?.[role]?.d ?? 0n,
            Permission.ViewChannel,
          ) ||
          bitwiseAndEq(
            this.server?.roles.get(role)?.permissions.d ?? 0n,
            Permission.ViewChannel,
          ),
      )
    );
  }

  /**
   * Permission the currently authenticated user has against this channel
   */
  get permission(): bigint {
    return calculatePermission(this.#collection.client, this);
  }

  /**
   * Check whether we have a given permission in a channel
   * @param permission Permission Names
   * @returns Whether we have this permission
   */
  havePermission(...permission: (keyof typeof Permission)[]): boolean {
    return bitwiseAndEq(
      this.permission,
      ...permission.map((x) => Permission[x]),
    );
  }

  /**
   * Check whether we have at least one of the given permissions in a channel
   * @param permission Permission Names
   * @returns Whether we have one of the permissions
   */
  orPermission(...permission: (keyof typeof Permission)[]): boolean {
    return (
      permission.findIndex((x) =>
        bitwiseAndEq(this.permission, Permission[x]),
      ) !== -1
    );
  }

  /**
   * Fetch a channel's members.
   * @requires `Group`
   * @returns An array of the channel's members.
   */
  async fetchMembers(): Promise<User[]> {
    const requestedAt = performance.now();
    const members = await this.#collection.client.api.get(
      `/channels/${this.id as ""}/members`,
    );

    return batch(() =>
      members.map((user) =>
        this.#collection.client.users.getOrCreate(user._id, user, requestedAt),
      ),
    );
  }

  /**
   * Create a webhook
   * @param name Webhook name
   * @returns The newly-created webhook
   */
  async createWebhook(name: string): Promise<ChannelWebhook> {
    const webhook = await this.#collection.client.api.post(
      `/channels/${this.id as ""}/webhooks`,
      {
        name,
      },
    );

    return this.#collection.client.channelWebhooks.getOrCreate(
      webhook.id,
      webhook,
    );
  }

  /**
   * Fetch a channel's webhooks
   * @requires `TextChannel`, `Group`
   * @returns Webhooks
   */
  async fetchWebhooks(): Promise<ChannelWebhook[]> {
    const webhooks = await this.#collection.client.api.get(
      `/channels/${this.id as ""}/webhooks`,
    );

    return batch(() =>
      webhooks.map((webhook) =>
        this.#collection.client.channelWebhooks.getOrCreate(
          webhook.id,
          webhook,
        ),
      ),
    );
  }

  /**
   * Edit a channel
   * @param data Changes
   */
  async edit(data: DataEditChannel & { announcement?: boolean; forum?: ForumSettings }) {
    const channel = await this.#collection.client.api.patch(
      `/channels/${this.id as ""}`,
      data as DataEditChannel, // announcement 是本站自加字段，上游类型里没有
    );

    this.#collection.updateUnderlyingObject(
      this.id,
      hydrate("channel", channel, this.#collection.client, false),
    );
  }

  /**
   * Delete or leave a channel
   * @param leaveSilently Whether to not send a message on leave
   * @requires `DirectMessage`, `Group`, `TextChannel`
   */
  async delete(leaveSilently?: boolean): Promise<void> {
    await this.#collection.client.api.delete(`/channels/${this.id as ""}`, {
      leave_silently: leaveSilently,
    });

    if (this.type === "DirectMessage") {
      this.#collection.updateUnderlyingObject(this.id, "active", false);
      return;
    }

    this.#collection.delete(this.id);
  }

  /**
   * Add a user to a group
   * @param user_id ID of the target user
   * @requires `Group`
   */
  async addMember(user_id: string): Promise<void> {
    return await this.#collection.client.api.put(
      `/channels/${this.id as ""}/recipients/${user_id as ""}`,
    );
  }

  /**
   * Remove a user from a group
   * @param user_id ID of the target user
   * @requires `Group`
   */
  async removeMember(user_id: string): Promise<void> {
    return await this.#collection.client.api.delete(
      `/channels/${this.id as ""}/recipients/${user_id as ""}`,
    );
  }

  /**
   * Send a message
   * @param data Either the message as a string or message sending route data
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   * @returns Sent message
   */
  async sendMessage(
    data: string | DataMessageSend,
    idempotencyKey: string = ulid(),
  ): Promise<Message> {
    const msg: DataMessageSend =
      typeof data === "string" ? { content: data } : data;

    // Mark as silent message
    if (msg.content?.startsWith("@silent ")) {
      msg.content = msg.content.substring(8);
      msg.flags ||= 1;
      msg.flags |= 1;
    }

    const message = await this.#collection.client.api.post(
      `/channels/${this.id as ""}/messages`,
      msg,
      {
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
      },
    );

    return this.#collection.client.messages.getOrCreate(
      message._id,
      message,
      true,
    );
  }

  /**
   * Fetch a message by its ID
   * @param messageId ID of the target message
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   * @returns Message
   */
  async fetchMessage(messageId: string): Promise<Message> {
    const message = await this.#collection.client.api.get(
      `/channels/${this.id as ""}/messages/${messageId as ""}`,
    );

    return this.#collection.client.messages.getOrCreate(message._id, message);
  }

  /**
   * Fetch multiple messages from a channel
   * @param params Message fetching route data
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   * @returns Messages
   */
  async fetchMessages(
    params?: Omit<
      (APIRoutes & {
        method: "get";
        path: "/channels/{target}/messages";
      })["params"],
      "include_users"
    >,
  ): Promise<Message[]> {
    const messages = (await this.#collection.client.api.get(
      `/channels/${this.id as ""}/messages`,
      { ...params },
    )) as APIMessage[];

    return messages.map((message) =>
      this.#collection.client.messages.getOrCreate(message._id, message),
    );
  }

  /**
   * Fetch multiple messages from a channel including the users that sent them
   * @param params Message fetching route data
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   * @returns Object including messages and users
   */
  async fetchMessagesWithUsers(
    params?: Omit<
      (APIRoutes & {
        method: "get";
        path: "/channels/{target}/messages";
      })["params"],
      "include_users"
    >,
  ): Promise<{
    messages: Message[];
    users: User[];
    members: ServerMember[] | undefined;
  }> {
    const requestedAt = performance.now();
    const gen = this.#collection.client.connectionGen;
    const data = (await this.#collection.client.api.get(
      `/channels/${this.id as ""}/messages`,
      { ...params, include_users: true },
    )) as { messages: APIMessage[]; users: APIUser[]; members?: APIMember[] };

    return batch(() => ({
      messages: data.messages.map((message) =>
        this.#collection.client.messages.getOrCreate(message._id, message),
      ),
      users: data.users.map((user) =>
        this.#collection.client.users.getOrCreate(user._id, user, requestedAt),
      ),
      // 请求回来时已经不在这个频道所在的服务器了、或者中间重连过（期间可能有人退出）：成员记录不写回
      members:
        this.#collection.get(this.id) === this &&
        this.#collection.client.connectionGen === gen
          ? data.members?.map((member) =>
              this.#collection.client.serverMembers.getOrCreate(
                member._id,
                member,
              ),
            )
          : undefined,
    }));
  }

  /**
   * Search for messages
   * @param params Message searching route data
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   * @returns Messages
   */
  async search(
    params: Omit<DataMessageSearch, "include_users">,
  ): Promise<Message[]> {
    const messages = (await this.#collection.client.api.post(
      `/channels/${this.id as ""}/search`,
      params,
    )) as APIMessage[];

    return batch(() =>
      messages.map((message) =>
        this.#collection.client.messages.getOrCreate(message._id, message),
      ),
    );
  }

  /**
   * Search for messages including the users that sent them
   * @param params Message searching route data
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   * @returns Object including messages and users
   */
  async searchWithUsers(
    params: Omit<DataMessageSearch, "include_users">,
  ): Promise<{
    messages: Message[];
    users: User[];
    members: ServerMember[] | undefined;
  }> {
    const requestedAt = performance.now();
    const gen = this.#collection.client.connectionGen;
    const data = (await this.#collection.client.api.post(
      `/channels/${this.id as ""}/search`,
      {
        ...params,
        include_users: true,
      },
    )) as { messages: APIMessage[]; users: APIUser[]; members?: APIMember[] };

    return batch(() => ({
      messages: data.messages.map((message) =>
        this.#collection.client.messages.getOrCreate(message._id, message),
      ),
      users: data.users.map((user) =>
        this.#collection.client.users.getOrCreate(user._id, user, requestedAt),
      ),
      // 请求回来时已经不在这个频道所在的服务器了、或者中间重连过（期间可能有人退出）：成员记录不写回
      members:
        this.#collection.get(this.id) === this &&
        this.#collection.client.connectionGen === gen
          ? data.members?.map((member) =>
              this.#collection.client.serverMembers.getOrCreate(
                member._id,
                member,
              ),
            )
          : undefined,
    }));
  }

  /**
   * Delete many messages by their IDs
   * @param ids List of message IDs
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   */
  async deleteMessages(ids: string[]): Promise<void> {
    await this.#collection.client.api.delete(
      `/channels/${this.id as ""}/messages/bulk`,
      {
        ids,
      },
    );
  }

  /**
   * Create an invite to the channel
   * @param data Invite options
   * @requires `TextChannel`
   * @returns Newly created invite code
   */
  async createInvite(data: DataCreateInvite = {}): Promise<Invite> {
    return await this.#collection.client.api.post(
      `/channels/${this.id as ""}/invites`,
      data,
    );
  }

  #ackTimeout?: number;
  #ackLimit?: number;
  #manuallyMarked?: boolean;

  /**
   * Clear pending timers and voice state held by this channel
   * @internal
   */
  _dispose(): void {
    for (const timer of Object.values(this._typingTimers)) clearTimeout(timer);
    this._typingTimers = {};
    clearTimeout(this.#ackTimeout);
    this.#ackTimeout = undefined;
    clearTimeout(this.#slowmodeTimeout);
    this.#slowmodeTimeout = undefined;
    this.voiceParticipants.clear();
  }

  /**
   * Mark a channel as read
   * @param message Last read message or its ID
   * @param skipRateLimiter Whether to skip the internal rate limiter
   * @param skipRequest For internal updates only
   * @param skipNextMarking For internal usage only
   * @requires `SavedMessages`, `DirectMessage`, `Group`, `TextChannel`
   */
  async ack(
    message?: Message | string,
    skipRateLimiter?: boolean,
    skipRequest?: boolean,
    skipNextMarking?: boolean,
  ): Promise<void> {
    // Nothing to acknowledge on a disposed client, and continuing would
    // re-arm the ack timer and touch the closed unread collection
    if (this.#collection.closed) return;

    if (!message && this.#manuallyMarked) {
      this.#manuallyMarked = false;
      return;
    }
    // Skip the next unread marking
    else if (skipNextMarking) {
      this.#manuallyMarked = true;
    }

    const lastMessageId =
      (typeof message === "string" ? message : message?.id) ??
      this.lastMessageId ??
      ulid();
    // 记下用户手动选的未读位置（readMarker 用），普通的标已读会把它换掉
    if (skipNextMarking) manualUnread.set(this.#manualKey, lastMessageId);
    else manualUnread.delete(this.#manualKey);

    const channelUnread = this.#collection.client.channelUnreads.for(this);

    batch(() => {
      this.#collection.client.channelUnreads.updateUnderlyingObject(
        this.id,
        "lastMessageId",
        lastMessageId,
      );

      if (channelUnread.messageMentionIds.size) {
        channelUnread.messageMentionIds.clear();
      }
    });

    // 本站：论坛的新动静都来自这个帖子，帖子看完了论坛也就看完了
    const forumId = this.post?.forum;
    if (forumId && !skipNextMarking && forumQuiet.get(forumId) === this.id) {
      const forum = this.#collection.get(forumId);
      if (forum?.lastMessageId && lastMessageId.localeCompare(forum.lastMessageId) >= 0) {
        forumQuiet.delete(forumId);
        void forum.ack(forum.lastMessageId, skipRateLimiter, skipRequest);
      }
    }

    // Skip request if not needed
    if (skipRequest) return;

    /**
     * Send the actual acknowledgement request
     */
    const performAck = (): void => {
      this.#ackLimit = undefined;
      this.#collection.client.api.put(
        `/channels/${this.id}/ack/${lastMessageId as ""}`,
      );
    };

    if (skipRateLimiter) return performAck();

    clearTimeout(this.#ackTimeout);
    if (this.#ackLimit && +new Date() > this.#ackLimit) {
      performAck();
    }

    this.#ackTimeout = setTimeout(performAck, 1500) as unknown as number;

    if (!this.#ackLimit) {
      this.#ackLimit = +new Date() + 4e3;
    }
  }

  /**
   * Set role permissions
   * @param role_id Role Id, set to 'default' to affect all users
   * @param permissions Permission value
   * @requires `Group`, `TextChannel`
   */
  async setPermissions(
    role_id = "default",
    permissions: Override | number,
  ): Promise<APIChannel> {
    return await this.#collection.client.api.put(
      `/channels/${this.id as ""}/permissions/${role_id as ""}`,
      { permissions: permissions as never },
    );
  }

  /**
   * 设置某个成员在这个频道的权限（本站自加）
   * @param userId 成员的用户 id
   * @param permissions allow / deny
   */
  async setUserPermissions(
    userId: string,
    permissions: { allow: number; deny: number },
  ): Promise<APIChannel> {
    return await rawRequest<APIChannel>(
      this.#collection.client.api,
      "PUT",
      `/channels/${this.id}/permissions/users/${userId}`,
      { permissions },
    );
  }

  /**
   * 去掉某个成员在这个频道的权限覆盖（本站自加）
   * @param userId 成员的用户 id
   */
  async removeUserPermissions(userId: string): Promise<APIChannel> {
    return await rawRequest<APIChannel>(
      this.#collection.client.api,
      "DELETE",
      `/channels/${this.id}/permissions/users/${userId}`,
    );
  }

  /**
   * 公告频道（本站自加的字段）。只影响图标、通知默认和只读提示，谁能发言看权限
   */
  get isAnnouncement(): boolean {
    return !!this.#collection.getUnderlyingObject(this.id).announcement && !this.isVoice;
  }

  /**
   * 论坛设置（本站自加）。有就是论坛频道：不能直接发消息，里面是一个个帖子
   */
  get forum(): ForumSettings | undefined {
    const x = this.#collection.getUnderlyingObject(this.id);
    return x.post || this.isVoice ? undefined : x.forum;
  }

  get isForum(): boolean {
    return !!this.forum;
  }

  /**
   * 帖子信息（本站自加）。帖子是论坛下面的子频道，不在服务器的频道列表里，权限跟着论坛走
   */
  get post(): PostInfo | undefined {
    return this.#collection.getUnderlyingObject(this.id).post;
  }

  get isPost(): boolean {
    return !!this.post;
  }

  /** 帖子所在的论坛 */
  get postForum(): Channel | undefined {
    const forum = this.post?.forum;
    return forum ? this.#collection.get(forum) : undefined;
  }

  /**
   * 拉一页帖子（论坛）。帖子、第一条消息、作者都放进本地缓存
   */
  async fetchPosts(options: {
    sort?: "activity" | "created";
    tag?: string;
    query?: string;
    before?: string;
    limit?: number;
    hidden?: boolean;
  } = {}): Promise<{ pinned: Channel[]; posts: Channel[]; cursor?: string; hidden: number; replies: Record<string, number> }> {
    const client = this.#collection.client;
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(options)) if (v !== undefined && v !== "") q.set(k, String(v));
    const data = await rawRequest<{
      pinned: APIChannel[];
      posts: APIChannel[];
      messages: APIMessage[];
      users: APIUser[];
      members: APIMember[];
      cursor?: string;
      hidden: number;
      replies?: Record<string, number>;
    }>(client.api, "GET", `/channels/${this.id}/posts${q.size ? "?" + q : ""}`);
    return batch(() => {
      for (const u of data.users) client.users.getOrCreate(u._id, u);
      for (const m of data.members) client.serverMembers.getOrCreate(m._id, m);
      for (const m of data.messages) client.messages.getOrCreate(m._id, m);
      // 已经在缓存里的帖子也用新拿到的数据更新（标题、标签、最后活动可能变了）
      const put = (x: APIChannel) => {
        if (client.channels.has(x._id)) {
          // 服务器记的最后一条消息要攒几秒才写库：刚回完帖马上回列表，拿到的还是回帖前的，
          // 不能拿它盖掉本地更新的（不然自己刚回的帖子掉回原位、时间也不是「刚刚」）
          const local = client.channels.get(x._id)!.lastMessageId;
          const data = hydrate("channel", x as never, client, false) as { lastMessageId?: string };
          if (local && (!data.lastMessageId || data.lastMessageId < local)) data.lastMessageId = local;
          client.channels.updateUnderlyingObject(x._id, data as never);
          return client.channels.get(x._id)!;
        }
        return client.channels.getOrCreate(x._id, x);
      };
      return {
        pinned: data.pinned.map(put),
        posts: data.posts.map(put),
        cursor: data.cursor,
        hidden: data.hidden,
        replies: data.replies ?? {},
      };
    });
  }

  /**
   * 发新帖（论坛）。正文（文字、附件至少一样）和帖子一起提交，服务器建帖子时把它发成第一条消息；
   * 没有正文服务器直接拒绝，不会留下看不见的空帖子
   */
  async createPost(title: string, tags: string[], body: { content?: string; attachments?: string[] }): Promise<Channel> {
    const client = this.#collection.client;
    const data = await rawRequest<APIChannel>(client.api, "POST", `/channels/${this.id}/posts`, { title, tags, ...body });
    // 服务器是旧版（还不认正文、只建了个空帖子，比如回滚了 api）：删掉这个看不见的空帖子，报错让人稍后再试
    if (!(data as { post?: { first_message?: string } }).post?.first_message) {
      await rawRequest(client.api, "DELETE", `/channels/${data._id}`).catch(() => {});
      throw { type: "PostNeedsNewerServer" };
    }
    if (client.channels.has(data._id)) {
      // 第一条消息的事件可能比接口返回先到，帖子已经在本地了：用返回的补上 first_message 等
      client.channels.updateUnderlyingObject(data._id, hydrate("channel", data as never, client, false));
      return client.channels.get(data._id)!;
    }
    return client.channels.getOrCreate(data._id, data);
  }

  /**
   * 改帖子：标题、标签、置顶、关闭、标为答案（remove_answer 取消答案）
   */
  async editPost(data: {
    title?: string;
    tags?: string[];
    pinned?: boolean;
    closed?: boolean;
    answer?: string;
    remove_answer?: boolean;
  }): Promise<void> {
    const client = this.#collection.client;
    const channel = await rawRequest<APIChannel>(client.api, "PATCH", `/channels/${this.id}/post`, data);
    client.channels.updateUnderlyingObject(this.id, hydrate("channel", channel as never, client, false));
  }

  /**
   * Get slowmode value for the channel
   */
  get slowmode(): number {
    return this.#collection.getUnderlyingObject(this.id).slowmode ?? 0;
  }

  /**
   * Join a call
   * @param node Target node
   * @param forceDisconnect Whether to disconnect existing call
   * @param recipients Ring targets
   * @returns LiveKit URL and Token
   */
  async joinCall(
    node?: string,
    forceDisconnect = true,
    recipients?: (User | string)[],
  ) {
    return await this.#collection.client.api.post(
      `/channels/${this.id as ""}/join_call`,
      {
        node,
        recipients: recipients?.map((entry) =>
          typeof entry === "string" ? entry : entry.id,
        ),
        force_disconnect: forceDisconnect,
      },
    );
  }

  /**
   * Start typing in this channel
   * @requires `DirectMessage`, `Group`, `TextChannel`
   */
  startTyping(): void {
    this.#collection.client.events.send({
      type: "BeginTyping",
      channel: this.id,
    });
  }

  /**
   * Stop typing in this channel
   * @requires `DirectMessage`, `Group`, `TextChannel`
   */
  stopTyping(): void {
    this.#collection.client.events.send({
      type: "EndTyping",
      channel: this.id,
    });
  }

  /**
   * The voice status of a channel. Screenshare supersedes video, video
   * supersedes voice, and voice supersedes none. This getter takes the highest
   * priority status from all participants in the channel.
   */
  get voiceStatus(): VoiceStatus {
    if (!this.isVoice || this.voiceParticipants.size === 0) {
      return "none";
    }

    let highest: VoiceStatus = "voice";
    for (const participant of this.voiceParticipants.values()) {
      const status = participant.voiceStatus;
      if (status === "screenshare") {
        return "screenshare";
      }
      if (status === "video") {
        highest = "video";
      }
    }

    return highest;
  }

  setUserSlowmode(slowmode: UserSlowmodes) {
    if (this.#collection.closed) return;
    if (this.#slowmodeTimeout) {
      clearTimeout(this.#slowmodeTimeout);
    }

    this.#setUserSlowmode({ ...slowmode, receivedAt: Date.now() });

    this.#slowmodeTimeout = setTimeout(() => {
      this.#setUserSlowmode();
      this.#slowmodeTimeout = undefined;
      this.#collection.client.emit("userSlowmodes");
    }, slowmode.retry_after * 1000);
  }
}
