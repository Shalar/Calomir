# Themes and branding

Calomir's look comes from **themes**. Each user picks their own theme and mode; administrators set the instance's name, logo and defaults, and install extra themes. A user's theme is the only thing users customize for themselves; everything else is set for the whole instance.

## Choosing your theme

Open the menu under your name (top right) → **Account** → **Appearance**:

- **Theme:** any installed theme, or *Instance default* (whatever the administrators chose, which follows their changes).
- **Mode:** *Dark*, *Light*, *Follow my device* (your system's light or dark setting, switching live when it changes), or *Instance default*. A mode the theme doesn't have is greyed out.

Your choice applies at once and is saved with your account, so it follows you to every browser. Visitors who aren't signed in get the instance defaults.

**No flash of the wrong colours.** The server writes your theme's CSS and `data-theme` / `data-mode` into the page before sending it, so the first paint is already right, including *Follow my device* (done with a `prefers-color-scheme` media query, no script needed).

## Branding and defaults (administrators)

The defaults are stored as the preferences of **Guest** (signed-out visitors). Every user's own preferences fall back to Guest's, and Guest's to the built-in values. Guests can't change their own preferences, and Guest can't be deleted; only administrators change the defaults, here.

**Settings → Appearance** needs the *Manage appearance* permission (`appearance.manage`; see [permissions.md](permissions.md)):

| Setting | What it does |
|---|---|
| Name | Shown in the header, above the sign-in form and as the browser tab's title. Default "Calomir". |
| Logo | An icon string, as for menu items (for example `mdi-home-heart`, `hl-homarr`, `fa-star`; see [icons.md](icons.md)). Empty means the Calomir logo, in the variant the current theme asks for (`brand.logo`). Icons from other sites are fetched once by the server and served from its cache. |
| Default theme | For visitors and users who haven't chosen. |
| Default language | For visitors and users who haven't chosen, when their device's language isn't one Calomir has (see [translations.md](translations.md)). |
| Default mode | Dark, Light or *Follow the visitor's device*. |

Every change is recorded in the audit log.

## Installing themes (administrators)

In Settings → Appearance → Themes → **Install a theme**, choose a theme file (or paste it) and give it a name (lowercase letters, digits, `-` and `_`). **Check** runs every check and shows a preview of each mode, or lists every problem with where it is in the file. **Install** stores it; installing under an existing name replaces that theme, and users who chose it keep it.

Calomir treats every theme as untrusted, even one an administrator installs without reading:

- A theme is data only: design tokens in JSON. It can't contain scripts, CSS, URLs or anything that loads; Calomir builds the CSS itself from validated values, with `@diademwom/theme-engine`.
- It must provide **every** token below, with the right type, and nothing else.
- **Contrast is enforced:** a theme whose text would be hard to read is refused (WCAG AA, 4.5:1) for these pairs in every mode: primary text on the page background and on surfaces; secondary and muted text on surfaces; text on the accent colour.
- Size, nesting and value limits stop oversized or deeply nested files.

The built-in theme **Calomir** is protected: it can't be replaced or removed, and it's what everyone falls back to. Removing a theme switches everyone who used it, including the instance default if it was the default, to Calomir. A theme that can't be found for any other reason gives Calomir too. Installed themes are stored in the database (`calomir_theme`) and checked again at every start; one that no longer passes (for example after a token is added in an upgrade) is skipped and logged, and its users see Calomir until it's fixed.

An example to start from is [`examples/themes/harbor.theme.json`](../examples/themes/harbor.theme.json), which the demo installs.

## Writing a theme

A theme is one JSON document in the [Design Tokens (DTCG 2025.10)](https://www.designtokens.org/) format. The easiest start is a copy of `examples/themes/harbor.theme.json` or `src/themes/builtin/calomir.theme.json`:

- `name` is the display name shown to users.
- The `base` set holds the default values. Colours use DTCG's colour object (`colorSpace: "srgb"`, `components` from 0 to 1, `alpha`).
- The `mode` modifier lists the modes (`dark`, `light`); each mode's context overrides only the tokens that differ, and `default` says which mode the base values are. `resolutionOrder` applies the base and then the mode.
- A theme without a `mode` modifier has a single look; the mode choice then doesn't change it.

### Tokens

In CSS they appear as custom properties, for example `color.surface-raised` → `--color-surface-raised`.

| Token | Used for |
|---|---|
| `color.background` | Page background |
| `color.surface`, `color.surface-strong`, `color.surface-raised` | Cards and panels; inputs and hover states; header bar and menus |
| `color.border-subtle`, `color.border-strong` | Dividers and outlines; input borders |
| `color.text-primary`, `color.text-secondary`, `color.text-muted` | Main text; labels; hints |
| `color.accent`, `color.accent-soft`, `color.on-accent` | Buttons and links; highlights; text on buttons |
| `color.focus` | Keyboard focus ring |
| `color.overlay` | Behind dialogs |
| `color.danger`, `color.warning`, `color.success`, `color.info` (each with a `-soft` variant) | Errors, warnings, success and information, with their tinted backgrounds |
| `shadow.raised` | Raised cards |
| `radius.card`, `radius.control` | Corner rounding of cards; of buttons and inputs |
| `scheme` | `light` or `dark`: tells the browser which built-in controls and scrollbars to use |
| `brand.logo` | Which built-in Calomir logo suits the background: `color` (the full-colour logo, for dark backgrounds), `light` (dark lines, for light backgrounds) or `dark` (white lines, for dark backgrounds) |

Adding a token means every installed theme must provide it, so the list changes rarely and deliberately.
