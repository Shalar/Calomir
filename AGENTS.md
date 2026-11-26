# Calomir: guide for contributors and coding agents

Calomir is a self-hosted dashboard. This guide is the rulebook for changes: follow it, and update it when a change makes it wrong.

## Rules that apply everywhere

- **The server enforces; the UI reflects.** Every route goes through a global guard and must declare `@Public()`, `@RequirePermission(...)` or (setup mode only) `@RequireSetupToken()`. `test/unit/route-declarations.test.ts` fails on an undeclared route. Hiding something in React is never protection.
- **Identity comes from the session only.** Never read a user ID or group from a request body, query or header.
- **Validate all external input at runtime** with zod (`src/validation/parse-input.ts`): request bodies, queries, config files, stored JSON, OIDC claims and widget manifests.
- **Errors** are custom classes in `src/errors/app-errors.ts`, narrowed from `unknown` with `instanceof`. Unknown errors are logged and answered with a generic 500.
- **Secrets** (passwords, tokens, API keys, DB passwords) never appear in responses, logs or audit details.

## TypeScript style

- C#-style classes with explicit types and explicit member accessibility. No `any`, no `@ts-ignore`.
- Interfaces have no `I` prefix. Methods and properties are camelCase.
- NestJS injection always names its token: `@Inject(SessionService) private readonly sessions: SessionService`. Decorator metadata is off.
- Entities use MikroORM `defineEntity` (no decorators). Every table is prefixed `calomir_`; anything else in a database belongs to someone else and is never touched.
- Each file starts with a short header comment (purpose, responsibilities, public APIs, dependencies, notes). Keep files under ~400 lines and give each one responsibility.

## Layout

| Path | Contents |
|---|---|
| `src/kernel/` | Boot, the HTTP host that switches setup to normal mode in-process, NestJS app factory |
| `src/config/` | Environment settings, data-volume paths, config.json schema and store |
| `src/setup/` | Setup logic with no HTTP (token, database step, first admin, flow). Screens are in `frontend/src/setup` |
| `src/setup-http/` | Setup-mode NestJS module, controller and token guard |
| `src/app/` | Normal-mode root module |
| `src/auth/` | Sessions, cookies, local sign-in, password policy, principal resolution |
| `src/permissions/` | Permission catalog, route decorators, global guard, effective-permission resolver |
| `src/audit/` | Audit log writer and admin read route |
| `src/db/` | Entities, database opener, table ownership |
| `src/system/` | Key/value system state, built-in groups |
| `src/http/` | Express middleware (security headers, cross-site protection), error filter, client info, themed index.html renderer |
| `src/themes/` | Theme token contract, catalog on `@diademwom/theme-engine`, and the built-in `calomir` theme (V2's dark and light palettes as its two modes) |
| `migrations/` | Generated per dialect by `npm run migrations:generate -- --name <label>`; never edit by hand |
| `frontend/` | React app (Vite), built to `dist/web` |
| `test/unit`, `test/integration`, `test/e2e` | Vitest unit, Vitest DB-matrix integration, Playwright browser tests |

## Commands

```sh
npm run check                     # typecheck, lint, unit tests, build
npm run db:up && npm run test:matrix   # integration suite on SQLite, Postgres 15 and MariaDB 10.11
npm run test:e2e                  # build, then Playwright browser tests
npm run migrations:generate -- --name add_something
```

Integration tests pick the database from `CALOMIR_TEST_DB` (`sqlite`, `postgres`, `mariadb`).
