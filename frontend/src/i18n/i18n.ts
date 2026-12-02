/**
 * Purpose: The browser's translation setup.
 * Responsibilities: Initialise i18next with the bundled catalogs, start in the language the server rendered into
 *                   <html lang>, and follow the visitor's language: their own choice, else the device's language
 *                   if supported, else the instance default (keeping <html lang> in step).
 * Public APIs: i18n (the i18next instance), useLanguageFollower, deviceLanguage
 * Dependencies: i18next, react-i18next, ./locales/*.json, ../../../src/i18n/languages (shared with the server)
 * Notes: The shell, sign-in, Account and Settings are translated; the setup wizard and the server's error messages
 *        are English for now. English is the fallback for any missing key.
 */
import i18next from "i18next";
import { useEffect } from "react";
import { initReactI18next } from "react-i18next";
import { DEFAULT_LANGUAGE, isSupportedLanguage, supportedAmong, type LanguageCode } from "../../../src/i18n/languages.js";
import de from "./locales/de.json" with { type: "json" };
import en from "./locales/en.json" with { type: "json" };

/** The device's (browser's) language, if Calomir supports it. */
export function deviceLanguage(): LanguageCode | undefined {
  if (typeof navigator === "undefined") {
    return undefined;
  }
  return supportedAmong(navigator.languages.length > 0 ? navigator.languages : [navigator.language]);
}

// Outside a browser (unit tests of modules that import this one) there's no page language: use the default.
const rendered = typeof document === "undefined" ? "" : document.documentElement.lang;

export const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, de: { translation: de } },
  lng: isSupportedLanguage(rendered) ? rendered : deviceLanguage() ?? DEFAULT_LANGUAGE,
  fallbackLng: DEFAULT_LANGUAGE,
  // React escapes text itself.
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** Follows `chosen` (the user's own language), else the device's language, else `fallback` (the instance default). */
export function useLanguageFollower(chosen: string | null | undefined, fallback: string | undefined): void {
  useEffect(() => {
    if (fallback === undefined && !isSupportedLanguage(chosen)) {
      return; // Not loaded yet: keep the language the server rendered.
    }
    const language = isSupportedLanguage(chosen) ? chosen : deviceLanguage() ?? (isSupportedLanguage(fallback) ? fallback : DEFAULT_LANGUAGE);
    document.documentElement.lang = language;
    if (i18n.language !== language) {
      void i18n.changeLanguage(language);
    }
  }, [chosen, fallback]);
}
