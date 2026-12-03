/**
 * Purpose: Shapes for the instance's look: branding (name, logo) and the admin form that also sets the defaults.
 * Responsibilities: The stored branding schema, the admin input schema, user appearance input, theme install input.
 * Public APIs: Branding, brandingSchema, DEFAULT_BRANDING, BRANDING_KEY, AppearanceSettings, appearanceSettingsSchema,
 *              userAppearanceSchema, themeInstallSchema, themeBundleSchema
 * Dependencies: zod, ../preferences/preference-catalog
 * Notes: Branding is an instance setting (system state). The default theme, mode and language are Guest's
 *        preferences (src/preferences): admins edit them here as "defaults". The logo is an icon resolver string
 *        (like menu icons); null means the Calomir logo.
 */
import { z } from "zod";
import { PREFERENCES } from "../preferences/preference-catalog.js";

export const BRANDING_KEY = "appearance.branding";

/** Stored branding. Unknown fields are dropped on read. */
export const brandingSchema = z.object({
  instanceName: z.string().trim().min(1, "Enter a name.").max(64),
  logo: z.string().trim().min(1).max(256).nullable(),
});

export type Branding = z.infer<typeof brandingSchema>;

export const DEFAULT_BRANDING: Branding = Object.freeze({ instanceName: "Calomir", logo: null });

/** Settings → Appearance → Branding and defaults: branding plus the instance defaults (Guest's preferences). */
export const appearanceSettingsSchema = brandingSchema.extend({
  defaultTheme: PREFERENCES.theme.schema,
  defaultMode: PREFERENCES.mode.schema,
  defaultLanguage: PREFERENCES.language.schema,
}).strict();

export type AppearanceSettings = z.infer<typeof appearanceSettingsSchema>;

/** A user's own choice; null for either means "use the instance default". */
export const userAppearanceSchema = z.object({
  theme: PREFERENCES.theme.schema.nullable(),
  mode: PREFERENCES.mode.schema.nullable(),
}).strict();

export const themeInstallSchema = z.object({
  name: PREFERENCES.theme.schema,
  document: z.unknown(),
}).strict();

/** A theme bundle upload: the .zip as base64 (theme-engine allows up to 3 MiB, about 4.1 MB as base64). */
export const themeBundleSchema = z.object({
  name: PREFERENCES.theme.schema,
  data: z.base64().max(4_200_000),
}).strict();
