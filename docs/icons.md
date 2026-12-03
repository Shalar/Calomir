# Icons

Menu folders and items can have an icon. You set it under **Settings → Menu → Edit**, as a short **icon string** such as `mdi-notebook` or `hl-jellyfin`. The editor shows a live preview, and says why when a string can't be shown. Leave the field empty and the entry shows its first letter.

Icon strings are resolved by `@diademwom/icon-resolver`, the same way on the server and in the browser (configuration in `src/icons/icon-config.ts`). The format follows Dashy's, so icon strings from a Dashy config generally work.

## Icon strings

| String | Source | Example | Colours | Network |
|---|---|---|---|---|
| `mdi-<name>` | [Material Design Icons](https://pictogrammers.com/library/mdi/) | `mdi-home-heart`, `mdi-notebook-edit` | Single colour, drawn in the text colour | Fetched once by the server |
| `si-<name>` | [Simple Icons](https://simpleicons.org/) (brand logos) | `si-grafana`, `si-plex` | Single colour, drawn in the text colour | Fetched once by the server |
| `hl-<name>` | [dashboard-icons](https://github.com/homarr-labs/dashboard-icons) (self-hosted apps) | `hl-jellyfin`, `hl-sonarr`, `hl-adguard-home` | Full colour | Fetched once by the server |
| `sh-<name>` | [selfh.st icons](https://selfh.st/icons/) (self-hosted apps) | `sh-home-assistant` | Full colour | Fetched once by the server |
| `fa-<name>`, `fas fa-<name>`, `far fa-<name>`, `fab fa-<name>` | [Font Awesome Free](https://fontawesome.com/search?ic=free) | `fa-toolbox`, `fab fa-github` | Text colour | None (the font ships with Calomir) |
| An emoji, or `U+1F680` | Your system's emoji font | `🚪`, `🎬` | Full colour | None |
| `favicon` | The item's own site | `favicon` | As the site has it | Fetched once by the server from the item's URL |
| `generative` | A pattern generated from the item's address | `generative` | Generated | None |
| `custom:<name>` | Your own icons, uploaded under **Settings → Appearance → Icons** | `custom:my-app` | As uploaded | None (stored in Calomir's database) |

Names are lowercase words joined by hyphens, as on each project's site. Anything else (for example a full URL) shows a placeholder icon, and the editor explains why.

## Where remote icons come from

Browsers never contact icon sites. When an admin saves an entry whose icon comes from another site (`mdi-`, `si-`, `hl-`, `sh-` and `favicon`), the Calomir server downloads it once and stores it under `DATA_DIR/icon-cache`. Browsers then load it from Calomir at `/api/icons/…`.

- The download needs internet access (jsDelivr, with the Iconify API as a fallback), or access to the item's site for `favicon`. If it fails, the entry shows its first letter, and saving the entry again retries.
- Downloaded SVGs are checked for anything that could run code before they're stored, and they're served with a sandboxing security policy.
- The `/api/icons` route only reads the cache; it can't be used to make the server fetch anything.
- The cache is safe to delete; icons are fetched again the next time their entry is saved.
- Icons aren't refreshed automatically yet. A scheduled refresh is planned for stage 4.

## Not available yet

These work in the icon library but are switched off in Calomir for now:

| Feature | String | Why it's off |
|---|---|---|
| Direct image URLs | `https://…/logo.png` | Browsers would contact any host an admin types. Planned for stage 4 behind an admin switch with a host allowlist. |
| Third-party favicon services | `favicon-google`, `favicon-duckduckgo`, … | They tell a third party which sites you use. Same switch, planned for stage 4. |
| Emoji shortcodes | `:rocket:` | Needs an extra data set. Paste the emoji itself instead. |
| Font Awesome Pro | `fal`, `fad`, `fa-light`, `fa-duotone`, … | Needs your Font Awesome kit code; planned as an instance setting. |
| An icon folder | icons from a folder on the data volume | Planned, for bulk imports. Upload icons one by one meanwhile (see below). |

## Your own icons

For apps with no icon in the sets above, or only an outdated one, upload your own under **Settings → Appearance → Icons** (the `icons.manage` permission; administrators have it).

- **Files:** SVG, PNG, WebP, JPEG, GIF or ICO, up to 1 MB and 1024×1024 pixels. The type comes from the file's bytes, never its name. SVGs get the same safety check as downloaded icons: nothing that could run code or load other resources.
- **Names:** lowercase letters, digits and `-`, unique, suggested from the file name. Use an icon as `custom:<name>` anywhere an icon string is asked for. The menu entry dialog also lists your icons under **Your icons**, and using one only needs Manage the menu.
- **Changing them:** **Replace** swaps the file under the same name, and every entry using it shows the new one at once. **Rename** can update the entries that use it. **Delete** says which entries use it; they then show their first letter.
- Icons are stored in Calomir's database, so they're part of its backup and shared by every instance. They're served at `/api/icons/custom/<name>` with the same sandboxing headers as other icons. Uploads, replacements, renames and deletions are audited.

## Licences and attribution

| Source | Licence | Notes |
|---|---|---|
| Material Design Icons (`mdi-`) | Apache-2.0 | |
| Simple Icons (`si-`) | CC0-1.0 | Brand logos are trademarks of their owners. |
| dashboard-icons (`hl-`) | Apache-2.0 | |
| selfh.st icons (`sh-`) | CC BY 4.0 | **Requires attribution.** Calomir credits selfh.st/icons under About (in the account menu, top right), which everyone can open, signed in or not. |
| Font Awesome Free (`fa-`) | Icons CC BY 4.0, font OFL, code MIT | Ships with Calomir. |

All of these, and the main libraries Calomir uses, are credited under **About** in the account menu.
