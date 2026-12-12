/**
 * Purpose: Applies what an IdP says about a person to the dashboard: their user record and IdP-owned groups.
 * Responsibilities: Find the user by (provider, subject); at first sign-in, link to a local user with the same
 *                   verified email (only if the provider allows it) or create a new user; keep name and email
 *                   current, and replace the user's IdP memberships from mapped group claims.
 * Public APIs: IdpAccountSync, SyncedAccount
 * Dependencies: ../../db, ../../permissions/authz-version, ./oidc-claims
 * Notes: Never matches by username. Matching by email happens only when the provider has
 *        linkByVerifiedEmail on and says the email is verified (or is trusted for emails, trustEmails, and the local
 *        user confirmed that address in Calomir), and only to exactly one enabled local user
 *        with no account at that provider yet. Linking hands the account to the IdP: the local password and
 *        local two-factor sign-in are removed and existing sessions end, so the IdP decides who gets in.
 *        Admins can also link explicitly (UserAdminService.linkIdentity). Merging needs every permission both
 *        users hold.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { GroupMember, IdpGroupMapping, LoginChallenge, Session, User, UserIdentity, UserMfa, type OidcProvider } from "../../db/entities/index.js";
import { ConflictError, ForbiddenError } from "../../errors/app-errors.js";
import { AuthzVersion } from "../../permissions/authz-version.js";
import type { EffectivePermissions } from "../../permissions/effective-permissions.js";
import { assertAdministratorRemains } from "../../permissions/last-admin.js";
import { assertMayManageUser } from "../../permissions/permission-delegation.js";
import { sameEmail } from "../email-address.js";
import type { IdentityClaims } from "./oidc-claims.js";

export interface SyncedAccount {
  readonly user: User;
  readonly created: boolean;
  /** An existing local user was linked by email at this sign-in (their old sessions were ended). */
  readonly linkedByEmail: boolean;
  /** A new user was created although a local user has the same email: why they weren't linked (for the audit log). */
  readonly linkSkipped?: { readonly reason: LinkSkipReason; readonly localUsername: string };
}

/** Why a first sign-in didn't link to a local user with the same email. */
export type LinkSkipReason = "linkingOff" | "emailUnverified" | "severalMatches" | "alreadyLinked" | "disabled" | "localUnconfirmed";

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
      let skipped: SyncedAccount["linkSkipped"];
      let userId: string;
      if (identity === null) {
        const match = provider.linkByVerifiedEmail ? await this.localUserWithEmail(em, provider, claims) : undefined;
        if (match === undefined) {
          userId = await this.createUser(em, provider, claims);
          created = true;
          skipped = await this.whyNotLinked(em, provider, claims);
        } else {
          if (match.disabled) {
            throw new ForbiddenError("This account is disabled.");
          }
          userId = match.id;
          // The address is the provider's verified one, or one the local user confirmed in Calomir.
          await this.handOverToIdp(em, userId, claims, new Date());
          linkedByEmail = true;
        }
        await em.insert(UserIdentity, { id: randomUUID(), user: userId, provider: provider.id, subject: claims.subject, lastLoginAt: new Date() });
      } else {
        userId = identity.user;
        await em.nativeUpdate(UserIdentity, { id: identity.id }, { lastLoginAt: new Date() });
        await em.nativeUpdate(User, { id: userId }, { displayName: claims.displayName, email: claims.email ?? null, emailVerifiedAt: IdpAccountSync.vouchedAt(provider, claims), updatedAt: new Date() });
      }
      const user = await em.findOneOrFail(User, { id: userId });
      if (user.disabled) {
        throw new ForbiddenError("This account is disabled.");
      }
      await this.replaceIdpMemberships(em, provider.id, userId, claims.groups);
      return { user, created, linkedByEmail, ...(skipped === undefined ? {} : { linkSkipped: skipped }) };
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
   * The one local user whose email matches the email in the claims and who has no account at this provider yet.
   * The email must be verified by the provider, or the provider trusted for emails and the local user's address
   * confirmed in Calomir. Several matches (possible in data from before emails were unique) link nobody.
   */
  private async localUserWithEmail(em: Em, provider: OidcProvider, claims: IdentityClaims): Promise<User | undefined> {
    const providerId = provider.id;
    if (claims.email === undefined || (!claims.emailVerified && !provider.trustEmails)) {
      return undefined;
    }
    // Compared in JS: collations differ between databases, and local users are few.
    const candidates = (await em.find(User, { source: "local", email: { $ne: null } }))
      .filter((user) => sameEmail(user.email, claims.email));
    if (candidates.length !== 1) {
      return undefined;
    }
    const [candidate] = candidates;
    if (candidate === undefined || (!claims.emailVerified && candidate.emailVerifiedAt == null) || (await em.count(UserIdentity, { user: candidate.id, provider: providerId })) > 0) {
      return undefined;
    }
    return candidate;
  }

  /**
   * For a first sign-in the provider can't vouch for (email not verified), with linking by email on: the one local
   * user who could link through an emailed confirmation instead. They must have this exact address confirmed in
   * Calomir, be enabled, and have no account at this provider; and the provider account must be new.
   */
  public async emailLinkCandidate(provider: OidcProvider, claims: IdentityClaims): Promise<User | undefined> {
    if (!provider.linkByVerifiedEmail || claims.emailVerified || provider.trustEmails || claims.email === undefined) {
      return undefined;
    }
    const em = this.database.fork();
    if ((await em.count(UserIdentity, { provider: provider.id, subject: claims.subject })) > 0) {
      return undefined;
    }
    const matches = (await em.find(User, { source: "local", email: { $ne: null } })).filter((user) => sameEmail(user.email, claims.email));
    const [match] = matches;
    if (matches.length !== 1 || match === undefined || match.disabled || match.emailVerifiedAt == null
      || (await em.count(UserIdentity, { user: match.id, provider: provider.id })) > 0) {
      return undefined;
    }
    return match;
  }

  /**
   * Links a provider account to a local user whose owner just proved they receive mail at its confirmed address (the
   * emailed link). Checks again that nothing changed meanwhile, then hands the account to the provider.
   */
  public async linkConfirmed(localUserId: string, provider: OidcProvider, claims: IdentityClaims): Promise<User> {
    return this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      const user = await em.findOne(User, { id: localUserId });
      if (user?.source !== "local" || user.disabled || user.emailVerifiedAt == null || !sameEmail(user.email, claims.email)
        || (await em.count(UserIdentity, { provider: provider.id, subject: claims.subject })) > 0) {
        throw new ConflictError("This account can't be linked any more. Sign in again.");
      }
      await this.handOverToIdp(em, user.id, { displayName: claims.displayName, email: claims.email }, new Date());
      await em.insert(UserIdentity, { id: randomUUID(), user: user.id, provider: provider.id, subject: claims.subject, lastLoginAt: new Date() });
      await this.replaceIdpMemberships(em, provider.id, user.id, claims.groups);
      return em.findOneOrFail(User, { id: user.id });
    });
  }

  /** For a just-created user: whether a local user has the same email, and why the two weren't linked. */
  private async whyNotLinked(em: Em, provider: OidcProvider, claims: IdentityClaims): Promise<SyncedAccount["linkSkipped"]> {
    if (claims.email === undefined) {
      return undefined;
    }
    const matches = (await em.find(User, { source: "local", email: { $ne: null } })).filter((user) => sameEmail(user.email, claims.email));
    const [first] = matches;
    if (first === undefined) {
      return undefined;
    }
    const reason: LinkSkipReason = matches.length > 1 ? "severalMatches"
      : !provider.linkByVerifiedEmail ? "linkingOff"
      : !claims.emailVerified && !provider.trustEmails ? "emailUnverified"
      : !claims.emailVerified && first.emailVerifiedAt == null ? "localUnconfirmed"
      : first.disabled ? "disabled"
      : "alreadyLinked";
    return { reason, localUsername: first.username };
  }

  /**
   * Merges a single sign-on user (typically made at a first sign-in that didn't link) into a local user: the
   * provider accounts move over, the local user becomes a single sign-on account (no local password or two-factor
   * sign-in, sessions ended, name and email from the provider) and keeps their groups and settings, gaining the
   * provider's group memberships; the other user is deleted.
   */
  public async merge(sourceId: string, targetId: string, actor: EffectivePermissions): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      // The actor takes over both accounts' sign-ins, so they need everything either one holds.
      await assertMayManageUser(em, actor, [sourceId, targetId]);
      const source = await em.findOne(User, { id: sourceId });
      const target = await em.findOne(User, { id: targetId });
      if (source?.source !== "oidc") {
        throw new ConflictError("Only a single sign-on user can be merged into a local user.");
      }
      if (target?.source !== "local" || sourceId === targetId) {
        throw new ConflictError("Choose a local user to merge into.");
      }
      const providers = (await em.find(UserIdentity, { user: sourceId })).map((identity) => identity.provider);
      if (providers.length > 0 && (await em.count(UserIdentity, { user: targetId, provider: { $in: providers } })) > 0) {
        throw new ConflictError("The local user already has an account at that provider.");
      }
      await this.handOverToIdp(em, targetId, { displayName: source.displayName, email: source.email ?? undefined }, source.emailVerifiedAt ?? null);
      await em.nativeUpdate(UserIdentity, { user: sourceId }, { user: targetId });
      for (const member of await em.find(GroupMember, { user: sourceId, source: "idp" })) {
        if ((await em.count(GroupMember, { user: targetId, group: member.group })) === 0) {
          await em.insert(GroupMember, { id: randomUUID(), group: member.group, user: targetId, source: "idp" });
        }
      }
      await em.nativeDelete(Session, { user: sourceId });
      await em.nativeDelete(User, { id: sourceId });
      await assertAdministratorRemains(em);
    });
  }

  /**
   * For a single sign-on user, emailVerifiedAt is when the provider last vouched for their address: it marked it
   * verified, or it's trusted for emails (its admin controls every address). Null otherwise, so a changed or
   * unverified address isn't trusted (people views' Link by email relies on this).
   */
  private static vouchedAt(provider: OidcProvider, claims: IdentityClaims): Date | null {
    return claims.email !== undefined && (claims.emailVerified || provider.trustEmails) ? new Date() : null;
  }

  /** Makes a local user an IdP account: no local password or two-factor, sessions ended, details from the IdP. */
  private async handOverToIdp(em: Em, userId: string, claims: Pick<IdentityClaims, "displayName" | "email">, emailVerifiedAt: Date | null): Promise<void> {
    await em.nativeUpdate(User, { id: userId }, {
      source: "oidc",
      passwordHash: null,
      passwordChangeRequired: false,
      displayName: claims.displayName,
      email: claims.email ?? null,
      emailVerifiedAt: claims.email === undefined ? null : emailVerifiedAt,
      updatedAt: new Date(),
    });
    await em.nativeDelete(UserMfa, { user: userId });
    await em.nativeDelete(LoginChallenge, { user: userId });
    await em.nativeDelete(Session, { user: userId });
  }

  private async createUser(em: Em, provider: OidcProvider, claims: IdentityClaims): Promise<string> {
    const id = randomUUID();
    const now = new Date();
    await em.insert(User, {
      id,
      username: await IdpAccountSync.freeUsername(em, claims.username),
      displayName: claims.displayName,
      email: claims.email ?? null,
      emailVerifiedAt: IdpAccountSync.vouchedAt(provider, claims),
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
