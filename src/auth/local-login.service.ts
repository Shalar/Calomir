/**
 * Purpose: Signs a user in with a local username and password, then a TOTP code if they enrolled one.
 * Responsibilities: In single-sign-on-only mode, accept local passwords only from Full administrators (a break-glass
 *                   door, reached through /signin?local), throttle, verify the argon2 hash, refuse
 *                   disabled or non-local accounts with one generic message, re-check the password against
 *                   the user's current policy (flagging a required change), and either open the session or
 *                   hand back an MFA challenge.
 * Public APIs: LocalLoginService, LocalLoginResult
 * Dependencies: ../db, ./password-hasher, ./login-throttle, ./session-service, ./mfa.service,
 *               ./login-challenge.service, ./identity-mode, ./user-admin.service
 * Notes: The MFA step reuses the same throttle and counts attempts per challenge. The administrator check runs after
 *        the password is verified, so it never tells a stranger which usernames are administrators.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";
import { ForbiddenError, UnauthenticatedError } from "../errors/app-errors.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { IdentityModeStore } from "./identity-mode.js";
import { CHALLENGE_LIMITS, LoginChallengeService } from "./login-challenge.service.js";
import { LoginThrottle } from "./login-throttle.js";
import { MfaService } from "./mfa.service.js";
import { PasswordHasher } from "./password-hasher.js";
import { SessionService, type SessionClientInfo } from "./session-service.js";
import { UserAdminService } from "./user-admin.service.js";

export type LocalLoginResult =
  | { readonly kind: "session"; readonly token: string; readonly user: User; readonly breakGlass: boolean }
  | { readonly kind: "mfa"; readonly challenge: string; readonly user: User };

const WRONG_CREDENTIALS = "Wrong username or password.";

@Injectable()
export class LocalLoginService {
  private readonly modes = new IdentityModeStore();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(PasswordHasher) private readonly hasher: PasswordHasher,
    @Inject(LoginThrottle) private readonly throttle: LoginThrottle,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(LoginChallengeService) private readonly challenges: LoginChallengeService,
    @Inject(UserAdminService) private readonly users: UserAdminService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
  ) {}

  public async login(username: string, password: string, client: SessionClientInfo): Promise<LocalLoginResult> {
    this.throttle.assertAllowed(username, client.ipAddress);
    const user = await this.database.fork().findOne(User, { username }, { populate: ["passwordHash"] });
    const hash = user?.passwordHash ?? null;
    const eligible = user !== null && hash !== null && !user.disabled && user.source === "local";
    const valid = eligible ? await this.hasher.verify(hash, password) : await this.dummy(password);
    if (!valid || user === null) {
      this.throttle.recordFailure(username, client.ipAddress);
      throw new UnauthenticatedError(WRONG_CREDENTIALS);
    }
    const breakGlass = await this.assertMayUseLocalPassword(user);
    // The policy may have changed (or the user joined a stricter group) since the password was set.
    await this.users.recheckAtSignIn(user.id, password, user);
    if (await this.mfa.isEnabled(user.id)) {
      return { kind: "mfa", challenge: await this.challenges.issue("mfa", user.id, CHALLENGE_LIMITS.mfaLifetimeMs), user };
    }
    this.throttle.recordSuccess(username);
    return { kind: "session", token: await this.sessions.create(user.id, client), user, breakGlass };
  }

  public async completeMfa(challenge: string, code: string, client: SessionClientInfo): Promise<{ token: string; user: User; breakGlass: boolean }> {
    // Taking the attempt first (one atomic update) keeps parallel guesses within the limit.
    const userId = await this.challenges.takeAttempt("mfa", challenge);
    if (userId === undefined) {
      throw new UnauthenticatedError("The sign-in attempt expired. Start again.");
    }
    const user = await this.database.fork().findOneOrFail(User, { id: userId });
    this.throttle.assertAllowed(user.username, client.ipAddress);
    if (!(await this.mfa.verifyForSignIn(userId, code))) {
      this.throttle.recordFailure(user.username, client.ipAddress);
      throw new UnauthenticatedError("That code isn't right.");
    }
    if (!(await this.challenges.consume(challenge)) || user.disabled) {
      throw new UnauthenticatedError("The sign-in attempt expired. Start again.");
    }
    // The mode may have changed since the password step.
    const breakGlass = await this.assertMayUseLocalPassword(user);
    this.throttle.recordSuccess(user.username);
    return { token: await this.sessions.create(user.id, client), user, breakGlass };
  }

  /**
   * In single-sign-on-only mode only Full administrators may use a local password: the break-glass way in when the
   * provider is broken. Returns true for such a sign-in (it's audited as one); throws for anyone else in that mode.
   */
  private async assertMayUseLocalPassword(user: User): Promise<boolean> {
    if ((await this.modes.read(this.database.fork())) !== "idp") {
      return false;
    }
    const effective = await this.permissions.effectiveFor({ kind: "user", userId: user.id, username: user.username, displayName: user.displayName, sessionId: "", sessionMethod: "local" });
    if (!effective.has(Permissions.systemAdmin)) {
      throw new ForbiddenError("Local sign-in is turned off. Sign in with your identity provider.");
    }
    return true;
  }

  private async dummy(password: string): Promise<false> {
    await this.hasher.verifyAgainstDummy(password);
    return false;
  }
}
