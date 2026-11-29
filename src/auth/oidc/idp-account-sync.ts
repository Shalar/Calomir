/**
 * Purpose: Applies what an IdP says about a person to the dashboard: their user record and IdP-owned groups.
 * Responsibilities: Find the user by (provider, subject); at first sign-in, link to a local user with the same
 *                   verified email (only if the provider allows it) or create a new user; keep name and email
 *                   current, and replace the user's IdP memberships from mapped group claims.
 * Public APIs: IdpAccountSync, SyncedAccount
 * Dependencies: ../../db, ../../permissions/authz-version, ./oidc-claims
 * Notes: Never matches by username. Matching by email happens only when the provider has
 *        linkByVerifiedEmail on and says the email is verified, and only to exactly one enabled local user
 *        with no account at that provider yet. Linking hands the account to the IdP: the local password and
 *        local two-factor sign-in are removed and existing sessions end, so the IdP decides who gets in.
 *        Admins can also link explicitly (UserAdminService.linkIdentity).
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { GroupMember, IdpGroupMapping, LoginChallenge, Session, User, UserIdentity, UserMfa, type OidcProvider } from "../../db/entities/index.js";
import { ForbiddenError } from "../../errors/app-errors.js";
import { AuthzVersion } from "../../permissions/authz-version.js";
import { sameEmail } from "../email-address.js";
import type { IdentityClaims } from "./oidc-claims.js";

export interface SyncedAccount {
  readonly user: User;
  readonly created: boolean;
  /** An existing local user was linked by email at this sign-in (their old sessions were ended). */
  readonly linkedByEmail: boolean;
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
      let linkedByEmail = false;
      let userId: string;
      if (identity === null) {
        const match = provider.linkByVerifiedEmail ? await this.localUserWithEmail(em, provider.id, claims) : undefined;
        if (match === undefined) {
          userId = await this.createUser(em, claims);
          created = true;
        } else {
          if (match.disabled) {
            throw new ForbiddenError("This account is disabled.");
          }
          userId = match.id;
          await this.handOverToIdp(em, userId, claims);
          linkedByEmail = true;
        }
        await em.insert(UserIdentity, { id: randomUUID(), user: userId, provider: provider.id, subject: claims.subject, lastLoginAt: new Date() });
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
      return { user, created, linkedByEmail };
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

  /**
   * The one local user whose email matches the verified email in the claims and who has no account at this
   * provider yet. Several matches (possible in data from before emails were unique) link nobody.
   */
  private async localUserWithEmail(em: Em, providerId: string, claims: IdentityClaims): Promise<User | undefined> {
    if (claims.email === undefined || !claims.emailVerified) {
      return undefined;
    }
    // Compared in JS: collations differ between databases, and local users are few.
    const candidates = (await em.find(User, { source: "local", email: { $ne: null } }))
      .filter((user) => sameEmail(user.email, claims.email));
    if (candidates.length !== 1) {
      return undefined;
    }
    const [candidate] = candidates;
    if (candidate === undefined || (await em.count(UserIdentity, { user: candidate.id, provider: providerId })) > 0) {
      return undefined;
    }
    return candidate;
  }

  /** Makes a local user an IdP account: no local password or two-factor, sessions ended, details from the IdP. */
  private async handOverToIdp(em: Em, userId: string, claims: IdentityClaims): Promise<void> {
    await em.nativeUpdate(User, { id: userId }, {
      source: "oidc",
      passwordHash: null,
      passwordChangeRequired: false,
      displayName: claims.displayName,
      email: claims.email ?? null,
      updatedAt: new Date(),
    });
    await em.nativeDelete(UserMfa, { user: userId });
    await em.nativeDelete(LoginChallenge, { user: userId });
    await em.nativeDelete(Session, { user: userId });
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
