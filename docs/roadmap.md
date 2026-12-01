# Roadmap

Where Calomir is, and what comes next, in the order it will be built. Each step links to its issue, where the details and the discussion live.

## Now: 1.0 beta

**1.0.0-beta.2** is out (beta.2 adds automatic sign-in through your identity provider). Everything planned for 1.0 is in, and the beta is feature-frozen. The focus now is testing it in real use and fixing bugs and friction. Please report anything that gets in your way in [Issues](https://github.com/Shalar/Calomir/issues).

## Release channels

Releases are tagged so the update checker (step 2) can sort them by channel:

| Channel | Tags | For |
|---|---|---|
| **Stable** | `v1.2.3` | Everyone. The first one will be 1.0.0. |
| **Semi-stable** | `-beta`, `-rc` (e.g. `v1.0.0-beta.1`) | Feature-frozen releases on their way to stable |
| **Cutting edge** | `-alpha` | Features in progress; for testers, not general use |

Images: `ghcr.io/shalar/calomir:<version>` for every release, `:beta` for the newest beta, and `:latest` for the newest stable release once there is one.

## Next, in order

### 1. Job scheduler ([#1](https://github.com/Shalar/Calomir/issues/1))
Background jobs on a schedule, with a Jobs page under Settings → System. The first job refreshes the icon cache.

**Why first:** the update checker and repository refreshes are jobs, so they need this.

### 2. Update checker with release channels ([#2](https://github.com/Shalar/Calomir/issues/2))
Tells admins when a newer Calomir is out on their chosen channel: stable, semi-stable or cutting edge. It never updates by itself, and it can be turned off.

**Why next:** it's small once the scheduler exists, and it lets testers follow new releases as they come.

### 3. Theme backdrops, icons and gradients ([theme-engine#1](https://github.com/Shalar/theme-engine/issues/1))
Themes can bundle a backdrop image (tiled or fitted; transparent SVGs recommended, wallpapers allowed) and an icon. Installing the theme stores them through the icon resolver. Themes can also have gradient backgrounds, with contrast checked against every stop. This lands in `@diademwom/theme-engine` first, then in Calomir.

**Why here:** it defines the theme bundle format, which the theme builder edits and repositories distribute.

### 4. Theme builder ([#3](https://github.com/Shalar/Calomir/issues/3))
Make and edit themes in Calomir with a live preview and contrast checks, including the gradient and backdrop from step 3. Install the result, or export the bundle to share.

**Why here:** the colour editing could come sooner, but the full builder needs step 3.

### 5. Widget and theme repositories ([#4](https://github.com/Shalar/Calomir/issues/4))
Install and update widget packages and themes from signed repositories, modelled on Linux package repositories. Widgets still go through review and approval, and themes through the engine's checks. A blank widget repository template shows how to publish one.

**Why last:** it builds on the scheduler (to refresh indexes) and on the theme bundle format (step 3). It's also the largest step.

## Later
Ideas that aren't scheduled yet become issues first; this page lists them once they have a place in the order.
