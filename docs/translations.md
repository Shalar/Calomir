# Translations

> **Status:** preliminary. The navigation, header, sign-in page, the Account screen (Profile, Security, Appearance) and Settings are translated into **English** and **German** (Deutsch). The setup wizard, messages that come from the server, and the password strength checker's own hints are English for now.

## Choosing a language

Each user picks their language under **Account → Profile → Language**: a specific language, or *Automatic* (the default). The choice is saved with their account and applies at once, without a reload.

*Automatic*, and every visitor who isn't signed in, gets the device's language (the browser's `Accept-Language`) when Calomir has it, and otherwise the instance's **default language**, which administrators set in Settings → Appearance → Branding and defaults (English unless changed). Like the other defaults, it's stored as Guest's preference.

The server renders the page with the right `<html lang>`, so browsers, screen readers and spell checkers know the language from the first paint.

## How it works

- `src/i18n/languages.ts` lists the supported languages. It has no dependencies, so the server (to validate choices and read `Accept-Language`) and the browser (for the picker) share it.
- `frontend/src/i18n/locales/<code>.json` holds each language's text, nested by area (`shell`, `signin`, `account`, `security`, `appearance`, …). English (`en.json`) is the reference and the fallback for anything missing.
- The frontend uses [i18next](https://www.i18next.com/) with `react-i18next`: components call `t("account.profile")`. Keys are typed from `en.json`, so a key that doesn't exist fails the typecheck.
- Placeholders look like `{{name}}` and are filled in by the code (`t("home.welcome", { name })`). Text is escaped by React, so translations can't inject markup.

## Adding a language

1. Copy `frontend/src/i18n/locales/en.json` to `<code>.json` (for example `fr.json`) and translate every value. Keep the keys and every `{{placeholder}}` exactly as they are.
2. Add the language to `SUPPORTED_LANGUAGES` in `src/i18n/languages.ts`, with its name written in that language (`{ code: "fr", name: "Français" }`).
3. Import the catalog in `frontend/src/i18n/i18n.ts` and add it to `resources`.
4. Run `npm run check`. `test/unit/i18n-catalogs.test.ts` fails if a catalog is missing a key, has an extra one, has an empty string, uses different placeholders from English, or if a supported language has no catalog.

Permission titles and descriptions shown in Settings live under `permissions.*` (dots in a permission's name become `_`). `test/unit/permission-translations.test.ts` checks that every language has them and that the English ones match `src/permissions/permission-catalog.ts` word for word, so change both together.

## Translating more screens

Move a screen's text into `en.json` under a new area, replace the strings with `t("area.key")` (`useTranslation()` from `react-i18next`), and add the same keys to every other catalog. The test above tells you what's missing.
