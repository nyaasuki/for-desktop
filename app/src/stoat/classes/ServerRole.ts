import type { Role as APIRole } from "stoat-api";

import type { Client } from "../Client.js";

import { File } from "./File.js";

/**
 * Server Role
 */
export class ServerRole {
  protected client: Client;
  protected serverId: string;

  readonly id: string;
  readonly name: string;
  readonly icon?: File;
  readonly permissions: {
    a: bigint;
    d: bigint;
  };
  readonly colour?: string;
  readonly hoist: boolean;
  readonly rank: number;
  readonly owner: string;
  /** nyaasuki/stoatchat fork：成员可以自己领取 */
  readonly selfAssignable: boolean;

  /**
   * Construct server role
   * @param client Client
   * @param serverId Server ID
   * @param id Role ID
   * @param data Role data
   */
  constructor(client: Client, serverId: string, id: string, data: APIRole) {
    this.client = client;
    this.serverId = serverId;

    this.id = id;
    this.name = data.name;
    this.icon = data.icon ? new File(client, data.icon) : undefined;
    this.permissions = {
      a: BigInt(data.permissions.a),
      d: BigInt(data.permissions.d),
    };
    this.colour = data.colour ?? undefined;
    this.hoist = data.hoist || false;
    this.rank = data.rank ?? 0;
    this.owner = data.owner ?? "";
    // 事件里的部分更新会和旧的 ServerRole 合并，两种写法都认
    const extra = data as { self_assignable?: boolean; selfAssignable?: boolean };
    this.selfAssignable = extra.self_assignable ?? extra.selfAssignable ?? false;
  }

  /**
   * Write to string as a role mention
   * @returns Formatted String
   */
  toString(): string {
    return `<%${this.id}>`;
  }

  /**
   * Server attached to this role
   */
  get server() {
    return this.client.servers.get(this.serverId);
  }

  /**
   * Whether this role is assigned to our server member
   */
  get assigned() {
    return this.server?.member?.roles.includes(this.id) || false;
  }

  /**
   * Delete this role
   */
  delete() {
    return this.server!.deleteRole(this.id);
  }
}
