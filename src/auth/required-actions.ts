/**
 * Purpose: Works out what a signed-in user must do before they can use the dashboard.
 * Responsibilities: "changePassword" when their password no longer meets their policy (found at sign-in),
 *                   "setUpMfa" when their policy requires two-factor sign-in and they haven't set it up;
 *                   with the groups whose policies caused it.
 * Public APIs: RequiredActionsService, RequiredActions, RequiredAction
 * Dependencies: @nestjs/common, ../db, ./user-admin.service, ./mfa.service, ../permissions/principal
 * Notes: Only local password sessions are held to this. Single sign-on users follow their identity provider's
 *        rules; recovery and single-user sessions are emergency or opt-in paths and are left alone.
 *        The global guard blocks every other route while an action is pending (see AllowWhileActionsPending).
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";
import type { Principal } from "../permissions/principal.js";
import { MfaService } from "./mfa.service.js";
import { UserAdminService } from "./user-admin.service.js";

export type RequiredAction = "changePassword" | "setUpMfa";

export interface RequiredActions {
  readonly actions: readonly RequiredAction[];
  /** Groups whose policies are stricter than the default (to explain why). */
  readonly fromGroups: readonly string[];
}

const NONE: RequiredActions = Object.freeze({ actions: [], fromGroups: [] });

@Injectable()
export class RequiredActionsService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(UserAdminService) private readonly users: UserAdminService,
    @Inject(MfaService) private readonly mfa: MfaService,
  ) {}

  public async for(principal: Principal): Promise<RequiredActions> {
    if (principal.kind !== "user" || principal.sessionMethod !== "local") {
      return NONE;
    }
    const user = await this.database.fork().findOne(User, { id: principal.userId });
    if (user === null) {
      return NONE;
    }
    const effective = await this.users.policyFor(principal.userId);
    const actions: RequiredAction[] = [];
    if (user.passwordChangeRequired) {
      actions.push("changePassword");
    }
    if (effective.policy.requireMfa && !(await this.mfa.isEnabled(principal.userId))) {
      actions.push("setUpMfa");
    }
    return actions.length === 0 ? NONE : { actions, fromGroups: effective.fromGroups };
  }
}
