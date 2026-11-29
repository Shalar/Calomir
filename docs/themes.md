# Themes

> **Status:** themes are partly built. Calomir ships one theme, **Calomir**, and everything is drawn from it, but you can't choose a theme or switch modes yet. Choosing themes, light/dark switching, installing themes and branding arrive in **stage 4**. This page describes what works now and what's planned, so theme authors can prepare.

## What a theme is

A theme is a set of named design **tokens** (colours, shadows, corner radii, and a couple of choices) with a value for each **mode**. Calomir's interface uses only these tokens, never hard-coded colours, so a theme restyles everything: the shell, the settings screens, the sign-in page and the setup wizard.

Themes are JSON files in the [Design Tokens (DTCG)](https://www.designtokens.org/) format, read and validated by `@diademwom/theme-engine`. A theme can't contain scripts or CSS; Calomir builds the CSS itself from the validated values.

## What works now

- **The built-in Calomir theme** (`src/themes/builtin/calomir.theme.json`), with **dark** and **light** modes taken from Calomir V2's palettes. It's protected and can't be removed or replaced.
- **Dark mode** is used everywhere for now.
- **No flash of the wrong colours.** The server puts the theme's CSS and `data-theme` / `data-mode` attributes into the page before it's sent, so the first paint already has the right colours.
- **Safe fallback.** An unknown theme or mode falls back to Calomir dark.
- **Checked contrast.** A theme must keep text readable: the engine checks these pairs and refuses a theme that fails them:
  - primary text on the page background and on surfaces,
  - secondary and muted text on surfaces,
  - text on the accent colour (buttons).

## Tokens

Every theme provides all of these, for every mode. In CSS they appear as custom properties, for example `color.surface-raised` → `--color-surface-raised`.

| Token | Used for |
|---|---|
| `color.background` | Page background |
| `color.surface`, `color.surface-strong`, `color.surface-raised` | Cards and panels; inputs and hover states; header bar and menus |
| `color.border-subtle`, `color.border-strong` | Dividers and outlines; input borders |
| `color.text-primary`, `color.text-secondary`, `color.text-muted` | Main text; labels; hints |
| `color.accent`, `color.accent-soft`, `color.on-accent` | Buttons and links; selected items; text on buttons |
| `color.focus` | Keyboard focus ring |
| `color.overlay` | Behind dialogs |
| `color.danger`, `color.warning`, `color.success`, `color.info` (each with a `-soft` variant) | Errors, warnings, success and information, with their tinted backgrounds |
| `shadow.raised` | Raised cards |
| `radius.card`, `radius.control` | Corner rounding of cards; of buttons and inputs |
| `scheme` | `light` or `dark`: tells the browser which built-in controls and scrollbars to use |
| `brand.logo` | Which logo variant suits the theme: `color`, `light` or `dark` |

Adding a token later means every installed theme must provide it, so the list changes rarely and deliberately.

## Planned for stage 4

- **Your choice of theme and mode.** Each user picks a theme and light, dark or "follow my system". This is the only per-user customization; everything else is set for the whole instance.
- **Installing themes.** Only administrators can install or remove themes. Calomir validates each one (all tokens present, types correct, contrast passing) before it can be used, and explains any problem.
- **Branding.** An instance-wide name and wordmark/logo, shown in the header and on the sign-in page, chosen to suit the theme (`brand.logo`).
- **The theme engine package.** The built-in theme already loads through `@diademwom/theme-engine`; stage 4 builds theme selection and installation on top of it.

## Writing a theme (preview)

Start from a copy of `src/themes/builtin/calomir.theme.json`: give it a new `name`, change the values, and keep every token. Colours use DTCG's colour object (`colorSpace`, `components`, `alpha`). The `base` set holds the default (dark) values, and the `mode` modifier's `light` context overrides the tokens that differ in light mode; `resolutionOrder` applies them in that order. Until stage 4 adds installation, a theme can only be tried by replacing the built-in file in a development build.
