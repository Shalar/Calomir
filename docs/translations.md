# Translations

> **Status:** Calomir is translated into **English** and **German** (Deutsch).

## What is translated

- **The dashboard:** the navigation, header, Home, opened apps (including the message for sites that can't be framed), the About dialog, and the "server isn't answering" page.
- **Signing in:** the sign-in page, the "Before you continue" screen (a required password change or two-factor setup), and two-factor sign-in.
- **Account and Settings:** every tab and dialog.
- **Form errors** in Settings and Account dialogs: the server sends a code for each field (see [Form errors](#form-errors)), and the interface shows it in the user's language.
- **The calendar widget:** its text, dates and times, and the first day of the week. Widgets get the viewer's language when they start (`locale` in the widget SDK's init message) and reload when it changes.

## What is still English

- **The setup wizard**, which runs before anyone has chosen a language.
- **Other messages from the server**, for example "That username is taken." or a password policy's rules. They appear at the top of a form when the server can't tie them to a field.
- **The password strength checker's own hints** (from zxcvbn-ts).
- **Names that are the same in every language:** product names, icon set names, licences and example addresses.

## Choosing a language

Each user picks their language under **Account → Profile → Language**: a specific language, or *Automatic* (the default). The choice is saved with their account and applies at once, without a reload, in every Calomir tab open in that browser. The *Automatic* option says what it gives on this device and why, for example "Automatic: Deutsch (your device's language)". A device that lists German before English gets German.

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

## Form errors

When the server refuses a form, its error lists each field it concerns, as `{ path, code, limit? }`:

| Code | Meaning |
|---|---|
| `required` | missing or empty |
| `too_short`, `too_long` | text or list length (`limit` is the bound) |
| `too_small`, `too_big` | a number (`limit` is the bound) |
| `invalid_url`, `invalid_email`, `invalid_format` | text of the wrong shape |
| `invalid_choice` | not one of the allowed values |
| `unknown_field` | not expected here |
| `duplicate` | already used (a name or key) |
| `invalid` | anything else |

The default wording of each code is under `errors.field.*`, and forms can use their own wording ("Enter a name for this service."). Messages that aren't shown next to a field name it from `errors.fieldNames.*`.

## Keeping it translated

`test/unit/no-literal-text.test.ts` checks every `.tsx` file in `frontend/src` and `widgets/`. It fails on literal text in JSX and on literal `aria-label`, `title`, `placeholder` or `alt` values. Some text is allowed:

- text inside `<code>`;
- example addresses (`https://…`);
- a short list of names that are the same in every language;
- `frontend/src/setup/`, which stays English.

To translate a screen, move its text into `en.json` under a new area. Replace the strings with `t("area.key")` (`useTranslation()` from `react-i18next`), or `<Trans>` for text with links, and add the same keys to every other catalog. `i18n-catalogs.test.ts` tells you what's missing.

Keep this page in step: when a screen moves from "still English" to translated, update the lists above.
