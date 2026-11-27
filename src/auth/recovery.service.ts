/**
 * Purpose: Host-side recovery when the IdP is unavailable: a one-time, time-limited admin sign-in.
 * Responsibilities: Issue a recovery token for an admin (called only by the CLI on the host), and redeem
 *                   it for a short recovery session.
 * Public APIs: RecoveryService, RecoveryTarget
 * Dependencies: ../db, ./login-challenge.service, ./session-service, ../permissions/permission-resolver
 * Notes: There is no hidden login route: the redeem route only accepts tokens that exist in the database,
 *        and only someone with shell access to the host can create one.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { GroupMember, User } from "../db/entities/index.js";
import { NotFoundError, UnauthenticatedError } from "../errors/app-errors.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { BUILTIN_GROUP_KEYS, BuiltinGroups } from "../system/builtin-groups.js";
import { CHALLENGE_LIMITS, LoginChallengeService } from "./login-challenge.service.js";
import { SessionService, type SessionClientInfo } from "./session-service.js";

export interface RecoveryTarget {
  readonly userId: string;
  readonly username: string;
}

@Injectable()
export class RecoveryService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(LoginChallengeService) private readonly challenges: LoginChallengeService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
  ) {}

  /** Picks the named admin, or the oldest enabled direct member of administrators (normally the setup admin). */
  public async findAdmin(username: string | undefined): Promise<RecoveryTarget> {
    const em = this.database.fork();
    let user: User | null;
    if (username === undefined) {
      const administrators = await new BuiltinGroups().idOf(em, BUILTIN_GROUP_KEYS.administrators);
      const members = await em.find(GroupMember, { group: administrators });
      user = members.length === 0
        ? null
        : await em.findOne(User, { id: { $in: members.map((member) => member.user) }, disabled: false }, { orderBy: { createdAt: "asc" } });
    } else {
      user = await em.findOne(User, { username });
    }
    if (user === null || user.disabled) {
      throw new NotFoundError("No enabled administrator found. Pass --user with an admin's username.");
    }
    const effective = await this.permissions.effectiveFor({ kind: "user", userId: user.id, username: user.username, displayName: user.displayName, sessionId: "", sessionMethod: "recovery" });
    if (!effective.has(Permissions.systemAdmin)) {
      throw new NotFoundError(`${user.username} is not an administrator.`);
    }
    return { userId: user.id, username: user.username };
  }

  public async issue(target: RecoveryTarget): Promise<string> {
    return this.challenges.issue("recovery", target.userId, CHALLENGE_LIMITS.recoveryLifetimeMs);
  }

  public async redeem(token: string, client: SessionClientInfo): Promise<{ token: string; userId: string }> {
    const userId = await this.challenges.peek("recovery", token);
    if (userId === undefined || !(await this.challenges.consume(token))) {
      throw new UnauthenticatedError("This recovery link is invalid, expired or already used.");
    }
    return { token: await this.sessions.create(userId, client, { method: "recovery" }), userId };
  }
}
