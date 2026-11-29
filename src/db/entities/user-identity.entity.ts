/**
 * Purpose: MikroORM entity linking a dashboard user to an account at an OIDC provider.
 * Responsibilities: Define calomir_user_identity, unique per (provider, subject).
 * Public APIs: UserIdentity, UserIdentitySchema
 * Dependencies: @mikro-orm/core defineEntity, ./user.entity, ./oidc-provider.entity
 * Notes: Once linked, users are matched by provider and `sub` only. Linking by email at first sign-in is opt-in
 *        per provider and needs a verified email (see IdpAccountSync).
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { OidcProvider } from "./oidc-provider.entity.js";
import { User } from "./user.entity.js";

export const UserIdentitySchema = defineEntity({
  name: "UserIdentity",
  tableName: "calomir_user_identity",
  uniques: [{ properties: ["provider", "subject"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    provider: () => p.manyToOne(OidcProvider).mapToPk().deleteRule("cascade"),
    subject: p.string().length(255),
    lastLoginAt: p.datetime().nullable(),
  },
});

export class UserIdentity extends UserIdentitySchema.class {}
UserIdentitySchema.setClass(UserIdentity);
