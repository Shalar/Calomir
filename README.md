# Calomir

A self-hosted dashboard where an identity provider can be the single source of truth, permissions form a graph, and the menu updates live across open sessions.

**Status:** MVP stage 2: everything from stage 1 (setup, first admin, local sign-in, the global guard, the Docker image), plus the group permission graph, OIDC single sign-on (tested with Keycloak and Authentik), identity modes, TOTP, single-user mode, host-side recovery and the admin screens.

## Run with Docker

```sh
docker buildx build --secret id=npmrc,src=$HOME/.npmrc -t calomir:local .
docker run -d --name calomir -p 8080:8080 -v calomir-data:/data calomir:local
docker logs calomir    # shows the one-time setup token
```

Open http://localhost:8080, enter the token, choose a database (SQLite is preselected), and create the first administrator. Setup routes close once setup completes, and later restarts go straight to the dashboard.

The `@diademwom` packages come from a private registry, so the build needs an `.npmrc` with its token, passed as a BuildKit secret. It never ends up in an image layer. During development that registry is reachable only on the maintainer's LAN, so `npm install` and image builds work only from there; hosted CI can't build the image yet.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `DATA_DIR` | `/data` in the image | Holds `config.json`, the SQLite database and keys. Only the app's user can read it |
| `DATABASE_URL` | unset | Overrides the database saved during setup: `sqlite:/data/x.db`, `postgres://…`, `mariadb://…` |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Listen address |

Behind a reverse proxy, list the proxy's addresses in `trustedProxies` in `config.json`, so client IPs and HTTPS are detected correctly.

`DATA_DIR/master.key` encrypts stored secrets (OIDC client secrets, refresh tokens, TOTP seeds). Back it up with the database: without it those secrets can't be read.

## Single sign-on (OIDC)

1. At the identity provider, create a confidential OIDC client using the Authorization Code flow with PKCE (S256). Register these URIs, replacing `<slug>` with the name you'll give the provider in the dashboard:
   - Redirect URI: `https://<dashboard>/api/auth/oidc/<slug>/callback`
   - Back-channel logout URI (optional): `https://<dashboard>/api/auth/oidc/<slug>/backchannel-logout`
2. Make the provider put the user's groups in a claim, `groups` by default:
   - **Keycloak:** add a "Group Membership" mapper with claim name `groups` and "Full group path" turned off.
   - **Authentik:** the `profile` scope already includes `groups`. Add the `offline_access` scope in the dashboard (scopes `openid profile email offline_access`), because Authentik only issues refresh tokens for that scope. In 2026.8 and later, also enable the authorization_code and refresh_token grant types on the provider.
3. In the dashboard, open **Sign-in providers**, add the provider, and map IdP group names to dashboard groups. Then choose **Settings → Single sign-on only** or **Local accounts and single sign-on**.

How sign-in behaves:
- Users are created the first time they sign in, matched by provider and subject, never by email.
- Groups from mapped IdP groups are replaced at every sign-in.
- Every 5 minutes the session is checked again with the refresh token. If the IdP refuses, the session ends. If the IdP can't be reached, the session continues for up to 1 hour. A session without a refresh token lasts at most 8 hours.
- Switching to single sign-on only requires you to be signed in through the provider, and it signs out all local sessions.

Plain-HTTP issuers are refused unless the provider is marked "Allow plain HTTP". Use that only on a trusted network.

## Recovery

If the identity provider is down or misconfigured, get a one-time admin link from the host:

```sh
docker exec calomir node dist/server/cli.js recover --base-url https://dashboard.example
# optionally: --user <admin username>
```

The link works once, expires after 15 minutes, and opens a 1-hour session. Only someone with a shell on the host can create one. Each link is recorded in the audit log.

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

## Development

```sh
npm install
npm run build && DATA_DIR=./data npm start
npx vite                     # frontend dev server on :5173, proxying /api to :8080
npm run check
npm run db:up && npm run test:matrix           # integration tests on SQLite, Postgres, MariaDB
npm run oidc:up && npm run test:e2e:oidc       # browser tests against real Keycloak and Authentik
```

See [AGENTS.md](AGENTS.md) for conventions and the test matrix.
