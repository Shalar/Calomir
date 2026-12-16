# Environment variables

Calomir reads a few environment variables once, at startup. Everything else (the database chosen in setup, trusted proxies, single-user mode) lives in `DATA_DIR/config.json`, and everything you change in Settings lives in the database, so it can change without a restart.

A variable that is set but invalid stops startup with a one-line message naming it and saying what's wrong, and the process exits with code 1. An unset or empty variable uses its default. Calomir ignores variables it doesn't know.

## Server

These apply to the server (`node dist/server/main.js`) and the host recovery command (`node dist/server/cli.js recover`), which must see the same values to find the same data. The Docker image sets the ones marked "image".

| Variable | Default | Accepted values | What it controls |
|---|---|---|---|
| `PORT` | `8080` | Whole number, 1–65535 | The port to listen on. The image's health check (`dist/server/healthcheck.js`) reads it too, and the recovery command uses it for its default link address. |
| `HOST` | `0.0.0.0` | An address or host name | The address to listen on. `0.0.0.0` means every interface; `127.0.0.1` only this machine. |
| `DATA_DIR` | `./data` (image: `/data`) | A directory path | Where `config.json`, the SQLite database (`calomir.db`), the encryption key (`master.key`), the instance keys and the icon cache live. Created with access for the app's user only. Back it up. |
| `DATABASE_URL` | unset | `sqlite:/path/file.db`, `postgres://user:password@host:5432/name`, `mariadb://user:password@host:3306/name` (optionally `?sslmode=…`) | Overrides the database chosen during setup. While it's set, setup skips choosing a database (it only verifies this one) and saves no URL of its own. Treat it as a secret: it contains the database password. |
| `WEB_ROOT` | `dist/web` (image: `/app/dist/web`) | A directory path | Where the built web interface is. Only change it if you moved the build. |
| `MIGRATIONS_DIR` | `migrations` (image: `/app/migrations`) | A directory path | Where the database migrations are. Only change it if you moved them. |
| `NODE_ENV` | unset (image: `production`) | `production` | Not read by Calomir itself; libraries use it to turn off development behaviour. Leave it as the image sets it. |
| `NO_COLOR` | unset | Any value | Turns off coloured log output. The demo and browser tests set it. |

## Sessions

How long a sign-in lasts. See [How sign-in sessions work](#how-sign-in-sessions-work) below.

| Variable | Default | Accepted values | What it controls |
|---|---|---|---|
| `SESSION_IDLE_TIMEOUT` | `14d` | A duration: whole number plus `s`, `m`, `h` or `d` (for example `12h`, `30m`), from 1 minute to 3650 days; no longer than `SESSION_MAX_LIFETIME` | A session ends after this long without use. Each use pushes the end back. |
| `SESSION_MAX_LIFETIME` | `90d` | A duration, as above | No session lasts longer than this, however often it's used. It's also the session cookie's `Max-Age`, so the browser forgets the cookie when the server would refuse it anyway. |
| `SESSION_RECOVERY_LIFETIME` | `60m` | A duration, as above | How long a session opened with a host recovery link lasts. It isn't extended by use, and its cookie's `Max-Age` is the same. The recovery command's message states this length. |

Examples of values that are refused: `14` (no unit), `14 days`, `1.5h`, `0m`, `30s` (under a minute), `3651d`, and `SESSION_IDLE_TIMEOUT=120d` with the default 90-day maximum.

After a restart with new values, existing sessions follow them too: a shorter maximum (or recovery) lifetime ends sessions already older than it at their next request, and a new idle timeout applies from each session's next use. Cookies already in browsers keep their old `Max-Age` until the next sign-in, but the server's limits are what count.

### How sign-in sessions work

The session cookie (`calomir_session`) holds a random 32-byte token, and nothing else. The database stores only the token's SHA-256 hash, together with the session's user, expiry and sign-in method. Each request hashes the cookie and looks the session up, so signing out, disabling a user, a password change or a sign-in provider's logout ends the session at once. The cookie is `HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS, and path `/`.

Single sign-on sessions are also checked with the provider every 5 minutes; those intervals aren't configurable (see the README).

## Widget media

Limits on the cameras and videos widgets show, which Calomir relays from their services. A viewer is a signed-in person (all their devices together) or, signed out, an address.

| Variable | Default | Accepted values | What it controls |
|---|---|---|---|
| `MEDIA_STREAMS_PER_VIEWER` | `4` | Whole number, 1–1000 | How many cameras and videos one viewer may watch at once. Another is refused until one closes. |
| `MEDIA_STREAMS_PER_WIDGET` | `20` | Whole number, 1–100000 | How many cameras and videos one widget may be showing at once, to everyone together. |
| `MEDIA_MAX_MBPS` | unset (no cap) | A number of megabits a second above 0 | A cap on everything Calomir relays for widgets' media together. Over it, cameras skip frames and videos slow down; nothing is refused. |

## Experiments

Features that aren't finished. They're off unless switched on, and they may change or disappear in any release. They only change what the interface offers: every permission check stays the same. A value other than `true`, `false` or empty stops startup, like any other invalid variable.

| Variable | Default | Accepted values | What it controls |
|---|---|---|---|
| `CALOMIR_EXPERIMENTAL_GROUP_GRAPH` | `false` | `true`, `false` | Adds a **Graph** view to Settings → Users & Groups → Groups, drawing groups as boxes with lines to what they inherit from. It gets hard to follow with many groups or parents and is no longer being developed; the **Outline** view, always available, shows the same inheritance. |

## Tests

These are read by the test suites only, never by the server.

| Variable | Default | Accepted values | What it controls |
|---|---|---|---|
| `CALOMIR_TEST_DB` | `sqlite` | `sqlite`, `postgres` (or `postgresql`), `mariadb` | Which database the integration tests (`npm run test:integration`) run on. `npm run test:matrix` sets it for each in turn. |
| `CALOMIR_TEST_PG_URL` | `postgres://calomir:calomir_test_pw@127.0.0.1:55433/calomir?sslmode=disable` | A Postgres URL whose user may create databases | The Postgres server the integration tests make their throwaway databases on. The default is the `npm run db:up` container. |
| `CALOMIR_TEST_MARIADB_URL` | `mariadb://calomir:calomir_test_pw@127.0.0.1:53307/calomir?sslmode=disable` | A MariaDB URL whose user may create `calomir_t_*` databases | The same, for MariaDB. |
| `CALOMIR_TEST_LOG` | unset | `1` | Shows the server's warnings and errors during integration tests (they're hidden otherwise). |

The browser tests (`npm run test:e2e`, `npm run test:e2e:oidc`) start real servers with `PORT`, `HOST`, `DATA_DIR` and `NO_COLOR` set for each, and otherwise pass your environment through. So a `SESSION_*` or `DATABASE_URL` set in your shell reaches those servers too.

## Demo flags

The demos take command-line flags, not environment variables (pass them after `--`, for example `npm run demo -- --no-build`). They set `PORT=18480`, `HOST=127.0.0.1`, `DATA_DIR` and `NO_COLOR` for the server they start, and pass the rest of your environment through, so you can try the session variables with them: `SESSION_IDLE_TIMEOUT=5m npm run demo`.

| Flag | Works with | What it does |
|---|---|---|
| `--no-build` | `demo`, `demo:setup` | Skips `npm run build`. |
| `--keep` | `demo`, `demo:setup` | Keeps the data from last time (`./demo-data` or `./demo-setup-data`) instead of starting fresh. |
| `--verbose` | `demo`, `demo:setup` | Prints the server's log as well. |
| `--setup` | `demo` (`npm run demo:setup` adds it) | Starts in setup mode, to try the setup wizard. |
| `--no-db` | `demo:setup` | Doesn't start the Postgres and MariaDB containers; only SQLite is offered. |

See [demo.md](demo.md) for what each demo contains.

## Not environment variables

- **The setup token** is generated at each start in setup mode and printed to the log; it can't be set.
- **Trusted proxies and single-user mode** are in `DATA_DIR/config.json` (see the README).
- **There is no update check** yet, so there is nothing to turn off. (An Updates page is planned.)
