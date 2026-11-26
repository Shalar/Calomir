/**
 * Purpose: Signs a user in with a local username and password.
 * Responsibilities: Throttle, verify the argon2 hash, refuse disabled or non-local accounts with one
 *                   generic message, and create the session.
 * Public APIs: LocalLoginService, LocalLoginResult
 * Dependencies: ../db, ./password-hasher, ./login-throttle, ./session-service
 * Notes: Stage 2 adds the identity-mode check (local login is off in IdP-only mode) and TOTP.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";
import { UnauthenticatedError } from "../errors/app-errors.js";
import { LoginThrottle } from "./login-throttle.js";
import { PasswordHasher } from "./password-hasher.js";
import { SessionService, type SessionClientInfo } from "./session-service.js";

export interface LocalLoginResult {
  readonly token: string;
  readonly user: User;
}

const WRONG_CREDENTIALS = "Wrong username or password.";

@Injectable()
export class LocalLoginService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(PasswordHasher) private readonly hasher: PasswordHasher,
    @Inject(LoginThrottle) private readonly throttle: LoginThrottle,
    @Inject(SessionService) private readonly sessions: SessionService,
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
    this.throttle.recordSuccess(username);
    return { token: await this.sessions.create(user.id, client), user };
  }

  private async dummy(password: string): Promise<false> {
    await this.hasher.verifyAgainstDummy(password);
    return false;
  }
}
