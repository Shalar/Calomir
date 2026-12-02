/**
 * Purpose: Admin operations on user accounts.
 * Responsibilities: List users with their groups and sign-in methods; create local users (not in IdP-only
 *                   mode); edit, disable, delete; reset passwords and MFA; link or unlink IdP identities.
 * Public APIs: UserAdminService, UserView, NewLocalUser
 * Dependencies: ../db, ./password-hasher, ./password-policy, ./session-service, ./identity-mode, ../permissions/authz-version
 * Notes: Disabling or deleting ends the user's sessions. Admins can't disable or delete themselves.
 *        Local users' emails are unique; an IdP user's name and email come from the IdP and can't be edited here.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { UniqueConstraintViolationException } from "@mikro-orm/core";
import { DatabaseHandle } from "../db/database-handle.js";
import { GroupMember, OidcProvider, Preference, User, UserIdentity, UserMfa } from "../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError, VerificationFailedError } from "../errors/app-errors.js";
import { AuthzVersion } from "../permissions/authz-version.js";
import { IdentityModeStore } from "./identity-mode.js";
import { sameEmail } from "./email-address.js";
import { PasswordHasher } from "./password-hasher.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { PasswordPolicyService, type EffectivePasswordPolicy, type PasswordOwner } from "./password-policy.js";
import { SessionService } from "./session-service.js";

export interface UserView {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly source: string;
  readonly disabled: boolean;
  readonly hasPassword: boolean;
  readonly mfaEnabled: boolean;
  readonly groups: readonly { readonly groupId: string; readonly source: string }[];
  readonly identities: readonly { readonly id: string; readonly providerId: string; readonly subject: string }[];
  /**
   * For a single sign-on user: the one local user with the same email address, if any. Their first sign-in made a
   * new account instead of linking (see IdpAccountSync); an admin can merge it into this local user.
   */
  readonly sameEmailAs: { readonly id: string; readonly username: string } | null;
}

export interface NewLocalUser {
  readonly username: string;
  readonly displayName: string;
  readonly email: string | undefined;
  readonly password: string;
}

@Injectable()
export class UserAdminService {
  private readonly policies = new PasswordPolicyService();
  private readonly modes = new IdentityModeStore();
  private readonly version = new AuthzVersion();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(PasswordHasher) private readonly hasher: PasswordHasher,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
  ) {}

  public async list(): Promise<UserView[]> {
    const em = this.database.fork();
    const [users, members, identities, factors] = await Promise.all([
      em.find(User, {}, { orderBy: { username: "asc" }, populate: ["passwordHash"] }),
      em.find(GroupMember, {}),
      em.find(UserIdentity, {}),
      em.find(UserMfa, { confirmedAt: { $ne: null } }),
    ]);
    const locals = users.filter((user) => user.source === "local" && user.email != null);
    const localWithEmail = (email: string | null | undefined): { id: string; username: string } | null => {
      const matches = locals.filter((local) => sameEmail(local.email, email));
      return matches.length === 1 && matches[0] !== undefined ? { id: matches[0].id, username: matches[0].username } : null;
    };
    return users.map((user) => ({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email ?? null,
      source: user.source,
      disabled: user.disabled,
      hasPassword: (user.passwordHash ?? null) !== null,
      mfaEnabled: factors.some((factor) => factor.user === user.id),
      groups: members.filter((member) => member.user === user.id).map((member) => ({ groupId: member.group, source: member.source })),
      identities: identities.filter((identity) => identity.user === user.id).map((identity) => ({ id: identity.id, providerId: identity.provider, subject: identity.subject })),
      sameEmailAs: user.source === "oidc" ? localWithEmail(user.email) : null,
    }));
  }

  public async createLocal(input: NewLocalUser): Promise<string> {
    const em = this.database.fork();
    if ((await this.modes.read(em)) === "idp") {
      throw new ConflictError("In IdP-only mode, users are created when they first sign in.");
    }
    await this.checkPassword(input.password, { username: input.username, displayName: input.displayName }, undefined);
    await this.assertEmailFree(input.email, undefined);
    const id = randomUUID();
    const now = new Date();
    try {
      await em.insert(User, {
        id, username: input.username, displayName: input.displayName, email: input.email ?? null,
        passwordHash: await this.hasher.hash(input.password), source: "local", disabled: false, createdAt: now, updatedAt: now,
      });
    } catch (error: unknown) {
      if (error instanceof UniqueConstraintViolationException) {
        throw new ConflictError("That username is taken.", [{ path: "username", code: "duplicate" }]);
      }
      throw error;
    }
    return id;
  }

  public async update(userId: string, changes: { readonly displayName?: string | undefined; readonly email?: string | null | undefined; readonly disabled?: boolean | undefined }, actorId: string): Promise<void> {
    const user = await this.requireUser(userId);
    if (changes.disabled === true && userId === actorId) {
      throw new ConflictError("You can't disable your own account.");
    }
    if (user.source !== "local" && (changes.displayName !== undefined || changes.email !== undefined)) {
      throw new ConflictError("This user's name and email come from their identity provider.");
    }
    if (changes.email != null) {
      await this.assertEmailFree(changes.email, userId);
    }
    await this.database.fork().nativeUpdate(User, { id: userId }, {
      ...(changes.displayName === undefined ? {} : { displayName: changes.displayName }),
      // An address an admin enters is unverified until its owner confirms it (a link sent to it).
      ...(changes.email === undefined || sameEmail(changes.email, user.email) ? {} : { email: changes.email, emailVerifiedAt: null }),
      ...(changes.disabled === undefined ? {} : { disabled: changes.disabled }),
      updatedAt: new Date(),
    });
    if (changes.disabled === true) {
      await this.sessions.revokeAllFor(userId);
    }
  }

  public async setPassword(userId: string, password: string): Promise<void> {
    const user = await this.requireUser(userId);
    if (user.source !== "local") {
      throw new ConflictError("Passwords for identity-provider accounts are managed by the provider.");
    }
    await this.checkPassword(password, user, userId);
    await this.database.fork().nativeUpdate(User, { id: userId }, { passwordHash: await this.hasher.hash(password), passwordChangeRequired: false, updatedAt: new Date() });
    await this.sessions.revokeAllFor(userId);
  }

  /** A user changing their own password: checks the current one, applies their policy, ends their other sessions. */
  public async changeOwnPassword(userId: string, keepSessionId: string, currentPassword: string, newPassword: string): Promise<void> {
    const em = this.database.fork();
    const user = await em.findOne(User, { id: userId }, { populate: ["passwordHash"] });
    if (user?.source !== "local" || (user.passwordHash ?? null) === null) {
      throw new ConflictError("This account has no password to change: it signs in through an identity provider or without a password.");
    }
    if (!(await this.hasher.verify(user.passwordHash ?? "", currentPassword))) {
      throw new VerificationFailedError("Your current password is wrong.");
    }
    await this.checkPassword(newPassword, user, userId);
    await em.nativeUpdate(User, { id: userId }, { passwordHash: await this.hasher.hash(newPassword), passwordChangeRequired: false, updatedAt: new Date() });
    await this.sessions.revokeOthers(userId, keepSessionId);
  }

  /** The password policy for a user (default + their groups' policies), or the default one for a new user. */
  public async policyFor(userId: string | undefined): Promise<EffectivePasswordPolicy> {
    const groups = userId === undefined
      ? new Set<string>()
      : await this.permissions.groupsOf({ kind: "user", userId, username: "", displayName: "", sessionId: "", sessionMethod: "local" });
    return this.policies.effective(this.database.fork(), groups);
  }

  public async delete(userId: string, actorId: string): Promise<void> {
    if (userId === actorId) {
      throw new ConflictError("You can't delete your own account.");
    }
    await this.requireUser(userId);
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      await em.nativeDelete(Preference, { owner: userId });
      await em.nativeDelete(User, { id: userId });
    });
  }

  public async resetMfa(userId: string): Promise<void> {
    await this.database.fork().nativeDelete(UserMfa, { user: userId });
  }

  /** Links an existing user to an IdP account, so signing in with it reaches this user. */
  public async linkIdentity(userId: string, providerId: string, subject: string): Promise<void> {
    await this.requireUser(userId);
    const em = this.database.fork();
    if ((await em.count(OidcProvider, { id: providerId })) === 0) {
      throw new NotFoundError("Unknown provider.");
    }
    try {
      await em.insert(UserIdentity, { id: randomUUID(), user: userId, provider: providerId, subject, lastLoginAt: null });
    } catch (error: unknown) {
      if (error instanceof UniqueConstraintViolationException) {
        throw new ConflictError("That IdP account is already linked to a user.");
      }
      throw error;
    }
  }

  public async unlinkIdentity(userId: string, identityId: string): Promise<void> {
    await this.database.fork().nativeDelete(UserIdentity, { id: identityId, user: userId });
  }

  /**
   * Re-checks a password the user just signed in with against their current policy, and records whether they
   * must change it. Returns true when a change is required.
   */
  public async recheckAtSignIn(userId: string, password: string, owner: PasswordOwner): Promise<boolean> {
    const required = PasswordPolicyService.check((await this.policyFor(userId)).policy, password, owner).length > 0;
    await this.database.fork().nativeUpdate(User, { id: userId }, { passwordChangeRequired: required });
    return required;
  }

  private async checkPassword(password: string, owner: PasswordOwner, userId: string | undefined): Promise<void> {
    const issues = PasswordPolicyService.check((await this.policyFor(userId)).policy, password, owner);
    if (issues.length > 0) {
      throw new InvalidInputError("The password doesn't meet the password policy.", issues);
    }
  }

  /**
   * Local users' emails are unique (ignoring case), so an email identifies at most one local account
   * (linking at single sign-on relies on that). IdP users may share an address with anyone.
   */
  /** Sets a user's address as confirmed (they opened a link sent to it), if no other local user has it meanwhile. */
  public async confirmEmail(userId: string, email: string): Promise<void> {
    await this.assertEmailFree(email, userId);
    await this.database.fork().nativeUpdate(User, { id: userId }, { email, emailVerifiedAt: new Date(), updatedAt: new Date() });
  }

  public async assertEmailFree(email: string | undefined, exceptUserId: string | undefined): Promise<void> {
    if (email === undefined) {
      return;
    }
    const locals = await this.database.fork().find(User, { source: "local", email: { $ne: null } });
    if (locals.some((user) => user.id !== exceptUserId && sameEmail(user.email, email))) {
      throw new ConflictError("Another local user already has that email address.", [{ path: "email", code: "duplicate" }]);
    }
  }

  private async requireUser(userId: string): Promise<User> {
    const user = await this.database.fork().findOne(User, { id: userId });
    if (user === null) {
      throw new NotFoundError("User not found.");
    }
    return user;
  }
}
