/**
 * Purpose: Applies what an IdP says about a person to the dashboard: their user record and IdP-owned groups.
 * Responsibilities: Find the user by (provider, subject) or create one at first sign-in, keep name and
 *                   email current, and replace the user's IdP memberships from mapped group claims.
 * Public APIs: IdpAccountSync, SyncedAccount
 * Dependencies: ../../db, ../../permissions/authz-version, ./oidc-claims
 * Notes: Never matches by email or username, so an IdP account can't take over an existing local account.
 *        Linking a local user to an IdP identity is a separate, explicit admin action.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { GroupMember, IdpGroupMapping, User, UserIdentity, type OidcProvider } from "../../db/entities/index.js";
import { ForbiddenError } from "../../errors/app-errors.js";
import { AuthzVersion } from "../../permissions/authz-version.js";
import type { IdentityClaims } from "./oidc-claims.js";

export interface SyncedAccount {
  readonly user: User;
  readonly created: boolean;
}

@Injectable()
export class IdpAccountSync {
  private readonly version = new AuthzVersion();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async signIn(provider: OidcProvider, claims: IdentityClaims): Promise<SyncedAccount> {
    return this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      const identity = await em.findOne(UserIdentity, { provider: provider.id, subject: claims.subject });
      let created = false;
      let userId: string;
      if (identity === null) {
        userId = await this.createUser(em, claims);
        await em.insert(UserIdentity, { id: randomUUID(), user: userId, provider: provider.id, subject: claims.subject, lastLoginAt: new Date() });
        created = true;
      } else {
        userId = identity.user;
        await em.nativeUpdate(UserIdentity, { id: identity.id }, { lastLoginAt: new Date() });
        await em.nativeUpdate(User, { id: userId }, { displayName: claims.displayName, email: claims.email ?? null, updatedAt: new Date() });
      }
      const user = await em.findOneOrFail(User, { id: userId });
      if (user.disabled) {
        throw new ForbiddenError("This account is disabled.");
      }
      await this.replaceIdpMemberships(em, provider.id, userId, claims.groups);
      return { user, created };
    });
  }

  /** Re-applies group claims after a refresh. Returns false if the identity no longer exists. */
  public async refreshGroups(providerId: string, subject: string, groups: readonly string[]): Promise<boolean> {
    return this.database.fork().transactional(async (em) => {
      const identity = await em.findOne(UserIdentity, { provider: providerId, subject });
      if (identity === null) {
        return false;
      }
      const before = (await em.find(GroupMember, { user: identity.user, source: "idp" })).map((member) => member.group).sort();
      const after = [...(await this.mappedGroups(em, providerId, groups))].sort();
      if (before.join() !== after.join()) {
        await this.version.bumpLocked(em);
        await this.replaceIdpMemberships(em, providerId, identity.user, groups);
      }
      return true;
    });
  }

  private async replaceIdpMemberships(em: Em, providerId: string, userId: string, groups: readonly string[]): Promise<void> {
    await em.nativeDelete(GroupMember, { user: userId, source: "idp" });
    for (const groupId of await this.mappedGroups(em, providerId, groups)) {
      await em.insert(GroupMember, { id: randomUUID(), group: groupId, user: userId, source: "idp" });
    }
  }

  private async mappedGroups(em: Em, providerId: string, groups: readonly string[]): Promise<Set<string>> {
    if (groups.length === 0) {
      return new Set();
    }
    const mappings = await em.find(IdpGroupMapping, { provider: providerId, externalGroup: { $in: [...groups] } });
    return new Set(mappings.map((mapping) => mapping.group));
  }

  private async createUser(em: Em, claims: IdentityClaims): Promise<string> {
    const id = randomUUID();
    const now = new Date();
    await em.insert(User, {
      id,
      username: await IdpAccountSync.freeUsername(em, claims.username),
      displayName: claims.displayName,
      email: claims.email ?? null,
      passwordHash: null,
      source: "oidc",
      disabled: false,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  private static async freeUsername(em: Em, wanted: string): Promise<string> {
    const base = wanted.toLowerCase().replace(/[^\p{L}\p{N}._@-]/gu, "-").slice(0, 100) || "user";
    for (let suffix = 1; suffix < 1000; suffix += 1) {
      const candidate = suffix === 1 ? base : `${base}-${String(suffix)}`;
      if ((await em.count(User, { username: candidate })) === 0) {
        return candidate;
      }
    }
    return `${base}-${randomUUID().slice(0, 8)}`;
  }
}
