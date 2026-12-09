# Themes and branding

Calomir's look comes from **themes**. Each user picks their own theme and mode; administrators set the instance's name, logo and defaults, and install extra themes. A user's theme is the only thing users customize for themselves; everything else is set for the whole instance.

To see the themes in the Rawn repository before installing any, open the [theme gallery](https://diademwom.github.io/Rawn/themes/): each one in Calomir, in dark and light, on a desktop and a phone.

## Choosing your theme

Open the menu under your name (top right) → **Account** → **Appearance**:

- **Theme:** any installed theme, or *Instance default* (whatever the administrators chose, which follows their changes).
- **Mode:** *Dark*, *Light*, *Follow my device* (your system's light or dark setting, switching live when it changes), or *Instance default*. A mode the theme doesn't have is greyed out.

- **Cards:** how cards (Home's widgets, Settings and your Account pages) sit over the theme's backdrop. *Theme default* is whatever the theme asks for in each mode (most themes: solid); *Solid*, *Tinted glass* (a translucent card, so the backdrop's lines stay sharp behind it) and *Frosted glass* (a lighter tint over a blur that brings out the backdrop's colours, with a faint highlight along the top edge) apply to every theme. **Glass opacity** (60 to 100%) sets how much of the card's colour covers the backdrop; it only matters for glass, frosted glass is 35 points lighter than it (85% gives a 50% tint, since the blur keeps text readable), and *Use the theme's opacity* goes back to the theme's own. Dialogs, and the rows, pills and fields inside a card, stay solid. If your device asks for less transparency (`prefers-reduced-transparency: reduce`), cards are always solid.

Your choice applies at once and is saved with your account, so it follows you to every browser. Visitors who aren't signed in get the instance defaults (and each theme's own cards).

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

In Settings → Appearance → Themes → **Install a theme**, choose a theme file (a `.json` theme, or a `.zip` bundle with images; or paste the JSON) and give it a name (lowercase letters, digits, `-` and `_`). **Check** runs every check and shows a preview of each mode, or lists every problem with where it is in the file. **Install** stores it; installing under an existing name replaces that theme, and users who chose it keep it.

Calomir treats every theme as untrusted, even one an administrator installs without reading:

- A theme is data only: design tokens in JSON. It can't contain scripts, CSS, URLs or anything that loads; Calomir builds the CSS itself from validated values, with `@diademwom/theme-engine`.
- It must provide **every** token below, with the right type, and nothing else. The backdrop and icon tokens are the exception: leave them out and the theme gets a plain background in its own background colour and no icon.
- **Contrast is enforced:** a theme whose text would be hard to read is refused (WCAG AA, 4.5:1) for these pairs in every mode: primary text on the page background and on surfaces; secondary and muted text on surfaces; text on the accent colour.
- **Contrast against the backdrop:** primary text must also be readable on every stop of the backdrop gradient (translucent stops are laid over the page background first).
- **Contrast on highlights and layers:** text must also be readable where Calomir draws it on its other backgrounds: `color.text-primary` on `color.accent-soft` (selected tabs, menu entries and pills, laid over the surface and the page), on `color.surface-raised` (the header bar), on `color.surface-strong` (hovers, code; with `color.text-secondary` and `color.text-muted` too) and on each status `-soft` colour (notes), and `color.on-danger` on `color.danger` (danger buttons). Translucent colours such as a 28% `accent-soft` are judged as they show, over what they sit on (theme-engine's contrast pairs with `under`). A theme installed earlier that fails a pair added later keeps loading, with a warning in the server log, but can't be installed again until it's fixed.
- **Contrast on glass cards:** in every mode whose cards are glass, primary, secondary and muted text must be readable on the translucent card laid over the page background and over every stop of the backdrop gradient (for frosted glass, whose fill is 35 points lighter, over their average, since the blur blends them). A backdrop *image* can't be checked (no one knows what's in it), which is why glass can't go below 60% opacity.
- Size, nesting and value limits stop oversized or deeply nested files.
- **Bundle images are checked too** (see below), and are served from Calomir itself: visitors' browsers never load anything from elsewhere.

The built-in theme **Calomir** is protected: it can't be replaced or removed, and it's what everyone falls back to. Removing a theme switches everyone who used it, including the instance default if it was the default, to Calomir. A theme that can't be found for any other reason gives Calomir too. Installed themes are stored in the database (`calomir_theme`) and checked again at every start; one that no longer passes (for example after a token is added in an upgrade) is skipped and logged, and its users see Calomir until it's fixed.

Installed themes' images are stored in the database too (`calomir_theme_image`) and served at `/api/themes/images/<name>`. They're deleted when their theme is removed or a new version stops using them.

### Theme bundles

A bundle is a `.zip` (10 MB at most) holding `theme.json` and, optionally, up to nine images, all at the top level: a backdrop (`backdrop.svg`, `.png`, `.jpg` or `.webp`), an icon (`icon.svg`, `.png` or `.webp`) and a backdrop for phones (`backdrop-narrow.svg`, `.png`, `.jpg` or `.webp`) shared by every mode, and each mode's own (`backdrop-dark.*`, `icon-light.*`, `backdrop-narrow-dark.*`, …). There's at most one file per name. Nothing else is allowed: no folders and no other files, so create it with `zip -X` (macOS adds a `__MACOSX` folder otherwise). Calomir reads the archive in memory and refuses:

- encrypted, ZIP64, multi-disk and damaged archives;
- links, odd names, duplicates, overlapping entries, and data hidden before or between entries;
- zip bombs, and any file or image over its size limit (`theme.json` 256 KB, each image 1 MB and 8192 pixels a side);
- images whose bytes don't match their extension, and SVGs with scripts, event handlers, external references or other active content;
- an image the theme doesn't use, or a theme that names an image the bundle doesn't have.

An example to start from is [`examples/themes/harbor.theme.json`](../examples/themes/harbor.theme.json), which the demo installs.

## Building a theme (administrators)

Settings → Appearance → Themes → **New theme** (or **Edit a copy** on any theme, the built-in one included) opens the theme builder, so you don't have to write the JSON yourself:

- Every token below has its own field, grouped as here: colour pickers with an opacity slider, sizes with their unit, the shadow's colour and offsets, and choices such as the logo variant.
- **Dark and light** themes are edited one mode at a time (**Editing Dark** / **Editing Light**); **One look** makes a theme without modes.
- **Backdrop:** a plain background colour, or a gradient (linear at an angle, or radial) of 2 to 16 stops. Each stop is one of the theme's colours, so it follows that colour, or its own colour, at a position from 0 to 100%. Over it goes an optional image (SVG, PNG, JPEG or WebP), filling the screen, fitting inside it, or tiled at a width you set. When it fills or fits the screen, the **focal point** is the part kept in view when a phone crops it, and an optional **backdrop on phones** replaces it on screens up to 640 pixels wide.
- **Icon:** an optional theme icon (SVG, PNG or WebP), shown as the header logo unless an admin set a logo under Branding.
- **Cards:** solid, tinted glass or frosted glass in each mode, with the glass opacity and the frosted blur. The preview shows them over the backdrop, and the glass contrast check runs as you edit.
- An image can be the same in both modes or one mode's own (the bundle's `backdrop-dark` / `icon-light` files, for example), and a mode can have none. Each image may be 1 MB at most; the builder refuses the wrong type or size right away.
- The **preview** shows a small page in each mode, with the backdrop and icon, and follows every change.
- The server's checks run as you edit. A problem shows next to the field it's about; for too little contrast, on both colours of the pair. **Install** is only possible once the theme passes.
- Give it a name and install it. A name that's already taken asks before replacing that theme; the built-in theme can't be replaced. A theme with images is installed as a bundle.
- **Download as .zip** saves the theme as a bundle (`<name>.theme.zip`: `theme.json` plus its images), which installs again on any Calomir instance.

A copy starts from the theme's resolved values and its own images, so any theme can be copied, however its JSON was written.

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
| `color.accent`, `color.accent-soft`, `color.on-accent` | Buttons and links; highlights (selected tabs, menu entries and pills); text on buttons |
| `color.focus` | Keyboard focus ring |
| `color.overlay` | Behind dialogs |
| `color.danger`, `color.warning`, `color.success`, `color.info` (each with a `-soft` variant) | Errors, warnings, success and information, with their tinted backgrounds |
| `shadow.raised` | Raised cards |
| `radius.card`, `radius.control` | Corner rounding of cards; of buttons and inputs |
| `scheme` | `light` or `dark`: tells the browser which built-in controls and scrollbars to use |
| `brand.logo` | Which built-in Calomir logo suits the background: `color` (the full-colour logo, for dark backgrounds), `light` (dark lines, for light backgrounds) or `dark` (white lines, for dark backgrounds) |

These are optional. Without them a theme gets the values in brackets:

| Token | Used for |
|---|---|
| `color.on-danger` | Text on danger buttons (`$type: "color"`; `color.on-accent`). Set it when `color.danger` is bright, as in dark modes, where white text on it is too faint |
| `backdrop.gradient` | The page background under the backdrop image: a DTCG `gradient` of 2 to 16 `{ "color", "position" }` stops; stops may be aliases such as `"{color.background}"`, so each mode gets its own (a flat `color.background`) |
| `backdrop.gradient-shape` | `linear` or `radial` (`$type: "string"`; `linear`) |
| `backdrop.gradient-angle` | The angle of a linear gradient in degrees, 0 to 360 (`$type: "number"`; `180`, top to bottom) |
| `backdrop.image` | `"backdrop"` to use the bundle's shared backdrop, `"backdrop-dark"` or `"backdrop-light"` for a mode's own, or `"none"` (`$type: "string"`; `none`) |
| `backdrop.layout` | `tile` (repeat it), `cover` (fill the screen, cropping) or `contain` (fit inside it) (`$type: "string"`; `cover`) |
| `backdrop.tile-size` | The tile width for `tile`; `0` means the image's own size (`$type: "dimension"`; `0px`) |
| `backdrop.focus` | The part of the image kept in view when `cover` crops it (and where `contain` places it), as `"x% y%"` from the left and from the top (`$type: "string"`; `"50% 50%"`, the centre). On a phone, `cover` shows only a narrow strip of a wide picture: put the focus on its subject |
| `backdrop.narrow-image` | A second backdrop for screens up to 640 pixels wide: `"backdrop-narrow"`, `"backdrop-narrow-dark"` or `"backdrop-narrow-light"` from the bundle, or `"none"` to show the backdrop there too (`$type: "string"`; `none`). It keeps the backdrop's layout and focus. For art that needs a different shape on a phone, not just a different crop |
| `brand.icon` | The header logo (also above the sign-in form): `"icon"` to use the bundle's shared icon, `"icon-dark"` or `"icon-light"` for a mode's own, or `"none"` for the built-in Calomir logo in the `brand.logo` variant. A logo set under Branding and defaults still wins (`$type: "string"`; `none`) |
| `card.glass` | How cards sit over the backdrop: `solid`, `tinted` (a translucent fill, no blur, so the backdrop's lines stay sharp) or `frosted` (a fill 35 points lighter than `card.glass-opacity` over a blur that also boosts the backdrop's colours, with a faint top-edge highlight). Visitors can override it under Appearance (`$type: "string"`; `solid`) |
| `card.glass-opacity` | A glass card's opacity in percent: `"60"`, `"65"`, … `"100"` in steps of 5 (`$type: "string"`; `"85"`). 80 to 85 keeps text easy to read over most backdrops |
| `card.glass-blur` | How much frosted glass blurs the backdrop behind it (`$type: "dimension"`; `20px`). Also used when a visitor picks frosted glass on a theme that doesn't ask for it |

For example, frosted cards at 85% in dark mode and solid cards in light mode:

```json
"card": {
  "glass": { "$type": "string", "$value": "frosted" },
  "glass-opacity": { "$type": "string", "$value": "85" }
}
```

in the base set, and `"card": { "glass": { "$value": "solid" } }` in the light context. In CSS, the theme's cards become `--card-opacity` and `--card-blur` (with the visitor's own choice applied), and only the outer card gets a `backdrop-filter`.

Like any token, each can differ between modes, so a theme can tile an image in dark mode and show a plain gradient in light mode, or give each mode its own icon: set `brand.icon` to `"icon-dark"` in the dark mode and `"icon-light"` in the light mode, and put `icon-dark.svg` and `icon-light.svg` in the bundle. A plain `icon` or `backdrop` is the same file in every mode that uses it. In CSS, `--backdrop-layers`, `--backdrop-repeat`, `--backdrop-size` and `--backdrop-position` put the image over the gradient on the page behind everything.

An SVG backdrop can also adapt to phones by itself, with no second image: a `<style>` with a media query such as `@media (max-aspect-ratio: 4/5)` switches between two views of the same artwork (`<use href="#art">` inside nested `<svg>` elements with their own `viewBox`), since inside a CSS background a media query sees the image's own box. That's plain CSS with only internal references, so it passes the image checks.

Adding a required token means every installed theme must provide it, so the list changes rarely and deliberately; new tokens get a default instead, like the backdrop's.
