/**
 * Purpose: MikroORM entity for dashboard users (local and, from stage 2, OIDC).
 * Responsibilities: Define the calomir_user table.
 * Public APIs: User, UserSchema, UserSource
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: Preferences (theme, mode, language) live in calomir_preference, not here.
 *        passwordHash is null for passwordless accounts (OIDC users, or the single-user admin).
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";

export type UserSource = "local" | "oidc";

export const UserSchema = defineEntity({
  name: "User",
  tableName: "calomir_user",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    username: p.string().length(128).unique(),
    displayName: p.string().length(256),
    email: p.string().length(320).nullable(),
    /** When the user proved they receive mail at `email` (a link sent to it); null until then, and after it changes. */
    emailVerifiedAt: p.datetime().nullable(),
    passwordHash: p.text().nullable().lazy(),
    source: p.string().length(16).$type<UserSource>().default("local"),
    disabled: p.boolean().default(false),
    /** Set at sign-in when the password no longer meets the user's policy; cleared when it's changed. */
    passwordChangeRequired: p.boolean().default(false),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});

export class User extends UserSchema.class {}
UserSchema.setClass(User);
