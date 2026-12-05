/**
 * Purpose: Shapes for the instance's look: branding (name, logo) and the admin form that also sets the defaults.
 * Responsibilities: The stored branding schema, the admin input schema, user appearance input, theme install input.
 * Public APIs: Branding, brandingSchema, DEFAULT_BRANDING, BRANDING_KEY, AppearanceSettings, appearanceSettingsSchema,
 *              userAppearanceSchema, UserAppearanceInput, themeInstallSchema, themeBundleSchema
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

/**
 * A user's own choice. null means "use the default" (the instance's theme and mode, the theme's cards); a field
 * that's left out stays as it is, so the theme, mode and card controls can each save on their own.
 */
export const userAppearanceSchema = z.object({
  theme: PREFERENCES.theme.schema.nullable().optional(),
  mode: PREFERENCES.mode.schema.nullable().optional(),
  card: PREFERENCES.card.schema.nullable().optional(),
  cardOpacity: PREFERENCES.cardOpacity.schema.nullable().optional(),
}).strict();

export type UserAppearanceInput = z.infer<typeof userAppearanceSchema>;

export const themeInstallSchema = z.object({
  name: PREFERENCES.theme.schema,
  document: z.unknown(),
}).strict();

/** A theme bundle upload: the .zip as base64 (theme-engine allows up to 6 MiB, about 8.4 MB as base64). */
export const themeBundleSchema = z.object({
  name: PREFERENCES.theme.schema,
  data: z.base64().max(8_400_000),
}).strict();
