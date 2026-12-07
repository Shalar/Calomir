# Calomir

A self-hosted dashboard where an identity provider can be the single source of truth, permissions form a graph, and the menu updates live across open sessions.

**Status:** alpha (1.1.0-alpha.8). There won't be a 1.0.0 release: what the 1.0 betas found, together with the new features, went into 1.1, whose first stable release will be 1.1.0. The 1.1 alphas add the job scheduler, update checker, theme builder, package repositories and more calendar sources; alpha.2 moves repositories to the shared gemstone format and the calendar to the Rawn repository, alpha.3 adds the groups outline, alpha.4 types widget secrets (API keys, logins, private addresses) and has them entered where they're used, and alpha.5 lets widgets do nearly anything a dashboard needs: images, status checks, download clients, links into apps, per-person storage and people's own sources, plus app status badges in the menu; alpha.6 adds RSS/Atom feeds, XML and Prometheus metrics for widgets, and glass cards for themes, alpha.7 fixes phones, frosted glass and highlight contrast, and alpha.8 makes every page fit desktops, tablets and phones and lets themes set backdrops for phones. Expect rough edges. Please report problems in [Issues](https://github.com/Shalar/Calomir/issues). What comes next is in the [roadmap](docs/roadmap.md).

What's included:
- **Setup and sign-in:** a setup wizard; local accounts with password policies and two-factor sign-in; single sign-on with OpenID Connect (tested with Keycloak and Authentik), where the provider can be the only way in; single-user mode; a host command for recovery links.
- **Permissions:** groups that inherit from each other, with an access check that explains who gets what.
- **The menu:** apps open inside Calomir or in a new tab, shown per group and updated live in every open session.
- **Widgets on Home:** sandboxed widget packages that never see API keys, a secret store whose keys only go to the addresses they allow, per-group data rules enforced by the server, read-only visitors, and a calendar widget for Sonarr, Radarr, Lidarr, calendar feeds (ICS) and Home Assistant, installed from the Rawn repository.
- **Look and language:** themes with light and dark modes, branding, and English and German.

## Run with Docker

```sh
docker run -d --name calomir -p 8080:8080 -v calomir-data:/data ghcr.io/shalar/calomir:1.1.0-alpha.9
docker logs calomir    # shows the one-time setup token
```

Just want a look? `docker run --rm -p 8080:8080 -p 18490:18490 ghcr.io/shalar/calomir:demo` starts a demo with sample data, every theme and a calendar; sign in as admin / password ([docs/demo.md](docs/demo.md#the-demo-image)).

Images are published for linux/amd64 and linux/arm64. Each release has its own tag (`:1.1.0-alpha.5`). Alphas get only that tag, with no `:alpha`. `:beta` follows the newest beta, which is still 1.0.0-beta.2 until 1.1 reaches beta, and `:latest` will be the newest stable release once there is one. To build one yourself instead: `docker build -t calomir:local .`

The container runs as an ordinary user (`node`, uid 1000), never as root, and writes only to `/data`. To run it as another user, use Docker's own setting (`--user 1001:1001`, or `user: "1001:1001"` in Compose) with a data folder that user owns, such as a bind-mounted host folder: the image's own `/data` belongs to uid 1000. It needs no extra privileges, so `cap_drop: [ALL]`, `no-new-privileges` and a read-only root filesystem work too ([docker-compose.yml](docker-compose.yml) shows them). `TZ` isn't needed: Calomir keeps times in UTC and every browser shows them in its own time zone.

Open http://localhost:8080, enter the token, and follow the setup wizard:

1. **Database:** SQLite (preselected, a file in the data directory), or PostgreSQL 15+ / MariaDB 10.11+ with host, port, database name, username and password fields (or paste a connection URL). Test the connection to continue. A database that already holds Calomir can be reused as it is.
2. **Password policy:** the default policy for local accounts, starting from NIST SP 800-63B-4: at least 15 characters, no required character types, common and easily guessed passwords refused, not containing the username. Adjust it if you like, including requiring two-factor sign-in.
3. **Administrator:** the first account, whose password must meet that policy.
4. **Two-factor sign-in:** set up an authenticator app for the administrator now (required if the policy says so).
5. **Review**, then **Finish**. Nothing is saved before this: Back and Next keep what you entered, and changing your mind about the database leaves nothing behind. Recovery codes are shown once at the end if you set up two-factor sign-in.

Setup routes close once setup completes, and later restarts go straight to the dashboard.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `DATA_DIR` | `/data` in the image | Holds `config.json`, the SQLite database and keys. Only the app's user can read it |
| `DATABASE_URL` | unset | Overrides the database saved during setup: `sqlite:/data/x.db`, `postgres://…`, `mariadb://…` |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Listen address |
| `SESSION_IDLE_TIMEOUT`, `SESSION_MAX_LIFETIME`, `SESSION_RECOVERY_LIFETIME` | `14d`, `90d`, `60m` | How long sign-in sessions last without use, at most, and after a recovery link |

**[docs/environment-variables.md](docs/environment-variables.md) lists every variable**, with accepted formats, plus the test variables and demo flags. An invalid value stops startup with a message naming the variable.

Behind a reverse proxy, list the proxy's addresses in `trustedProxies` in `config.json`, so client IPs and HTTPS are detected correctly. **[docs/reverse-proxies.md](docs/reverse-proxies.md)** shows how, with ready-made configurations for SWAG, Nginx Proxy Manager, Caddy, Traefik, nginx and Cloudflare Tunnels, and troubleshooting for single sign-on behind a proxy.

`DATA_DIR/master.key` encrypts stored secrets (widget secrets and people's own sources, OIDC client secrets and tokens, TOTP seeds, the SMTP password). Back it up, and keep that copy apart from database backups: without the key those secrets can't be read, and with both, they can.

## Single sign-on (OIDC)

1. At the identity provider, create a confidential OIDC client using the Authorization Code flow with PKCE (S256). Register these URIs, replacing `<slug>` with the name you'll give the provider in the dashboard:
   - Redirect URI: `https://<dashboard>/api/auth/oidc/<slug>/callback`
   - Back-channel logout URI (optional): `https://<dashboard>/api/auth/oidc/<slug>/backchannel-logout`
   - Post-logout redirect URI: `https://<dashboard>/signin?signed_out` (where the provider sends people after Calomir signs them out there too). In **Keycloak** it's "Valid post logout redirect URIs"; in **Authentik**, add it as a redirect URI of type **Logout**.
2. Make the provider put the user's groups in a claim, `groups` by default:
   - **Keycloak:** add a "Group Membership" mapper with claim name `groups` and "Full group path" turned off.
   - **Authentik:** the `profile` scope already includes `groups`. Add the `offline_access` scope in the dashboard (scopes `openid profile email offline_access`), because Authentik only issues refresh tokens for that scope. In 2026.8 and later, also enable the authorization_code and refresh_token grant types on the provider.
3. In the dashboard, open **Settings → System → Single sign-on**, add the provider, and map IdP group names to dashboard groups. Then, under **Settings → System → Sign-in**, choose **Single sign-on only** or **Local accounts and single sign-on**.

How sign-in behaves:
- Users are created the first time they sign in, then matched by provider and subject.
- **Linking by email (optional, per provider).** With "Link to an existing local user with the same verified email" turned on, someone's first sign-in reaches the local user with the same email instead of creating a new one. All of these must hold, or a new user is created as usual:
  - the provider sends `email_verified: true` with the email, or the provider has "Trust this provider's email addresses" on and the local user confirmed that address in Calomir,
  - exactly one local user has that email (local users' emails are unique, ignoring case),
  - that user has no account at this provider yet.
  A disabled local user isn't linked: the sign-in is refused. Keycloak sends `email_verified` from each user's "Email verified" switch. Authentik's built-in email mapping always sends `false`, so with Authentik nothing is linked unless you give the provider your own email scope mapping that returns `"email_verified": True` (only if you trust how addresses get into Authentik). Once linked, the account belongs to the provider: its local password and two-factor sign-in are removed, its open sessions end, and its name, email and provider groups come from the provider from then on. Only turn this on for a provider whose email addresses you trust; anyone who can get a verified address there can claim the matching local account. "Trust this provider's email addresses" goes further: it links even when the provider calls the email unverified, so turn it on only where you control every account's address (for example your own Authentik, where users can't change their email). Without it, an unverified email gets a confirmation link sent to the local account's confirmed address instead.
- **Linking through a confirmation email.** With linking by email on, a first sign-in whose email the provider *doesn't* mark verified can still reach a local account. This works only when exactly one enabled local user has that address *confirmed in Calomir*, and email is set up (see Email). Calomir then holds the sign-in and sends a link to that confirmed address. Opening it in the same browser within 30 minutes links the two, as above. Otherwise the person can continue as a new user. Nobody can claim an account through an address they don't receive mail at.
- **When a first sign-in doesn't link.** If a new user is created although a local user has the same email, the sign-in's audit entry says why (`linkSkipped`: linking off, email unverified, several matches, disabled or already linked). **Settings → Users & Groups → Users** marks the new user. **Merge into …** then moves the provider account onto the local user, who keeps their groups and settings while their local password and two-factor sign-in are removed. The new user is deleted. If that local user is your only local administrator, keep another one, because the break-glass sign-in won't work for them any more.
- A user's name and email can be edited in **Settings → Users & Groups → Users** only for local users.
- Groups from mapped IdP groups are replaced at every sign-in.
- Every 5 minutes the session is checked again with the refresh token. If the IdP refuses, the session ends. If the IdP can't be reached, the session continues for up to 1 hour. A session without a refresh token lasts at most 8 hours.
- Switching to single sign-on only requires you to be signed in through the provider, and it signs out all local sessions. From then on only administrators can use a local password, and only at `/signin?local` (see Recovery).

Plain-HTTP issuers are refused unless the provider is marked "Allow plain HTTP". Use that only on a trusted network.

### Automatic sign-in and signing out

**Settings → System → Single sign-on → Sign-in order** lists the sign-in methods, the providers and **Local accounts**. Drag them into the order you want; the sign-in page shows them in that order.

- **Automatic sign-in:**
  - Providers **above Local accounts** are tried automatically, in order, when a signed-out visitor opens Calomir. Each try is silent (OIDC `prompt=none`): someone already signed in at the provider is signed in to Calomir with no page and no click.
  - A provider without a session for them passes to the next one. When none is left, they see the sign-in page, or the visitors' Home, as usual, with no error.
  - In **Single sign-on only** mode every provider is tried.
  - Automatic sign-in runs once per browser session. It doesn't run after a sign-in error, after signing out, or at `/signin?local`, which always shows the full sign-in page (useful for signing in with a local admin account).
  - It's off until you move a provider above Local accounts.
- **Signing out** of Calomir also signs out of the provider (OIDC RP-initiated logout), and the provider sends the person back to Calomir's sign-in page. The browser then isn't signed straight back in.
  - **Authentik:** the provider's **Invalidation flow** decides what that does. Authentik's default provider invalidation flow ends only the Calomir session and keeps you signed in to Authentik. Choose `default-invalidation-flow` (or another flow with a **User Logout** stage) to sign out of Authentik too.
  - **Keycloak:** signs out of the realm.

## Groups and permissions

See [docs/permissions.md](docs/permissions.md) for every permission you can grant, how group inheritance works, the built-in Administrators and Guest groups, and password policies.

**See as.** To check what someone gets without signing in as them, use **See as a member** on a group (**See as a visitor** on Guest) or **See as** on a user. Home and the menu then show their view, built on the server by the same rules that enforce access, with a banner and **Stop previewing**. It's read only: nothing can be changed and widgets don't run. You stay signed in as yourself, and nothing of theirs (sessions, tokens, linked accounts, secrets) is used. You need Manage groups (or Manage users, for a user), and you can only preview views whose permissions you hold yourself. Starting and stopping are audited.

## Icons and themes

- [docs/icons.md](docs/icons.md): the icon strings you can use for menu entries (`mdi-`, `si-`, `hl-`, `sh-`, `fa-`, emoji, `favicon`, `generative`), where icons are fetched from, and their licences.
- [docs/themes.md](docs/themes.md): choosing your theme, branding and defaults, installing themes safely, and writing a theme (with every token). An example theme is in [examples/themes](examples/themes).
- [docs/translations.md](docs/translations.md): choosing your language (English and German so far, preliminary) and adding a language.
- [docs/widgets.md](docs/widgets.md): widgets on Home, secrets, who sees what, the security model, and writing a widget package.
- [docs/repositories.md](docs/repositories.md): installing and updating widgets and themes from signed gemstone repositories. Publishing your own uses [@diademwom/repo-client](https://github.com/Shalar/repo-client) and its template.

## Menu

The menu on the left is edited under **Settings → Menu** by anyone with the `menu.manage` permission (administrators have it).

- **Folders and items.** Folders sit at the top level; an item can be at the top level or inside one folder (folders don't nest). Drag entries to reorder them or move items in and out of folders.
- **Who sees an item.** Each item lists allowed groups and denied groups, and can also name individual people (type a name in the picker); a person's own rules count like one more group of theirs. A user sees the item if they are in an allowed group (directly or through a group that inherits it) and in no denied group: denied wins. **Guest** means signed-out visitors only; to show an item to everyone, allow Guest and your signed-in groups. A folder shows when it holds an item the user can see.
- **Opening.** Items open inside the dashboard (default) or in a new tab. Opened apps stay loaded until closed, so switching between them keeps their state. When an item is saved, the server checks whether its site allows being framed; if it refuses, users get a button to open it in a new tab instead. The server isn't signed in anywhere, so when a site sends it to a sign-in page on another host (forward auth such as Authentik or Authelia), that page doesn't count: the item opens in a frame, and the browser shows the app the signed-in user sees.
- **Addresses.** An item's address is loaded by the viewer's browser, so it must be reachable from wherever they are: use the app's public `https://` address (through your reverse proxy), not a Docker name or LAN address, which won't load away from home or inside an `https://` Calomir. An item can also have a **ping address**: how Calomir's server reaches the app (its Docker name, say `http://sonarr:8989/`). If the app has a URL base (like `/sonarr`), include it in both addresses. It's used for the app's status badge, and so that a widget's link to the app's internal address opens the app at its public address, in its frame.
- **Status badges.** With the **See app status** permission (`menu.status`), each app with a ping address shows a green check on its icon when it answered Calomir's last check (at most a minute old) and a red cross when it didn't; apps without one get no badge, since the server often can't reach an app's public address from inside Docker. Calomir checks from the server, at the ping address, only while someone with the permission is looking, without credentials and without reading the answer. Each holder can turn the badges off under Account → Appearance.
- **Settings stays open.** Settings and Account stay loaded while you open an app from the menu, like an opened app: come back and the page, its tabs and any half-filled dialog are as you left them (useful to look up an API key mid-form). Their data reloads when you return. The **×** in the header closes them.
- **Live updates.** Changes to the menu, groups and memberships reach every open dashboard within a second, filtered per user on the server.

The menu only decides what people see. Hiding an item doesn't protect the service behind it: give each service its own sign-in.

## Email and password reset

**Settings → System → Email** (`settings.manage`) sets up how Calomir sends email:
- the SMTP server, port and security (STARTTLS, TLS or none);
- a user name and password (stored encrypted, never shown again);
- the sender;
- **Calomir's address**, which links in emails start with (never taken from the request).

**Send a test email** sends one to your own address. Messages are in each recipient's language.

- **Confirmed addresses.** In **Account → Profile**, a local user sees whether their email address is confirmed and can send themselves a confirmation link. Changing it needs the current password and a confirmation on the new address, and the old address is told. An address an administrator enters is unconfirmed until its owner confirms it.
- **Forgot your password?** Once email is on, the sign-in page offers it to local accounts. A single-use link, valid for one hour, goes to the account's *confirmed* address. The answer is the same whether or not the account exists, and requests are rate-limited. The new password must meet the user's policy, and their other sessions are signed out. Two-factor sign-in stays on; recovery codes remain the way back for a lost device. Single sign-on users reset their password at their provider.
- Every step is audited, without tokens or passwords.

## Background jobs

**Settings → System → Jobs** (the `settings.manage` permission) lists the work Calomir does on a schedule: for each job, how often it runs, whether it's on, how its last run went and when it runs next, with a **Run now** button. Only one Calomir runs a given job at a time, even when several containers share a database (a lease in the database). A failed run is shown on the page and in the server log, and never stops Calomir. Runs and changes are in the audit log.

- **Refresh the icon cache** (weekly by default) fetches menu icons and the logo from other sites again, so changed favicons and icon sets show. If a site can't be reached, the cached copy is kept.
- **Refresh package repositories** (daily) fetches every package repository's signed index again, so new widget and theme versions show. It never installs anything by itself.
- **Check for updates** (daily) asks GitHub whether a newer Calomir is out on your release channel. It sends only a request for the list of releases, with nothing about your instance. Switch it off to stop all such requests.

## Updates

**Settings → System → Updates** shows the running version and the newest release on the channel you choose, with its release notes and the image to pull (`ghcr.io/shalar/calomir:<version>`). Admins with `settings.manage` also get a short notice when an update is out, which they can dismiss. Calomir never updates itself.

| Channel | Includes | For |
|---|---|---|
| Stable | Full releases (`v1.2.3`) | Everyone |
| Semi-stable | Also betas and release candidates (`v1.3.0-beta.1`, `v1.3.0-rc.1`), which are feature-frozen | People who want the next release early |
| Cutting edge | Also alphas and work in progress (`v1.3.0-alpha.1`) | Testers |

## Recovery

**Signing in with a local account:** open `https://<dashboard>/signin?local`. That address always shows the local sign-in form and never signs you in automatically, so a local account works even while automatic sign-in is on.

It's also the break-glass way in when the identity provider is down. In *Single sign-on only* mode local passwords are turned off for everyone except **administrators**, who can still sign in there with their local password, their two-factor sign-in and their password policy as usual. The audit log marks those sign-ins `breakGlass`.

If the identity provider is down or misconfigured, get a one-time admin link from the host:

```sh
docker exec calomir node dist/server/cli.js recover --base-url https://dashboard.example
# optionally: --user <admin username>
```

The link works once, expires after 15 minutes, and opens a short session: 1 hour by default (`SESSION_RECOVERY_LIFETIME`), never extended. Only someone with a shell on the host can create one. Each link is recorded in the audit log.

## Single-user mode

For a dashboard on a home network with one person, you can skip signing in. It is off by default, and you turn it on in `config.json` only:

```json
{ "version": 1, "singleUser": { "enabled": true, "allowedNetworks": ["192.168.1.0/24"], "acknowledgeRisk": false } }
```

Set it up before setup, and leave the password empty when you create the administrator.

Visitors are signed in automatically as that administrator, but only while all of these hold:
- The identity mode is local.
- There is exactly one user, and it's an enabled, passwordless administrator.
- The client IP is inside `allowedNetworks`. The default is loopback and private ranges.

Adding a second user or a password, or turning on single sign-on, turns it off. A warning is shown until you set `acknowledgeRisk` to `true`.

## Security notes

- **Headers.** Every page is sent with a Content-Security-Policy that only lets Calomir's own scripts run and only lets the browser talk to Calomir. Menu items may still frame any http(s) address. Over HTTPS, Calomir also sends `Strict-Transport-Security` (one year, without `includeSubDomains`). Behind a reverse proxy, list the proxy in `trustedProxies` (see [Configuration](#configuration)) so Calomir knows the request came in over HTTPS.
- **At rest.** Passwords are stored as argon2id hashes, and sign-in sessions and one-time tokens only as SHA-256 hashes. Every other secret (widget API keys, logins and addresses, OIDC client secrets and tokens, TOTP seeds, the SMTP password, sign-in state) is encrypted with AES-256-GCM under `master.key`, which lives in the data directory, never in the database. A copy of a PostgreSQL or MariaDB database alone reveals no secret. With SQLite, the database file and the key share the data directory, so protect that directory, and its backups, as a whole.
- **Password guessing** is slowed per username and per address (10 and 50 failures in 15 minutes). The counts are kept in memory, so restarting Calomir resets them.
- **Widgets** run sandboxed and never see API keys; see [docs/widgets.md](docs/widgets.md#security-model).

## Development

To try everything built so far, run `npm run demo`; [docs/demo.md](docs/demo.md) lists its users and what to try.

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
