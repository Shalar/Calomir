/**
 * Purpose: MikroORM entity for a sign-in that passed the password and still needs a second factor or
 *          a recovery confirmation.
 * Responsibilities: Define calomir_login_challenge: hashed challenge token, user, attempts, expiry.
 * Public APIs: LoginChallenge, LoginChallengeSchema, ChallengeKind
 * Dependencies: @mikro-orm/core defineEntity, ./user.entity
 * Notes: Also stores host-issued recovery tokens (kind "recovery"), which are single use and short-lived.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";

export type ChallengeKind = "mfa" | "recovery";

export const LoginChallengeSchema = defineEntity({
  name: "LoginChallenge",
  tableName: "calomir_login_challenge",
  properties: {
    id: p.string().length(64).primary(),
    kind: p.string().length(16).$type<ChallengeKind>(),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade"),
    attempts: p.integer().default(0),
    expiresAt: p.datetime().index(),
  },
});

export class LoginChallenge extends LoginChallengeSchema.class {}
LoginChallengeSchema.setClass(LoginChallenge);
