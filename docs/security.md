# Security

What Calomir protects, and how. Permissions and who sees what are in [permissions.md](permissions.md); the widget sandbox in [widgets.md](widgets.md#security-model).

- **Headers.** Every page is sent with a Content-Security-Policy that only lets Calomir's own scripts run and only lets the browser talk to Calomir. Menu items may still frame any http(s) address. Over HTTPS, Calomir also sends `Strict-Transport-Security` (one year, without `includeSubDomains`). Behind a reverse proxy, list the proxy in `trustedProxies` (see [Configuration](installation.md#configuration)) so Calomir knows the request came in over HTTPS.
- **At rest.** Passwords are stored as argon2id hashes, and sign-in sessions and one-time tokens only as SHA-256 hashes. Every other secret (widget API keys, logins and addresses, OIDC client secrets and tokens, TOTP seeds, the SMTP password, sign-in state) is encrypted with AES-256-GCM under `master.key`, which lives in the data directory, never in the database. A copy of a PostgreSQL or MariaDB database alone reveals no secret. With SQLite, the database file and the key share the data directory, so protect that directory, and its backups, as a whole.
- **Password guessing** is slowed per username and per address (10 and 50 failures in 15 minutes). The counts are kept in memory, so restarting Calomir resets them.
- **Widgets** run sandboxed and never see API keys; see [widgets.md](widgets.md#security-model).
- **The container** runs as an ordinary user, never as root, writes only to `/data`, and needs no privileges: the example [docker-compose.yml](../docker-compose.yml) drops every capability, forbids gaining new ones and keeps the root filesystem read-only ([installation.md](installation.md#run-with-docker)).
- **Backups.** Keep `master.key` apart from database backups: without it the stored secrets can't be read, and with both, they can. Losing it loses every stored secret.
