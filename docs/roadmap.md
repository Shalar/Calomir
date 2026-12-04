# Roadmap

Where Calomir is, what has been done since the last release, and what comes next. Each step links to its issue, where the details and the discussion live.

## Now: 1.1 alpha

**1.1.0-alpha.4** is the current release, on the cutting-edge channel. There won't be a 1.0.0: the 1.0 betas (the last was 1.0.0-beta.2) turned up enough fixes, and enough new features followed, that all of it went into 1.1 instead. 1.1 goes from alpha to beta to release candidates, and **1.1.0** will be the first stable release. Please report anything that gets in your way in [Issues](https://github.com/Shalar/Calomir/issues).

## Release channels

Releases are tagged so the update checker can sort them by channel:

| Channel | Tags | For |
|---|---|---|
| **Stable** | `v1.2.3` | Everyone. The first one will be 1.1.0. |
| **Semi-stable** | `-beta`, `-rc` (e.g. `v1.1.0-beta.1`) | Feature-frozen releases on their way to stable |
| **Cutting edge** | `-alpha` (e.g. `v1.1.0-alpha.1`) | Features in progress; for testers, not general use |

Images: `ghcr.io/shalar/calomir:<version>` for every release, `:beta` for the newest beta (still 1.0.0-beta.2 until 1.1 reaches beta), and `:latest` for the newest stable release once there is one. Alphas get only their version tag.

## In 1.1.0-alpha.4

- **Typed secrets, entered where they're used:** a secret is an API key, a username and password, or a private address. In a widget's settings, each service asks for the kind it needs, named the way the widget names it; choose a saved one or enter a new one right there, and it may only be sent to that service's address. Settings → Widgets → Secrets lists them with their types. Existing secrets become API keys, or private addresses when a calendar feed uses them ([docs/widgets.md](widgets.md#secrets)).
- **Widget manifests:** a service's new `secret` block says what it needs and how it's sent, including formats such as Jellyfin's `MediaBrowser Token="…"` and HTTP Basic logins; older manifests still work. A manifest can require a minimum Calomir version (`requires`), which installing checks.

## In 1.1.0-alpha.3

- **Groups outline** ([#7](https://github.com/Shalar/Calomir/issues/7)): Settings → Users & Groups → Groups has an Outline view that lists each group under every group it inherits from. You can fold it, point at a group to highlight its other places, select one to light up its line, and add or remove inheritance from there. It replaces the group graph, whose layout got messy with real group structures; the graph stays behind `CALOMIR_EXPERIMENTAL_GROUP_GRAPH=true`, unmaintained.
- **Form fields look alike:** web-address boxes, file pickers, disabled and read-only controls get Calomir's styling, and the remaining Settings forms show help and errors the same way.

## In 1.1.0-alpha.2

- **Shared repository format:** package repositories now use [@diademwom/repo-client](https://github.com/Shalar/repo-client) and its signed gemstone format, which other apps share. Repositories added on alpha.1 need adding again ([docs/repositories.md](repositories.md#upgrading-from-110-alpha1)). An index can require a minimum Calomir version, and repositories can be disabled and enabled.
- **The calendar moves to Rawn:** Calomir ships no widgets. A new Calomir lists the [Rawn](https://github.com/diademwom/Rawn) repository, disabled until an admin enables it; it offers the Calendar and the default theme.

## In 1.1.0-alpha.1

Done since beta.2, in the order it was built:

- **Job scheduler** ([#1](https://github.com/Shalar/Calomir/issues/1)): background jobs under Settings → System → Jobs, with one instance running each job even when several share a database. Jobs refresh the icon cache, check for updates and refresh package repositories.
- **Update checker with release channels** ([#2](https://github.com/Shalar/Calomir/issues/2)): tells admins when a newer Calomir is out on the chosen channel. It never updates by itself, and it can be turned off.
- **Theme backdrops, icons and gradients** ([theme-engine#1](https://github.com/Shalar/theme-engine/issues/1)): themes can be .zip bundles with a backdrop image, gradient backgrounds checked for contrast, and their own header icon, separately for dark and light mode.
- **Theme builder** ([#3](https://github.com/Shalar/Calomir/issues/3)): make and edit themes in Settings with a live preview and the engine's checks next to each field, including gradients and images. Install the result or download it as a bundle.
- **Widget and theme repositories** ([#4](https://github.com/Shalar/Calomir/issues/4)): install and update widgets and themes from signed repositories, with a publishing template for GitHub Pages ([docs/repositories.md](repositories.md)).
- **Calendar sources** ([#14](https://github.com/Shalar/Calomir/issues/14)): calendar feeds (ICS), Lidarr and Home Assistant calendars, next to Sonarr and Radarr.
- And the smaller issues from testing the beta: custom icons, enabling and disabling menu items and widgets, single sign-on account linking, email password reset, previewing the dashboard as someone else, per-user widget data filters, forms that name their fields, translations, and phone fixes.

## Next: 1.1.0-alpha.5, widgets for nearly everything

The aim is that practically any widget a dashboard user wants can be built. In the order they'll be built:

1. **Images and path parameters** ([#22](https://github.com/Shalar/Calomir/issues/22)): artwork, snapshots and opt-in, checked SVG, as `data:` images; `{id}` path parameters limited to plain ids.
2. **Status checks** ([#23](https://github.com/Shalar/Calomir/issues/23)): up or down, HTTP status and latency, with no body.
3. **Download clients** ([#24](https://github.com/Shalar/Calomir/issues/24)): query-string keys (SABnzbd), reads by POST (Transmission, Deluge), form bodies and sign-in sessions (qBittorrent).
4. **Services without a secret, and opening links** ([#25](https://github.com/Shalar/Calomir/issues/25)): public APIs; `host.openLink` in the widget SDK.
5. **Exposure warnings** ([#26](https://github.com/Shalar/Calomir/issues/26)): secrets over plain `http://` beyond the local network, and secrets carried in addresses.
6. **Per-user storage** ([#27](https://github.com/Shalar/Calomir/issues/27)): declared in the manifest, capped per user and in total by the admin.
7. **Personal sources** ([#28](https://github.com/Shalar/Calomir/issues/28)): viewers add their own feeds or keys where the admin allows it, public addresses only by default; admins see them under pseudonyms.

Possibly with it: data filters for answers that aren't plain lists, such as Plex libraries in Now playing ([#29](https://github.com/Shalar/Calomir/issues/29)).

## Later

- **Feeds, XML and metrics** ([#30](https://github.com/Shalar/Calomir/issues/30)): RSS/Atom, XML services and Prometheus metrics, sharing one safe XML parser.

Other ideas become issues first; this page lists them once they have a place in the order.
