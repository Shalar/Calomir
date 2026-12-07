# Calomir

A self-hosted dashboard where an identity provider can be the single source of truth, permissions form a graph, and the menu updates live across open sessions.

**Status:** alpha (1.1.0-alpha.9), the last alpha before 1.1 goes to beta. There won't be a 1.0.0: what the 1.0 betas found, together with the new features, went into 1.1, whose first stable release will be 1.1.0. Expect rough edges, and please report problems in [Issues](https://github.com/Shalar/Calomir/issues). What changed in each release, and what comes next, is in the [roadmap](docs/roadmap.md).

What's included:
- **Setup and sign-in:** a setup wizard; local accounts with password policies and two-factor sign-in; single sign-on with OpenID Connect (tested with Keycloak and Authentik), where the provider can be the only way in; single-user mode; a host command for recovery links.
- **Permissions:** groups that inherit from each other, with an access check that explains who gets what.
- **The menu:** apps open inside Calomir or in a new tab, shown per group and updated live in every open session.
- **Widgets on Home:** sandboxed widget packages that never see API keys, a secret store whose keys only go to the addresses they allow, per-group data rules enforced by the server, read-only visitors, and a calendar widget for Sonarr, Radarr, Lidarr, calendar feeds (ICS) and Home Assistant, installed from the Rawn repository.
- **Look and language:** themes with light and dark modes, branding, and English and German.

## Quick start

```sh
docker run -d --name calomir -p 8080:8080 -v calomir-data:/data ghcr.io/shalar/calomir:1.1.0-alpha.9
docker logs calomir    # shows the one-time setup token
```

Open http://localhost:8080, enter the token, and follow the setup wizard. [docs/installation.md](docs/installation.md) covers image tags, running as another user, a hardened Compose file, the setup steps and configuration.

Just want a look? `docker run --rm -p 8080:8080 -p 18490:18490 ghcr.io/shalar/calomir:demo` starts a demo with sample data, every theme and a calendar; sign in as admin / password ([docs/demo.md](docs/demo.md#the-demo-image)).

## Documentation

| Guide | What's in it |
|---|---|
| [Installation](docs/installation.md) | Docker, image tags, users and hardening, the setup wizard, configuration, backups |
| [Environment variables](docs/environment-variables.md) | Every variable, with accepted formats |
| [Reverse proxies](docs/reverse-proxies.md) | `trustedProxies`, and ready-made configurations for SWAG, Nginx Proxy Manager, Caddy, Traefik, nginx and Cloudflare Tunnels |
| [Signing in](docs/sign-in.md) | Single sign-on (OpenID Connect, tested with Keycloak and Authentik), automatic sign-in, email and password reset, recovery, single-user mode |
| [Permissions](docs/permissions.md) | Every permission, group inheritance, the built-in groups, password policies, See as |
| [The menu](docs/menu.md) | Folders and items, who sees what, opening apps, ping addresses and status badges |
| [Widgets](docs/widgets.md) | Widgets on Home, secrets, who sees what, the security model, writing a widget package |
| [Repositories](docs/repositories.md) | Installing and updating widgets and themes from signed repositories |
| [Themes](docs/themes.md) and [icons](docs/icons.md) | Choosing and writing themes (every token), branding; the icon strings for menu entries |
| [Translations](docs/translations.md) | Choosing a language (English and German so far), adding one |
| [Running Calomir](docs/administration.md) | Background jobs and updates |
| [Security](docs/security.md) | Headers, what's hashed and encrypted at rest, password guessing, the container |
| [Demo](docs/demo.md) | `npm run demo` and the demo image |

## Security in brief

Passwords are argon2id hashes; sessions and one-time tokens are stored only as hashes; every other secret is encrypted under `DATA_DIR/master.key`, which never goes into the database. **Back up `master.key`, apart from database backups:** without it stored secrets can't be read, and with both, they can. Widgets run sandboxed and never see API keys. The container runs as an ordinary user and needs no privileges. More in [docs/security.md](docs/security.md).

## Development

```sh
npm install
npm run demo                 # build, start on http://127.0.0.1:18480 with sample users, groups and menu
npm run build && DATA_DIR=./data npm start
npx vite                     # frontend dev server on :5173, proxying /api to :8080
npm run check
npm run db:up && npm run test:matrix           # integration tests on SQLite, Postgres, MariaDB
npm run oidc:up && npm run test:e2e:oidc       # browser tests against real Keycloak and Authentik
```

See [AGENTS.md](AGENTS.md) for conventions and the test matrix.

## Licence

Calomir is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License](LICENSE), version 3 or (at your option) any later version. If you run a modified Calomir for other people over a network, you must offer them its source code.

The widget SDK (`widget-sdk/`, published as `@diademwom/calomir-widget-sdk`) is MIT-licensed instead, so widgets built with it can use any licence. Start a widget from the [widget template](https://github.com/Shalar/calomir-widget-template).
