import type { User as APIUser } from "stoat-api";

import type { Client } from "../Client.js";
import { User } from "../classes/User.js";
import type { HydratedUser } from "../hydration/user.js";

import { ClassCollection } from "./Collection.js";

/**
 * Collection of Users
 */
export class UserCollection extends ClassCollection<User, HydratedUser> {
  /**
   * Construct User collection
   */
  constructor(client: Client) {
    super(client);

    const SYSTEM_ID = "0".repeat(26);
    this.getOrCreate(SYSTEM_ID, {
      _id: SYSTEM_ID,
      username: "Revolt",
      discriminator: "0000",
      online: true,
      relationship: "None",
    });
  }

  /**
   * Fetch user by ID
   * @param id Id
   * @returns User
   */
  async fetch(id: string): Promise<User> {
    const user = this.get(id);
    if (user && !this.isPartial(id)) return user;
    const requestedAt = performance.now();
    const data = await this.client.api.get(`/users/${id as ""}`);
    return this.getOrCreate(data._id, data, requestedAt);
  }

  /**
   * Get or create
   * @param id Id
   * @param data Data
   */
  getOrCreate(id: string, data: APIUser, requestedAt?: number): User {
    if (this.has(id) && !this.isPartial(id)) {
      this.refreshPresence(id, data, { requestedAt });
      return this.get(id)!;
    } else {
      const instance = new User(this, id);
      this.create(id, "user", instance, this.client, data);
      return instance;
    }
  }

  /**
   * Get or return partial
   * @param id Id
   */
  getOrPartial(id: string): User | undefined {
    if (this.has(id)) {
      return this.get(id)!;
    } else if (this.client.options.partials) {
      const instance = new User(this, id);
      this.create(id, "user", instance, this.client, {
        id,
        partial: true,
      });
      return instance;
    }
  }

  /**
   * Hydrate a new user if it is not in the collection yet. This function does
   * not add the user to the store, make sure you call {@link addHydratedUser}
   * afterwards. This function is particularly useful when adding many users
   * asynchronously. See Server.syncMembers for an example of this in use.
   * @param id The ID of the user
   * @param data The API object for a user
   * @returns The HydratedUser, or undefined if the user is in the collection
   */
  hydrateIfNotHas(
    id: string,
    data: APIUser,
    requestedAt?: number,
  ): HydratedUser | undefined {
    if (this.has(id) && !this.isPartial(id)) {
      this.refreshPresence(id, data, { requestedAt });
      return;
    } else {
      return this.hydrate("user", this.client, data);
    }
  }

  /**
   * Add a pre-hydrated user to this collection.
   * @param user A hydrated user
   * @returns The user instance
   */
  addHydratedUser(user: HydratedUser): User {
    const instance = new User(this, user.id);
    this.add(user.id, instance, user);
    return instance;
  }

  /** 每个用户最后一次收到实时 UserUpdate 的本机时间（判断 HTTP 快照是不是过期了） */
  #liveAt = new Map<string, number>();

  /**
   * 记一下：这个用户刚收到实时更新。之后返回的、在这之前发出的 HTTP 快照不再覆盖它
   * @param id Id
   */
  markLive(id: string): void {
    this.#liveAt.set(id, performance.now());
  }

  /**
   * 已经缓存的用户又拿到一份完整快照（Ready、成员列表、消息带回的作者、按需拉取）时，
   * 把在线状态和 status（自定义状态、正在玩）同步过去。
   * 原来这里直接返回旧对象，错过的 UserUpdate 就再也补不回来。
   * @param id Id
   * @param data 服务端返回的用户对象
   * @param opts.requestedAt HTTP 快照：请求发出时的 performance.now()，请求期间收到过实时更新就不覆盖
   * @param opts.self 允许更新自己（只有服务端专门给自己的 Ready 快照算数）
   */
  refreshPresence(
    id: string,
    data: APIUser,
    opts: { requestedAt?: number; self?: boolean } = {},
  ): void {
    // 只有带 online 的才是“从我这边看到的完整用户”，其余的不碰
    if (typeof data.online !== "boolean") return;
    // 自己的状态由本机设置和自己的 UserUpdate 维护；别的接口里的“我”是给别人看的投影
    if (id === this.client.user?.id && !opts.self) return;
    if (
      opts.requestedAt !== undefined &&
      (this.#liveAt.get(id) ?? -Infinity) >= opts.requestedAt
    ) {
      return;
    }

    const prev = this.getUnderlyingObject(id);
    const status = data.status ?? undefined;
    if (
      prev.online === data.online &&
      JSON.stringify(prev.status ?? null) === JSON.stringify(status ?? null)
    ) {
      return;
    }

    this.updateUnderlyingObject(id, { online: data.online, status });
  }
}
