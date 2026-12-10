import type { Setter } from "solid-js";
import { batch } from "solid-js";

import { ReactiveSet } from "@solid-primitives/set";
import type {
  Channel,
  ChannelUnread,
  Emoji,
  Error,
  FieldsChannel,
  FieldsMember,
  FieldsServer,
  FieldsUser,
  Member,
  MemberCompositeKey,
  Message,
  RelationshipStatus,
  Role,
  Server,
  User,
} from "stoat-api";

import type { Client } from "../Client.js";
import { noteForumActivity } from "../classes/Channel.js";
import { MessageEmbed } from "../classes/MessageEmbed.js";
import { ServerRole } from "../classes/ServerRole.js";
import { VoiceParticipant } from "../classes/VoiceParticipant.js";
import { hydrate } from "../hydration/index.js";

/**
 * Version 1 of the events protocol
 */
export type ProtocolV1 = {
  client: ClientMessage;
  server: ServerMessage;

  types: {
    policyChange: PolicyChange;
    entitlement: Entitlement;
  };
};

/**
 * Messages sent to the server
 */
type ClientMessage =
  | { type: "Authenticate"; token: string }
  | {
      type: "BeginTyping";
      channel: string;
    }
  | {
      type: "EndTyping";
      channel: string;
    }
  | {
      type: "Ping";
      data: number;
    }
  | {
      type: "Pong";
      data: number;
    };

/**
 * Messages sent from the server
 */
type ServerMessage =
  | { type: "Error"; data: Error }
  | { type: "Bulk"; v: ServerMessage[] }
  | { type: "Authenticated" }
  | ({ type: "Ready" } & Partial<ReadyData>)
  | { type: "Ping"; data: number }
  | { type: "Pong"; data: number }
  | ({ type: "Message" } & Message)
  | {
      type: "MessageUpdate";
      id: string;
      channel: string;
      data: Partial<Message>;
      clear?: ("Pinned" | string)[];
    }
  | {
      type: "MessageAppend";
      id: string;
      channel: string;
      append: Pick<Partial<Message>, "embeds">;
    }
  | { type: "MessageDelete"; id: string; channel: string }
  | {
      type: "MessageReact";
      id: string;
      channel_id: string;
      user_id: string;
      emoji_id: string;
    }
  | {
      type: "MessageUnreact";
      id: string;
      channel_id: string;
      user_id: string;
      emoji_id: string;
    }
  | {
      type: "MessageRemoveReaction";
      id: string;
      channel_id: string;
      emoji_id: string;
    }
  | { type: "BulkMessageDelete"; channel: string; ids: string[] }
  | ({ type: "ChannelCreate" } & Channel)
  | {
      type: "ChannelUpdate";
      id: string;
      data: Partial<Channel>;
      clear?: FieldsChannel[];
    }
  | { type: "ChannelDelete"; id: string }
  | { type: "ChannelGroupJoin"; id: string; user: string }
  | { type: "ChannelGroupLeave"; id: string; user: string }
  | { type: "ChannelStartTyping"; id: string; user: string }
  | { type: "ChannelStopTyping"; id: string; user: string }
  | { type: "ChannelAck"; id: string; user: string; message_id: string }
  | {
      type: "ServerCreate";
      id: string;
      server: Server;
      channels: Channel[];
      /** 刚加入的服务器里，语音频道已经在场的人 */
      voice_states?: ChannelVoiceState[];
    }
  | {
      type: "ServerUpdate";
      id: string;
      data: Partial<Server>;
      clear?: FieldsServer[];
    }
  | { type: "ServerDelete"; id: string }
  | {
      type: "ServerMemberUpdate";
      id: MemberCompositeKey;
      data: Partial<Member>;
      clear?: FieldsMember[];
    }
  | { type: "ServerMemberJoin"; id: string; user: string; member?: Member }
  | { type: "ServerMemberLeave"; id: string; user: string }
  | {
      type: "ServerRoleUpdate";
      id: string;
      role_id: string;
      data: Partial<Role>;
    }
  | { type: "ServerRoleRanksUpdate"; id: string; ranks: string[] }
  | { type: "ServerRoleDelete"; id: string; role_id: string }
  | {
      type: "UserUpdate";
      id: string;
      data: Partial<User>;
      clear?: FieldsUser[];
    }
  | { type: "UserRelationship"; user: User; status: RelationshipStatus }
  | { type: "UserPresence"; id: string; online: boolean }
  | {
      type: "UserSettingsUpdate";
      id: string;
      update: { [key: string]: [number, string] };
    }
  | { type: "UserPlatformWipe"; user_id: string; flags: number }
  | { type: "EntitlementsUpdate"; entitlements: Entitlement[] }
  | ({ type: "EmojiCreate" } & Emoji)
  | { type: "EmojiDelete"; id: string }
  | ({
      type: "Auth";
    } & (
      | {
          event_type: "DeleteSession";
          user_id: string;
          session_id: string;
        }
      | {
          event_type: "DeleteAllSessions";
          user_id: string;
          exclude_session_id: string;
        }
    ))
  | {
      type: "VoiceChannelJoin";
      id: string;
      state: UserVoiceState;
    }
  | {
      type: "VoiceChannelLeave";
      id: string;
      user: string;
    }
  | {
      type: "VoiceChannelMove";
      user: string;
      from: string;
      to: string;
      state: UserVoiceState;
    }
  | {
      type: "UserVoiceStateUpdate";
      id: string;
      channel_id: string;
      data: Partial<UserVoiceState>;
    }
  | {
      type: "UserMoveVoiceChannel";
      node: string;
      token: string;
    }
  | {
      type: "UserSlowmodes";
      slowmodes: UserSlowmodes[];
    };

/**
 * Entitlement the user holds
 */
type Entitlement = {
  /** Entitlement key, a ULID */
  key: string;
  /** When it stops granting access; may be in the past */
  expires_at: string;
  /** Entitlement data revision. Backend implementation detail. Only ever increases */
  revision: number;
  /** Issuer that last set it. Opaque string */
  source: string;
  /** Start of the holder's current streak of access to this entitlement */
  since: string;
};

/**
 * Policy change type
 */
type PolicyChange = {
  created_time: string;
  effective_time: string;
  description: string;
  url: string;
};

/**
 * Voice state for a user
 */
export type UserVoiceState = {
  id: string;
  joined_at: number;
  is_receiving: boolean;
  is_publishing: boolean;
  screensharing: boolean;
  camera: boolean;
  /** 正在放背景音乐（自建服务端加的字段，老服务端没有） */
  music?: boolean;
};

/**
 * Voice state for a channel
 */
type ChannelVoiceState = {
  id: string;
  participants: UserVoiceState[];
};

/**
 * Channel slowmodes for the active user
 */
export type UserSlowmodes = {
  channel_id: string;
  duration: number;
  retry_after: number;
  receivedAt?: number;
};

/**
 * Initial synchronisation packet
 */
type ReadyData = {
  users: User[];
  servers: Server[];
  channels: Channel[];
  members: Member[];
  emojis: Emoji[];
  voice_states: ChannelVoiceState[];

  user_settings: Record<string, unknown>;
  channel_unreads: ChannelUnread[];

  policy_changes: PolicyChange[];
  entitlements: Entitlement[];
};

/**
 * Handle an event for the Client
 * @param client Client
 * @param event Event
 * @param setReady Signal state change
 */
/** 本站：为了不认识的频道 id 去拉过的帖子（拉不到的也记着，不反复拉） */
const triedPosts = new Set<string>();

export async function handleEvent(
  client: Client,
  event: ServerMessage,
  setReady: Setter<boolean>,
): Promise<void> {
  if (client.disposed) return;

  if (client.options.debug) {
    console.debug("[S->C]", event);
  }

  switch (event.type) {
    case "Bulk": {
      for (const item of event.v) {
        handleEvent(client, item, setReady);
      }
      break;
    }
    case "Ready": {
      batch(() => {
        if (event.users) {
          for (const user of event.users) {
            const u = client.users.getOrCreate(user._id, user);
            // Ready 是这一刻的准数据：重连前发出、之后才回来的请求不能再盖掉它
            client.users.markLive(user._id);

            if (u.relationship === "User") {
              client.user = u;
              // 重连时服务端专门给自己的这份是准的（比如断线期间在别的设备上改了隐身）
              client.users.refreshPresence(user._id, user, { self: true });
            }
          }
        }

        if (event.servers) {
          for (const server of event.servers) {
            client.servers.getOrCreate(server._id, server);
          }
        }

        if (event.members) {
          for (const member of event.members) {
            client.serverMembers.getOrCreate(member._id, member);
          }
        }

        if (event.channels) {
          for (const channel of event.channels) {
            client.channels.getOrCreate(channel._id, channel);
          }
        }

        if (event.voice_states) {
          // Ready 是全部可见语音频道的准名单（空频道服务端直接省略）：都算用过了初始快照，
          // 之后迟到的 ServerCreate 不能再往里补人
          for (const channel of client.channels.values()) {
            channel.voiceSnapshotApplied = true;
          }

          // Ready (also after a reconnect) is the full picture: anyone not in it has left,
          // even if we missed their VoiceChannelLeave while disconnected
          const live = new Set(event.voice_states.map((state) => state.id));
          for (const channel of client.channels.values()) {
            if (!live.has(channel.id) && channel.voiceParticipants.size) {
              channel.voiceParticipants.clear();
            }
          }

          for (const state of event.voice_states) {
            const channel = client.channels.get(state.id);
            if (channel) {
              channel.voiceSnapshotApplied = true;
              channel.voiceParticipants.clear();

              for (const participant of state.participants) {
                channel.voiceParticipants.set(
                  participant.id,
                  new VoiceParticipant(client, participant),
                );
              }
            }
          }
        }
        if (event.emojis) {
          for (const emoji of event.emojis) {
            client.emojis.getOrCreate(emoji._id, emoji);
          }
        }

        client.setEntitlements(event.entitlements ?? []);
      });

      client.emit("entitlementsUpdate", client.entitlements());

      if (client.options.syncUnreads) {
        await client.channelUnreads.sync();
      }

      setReady(true);
      client.emit("ready");

      if (event.policy_changes?.length) {
        client.emit("policyChanges", event.policy_changes, async () =>
          client.api.post("/policy/acknowledge"),
        );
      }

      break;
    }
    case "Message": {
      // 本站：论坛帖子不在频道列表里，没拉过的帖子来了消息先把帖子拉下来（通知、论坛未读要用）。
      // 能收到消息的频道都是看得见的，不认识的基本就是帖子；每个 id 只试一次
      if (!client.channels.has(event.channel) && !triedPosts.has(event.channel)) {
        triedPosts.add(event.channel);
        await client.channels.fetch(event.channel).catch(() => {});
      }
      // 自己发的消息：发送接口的返回常常比这个事件先到，消息已经在本地了，
      // 但频道的最后一条消息、自己的已读、帖子所在论坛的动静还没跟上，照样要更新（否则自己回帖后帖子不顶上去）
      const known = client.messages.has(event._id);
      const knownChannel = client.channels.get(event.channel);
      const ownCatchUp =
        known &&
        !!event.author &&
        event.author === client.user?.id &&
        !!knownChannel &&
        (knownChannel.lastMessageId ?? "").localeCompare(event._id) < 0;
      if (!known || ownCatchUp) {
        batch(() => {
          if (!known) {
            if (event.member) {
              client.serverMembers.getOrCreate(event.member._id, event.member);
            }

            if (event.user) {
              client.users.getOrCreate(event.user._id, event.user);
            }

            delete event.member;
            delete event.user;

            client.messages.getOrCreate(event._id, event, true);
          }

          const channel = client.channels.get(event.channel);
          if (!channel) return;

          const isOwn = event.author && event.author === client.user?.id;

          // Capture the ack position and last message before they are updated
          const previousLastId = channel.lastMessageId;
          const previousAckId = channel.readMarker;

          client.channels.updateUnderlyingObject(
            channel.id,
            "lastMessageId",
            event._id,
          );

          // 这条消息来之前频道是不是已经读完了（语音频道重连后 lastMessageId 可能是空的，也算读完）
          const caughtUp =
            !previousLastId ||
            (previousAckId ?? "0").localeCompare(previousLastId) >= 0;

          // 服务器频道里的「发起了通话」系统消息：有人进语音就会发一条，不算未读
          // （私信、群聊里的照旧算，那是未接来电）
          const isCallNotice =
            event.system?.type === "call_started" &&
            channel.type === "TextChannel";

          if (isOwn) {
            // Only advance the ack if nothing else was unread, otherwise we
            // would mark others' messages as read. The server does not mark
            // the author's own messages as read, so send the ack too; with a
            // local-only ack the channel came back unread after a restart.
            if (client.options.syncUnreads && caughtUp) {
              void channel.ack(event._id, false, false);
            }
          } else if (isCallNotice) {
            if (client.options.syncUnreads && caughtUp) {
              void channel.ack(event._id, false, true);
            }
          } else if (
            client.user &&
            // @ 我、@ 我所在的身份组、@所有人 / @在线 都算，和消息高亮、通知一致
            // （服务器的推送服务也会把身份组和全体提及记进未读）
            client.messages.get(event._id)?.mentioned &&
            client.options.syncUnreads
          ) {
            const unread = client.channelUnreads.for(channel);
            unread.messageMentionIds.add(event._id);
          }

          // 本站：帖子里有新消息，论坛本身也算有新动静（服务器那边同样更新了论坛的 last_message_id）
          const forum = channel.postForum;
          if (forum) {
            const forumCaughtUp = !forum.unread;
            client.channels.updateUnderlyingObject(forum.id, "lastMessageId", event._id);
            // 自己发的：论坛原来没有别的新动静就一起标已读（和普通频道自己发消息一样），不然自己发帖论坛就亮了
            if (isOwn && forumCaughtUp && client.options.syncUnreads) void forum.ack(event._id, false, false);
            else noteForumActivity(forum.id, channel.id, forumCaughtUp);
          }
        });
      }
      break;
    }
    case "MessageUpdate": {
      const message = client.messages.getOrPartial(event.id);
      if (message) {
        const previousMessage = {
          ...client.messages.getUnderlyingObject(event.id),
          channelId: event.channel,
        };

        // 置顶 / 取消置顶也会发 MessageUpdate，那种不算编辑；取消置顶是 clear: ["Pinned"]
        const edited = event.data.content !== undefined || "edited" in event.data;
        client.messages.updateUnderlyingObject(event.id, {
          ...hydrate(
            "message",
            { ...event.data, channel: event.channel },
            client,
            false,
          ),
          ...(edited ? { editedAt: new Date() } : {}),
          ...(event.clear?.includes("Pinned") ? { pinned: false } : {}),
          ...((event.clear as string[] | undefined)?.includes("Components")
            ? { components: undefined }
            : {}),
        });

        client.emit("messageUpdate", message, previousMessage);
      }
      break;
    }
    case "MessageAppend": {
      const message = client.messages.getOrPartial(event.id);
      if (message) {
        const previousMessage = {
          ...client.messages.getUnderlyingObject(event.id),
          channelId: event.channel,
        };

        client.messages.updateUnderlyingObject(event.id, "embeds", (embeds) => [
          ...(embeds ?? []),
          ...(event.append.embeds?.map((embed) =>
            MessageEmbed.from(client, embed),
          ) ?? []),
        ]);

        client.messages.updateUnderlyingObject(
          event.id,
          "channelId",
          event.channel,
        );

        client.emit("messageUpdate", message, previousMessage);
      }
      break;
    }
    case "MessageDelete": {
      // 被删掉的消息不再算「提到我」
      client.channelUnreads.get(event.channel)?.messageMentionIds.delete(event.id);
      if (client.messages.getOrPartial(event.id)) {
        const message = client.messages.getUnderlyingObject(event.id);
        client.emit("messageDelete", message);
        client.messages.delete(event.id);
      }
      break;
    }
    case "BulkMessageDelete": {
      const mentions = client.channelUnreads.get(event.channel)?.messageMentionIds;
      if (mentions?.size) for (const id of event.ids) mentions.delete(id);
      batch(() =>
        client.emit(
          "messageDeleteBulk",
          event.ids
            .map((id) => {
              if (client.messages.has(id)) {
                const message = client.messages.getUnderlyingObject(id);
                client.messages.delete(id);
                return message!;
              }

              return undefined!;
            })
            .filter((x) => x),
          client.channels.get(event.channel),
        ),
      );
      break;
    }
    case "MessageReact": {
      const message = client.messages.getOrPartial(event.id);
      if (message) {
        const reactions = message.reactions;
        const set = reactions.get(event.emoji_id);
        if (set) {
          if (set.has(event.user_id)) return;
          set.add(event.user_id);
        } else {
          reactions.set(event.emoji_id, new ReactiveSet([event.user_id]));
        }

        client.emit(
          "messageReactionAdd",
          message,
          event.user_id,
          event.emoji_id,
        );
      }
      break;
    }
    case "MessageUnreact": {
      const message = client.messages.getOrPartial(event.id);
      if (message) {
        const set = message.reactions.get(event.emoji_id);
        if (set?.has(event.user_id)) {
          if (
            set.size === 1 &&
            !message.interactions?.reactions?.includes(event.emoji_id)
          ) {
            message.reactions.delete(event.emoji_id);
          } else {
            set.delete(event.user_id);
          }
        } else if (!client.messages.isPartial(event.id)) {
          return;
        }

        client.emit(
          "messageReactionRemove",
          message,
          event.user_id,
          event.emoji_id,
        );
      }
      break;
    }
    case "MessageRemoveReaction": {
      const message = client.messages.getOrPartial(event.id);
      if (message) {
        const reactions = message.reactions;
        if (reactions.has(event.emoji_id)) {
          reactions.delete(event.emoji_id);
        } else if (!client.messages.isPartial(event.id)) {
          return;
        }

        client.emit("messageReactionRemoveEmoji", message, event.emoji_id);
      }
      break;
    }
    case "ChannelCreate": {
      if (!client.channels.has(event._id)) {
        const channel = client.channels.getOrCreate(event._id, event, true);
        // 本站：帖子不进服务器的频道列表（服务器其实不发帖子的 ChannelCreate，这里防一手）
        if ((event as { post?: unknown }).post) break;
        // A channel that comes back into view (e.g. after a role change) gets no
        // ServerUpdate, and ChannelDelete took it out of the server's list
        if ("server" in event && event.server) channel.server?.channelIds.add(event._id);
      }
      break;
    }
    case "ChannelUpdate": {
      // 本站：没见过的帖子（别人刚发的新帖）只会以带 post 的 ChannelUpdate 出现，整个拉下来
      if (!client.channels.has(event.id) && (event.data as { post?: unknown }).post) {
        triedPosts.add(event.id);
        await client.channels.fetch(event.id).catch(() => {});
        break;
      }
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        const previousChannel = {
          ...client.channels.getUnderlyingObject(event.id),
        };

        const changes = hydrate("channel", event.data, client, false);

        if (event.clear) {
          for (const remove of event.clear) {
            switch (remove) {
              case "Description":
                changes["description"] = undefined;
                break;
              case "DefaultPermissions":
                changes["defaultPermissions"] = undefined;
                break;
              case "Icon":
                changes["icon"] = undefined;
                break;
              case "Slowmode":
                changes["slowmode"] = 0;
                break;
              case "Voice":
                changes["voice"] = undefined;
                break;
            }
          }
        }

        client.channels.updateUnderlyingObject(event.id, changes);
        client.emit("channelUpdate", channel, previousChannel);
      }
      break;
    }
    case "ChannelDelete": {
      if (client.channels.getOrPartial(event.id)) {
        const channel = client.channels.getUnderlyingObject(event.id);
        client.emit("channelDelete", channel);
        client.channels.delete(event.id);
      }
      break;
    }
    case "ChannelGroupJoin": {
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        if (!channel.recipientIds.has(event.user)) {
          channel.recipientIds.add(event.user);
        } else if (!client.channels.isPartial(event.id)) {
          return;
        }

        const user = await client.users.fetch(event.user);
        client.emit("channelGroupJoin", channel, user);
      }
      break;
    }
    case "ChannelGroupLeave": {
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        if (channel.recipientIds.has(event.user)) {
          channel.recipientIds.delete(event.user);
        } else if (!client.channels.isPartial(event.id)) {
          return;
        }

        client.emit(
          "channelGroupLeave",
          channel,
          client.users.getOrPartial(event.user),
        );
      }
      break;
    }
    case "ChannelStartTyping": {
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        if (!channel.typingIds.has(event.user)) {
          channel.typingIds.add(event.user);

          clearTimeout(channel._typingTimers[event.user]);
          channel._typingTimers[event.user] = setTimeout(
            () =>
              handleEvent(
                client,
                { ...event, type: "ChannelStopTyping" },
                setReady,
              ),
            4000,
          ) as never;

          client.emit(
            "channelStartTyping",
            channel,
            client.users.getOrPartial(event.user),
          );
        }
      }
      break;
    }
    case "ChannelStopTyping": {
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        if (channel.typingIds.has(event.user)) {
          channel.typingIds.delete(event.user);

          clearTimeout(channel._typingTimers[event.user]);
          delete channel._typingTimers[event.user];

          client.emit(
            "channelStopTyping",
            channel,
            client.users.getOrPartial(event.user),
          );
        }
      }
      break;
    }
    case "ChannelAck": {
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        if (event.user === client.user?.id && client.options.syncUnreads) {
          const unread = client.channelUnreads.for(channel);
          if (
            (unread.lastMessageId ?? "0").localeCompare(event.message_id) === -1
          ) {
            batch(() => {
              client.channelUnreads.updateUnderlyingObject(
                channel.id,
                "lastMessageId",
                event.message_id,
              );

              // ids are ULIDs, so lexicographic order is chronological
              for (const id of unread.messageMentionIds) {
                if (id <= event.message_id) {
                  unread.messageMentionIds.delete(id);
                }
              }
            });
          }
        }

        client.emit("channelAcknowledged", channel, event.message_id);
      }
      break;
    }
    case "ServerCreate": {
      // 加入服务器时，邀请请求的返回可能比这个事件先到、先把服务器建好了；
      // 所以不管服务器在不在都要处理（getOrCreate 本身不会重复建），不然语音名单就丢了
      batch(() => {
        for (const channel of event.channels) {
          client.channels.getOrCreate(channel._id, channel);
        }

        client.servers.getOrCreate(event.server._id, event.server, true);

        // 刚加入服务器时，语音频道里已经有人：和 Ready 一样把名单填上，
        // 否则要等他们退出重进语音、或者自己重开客户端才看得到
        // 每个频道只用一次初始名单：重放的旧事件不能把之后的进出（包括最后一个人离开）覆盖掉；
        // 已经先收到的加入事件保留，名单里其他人补上
        for (const state of event.voice_states ?? []) {
          const channel = client.channels.get(state.id);
          if (!channel || channel.voiceSnapshotApplied) continue;
          channel.voiceSnapshotApplied = true;
          for (const participant of state.participants) {
            if (channel.voiceParticipants.has(participant.id)) continue;
            channel.voiceParticipants.set(
              participant.id,
              new VoiceParticipant(client, participant),
            );
          }
        }
      });

      // 自己的成员记录（加入时间）不在这个事件里，发到服务器的 ServerMemberJoin
      // 又往往早于我们订阅这个服务器；拉一次服务端的记录，语音频道的未读起点要用
      const me = client.user?.id;
      const serverId = event.server._id;
      const joined = client.servers.get(serverId);
      const gen = client.connectionGen;
      if (me && !client.serverMembers.hasByKey({ server: serverId, user: me })) {
        client.api
          .get(`/servers/${serverId as ""}/members/${me as ""}`, { roles: false })
          .then((data) => {
            // 等回来的时候已经退出了服务器（或者退出又重新加入，换了一个服务器对象），就别把旧记录写回去
            if (client.servers.get(serverId) === joined && client.connectionGen === gen) {
              client.serverMembers.getOrCreate({ server: serverId, user: me }, data as Member);
            }
          })
          .catch(() => {});
      }
      break;
    }
    case "ServerUpdate": {
      const server = client.servers.getOrPartial(event.id);
      if (server) {
        const previousServer = {
          ...client.servers.getUnderlyingObject(event.id),
        };

        const changes = hydrate("server", event.data, client, false);

        if (event.clear) {
          for (const remove of event.clear) {
            switch (remove) {
              case "Banner":
                changes["banner"] = undefined;
                break;
              case "Categories":
                changes["categories"] = undefined;
                break;
              case "SystemMessages":
                changes["systemMessages"] = undefined;
                break;
              case "Description":
                changes["description"] = undefined;
                break;
              case "Icon":
                changes["icon"] = undefined;
                break;
              // fork 后端：清除新成员引导
              case "Onboarding" as never:
                changes["onboarding"] = undefined;
                break;
            }
          }
        }

        client.servers.updateUnderlyingObject(event.id, changes);
        client.emit("serverUpdate", server, previousServer);
      }
      break;
    }
    case "ServerDelete": {
      client.mutualServerUsers.clear();
      const server = client.servers.getOrPartial(event.id);
      if (server) {
        // TODO: server should tell us if it's a leave or delete on our end
        server.$delete();
      }
      break;
    }
    case "ServerRoleUpdate": {
      const server = client.servers.getOrPartial(event.id);
      if (server) {
        const role = server.roles.get(event.role_id) ?? {};
        server.roles.set(
          event.role_id,
          new ServerRole(client, server.id, event.role_id, {
            ...role,
            ...event.data,
          } as never),
        );

        client.emit("serverRoleUpdate", server, event.role_id, role as never);
      }
      break;
    }
    case "ServerRoleRanksUpdate": {
      const server = client.servers.getOrPartial(event.id);
      if (server && event.ranks) {
        event.ranks.forEach((roleId: string, idx: number) => {
          const role = server.roles.get(roleId);
          if (role) {
            server.roles.set(
              roleId,
              new ServerRole(client, server.id, roleId, {
                ...role,
                rank: idx,
              } as never),
            );
          }
        });
        client.emit("serverRoleRanksUpdate", server, event.ranks);
      }
      break;
    }
    case "ServerRoleDelete": {
      const server = client.servers.getOrPartial(event.id);
      if (server) {
        let role = {};
        const roles = server.roles;
        if (roles.has(event.role_id)) {
          role = roles.get(event.role_id) as never;
          roles.delete(event.role_id);
        } else if (!client.servers.isPartial(event.id)) {
          return;
        }

        client.emit("serverRoleDelete", server, event.role_id, role as never);
      }
      break;
    }
    case "ServerMemberJoin": {
      const id = {
        server: event.id,
        user: event.user,
      };

      if (!client.serverMembers.hasByKey(id)) {
        if (!client.users.has(id.user)) {
          if (client.options.eagerFetching) {
            await client.users.fetch(id.user);
          }
        }

        client.emit(
          "serverMemberJoin",
          client.serverMembers.getOrCreate(
            id,
            // 服务端带了成员记录就用它（加入时间准确到毫秒），旧服务端才用本机时间
            event.member ?? {
              _id: id,
              joined_at: new Date().toUTCString(),
            },
          ),
        );
      }
      break;
    }
    case "ServerMemberUpdate": {
      const member = client.serverMembers.getOrPartial(event.id);
      if (member) {
        const previousMember = {
          ...client.serverMembers.getUnderlyingObject(
            event.id.server + event.id.user,
          ),
        };

        const changes = hydrate("serverMember", event.data, client, false);

        if (event.clear) {
          for (const remove of event.clear) {
            switch (remove) {
              case "Nickname":
                changes["nickname"] = undefined;
                break;
              case "Avatar":
                changes["avatar"] = undefined;
                break;
              case "Roles":
                changes["roles"] = [];
                break;
              case "Timeout":
                changes["timeout"] = undefined;
                break;
              case "Pronouns":
                changes["pronouns"] = undefined;
                break;
            }
          }
        }

        client.serverMembers.updateUnderlyingObject(
          event.id.server + event.id.user,
          changes,
        );

        client.emit("serverMemberUpdate", member, previousMember);
      }
      break;
    }
    case "ServerMemberLeave": {
      // Custom (nyaasuki): what we knew about shared servers may be stale now
      if (event.user && event.user === client.user?.id) {
        client.mutualServerUsers.clear();
      } else if (event.user) {
        client.mutualServerUsers.delete(event.user);
      }

      if (event.user && event.user === client.user?.id) {
        handleEvent(
          client,
          {
            type: "ServerDelete",
            id: event.id,
          },
          setReady,
        );

        return;
      }

      const id = {
        server: event.id,
        user: event.user,
      };

      if (client.serverMembers.getOrPartial(id)) {
        const member = client.serverMembers.getUnderlyingObject(
          id.server + id.user,
        );

        client.emit("serverMemberLeave", member);
        client.serverMembers.delete(id.server + id.user);
      }
      break;
    }
    case "UserUpdate": {
      const user = client.users.getOrPartial(event.id);
      if (user) {
        // 只有改到在线 / 状态的才算“实时状态更新”；改头像、昵称的不该挡住快照里的状态
        if (
          event.data.online !== undefined ||
          event.data.status !== undefined ||
          event.clear?.some((f) => String(f).startsWith("Status"))
        ) {
          client.users.markLive(event.id);
        }
        const previousUser = {
          ...client.users.getUnderlyingObject(event.id),
        };

        const changes = hydrate("user", event.data, client, false);

        if (event.clear) {
          for (const remove of event.clear) {
            switch (remove) {
              case "Avatar":
                changes["avatar"] = undefined;
                break;
              case "StatusPresence":
                changes["status"] = {
                  ...(previousUser.status ?? {}),
                  ...(changes["status"] ?? {}),
                  presence: undefined,
                };
                break;
              case "StatusText":
                changes["status"] = {
                  ...(previousUser.status ?? {}),
                  ...(changes["status"] ?? {}),
                  text: undefined,
                };
                break;
              // nyaasuki/stoatchat fork：清掉「正在玩」
              case "StatusActivity" as never:
                changes["status"] = {
                  ...(previousUser.status ?? {}),
                  ...(changes["status"] ?? {}),
                  activity: undefined,
                } as never;
                break;
              case "Pronouns":
                changes["pronouns"] = undefined;
                break;
              case "DisplayName":
                changes["displayName"] = undefined;
                break;
            }
          }
        }

        client.users.updateUnderlyingObject(event.id, changes);
        client.emit("userUpdate", user, previousUser);
      }
      break;
    }
    case "UserRelationship": {
      // Live UserUpdate events are dropped for unknown users (see UserUpdate
      // below), so make sure this user exists in the cache before delegating.
      client.users.getOrCreate(event.user._id, event.user);
      // 这份用户对象按新关系算过在线和状态（比如拉黑后清空），之前发出的请求不能再写回旧的
      client.users.markLive(event.user._id);

      handleEvent(
        client,
        {
          type: "UserUpdate",
          id: event.user._id,
          data: {
            relationship: event.user.relationship,
          },
        },
        setReady,
      );
      break;
    }
    case "UserPresence": {
      handleEvent(
        client,
        {
          type: "UserUpdate",
          id: event.id,
          data: {
            online: event.online,
          },
        },
        setReady,
      );
      break;
    }
    case "EntitlementsUpdate": {
      client.setEntitlements(event.entitlements);
      client.emit("entitlementsUpdate", event.entitlements);
      break;
    }
    case "UserSettingsUpdate": {
      client.emit("userSettingsUpdate", event.id, event.update);
      break;
    }
    case "UserPlatformWipe": {
      batch(() => {
        handleEvent(
          client,
          {
            type: "BulkMessageDelete",
            channel: "0",
            ids: client.messages
              .toList()
              .filter((message) => message.authorId === event.user_id)
              .map((message) => message.id),
          },
          setReady,
        );

        handleEvent(
          client,
          {
            type: "UserUpdate",
            id: event.user_id,
            data: {
              username: `Deleted User`,
              online: false,
              flags: event.flags,
              badges: 0,
              relationship: "None",
            },
            clear: ["Avatar", "StatusPresence", "StatusText"],
          },
          setReady,
        );
      });

      break;
    }
    case "EmojiCreate": {
      if (!client.emojis.has(event._id)) {
        client.emojis.getOrCreate(event._id, event, true);
      }
      break;
    }
    case "EmojiDelete": {
      if (client.emojis.getOrPartial(event.id)) {
        const emoji = client.emojis.getUnderlyingObject(event.id);
        client.emit("emojiDelete", emoji);
        client.emojis.delete(event.id);
      }
      break;
    }
    case "Auth": {
      // TODO: implement DeleteSession and DeleteAllSessions
      break;
    }
    case "VoiceChannelJoin": {
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        channel.voiceParticipants.set(
          event.state.id,
          new VoiceParticipant(client, event.state),
        );
        // todo: event
      }
      break;
    }
    case "VoiceChannelLeave": {
      const channel = client.channels.getOrPartial(event.id);
      if (channel) {
        channel.voiceParticipants.delete(event.user);
        // todo: event
      }
      break;
    }
    case "VoiceChannelMove": {
      // todo
      break;
    }
    case "UserVoiceStateUpdate": {
      const channel = client.channels.getOrPartial(event.channel_id);
      if (channel) {
        channel.voiceParticipants.get(event.id)?.update(event.data);
        // todo: event
      }
      break;
    }
    case "UserMoveVoiceChannel": {
      // todo
      break;
    }
    case "UserSlowmodes": {
      for (const slowmode of event.slowmodes) {
        const channel = client.channels.getOrPartial(slowmode.channel_id);
        if (channel) {
          channel.setUserSlowmode(slowmode);
        }
      }
      client.emit("userSlowmodes");
      break;
    }
  }
}
