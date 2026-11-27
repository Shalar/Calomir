/**
 * Purpose: Admin operations on user accounts.
 * Responsibilities: List users with their groups and sign-in methods; create local users (not in IdP-only
 *                   mode); edit, disable, delete; reset passwords and MFA; link or unlink IdP identities.
 * Public APIs: UserAdminService, UserView, NewLocalUser
 * Dependencies: ../db, ./password-hasher, ./password-policy, ./session-service, ./identity-mode, ../permissions/authz-version
 * Notes: Disabling or deleting ends the user's sessions. Admins can't disable or delete themselves.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { UniqueConstraintViolationException } from "@mikro-orm/core";
import { DatabaseHandle } from "../db/database-handle.js";
import { GroupMember, OidcProvider, User, UserIdentity, UserMfa } from "../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError } from "../errors/app-errors.js";
import { AuthzVersion } from "../permissions/authz-version.js";
import { IdentityModeStore } from "./identity-mode.js";
import { PasswordHasher } from "./password-hasher.js";
import { PasswordPolicyService } from "./password-policy.js";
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
  ) {}

  public async list(): Promise<UserView[]> {
    const em = this.database.fork();
    const [users, members, identities, factors] = await Promise.all([
      em.find(User, {}, { orderBy: { username: "asc" }, populate: ["passwordHash"] }),
      em.find(GroupMember, {}),
      em.find(UserIdentity, {}),
      em.find(UserMfa, { confirmedAt: { $ne: null } }),
    ]);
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
    }));
  }

  public async createLocal(input: NewLocalUser): Promise<string> {
    const em = this.database.fork();
    if ((await this.modes.read(em)) === "idp") {
      throw new ConflictError("In IdP-only mode, users are created when they first sign in.");
    }
    await this.checkPassword(input.password, input.username);
    const id = randomUUID();
    const now = new Date();
    try {
      await em.insert(User, {
        id, username: input.username, displayName: input.displayName, email: input.email ?? null,
        passwordHash: await this.hasher.hash(input.password), source: "local", disabled: false, createdAt: now, updatedAt: now,
      });
    } catch (error: unknown) {
      if (error instanceof UniqueConstraintViolationException) {
        throw new ConflictError("That username is taken.");
      }
      throw error;
    }
    return id;
  }

  public async update(userId: string, changes: { readonly displayName?: string | undefined; readonly email?: string | null | undefined; readonly disabled?: boolean | undefined }, actorId: string): Promise<void> {
    await this.requireUser(userId);
    if (changes.disabled === true && userId === actorId) {
      throw new ConflictError("You can't disable your own account.");
    }
    await this.database.fork().nativeUpdate(User, { id: userId }, {
      ...(changes.displayName === undefined ? {} : { displayName: changes.displayName }),
      ...(changes.email === undefined ? {} : { email: changes.email }),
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
    await this.checkPassword(password, user.username);
    await this.database.fork().nativeUpdate(User, { id: userId }, { passwordHash: await this.hasher.hash(password), updatedAt: new Date() });
    await this.sessions.revokeAllFor(userId);
  }

  public async delete(userId: string, actorId: string): Promise<void> {
    if (userId === actorId) {
      throw new ConflictError("You can't delete your own account.");
    }
    await this.requireUser(userId);
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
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

  private async checkPassword(password: string, username: string): Promise<void> {
    const issues = PasswordPolicyService.check(await this.policies.load(this.database.fork()), password, username);
    if (issues.length > 0) {
      throw new InvalidInputError("The password doesn't meet the password policy.", issues);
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
