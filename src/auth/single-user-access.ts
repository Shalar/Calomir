/**
 * Purpose: Optional single-user auto-login: with exactly one passwordless admin, signs that admin in
 *          automatically from allowed networks.
 * Responsibilities: Check every condition on each guest request: enabled in the config file, local
 *                   identity mode, exactly one user who is an enabled, passwordless admin, and a client IP
 *                   inside the allowed networks. Report whether the risk warning must be shown.
 * Public APIs: SingleUserAccess, INSTANCE_CONFIG
 * Dependencies: ../config/config-schema, ../http/network-allowlist, ../db, ../permissions/permission-resolver
 * Notes: Off by default and only switchable in config.json. It turns itself off (without changing config)
 *        as soon as a second user, a password or an IdP mode exists.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { InstanceConfig } from "../config/config-schema.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";
import { NetworkAllowlist, PRIVATE_NETWORKS } from "../http/network-allowlist.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { IdentityModeStore } from "./identity-mode.js";

export const INSTANCE_CONFIG = Symbol("INSTANCE_CONFIG");

@Injectable()
export class SingleUserAccess {
  private readonly modes = new IdentityModeStore();
  private readonly networks: NetworkAllowlist;

  public constructor(
    @Inject(INSTANCE_CONFIG) private readonly config: InstanceConfig,
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
  ) {
    this.networks = new NetworkAllowlist(config.singleUser?.allowedNetworks ?? PRIVATE_NETWORKS);
  }

  public get enabledInConfig(): boolean {
    return this.config.singleUser?.enabled === true;
  }

  /** Whether the UI must show the "anyone on these networks is admin" warning. */
  public get warningRequired(): boolean {
    return this.enabledInConfig && this.config.singleUser?.acknowledgeRisk !== true;
  }

  /** The user to sign in automatically for this client IP, or undefined if any condition fails. */
  public async userFor(ipAddress: string | undefined): Promise<User | undefined> {
    if (!this.enabledInConfig || !this.networks.contains(ipAddress)) {
      return undefined;
    }
    const em = this.database.fork();
    if ((await this.modes.read(em)) !== "local") {
      return undefined;
    }
    const users = await em.find(User, {}, { limit: 2, populate: ["passwordHash"] });
    const only = users.length === 1 ? users[0] : undefined;
    if (only === undefined || only.disabled || only.source !== "local" || (only.passwordHash ?? null) !== null) {
      return undefined;
    }
    const effective = await this.permissions.effectiveFor({ kind: "user", userId: only.id, username: only.username, displayName: only.displayName, sessionId: "", sessionMethod: "single-user" });
    return effective.has(Permissions.systemAdmin) ? only : undefined;
  }
}
