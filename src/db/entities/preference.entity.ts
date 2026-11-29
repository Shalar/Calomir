/**
 * Purpose: MikroORM entity for preferences (theme, mode, language, and more later), per user and for Guest.
 * Responsibilities: Define calomir_preference: one row per owner and preference key, with a JSON value.
 * Public APIs: Preference, PreferenceSchema, GUEST_PREFERENCE_OWNER
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: The owner is a user's id, or "guest". Guest's preferences are the instance defaults: a user without a
 *        value gets Guest's, then the built-in default (src/preferences/preference-catalog). Values are validated
 *        with each key's zod schema on every read and write. A user's rows are deleted with the user.
 */
import { defineEntity, p } from "@mikro-orm/core";

/** Owner of the instance-wide defaults (signed-out visitors' own preferences). User ids are UUIDs, so no clash. */
export const GUEST_PREFERENCE_OWNER = "guest";

export const PreferenceSchema = defineEntity({
  name: "Preference",
  tableName: "calomir_preference",
  properties: {
    owner: p.string().length(64).primary(),
    key: p.string().length(64).primary(),
    value: p.json<unknown>(),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});

export class Preference extends PreferenceSchema.class {}
PreferenceSchema.setClass(Preference);
