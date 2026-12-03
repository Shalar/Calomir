# Roadmap

Where Calomir is, what has been done since the last release, and what comes next. Each step links to its issue, where the details and the discussion live.

## Now: 1.0 beta and 1.1 alpha

**1.0.0-beta.2** is the current beta (beta.2 adds automatic sign-in through your identity provider). Everything planned for 1.0 is in, and the beta is feature-frozen: it only gets bug fixes.

New features go into **1.1.0**, released first as **1.1.0-alpha.1** on the cutting-edge channel. It has everything under "In 1.1.0-alpha.1" below. Please report anything that gets in your way in [Issues](https://github.com/Shalar/Calomir/issues).

## Release channels

Releases are tagged so the update checker can sort them by channel:

| Channel | Tags | For |
|---|---|---|
| **Stable** | `v1.2.3` | Everyone. The first one will be 1.0.0. |
| **Semi-stable** | `-beta`, `-rc` (e.g. `v1.0.0-beta.1`) | Feature-frozen releases on their way to stable |
| **Cutting edge** | `-alpha` | Features in progress; for testers, not general use |

Images: `ghcr.io/shalar/calomir:<version>` for every release, `:beta` for the newest beta, and `:latest` for the newest stable release once there is one.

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

### Editing inheritance in the group graph ([#7](https://github.com/Shalar/Calomir/issues/7))
The group graph under Settings → Users & Groups → Groups shows inheritance and opens a group from it. Editing inheritance in the graph itself (adding and removing parents there, by mouse and by keyboard, and on phones) waits for a design review of the graph as it is now.

## Later
Ideas that aren't scheduled yet become issues first; this page lists them once they have a place in the order.
