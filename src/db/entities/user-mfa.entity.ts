/**
 * Purpose: MikroORM entity for a local user's TOTP second factor.
 * Responsibilities: Define calomir_user_mfa: encrypted secret, confirmation time, hashed recovery codes.
 * Public APIs: UserMfa, UserMfaSchema
 * Dependencies: @mikro-orm/core defineEntity, ./user.entity
 * Notes: confirmedAt is null while enrolment is pending; only confirmed factors are enforced.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";

export const UserMfaSchema = defineEntity({
  name: "UserMfa",
  tableName: "calomir_user_mfa",
  properties: {
    user: () => p.oneToOne(User).mapToPk().primary().deleteRule("cascade"),
    secretCiphertext: p.text(),
    confirmedAt: p.datetime().nullable(),
    recoveryCodeHashes: p.json<string[]>(),
    lastUsedStep: p.integer().nullable(),
  },
});

export class UserMfa extends UserMfaSchema.class {}
UserMfaSchema.setClass(UserMfa);
