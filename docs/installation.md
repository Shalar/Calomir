# Installing Calomir

How to run Calomir with Docker, set it up, and configure it. Using it once it's running is covered by the other guides, listed in the [README](../README.md#documentation).

## Run with Docker

```sh
docker run -d --name calomir -p 8080:8080 -v calomir-data:/data ghcr.io/shalar/calomir:1.1.0-alpha.9
docker logs calomir    # shows the one-time setup token
```

Just want a look? `docker run --rm -p 8080:8080 -p 18490:18490 ghcr.io/shalar/calomir:demo` starts a demo with sample data, every theme and a calendar; sign in as admin / password ([demo.md](demo.md#the-demo-image)).

Images are published for linux/amd64 and linux/arm64. Each release has its own tag (`:1.1.0-alpha.5`). Alphas get only that tag, with no `:alpha`. `:beta` follows the newest beta, which is still 1.0.0-beta.2 until 1.1 reaches beta, and `:latest` will be the newest stable release once there is one. To build one yourself instead: `docker build -t calomir:local .`

The container runs as an ordinary user (`node`, uid 1000), never as root, and writes only to `/data`. To run it as another user, use Docker's own setting (`--user 1001:1001`, or `user: "1001:1001"` in Compose) with a data folder that user owns, such as a bind-mounted host folder: the image's own `/data` belongs to uid 1000. It needs no extra privileges, so `cap_drop: [ALL]`, `no-new-privileges` and a read-only root filesystem work too ([docker-compose.yml](../docker-compose.yml) shows them). `TZ` isn't needed: Calomir keeps times in UTC and every browser shows them in its own time zone.

A database set up by a Calomir from before 1.1.0-alpha.9 can't be used: 1.1.0-alpha.9 starts the database history afresh. Set those up again on a new, empty database (or data directory).

## Setup

Open http://localhost:8080, enter the token, and follow the setup wizard:

1. **Database:** SQLite (preselected, a file in the data directory), or PostgreSQL 15+ / MariaDB 10.11+ with host, port, database name, username and password fields (or paste a connection URL). Test the connection to continue. A database this version of Calomir set up can be reused; one from before 1.1.0-alpha.9 is refused, so start those with an empty database.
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

**[environment-variables.md](environment-variables.md) lists every variable**, with accepted formats, plus the test variables and demo flags. An invalid value stops startup with a message naming the variable.

Behind a reverse proxy, list the proxy's addresses in `trustedProxies` in `config.json`, so client IPs and HTTPS are detected correctly. **[reverse-proxies.md](reverse-proxies.md)** shows how, with ready-made configurations for SWAG, Nginx Proxy Manager, Caddy, Traefik, nginx and Cloudflare Tunnels, and troubleshooting for single sign-on behind a proxy.

`DATA_DIR/master.key` encrypts stored secrets (widget secrets and people's own sources, OIDC client secrets and tokens, TOTP seeds, the SMTP password). Back it up, and keep that copy apart from database backups: without the key those secrets can't be read, and with both, they can. Calomir won't start with a database and a key that don't belong together (a restored database with a new data directory, say): it says so, and starts once the original key is back.
