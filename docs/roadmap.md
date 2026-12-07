# Roadmap

Where Calomir is, what has been done since the last release, and what comes next. Each step links to its issue, where the details and the discussion live.

## Now: 1.1 alpha

**1.1.0-alpha.9** is the current release, on the cutting-edge channel, and the last alpha: 1.1 goes to beta next. There won't be a 1.0.0: the 1.0 betas (the last was 1.0.0-beta.2) turned up enough fixes, and enough new features followed, that all of it went into 1.1 instead. 1.1 goes from alpha to beta to release candidates, and **1.1.0** will be the first stable release. Please report anything that gets in your way in [Issues](https://github.com/Shalar/Calomir/issues).

## Release channels

Releases are tagged so the update checker can sort them by channel:

| Channel | Tags | For |
|---|---|---|
| **Stable** | `v1.2.3` | Everyone. The first one will be 1.1.0. |
| **Semi-stable** | `-beta`, `-rc` (e.g. `v1.1.0-beta.1`) | Feature-frozen releases on their way to stable |
| **Cutting edge** | `-alpha` (e.g. `v1.1.0-alpha.1`) | Features in progress; for testers, not general use |

Images: `ghcr.io/shalar/calomir:<version>` for every release, `:beta` for the newest beta (still 1.0.0-beta.2 until 1.1 reaches beta), and `:latest` for the newest stable release once there is one. Alphas get only their version tag.

## In 1.1.0-alpha.9: tested secrets, a fresh start, and the last alpha

- **A fresh start for the database:** every earlier migration and data upgrade is folded into one starting schema. **Set Calomir up again on a new, empty database** (or data directory): a database from an earlier version is refused with a message saying so, rather than half-upgraded. Old widget manifest forms (`secretPlacement`, `secretHeader`, `"address"` secrets) and old Settings addresses are no longer read.
- **Secrets are tested before they're saved:** one **New secret** dialog, from Settings → Widgets → Secrets (**Add a secret**) or from a service in a widget's settings, asks what the secret is for in plain words ("Sonarr — API key"), takes a name, the credential and the service's address, and saves only after **Test** passes; the server refuses anything untested. People's own sources are tried before they're added too.
- **One secret per service, shared by widgets:** a secret is for a service and a type (Sonarr + API key), so every installed widget that takes that pair can use it, and a service offers only secrets of its pair. Widgets name services with a lowercase `service` ([docs/widgets.md](widgets.md#secrets)).
- **Addresses as secrets, with values:** the private-address type became **Address**: a full address with `{1}`, `{2}`… filled from values the widget names (a token in a path, an API key and a location). One value can be a list, such as locations, and each widget entry picks one. A public site is an address with no values: **widgets can no longer declare a service without a secret** (no published widget did), and every service needs something to test with (`testPath` or a read action).
- **Calendar feeds:** events written without a time zone ("9:00 wherever you are") now show at that time in each viewer's own zone, whatever the server's, so `TZ` is never needed. A feed's own time zone definitions now apply to that feed only: before, one feed (such as someone's own source) could change how another read its times.
- **Security:** OpenID Connect sign-in state is encrypted like every other stored secret, and the vault refuses shortened encryption tags. The README's security notes say what's hashed, what's encrypted and where the key lives; the example `docker-compose.yml` drops every privilege, and running as another user is documented.
- **Documentation:** the README is a short front page with an index; installation, signing in, the menu, running Calomir and security have guides of their own. The setup wizard says plainly when a database comes from a Calomir before 1.1.0-alpha.9, instead of offering to reuse it.
- **See as** shows the previewed person's view throughout: no Settings or status badges they don't have, their greeting, and Stop previewing goes back to where you started. Automated tests now prove every permission opens exactly the routes and Settings pages it's for.
- **The master key and the database must match:** Calomir won't start with a missing or different `master.key`; it says to restore the original instead of starting with secrets it can't read.
- **Easier to use:** the audit log reads in plain words; the Users table keeps rarer actions in a More menu (and your own row can't disable or delete you); update notices follow the channel of the version you run; new widgets start shown to Administrators; Settings on phones takes less room; many smaller wording and layout fixes.
- **Calendar 1.8.1** (from Rawn) needs this release: calendar feeds are an address secret, and feed events are rings so they never look like missing releases.

## In 1.1.0-alpha.8: every screen size, and backdrops on phones

- **Backdrops on phones:** a theme can set a **focal point** (`backdrop.focus`), the part of its backdrop kept in view when a phone crops it, and an optional **backdrop for phones** (`backdrop.narrow-image`) used on screens up to 640 pixels wide. Both are in the theme builder ([docs/themes.md](themes.md)).
- **Contrast checks on theme-engine 0.5:** text on highlights, the header, hovers, notes and danger buttons is checked by the theme contract itself, with translucent colours judged over what they sit on.
- **Phones and tablets:** Settings' themes table and audit log no longer squeeze columns or hide them off the edge; their rows stack, each value labelled. Long code in dialogs (a package's checksum) no longer widens them. Sliders are easier to tap.
- **A layout test** visits every page, the main dialogs and the widgets on a desktop, a tablet and a phone, and fails on anything that scrolls sideways, squeezed or clipped text, controls cut off or covered, stretched fields, and buttons too small to tap.
- **Demo:** widgets and themes come from Rawn, admin is ready to use, rebuilds are picked up, and `npm run demo:shots` screenshots pages on all three screen sizes ([docs/demo.md](demo.md)).

## In 1.1.0-alpha.7: fixes

- **Phones:** the bottom of the screen no longer hides behind the browser's toolbar, so apps in frames (Sonarr's and Radarr's Manual Import) can reach their bottom buttons.
- **Frosted glass** looks like frosted glass: a lighter tint over a stronger blur that brings out the backdrop's colours. Picking it on any theme uses that theme's blur.
- **Readable highlights:** the built-in theme's selected tabs, menu entries and pills in dark mode are a tint again, not solid pink. Themes are now checked for text on highlights, the header, hovers, notes and danger buttons; a theme installed before keeps loading and logs a warning. A new optional token, `color.on-danger`, sets danger buttons' text ([docs/themes.md](themes.md)).

## In 1.1.0-alpha.6: feeds, metrics and glass

- **Feeds, XML and metrics** ([#30](https://github.com/Shalar/Calomir/issues/30)): widgets can read RSS and Atom feeds (public, keyed, or a private link that is itself the secret), XML services (turned into JSON, then kept and filtered like any answer), and Prometheus metrics pages. XML with a DOCTYPE is refused, so nothing external is ever read.
- **Secrets list where they may go, exactly:** a secret lists the addresses a widget may use, and in a widget's settings a service's address is picked from its secret's list. Each service in a manifest now says which address it takes: `"url": "base"` (the widget adds its own paths) or `"full"` (read as it is, such as a Home Assistant calendar with its entity); a calendar feed's secret is still its address. **Widget packages must declare it**: older packages stop loading until updated (Calendar 1.7.0 and Now playing 1.3.0 do). Addresses your widgets already use are added to their secrets when you upgrade.
- **Glass cards:** themes can make cards solid, tinted or frosted over their backdrop, and visitors can choose for themselves under Account → Appearance ([docs/themes.md](themes.md)).
- **Fixes:** widgets that gain storage in an update get it without being set up again; form fields no longer grow tall in some editors; a Settings dialog stays with Settings while an app is open.

## In 1.1.0-alpha.5: widgets for nearly everything

- **Images and path parameters** ([#22](https://github.com/Shalar/Calomir/issues/22)): album art, posters and snapshots, checked by their bytes and handed to widgets as `data:` images; SVG only when a widget asks, checked like icons. Actions can take `{id}` path segments, limited to plain ids.
- **Status checks** ([#23](https://github.com/Shalar/Calomir/issues/23)): whether a service answers, its HTTP status and how fast, without reading its answer.
- **Download clients** ([#24](https://github.com/Shalar/Calomir/issues/24)): keys in the query (SABnzbd), reads by POST (Transmission, Deluge), form bodies and sign-in sessions (qBittorrent, Pi-hole), with a wait after a refused sign-in. Fields can walk maps keyed by id.
- **Services without a secret, and links** ([#25](https://github.com/Shalar/Calomir/issues/25)): public APIs; widgets can open links to their services or declared sites, in a new tab or in the menu app they belong to. Menu items can have a **ping address** (how the server reaches the app), which maps widgets' links onto the app's public address and drives **app status badges** on menu icons (new permission *See app status*, `menu.status`, with a preference to hide them).
- **Exposure warnings** ([#26](https://github.com/Shalar/Calomir/issues/26)): the widget editor warns when a secret would go unencrypted beyond your network, and notes secrets carried in addresses.
- **Storage for each person** ([#27](https://github.com/Shalar/Calomir/issues/27)): widgets that declare it keep a little data per person, within limits the admin sets per person and in total.
- **Sources of their own** ([#28](https://github.com/Shalar/Calomir/issues/28)): where an admin allows it, people add their own sources (such as their own calendar feeds), public addresses only unless the admin lists an internal one. Admins see them under pseudonyms such as "Garnet Griffin" and can stop them.
- **Data filters on lists inside answers** ([#29](https://github.com/Shalar/Calomir/issues/29)): Plex libraries in Now playing.
- **Widget SDK 1.1.0**: `path` on calls, `host.openLink`, `host.storage`, and people's own sources marked in `init.services`.
- **Fix:** the groups outline keeps a selection whose place moves.

## In 1.1.0-alpha.4

- **Typed secrets, entered where they're used:** a secret is an API key, a username and password, or a private address. In a widget's settings, each service asks for the kind it needs, named the way the widget names it; choose a saved one or enter a new one right there, and it may only be sent to that service's address. Settings → Widgets → Secrets lists them with their types. Existing secrets become API keys, or private addresses when a calendar feed uses them ([docs/widgets.md](widgets.md#secrets)).
- **Widget manifests:** a service's new `secret` block says what it needs and how it's sent, including formats such as Jellyfin's `MediaBrowser Token="…"` and HTTP Basic logins; older manifests still work. A manifest can require a minimum Calomir version (`requires`), which installing checks.

## In 1.1.0-alpha.3

- **Groups outline** ([#7](https://github.com/Shalar/Calomir/issues/7)): Settings → Users & Groups → Groups has an Outline view that lists each group under every group it inherits from. You can fold it, point at a group to highlight its other places, select one to light up its line, and add or remove inheritance from there. It replaces the group graph, whose layout got messy with real group structures; the graph stays behind `CALOMIR_EXPERIMENTAL_GROUP_GRAPH=true`, unmaintained.
- **Form fields look alike:** web-address boxes, file pickers, disabled and read-only controls get Calomir's styling, and the remaining Settings forms show help and errors the same way.

## In 1.1.0-alpha.2

- **Shared repository format:** package repositories now use [@diademwom/repo-client](https://github.com/Shalar/repo-client) and its signed gemstone format, which other apps share. Repositories added on alpha.1 need adding again ([docs/repositories.md](repositories.md)). An index can require a minimum Calomir version, and repositories can be disabled and enabled.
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

## Next

Nothing is scheduled yet.

Other ideas become issues first; this page lists them once they have a place in the order.
