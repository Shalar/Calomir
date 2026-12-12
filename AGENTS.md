# Calomir: guide for contributors and coding agents

Calomir is a self-hosted dashboard, licensed under the AGPL-3.0-or-later (see `LICENSE`). This guide is the rulebook for changes: follow it, and update it when a change makes it wrong.

## Rules that apply everywhere

- **The server enforces; the UI reflects.** Every route goes through a global guard and must declare `@Public()`, `@RequireSignIn()`, `@RequirePermission(...)` or (setup mode only) `@RequireSetupToken()`. `test/unit/route-declarations.test.ts` fails on an undeclared route. Hiding something in React is never protection.
- **Identity comes from the session only.** Never read a user ID or group from a request body, query or header.
- **Validate all external input at runtime** with zod (`src/validation/parse-input.ts`): request bodies, queries, config files, stored JSON, OIDC claims and widget manifests.
- **Errors** are custom classes in `src/errors/app-errors.ts`, narrowed from `unknown` with `instanceof`. Unknown errors are logged and answered with a generic 500.
- **Form errors name their field.** `parseInput` sends a machine-readable `fields` list (`{ path, code, limit? }`) next to the readable issues, and a conflict about one field (a name already used) passes `fields` to `ConflictError`. Forms show these next to the field with `Field` and `ui/form-errors` (or `ui/use-form-errors`), in plain, translated words. They never show validator text.
- **Secrets** (passwords, tokens, API keys, DB passwords) never appear in responses, logs or audit details.
- **Every page and dialog works on desktops, tablets and phones.** `test/e2e/layout.e2e.ts` visits every page, the main dialogs and the widgets on all three and fails on anything that scrolls sideways, squeezed or clipped text, controls cut off or covered, stacked cards not 16px apart, and (on touch screens) buttons under 24px. Card spacing comes from the page (`.page > .card`), never from a card's own class. A new Settings page goes in its `PAGES`; a part meant to scroll sideways goes in `ALLOWED_SCROLLERS` (`test/e2e/layout-checks.ts`) with the reason. Wide tables use `stack-on-phone` (or `stack-on-tablet`), with `data-label` on cells whose value needs its column's name.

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
| `src/config/` | Environment settings, experiments (`CALOMIR_EXPERIMENTAL_*`: off by default, interface only, never a permission check), data-volume paths, config.json schema and store |
| `src/setup/` | Setup logic with no HTTP (token, database step, first admin, flow). Screens are in `frontend/src/setup` |
| `src/setup-http/` | Setup-mode NestJS module, controller and token guard |
| `src/app/` | Normal-mode root module |
| `src/auth/` | Sessions, cookies, local sign-in, TOTP, password policy, identity modes, single-user mode, recovery, user admin, principal resolution |
| `src/auth/oidc/` | OIDC providers, sign-in flow with browser binding, account sync, session revalidation, back-channel logout, openid-client adapter |
| `src/permissions/` | Permission catalog, route decorators, global guard, group DAG and authz version, effective-permission resolver with explain, "you can only give what you hold" (`permission-delegation.ts`: also covers changing a user, which needs every permission they hold) and the last-administrator guard (`last-admin.ts`). Guest applies only to signed-out visitors and takes no part in inheritance |
| `src/menu/` | Menu entities' service (fractional positions, per-entry versions), visibility filter, framing check, user and admin routes |
| `src/events/` | Change feed (polls version counters) and the per-connection SSE hub shared by menu and, later, widgets |
| `src/cli.ts`, `src/cli/` | Host-side CLI (`node dist/server/cli.js recover`) |
| `src/preferences/` | Per-owner preferences (theme, mode, language; `preference-catalog.ts` lists them). Owners are users and Guest: Guest's preferences are the instance defaults, so a user's missing value falls back to Guest's, then to the built-in value. Guests can't change their own; admins change them as "defaults" |
| `src/widgets/host/` | Widget host: manifest contract (incl. each service's required `url` type, `storage`, `links`, `perUser` own sources, and the `ui` room a widget asks for on Home in `widget-layout.ts`: width, width by a setting, maximum height, which admins override per widget), package reader and packages (uploaded or from repositories, in the database; Calomir ships none), `OutboundCallService` (the only path to outside services: approval, read-only guests, declared actions, origin-bound secrets, projection, per-viewer data filters from `data-filters.ts`), widgets on Home, rules for data filters and people views (`people-views.ts`: who sees whose names), linked accounts. People's own sources (`personal-sources.service.ts`; public addresses only via `public-fetch.ts` unless the admin allows an internal origin; admins see pseudonyms from `pseudonyms.ts`) per-person storage (`widget-storage.service.ts`), and people's own sign-ins to services marked `userSignIn` (`user-sign-ins.service.ts`: no shared secret; their calls go out as them). No widget code runs on the server |
| `src/secrets/` | The secret vault (AES-256-GCM) and the named secret store (write-only values, allowed origins). A secret is a pair: the service it's for (a manifest service's lowercase `service` slug) and its type (`key`, `login`, `template`: an address with `{n}` tags filled from manifest-declared fields). A widget service's manifest `secret` names the type and how it's sent (`src/widgets/host/service-kinds.ts`, `service-credentials.ts`, `service-target.ts`). Every new secret passes a test first (`secret-test.controller.ts`, `secret-test-tokens.ts`); admins add them in the New secret dialog |
| `widget-sdk/` | The SDK/postMessage protocol widgets use from their sandboxed iframe. Calomir ships no widgets: the calendar's source is in `diademwom/widgets`, which publishes it to the Rawn repository, and `test/fixtures/widgets/calendar/` is a copy of its built package for tests. `widget-sdk/` is MIT-licensed (each file starts with `// SPDX-License-Identifier: MIT`; keep that line on new files there) and published to npm as `@diademwom/calomir-widget-sdk` (tag `widget-sdk-v<version>`, `.github/workflows/widget-sdk.yml`); keep it dependency-free |
| `src/jobs/` | Background jobs: `JobScheduler` (due checks every minute, a lease row per job so one instance runs it, results and audit), the jobs admin routes, and the jobs themselves (`icon-refresh.job.ts`). A job implements `JobDefinition` and is added to the `JOBS` provider in `src/app/normal-mode.module.ts`; its interface text goes under `settings.jobs.<name>` |
| `src/updates/` | Update checker: release tags and channels (`release-version.ts`), the GitHub check and per-admin dismissal (`UpdateCheckService`), the `updates.check` job and the admin routes. Sends nothing about the instance |
| `src/repositories/` | Gemstone repositories through `@diademwom/repo-client`, which owns the format, fetching, signatures, freshness, compatibility and the size/sha256 checks. Here: `RepositoryService` (builds the `RepoClient` with Calomir as host, maps its failures to Calomir errors), `MikroOrmRepoStore` (its `RepoStore` over `calomir_repository`), the bucket handlers in `handlers/` (`widgets` → the widget reader, `themes` → the theme bundle checks), `REPOSITORY_FETCH` (lets tests fake fetch), the admin routes and the `repositories.refresh` job. Publishing lives in repo-client (`diadem-repo` and its template) |
| `src/email/` | Email: SMTP settings (password in the vault, links built from the admin-set public address), the transport (nodemailer; `EMAIL_TRANSPORT` lets tests capture mail), translated messages, hashed single-use tokens, confirming and changing addresses, and password reset |
| `src/audit/` | Audit log writer and admin read route |
| `src/db/` | Entities, database opener, table ownership |
| `src/i18n/` | Supported interface languages and Accept-Language matching (dependency-free, shared with the frontend). Catalogs are in `frontend/src/i18n/locales`; `en.json` is the reference and `test/unit/i18n-catalogs.test.ts` keeps the others in step |
| `src/icons/` | Icon resolver configuration shared with the frontend, grab-and-cache of remote icons, the public icon route, and the instance's own uploaded icons (`custom:<name>`: file checks, storage, admin routes) |
| `src/system/` | Key/value system state, version counters, built-in groups |
| `src/http/` | Express middleware (security headers, cross-site protection), error filter, client info, themed index.html renderer |
| `src/themes/` | Theme token contract (its contrast pairs cover text on highlights and layers, judged over what they sit on with `under`; backdrop focus and phone backdrop), catalog on `@diademwom/theme-engine` (install, CSS incl. system mode), glass cards (`card-glass.ts`: the card tokens' CSS and the glass contrast check; `styles.css` combines them with the visitor's `data-card`), the built-in `calomir` theme (dark and light modes), instance branding and per-user appearance (service and routes). Example themes are in `examples/themes/`; the Calomir logo variants in `frontend/public/brand/`. What any app's themes could use (token kinds, contrast rules, backdrop and image handling) belongs in theme-engine, not here; Calomir keeps only its own contract and choices |
| `migrations/` | Generated per dialect by `npm run migrations:generate -- --name <label>`; never edit by hand |
| `docs/` | User-facing guides, indexed in the README's Documentation table (installation, sign-in, permissions, menu, widgets, repositories, themes, icons, translations, administration, security, demo); the README stays a short front page. `docs/permissions.md` must match `src/permissions/permission-catalog.ts`, `docs/icons.md` the providers in `src/icons/icon-config.ts`, `docs/themes.md` the tokens in `src/themes/theme-contract.ts`, `docs/environment-variables.md` every `process.env` read (`src/config/runtime-settings.ts`, `src/config/session-lifetime.ts`, `src/config/experiments.ts`, the test support files), `docs/reverse-proxies.md` the port, `trustedProxies`, body limits, SSE path and OIDC callback addresses, `docs/repositories.md` the admin flow, the buckets Calomir handles and the checks (the format itself is repo-client's `docs/FORMAT.md`), `docs/translations.md` what is and isn't translated (`test/unit/no-literal-text.test.ts` keeps literal text out of the React code) |
| `frontend/` | React app (Vite, React Router), built to `dist/web`. `src/shell` is the layout (sidebar that overlays on hover and pushes when pinned, phone drawer, header, frames, live menu); `src/app` holds sign-in and the Account screen (Profile, Security, Appearance); `src/ui` holds shared pieces: `TabbedArea` (Account's tabs), `SectionedTabs` (Settings' section and page tabs), `Dialog` and `ConfirmDialog` (every add/edit form and every delete question), `Field` (label, required/optional marker, help and error for one control), `form-errors` and `use-form-errors` (per-field errors from the server or the form's own checks), `Switch`, `SaveStatus`; `src/i18n` is the translation setup; `src/admin` the Settings pages, grouped by `AdminArea` into Users & Groups, Menu, Widgets, Appearance and System, with the menu editor in `src/admin/menu` |
| `test/unit`, `test/integration`, `test/e2e` | Vitest unit, Vitest DB-matrix integration (with an in-process fake IdP in `test/support`), Playwright browser tests (`@oidc` ones use `docker-compose.oidc.yml`) |

## Commands

```sh
npm run check                     # typecheck, lint, unit tests, build
npm run db:up && npm run test:matrix   # integration suite on SQLite, Postgres 15 and MariaDB 10.11
npm run test:e2e                  # build, then Playwright browser tests (without @oidc)
npm run oidc:up && npm run test:e2e:oidc   # browser tests against real Keycloak and Authentik
npm run arr:up && npm run test:arr          # contract tests against real Sonarr, Radarr and Lidarr
npm run migrations:generate -- --name add_something
```

CI (`.github/workflows/ci.yml`) runs `npm run check`, the database matrix and the browser tests on every push; the `@oidc` and arr suites stay local. All dependencies, the `@diademwom` packages included, come from the public npm registry. Releases: bump `package.json`, then push a matching tag (`v1.2.3`, or `v1.3.0-alpha.1`, `-beta.N`, `-rc.N` for pre-releases: the update checker sorts and assigns channels by these suffixes alone, and ignores any other tag format); `.github/workflows/release.yml` publishes the image to `ghcr.io/shalar/calomir` (amd64 and arm64) and creates the GitHub release.

Integration tests pick the database from `CALOMIR_TEST_DB` (`sqlite`, `postgres`, `mariadb`). Set `CALOMIR_TEST_LOG=1` to see server warnings. API writes need `Content-Type: application/json` even when there is no body, so send `{}`.
