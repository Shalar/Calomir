/**
 * Purpose: Every preference Calomir knows: its key, how its value is validated, and its built-in default.
 * Responsibilities: One place to add a preference; types for the full set of values.
 * Public APIs: PREFERENCES, PreferenceKey, PreferenceValues, PREFERENCE_KEYS, BUILTIN_PREFERENCES
 * Dependencies: zod, ../themes/theme-catalog, ../themes/card-glass, ../i18n/languages
 * Notes: A value is looked up as: the user's own, else Guest's (the instance defaults admins set), else the
 *        built-in default here. Language is special at the edges: a visitor's device language (when supported)
 *        comes before Guest's, which is the fallback (see PreferenceService and src/i18n/languages).
 */
import { z } from "zod";
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES, type LanguageCode } from "../i18n/languages.js";
import { CARD_CHOICES, isCardOpacity, type CardChoice } from "../themes/card-glass.js";
import { DEFAULT_MODE, DEFAULT_THEME, MODE_CHOICES, THEME_NAME, type ModeChoice } from "../themes/theme-catalog.js";

const languageCodes = SUPPORTED_LANGUAGES.map((language) => language.code) as [LanguageCode, ...LanguageCode[]];

export const PREFERENCES = {
  theme: { schema: z.string().regex(THEME_NAME, "Theme names use lowercase letters, digits, - and _ (up to 64)."), builtin: DEFAULT_THEME },
  mode: { schema: z.enum(MODE_CHOICES), builtin: DEFAULT_MODE as ModeChoice },
  language: { schema: z.enum(languageCodes), builtin: DEFAULT_LANGUAGE },
  /** Show apps' up/down badges on menu icons (only for those with menu.status). */
  menuStatus: { schema: z.boolean(), builtin: true },
  /** Cards: the theme's own (solid or glass), or solid, tinted glass or frosted glass whatever the theme. */
  card: { schema: z.enum(CARD_CHOICES), builtin: "theme" as CardChoice },
  /** Glass cards' opacity in percent (60 to 100 in steps of 5); null means the theme's own. */
  cardOpacity: { schema: z.number().refine(isCardOpacity, "Pick an opacity from 60 to 100 in steps of 5."), builtin: null as number | null },
} as const;

export type PreferenceKey = keyof typeof PREFERENCES;

export interface PreferenceValues {
  readonly theme: string;
  readonly mode: ModeChoice;
  readonly language: LanguageCode;
  readonly menuStatus: boolean;
  readonly card: CardChoice;
  readonly cardOpacity: number | null;
}

export const PREFERENCE_KEYS = Object.keys(PREFERENCES) as PreferenceKey[];

export const BUILTIN_PREFERENCES: PreferenceValues = Object.freeze({
  theme: PREFERENCES.theme.builtin,
  mode: PREFERENCES.mode.builtin,
  language: PREFERENCES.language.builtin,
  menuStatus: PREFERENCES.menuStatus.builtin,
  card: PREFERENCES.card.builtin,
  cardOpacity: PREFERENCES.cardOpacity.builtin,
});
