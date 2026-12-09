import { batch } from "solid-js";

import type { ChannelUnread as APIChannelUnread } from "stoat-api";

import { ChannelUnread } from "../classes/ChannelUnread.js";
import { Channel } from "../classes/index.js";
import type { HydratedChannelUnread } from "../hydration/channelUnread.js";

import { ClassCollection } from "./Collection.js";

/**
 * Collection of Channel Unreads
 */
export class ChannelUnreadCollection extends ClassCollection<
  ChannelUnread,
  HydratedChannelUnread
> {
  /**
   * Load unread information from server
   */
  async sync(): Promise<void> {
    const unreads = await this.client.api.get("/sync/unreads");
    batch(() => {
      this.reset();
      for (const unread of unreads) {
        this.getOrCreate(unread._id.channel, unread);
      }
    });
    // 本站：论坛里的帖子不在 Ready 里。带 @ 我的未读记录、频道本地又不认识的，多半是帖子：
    // 拉下来，服务器图标、论坛那一行、收件箱才数得到这些 @（最多 50 个，不等它们）
    const unknown = unreads
      .filter((u) => u.mentions?.length && !this.client.channels.has(u._id.channel))
      .slice(0, 50);
    for (const u of unknown) void this.client.channels.fetch(u._id.channel).catch(() => {});
  }

  /**
   * Clear all unread data
   */
  reset(): void {
    this.updateUnderlyingObject({});
  }

  /**
   * Get or create
   * @param id Id
   * @param data Data
   */
  getOrCreate(id: string, data: APIChannelUnread): ChannelUnread {
    if (this.has(id)) {
      return this.get(id)!;
    } else {
      const instance = new ChannelUnread(this, id);
      this.create(id, "channelUnread", instance, this.client, data);
      return instance;
    }
  }

  /**
   * Get channel unread data for a specific Channel
   * @param channel Channel
   * @returns Unread
   */
  for(channel: Channel): ChannelUnread {
    return this.getOrCreate(channel.id, {
      _id: {
        channel: channel.id,
        user: this.client.user?.id ?? "",
      },
      last_id: null,
      mentions: [],
    });
  }
}
