import { Channel, Client, Server, ServerMember } from "../index.js";

import {
  ALLOW_IN_TIMEOUT,
  DEFAULT_PERMISSION_DIRECT_MESSAGE,
  DEFAULT_PERMISSION_VIEW_ONLY,
  Permission,
  UserPermission,
} from "./definitions.js";

/**
 * Check whether `b` is present in `a`
 * @param a Input A
 * @param b Inputs (OR'd together)
 */
export function bitwiseAndEq(a: bigint, ...b: bigint[]): boolean {
  const value = b.reduce((prev, cur) => prev | cur, 0n);
  return (value & a) === value;
}

/**
 * Build a stand-in member holding only the roles being previewed
 */
function previewMember(server?: Server): ServerMember | undefined {
  const orderedRoles = server?.previewRoles;
  if (!orderedRoles) return;

  return {
    roles: orderedRoles.map((role) => role.id),
    orderedRoles,
  } as unknown as ServerMember;
}

/**
 * Calculate permissions against a given object
 * @param target Target object to check permissions against
 * @param options Additional options to use when calculating
 */
export function calculatePermission(
  client: Client,
  target: Channel | Server,
  options?: {
    /**
     * Pretend to be another ServerMember
     */
    member?: ServerMember;
  },
): bigint {
  const preview =
    !options?.member &&
    previewMember(target instanceof Server ? target : target.server);
  if (preview) options = { member: preview };

  const user = options?.member ? options?.member.user : client.user;
  if (user?.privileged) {
    return Permission.GrantAllSafe;
  }
  if (!user) return 0n;

  if (target instanceof Server) {
    // 1. Check if owner.
    if (target.ownerId === user.id) {
      return Permission.GrantAllSafe;
    } else {
      // 2. Get ServerMember.
      const member = options?.member ??
        client.serverMembers.getByKey({
          user: user.id,
          server: target.id,
        }) ?? { roles: null, timeout: null };

      if (!member) return 0n;

      // 3. Apply allows from default_permissions.
      let perm = BigInt(target.defaultPermissions);

      // 4. If user has roles, iterate in order.
      if (member.roles && target.roles) {
        // 5. Apply allows and denies from roles.
        const permissions = member.orderedRoles.map(
          (role) => role.permissions ?? { a: 0, d: 0 },
        );

        for (const permission of permissions) {
          perm = (perm | BigInt(permission.a)) & ~BigInt(permission.d);
        }
      }

      // 5. Revoke permissions if ServerMember is timed out.
      if (member.timeout && member.timeout > new Date()) {
        perm = perm & BigInt(ALLOW_IN_TIMEOUT);
      }

      return perm;
    }
  } else {
    // 1. Check channel type.
    switch (target.type) {
      case "SavedMessages":
        return Permission.GrantAllSafe;
      case "DirectMessage": {
        // 2. Determine user permissions.
        const user_permissions = target.recipient?.permission || 0;

        // 3. Check if the user can send messages.
        if (user_permissions & UserPermission.SendMessage) {
          return DEFAULT_PERMISSION_DIRECT_MESSAGE;
        } else {
          return DEFAULT_PERMISSION_VIEW_ONLY;
        }
      }
      case "Group": {
        // 2. Check if user is owner.
        if (target.ownerId === user.id) {
          return Permission.GrantAllSafe;
        } else {
          // 3. Pull out group permissions.
          return target.permissions ?? DEFAULT_PERMISSION_DIRECT_MESSAGE;
        }
      }
      case "TextChannel": {
        // 2. Get server.
        const server = target.server;
        if (typeof server === "undefined") return 0n;

        // 3. If server owner, just grant all permissions.
        if (server.ownerId === user?.id) {
          return Permission.GrantAllSafe;
        } else {
          // 4. Get ServerMember.
          const member = options?.member ??
            client.serverMembers.getByKey({
              user: user.id,
              server: server.id,
            }) ?? { roles: null, timeout: null };

          if (!member) return 0n;

          // 本站：按服务端（crates/core/permissions/src/impl.rs）的顺序算，两边才对得上：
          // 服务器默认 → 频道 @所有人 → 服务器身份组 → 频道身份组 → 成员 → 禁言 → 没有查看频道就全清。
          // 上游的 JS 库把服务器身份组排在频道 @所有人 前面，和服务端不一样：服务器层「查看频道=允许」的身份组
          // 服务端照样能看私密频道，这里却算成看不见。上游这个顺序是故意的（有测试 validate_channel_default_below_server_roles）。

          // 帖子没有自己的权限，一律按所在论坛算
          const source = target.postForum ?? target;

          // 5. Server default permissions.
          let perm = BigInt(server.defaultPermissions);

          // 6. Apply default allows and denies for channel.
          if (source.defaultPermissions) {
            perm =
              (perm | BigInt(source.defaultPermissions.a)) &
              ~BigInt(source.defaultPermissions.d);
          }

          // 7. Server role overrides, lowest ranking first (orderedRoles is sorted that way).
          if (member.roles && server.roles) {
            for (const role of member.orderedRoles) {
              const p = role.permissions ?? { a: 0, d: 0 };
              perm = (perm | BigInt(p.a)) & ~BigInt(p.d);
            }
          }

          // 8. Channel role overrides, same order.
          if (member.roles && source.rolePermissions && server.roles) {
            for (const { id } of member.orderedRoles) {
              const override = source.rolePermissions[id];
              if (override) {
                perm = (perm | BigInt(override.a)) & ~BigInt(override.d);
              }
            }
          }

          // 9. 本站：按成员的覆盖，排在身份组之后
          const own = source.userPermissions?.[user.id];
          if (own) {
            perm = (perm | BigInt(own.a)) & ~BigInt(own.d);
          }

          // 10. Revoke permissions if ServerMember is timed out.
          if (member.timeout && member.timeout > new Date()) {
            perm = perm & BigInt(ALLOW_IN_TIMEOUT);
          }

          // 11. Can't see the channel: nothing else applies.
          if (!bitwiseAndEq(perm, Permission.ViewChannel)) return 0n;

          return perm;
        }
      }
    }

    return 0n;
  }
}
