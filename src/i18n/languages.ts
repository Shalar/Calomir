/**
 * Purpose: The languages the interface is translated into, shared by the server and the browser.
 * Responsibilities: List supported languages, check a code, and pick the best one from a visitor's preferences.
 * Public APIs: SUPPORTED_LANGUAGES, LanguageCode, DEFAULT_LANGUAGE, isSupportedLanguage, supportedAmong,
 *              pickLanguage, parseAcceptLanguage, resolveLanguage, ResolvedLanguage, languageName
 * Dependencies: none (the frontend imports this file, so it must stay dependency-free)
 * Notes: Adding a language means a catalog in frontend/src/i18n/locales plus an entry here (docs/translations.md).
 *        Which language a visitor gets: their own choice, else their device's language if supported, else the
 *        instance default (Guest's language preference), else English.
 */
export const SUPPORTED_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "de", name: "Deutsch" },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];

export const DEFAULT_LANGUAGE: LanguageCode = "en";

export function isSupportedLanguage(value: unknown): value is LanguageCode {
  return SUPPORTED_LANGUAGES.some((language) => language.code === value);
}

/** The first supported language among `preferred` (exact tag, then its base: "de-AT" → "de"), if any. */
export function supportedAmong(preferred: readonly string[]): LanguageCode | undefined {
  for (const tag of preferred) {
    const lower = tag.trim().toLowerCase();
    const base = lower.split("-")[0] ?? "";
    const match = SUPPORTED_LANGUAGES.find((language) => language.code === lower) ?? SUPPORTED_LANGUAGES.find((language) => language.code === base);
    if (match !== undefined) {
      return match.code;
    }
  }
  return undefined;
}

/** The first supported language among `preferred`, else `fallback`. */
export function pickLanguage(preferred: readonly string[], fallback: LanguageCode = DEFAULT_LANGUAGE): LanguageCode {
  return supportedAmong(preferred) ?? fallback;
}

/** The language a visitor gets, and why: their own choice, their device's language, or the instance default. */
export interface ResolvedLanguage {
  readonly code: LanguageCode;
  readonly source: "chosen" | "device" | "default";
}

/**
 * Resolves `chosen` (null: Automatic) against the device's languages and the instance default. The one rule
 * used for the page, the interface and the Profile tab's explanation, so they can't disagree.
 */
export function resolveLanguage(chosen: unknown, device: readonly string[], fallback: unknown): ResolvedLanguage {
  if (isSupportedLanguage(chosen)) {
    return { code: chosen, source: "chosen" };
  }
  const fromDevice = supportedAmong(device);
  if (fromDevice !== undefined) {
    return { code: fromDevice, source: "device" };
  }
  return { code: isSupportedLanguage(fallback) ? fallback : DEFAULT_LANGUAGE, source: "default" };
}

/** A language's name, written in that language ("Deutsch"). */
export function languageName(code: LanguageCode): string {
  return SUPPORTED_LANGUAGES.find((language) => language.code === code)?.name ?? code;
}

/** Language tags from an Accept-Language header, most preferred first ("de-AT,de;q=0.9,en;q=0.5"). */
export function parseAcceptLanguage(header: string | undefined): string[] {
  if (header === undefined) {
    return [];
  }
  return header.slice(0, 512).split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((param) => /^\s*q=([0-9.]+)\s*$/.exec(param)?.[1]).find((value) => value !== undefined);
      return { tag: tag.trim(), weight: q === undefined ? 1 : Number(q), index };
    })
    .filter((entry) => entry.tag !== "" && entry.tag !== "*" && entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((entry) => entry.tag);
}
