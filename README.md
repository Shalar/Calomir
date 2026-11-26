# Calomir

A self-hosted dashboard where an identity provider can be the single source of truth, permissions form a graph, and the menu updates live across open sessions.

**Status:** MVP stage 1 (foundation): first-run setup, the first admin, local sign-in, the global permission guard and the Docker image.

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

## Development

```sh
npm install
npm run build && DATA_DIR=./data npm start
npx vite                     # frontend dev server on :5173, proxying /api to :8080
npm run check
```

See [AGENTS.md](AGENTS.md) for conventions and the test matrix.
