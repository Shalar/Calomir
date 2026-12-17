# Trying Calomir: the demo

`npm run demo` builds Calomir, starts it at **http://127.0.0.1:18480** with sample users, groups and a menu, and keeps it running until you press Ctrl+C. It's for trying things out on your own machine; never reuse its passwords.

```sh
npm run demo                          # build, start fresh
npm run demo -- --no-build            # skip the build
npm run demo -- --no-build --keep     # also keep the data from last time (./demo-data)
npm run demo:setup                    # try the setup wizard instead (see below)
npm run demo:shots -- /account         # screenshot pages on desktop, tablet and phone (demo running)
npm run oidc:up && npm run demo       # with Keycloak and Authentik sign-in buttons
```

Each start wipes `./demo-data` unless you pass `--keep`. Port 18480 is also used by the Keycloak and Authentik browser tests, so stop the demo before running `npm run test:e2e:oidc`; the demo refuses to start if the port is taken.

The demo also starts a few tiny sample apps on port 18490 for the menu to open.

Widgets and themes come from [Rawn](https://github.com/diademwom/Rawn), as on a real instance: the demo enables it and installs everything it offers that this Calomir instance can take (widgets approved), so you see what's actually published. It prints what it installed and anything it couldn't (a theme a newer check refuses, say). Without internet it falls back to the test copy of the Calendar and the Harbor example theme. A rebuild (`npm run build`) while the demo runs is picked up on the next page load.

To see a page on a desktop, a tablet and a phone at once, run `npm run demo:shots -- /settings/appearance/themes` (any paths, `--as dana` or `--as kim` for another user, `--signed-out` for visitors) while the demo runs. It saves full-page screenshots in `./demo-shots` and lists any layout problems, with the same checks as `test/e2e/layout.e2e.ts`, widgets included.

## The demo image

To try Calomir without building anything, run the public demo image:

```sh
docker run --rm -p 8080:8080 -p 18490:18490 ghcr.io/shalar/calomir:demo
```

Then open http://localhost:8080 and sign in as **admin / password** (dana, olly and kim use `password` too; there are no password rules beyond 8 characters). It's the same sample data as `npm run demo`, on SQLite, with every widget and theme Rawn offers installed from Rawn at start and a calendar of fake releases covering the current month and the week after. Port 18490 serves the sample apps the menu opens; leave it out and those items won't load. Everything resets when the container restarts. It follows the newest stable release, or the newest release while there's no stable one; each build is also tagged with its version (`ghcr.io/shalar/calomir:1.2.3-demo`, from the release after 1.1.0-alpha.14), which stays put. It's built from `Dockerfile.demo`, which runs `scripts/demo.mjs --image`.

## Trying the setup wizard

```sh
npm run demo:setup                    # build, start the database containers, start a brand-new instance in setup mode
npm run demo:setup -- --no-build      # skip the build
npm run demo:setup -- --no-db         # SQLite only: don't start the Postgres and MariaDB containers
```

This starts Calomir as a fresh install would, at the same address, with no sample data. It prints the **setup token** to paste into the first screen, then waits until you press Ctrl+C. Its data lives in `./demo-setup-data`, so the normal demo's data is left alone. Each start begins again from nothing; add `--keep` to continue a half-finished setup.

It also starts the Postgres 15 and MariaDB 10.11 containers from `docker-compose.test.yml` (the same ones the integration tests use, so Docker must be running) and makes two fresh databases in each on every start:

- **`calomir_t_setup_demo`**, empty, which goes straight through;
- **`calomir_t_setup_shared`**, holding another app's table (`other_app_users`), which shows the warning that the database already holds tables Calomir doesn't own, and asks you to confirm.

The containers keep running when the demo stops; `npm run db:down` stops them and deletes their data.

### Connection settings

At the database step, keep **SQLite** (a file in the data directory), or choose PostgreSQL or MariaDB and fill in:

| Field | PostgreSQL | MariaDB |
|---|---|---|
| Host | `127.0.0.1` | `127.0.0.1` |
| Port | `55433` | `53307` |
| Database name | `calomir_t_setup_demo` or `calomir_t_setup_shared` | `calomir_t_setup_demo` or `calomir_t_setup_shared` |
| Username | `calomir` | `calomir` |
| Password | `calomir_test_pw` | `calomir_test_pw` |
| Options | `sslmode=disable` | `sslmode=disable` |

Or paste a whole URL under *Have a connection URL? Paste it*:

```text
postgres://calomir:calomir_test_pw@127.0.0.1:55433/calomir_t_setup_demo?sslmode=disable
mariadb://calomir:calomir_test_pw@127.0.0.1:53307/calomir_t_setup_demo?sslmode=disable
```

`localhost` works as the host too. The containers only listen on this machine, and these passwords are test values: never reuse them. On MariaDB, the `calomir` user can only use databases whose names start with `calomir_t_` (and `calomir` itself, which the tests use), so other names give a permission error, which is also a fair way to see the wizard's error messages. So do a wrong password or port.

Things to try in the wizard:

- Fill in the PostgreSQL fields and watch the connection URL build itself, with the password hidden; or paste a URL from the list into *Have a connection URL? Paste it*.
- Go **Back** and **Next** between steps: everything you entered is kept. Reloading the page keeps everything except passwords and the two-factor code.
- Tick *Require two-factor sign-in* in the password policy: the two-factor step then can't be skipped.
- Type a password that breaks the policy: the checklist shows which rules fail, and Next stays disabled.

After **Finish setup**, Calomir switches to normal mode in place and you can sign in (with recovery codes shown first if you set up two-factor sign-in). The setup token stops working at that point.

## Users

| Username | Password | Email | Groups | Notes |
|---|---|---|---|---|
| `admin` | `Velvet-Kettle-Orbit-Lantern-73!` | | Administrators | Sees everything, including Settings. The password already meets the Administrators policy (16 characters, an uppercase letter, a digit, a symbol, rated "Strong"). |
| `dana` | `demo horse battery` | `dana@demo.test` | Staff | An ordinary staff member. |
| `olly` | `demo horse battery` | `olly@demo.test` | Ops (inherits Staff) | Gets Staff's items through inheritance, plus "Status", and can read the audit log. **Asked to set up two-factor sign-in at first sign-in**, because Ops requires it. |
| `kim` | `demo horse battery` | `kim@demo.test` | Staff, Kids | Like Dana, but doesn't see "Grown-ups only" because Kids is on its deny list. |
| *(signed out)* | | | Guest | Sees "Welcome board" and "Lobby". |

### Single sign-on users

These appear only if the test identity providers were running when the demo started (`npm run oidc:up`). Use the "Sign in with Keycloak" or "Sign in with Authentik" button.

| Username | Password | Email (verified at Keycloak) | Provider group | Becomes |
|---|---|---|---|---|
| `alice` | `alice-password-123` | `alice@example.test` | `calomir-ops` | Member of Ops |
| `boss` | `boss-password-123` | `boss@example.test` | `calomir-admins` | Member of Administrators |

Single sign-on users follow the provider's password and two-factor rules, so the demo's policies don't hold them back.

## Groups

| Group | Permissions | Password policy |
|---|---|---|
| Administrators (built-in) | Full administrator | 16 characters, 1 uppercase letter, 1 digit, 1 symbol, rated Strong |
| Staff | none | default |
| Ops (inherits Staff) | Read the audit log | default, plus two-factor sign-in required |
| Kids | none | default |
| Guest (built-in, signed-out visitors) | none | n/a |

The default policy is the one new installs get: 12 characters, rated Fair or better, not containing the username. See [permissions.md](permissions.md) for how groups, permissions and policies combine.

## Menu

| Entry | Allowed groups | Denied | Opens | Icon |
|---|---|---|---|---|
| Welcome board | Guest, Staff, Administrators | | in the dashboard | `mdi-home-heart` |
| Lobby | Guest | | in the dashboard | 🚪 |
| **Tools** (folder) | | | | `fa-toolbox` |
| ↳ Notes | Staff, Administrators | | in the dashboard | `mdi-notebook-edit` |
| ↳ Status | Ops, Administrators | | in the dashboard | `si-grafana` |
| ↳ Grown-ups only | Staff, Administrators | Kids | in the dashboard | `hl-jellyfin` |
| **Empty folder** (folder) | | | | `fa-folder-open` |
| Blocked site | Staff, Administrators | | refuses framing: shows a new-tab button | `sh-home-assistant` |
| Docs (new tab) | Staff, Administrators | | in a new tab | `fa-book` |
| Admin console | Administrators | | in the dashboard | `generative` |

The empty folder is hidden from everyone's menu (it has nothing to show) but appears in the editor. Icons with `mdi-`, `si-`, `hl-` and `sh-` are downloaded once by the server and need internet access the first time; without it, the entry shows its first letter.

## Things to try

1. **Live menu.** Sign in as `admin` in one window and as `dana` in a private window. In Settings → Menu, drag entries around or move items in and out of Tools: Dana's menu updates without a reload.
2. **Permission changes.** In Settings → Users & Groups → Groups, remove Dana from Staff: her menu empties at once. Add her back.
3. **Deny lists.** Compare `dana` and `kim`: only Dana sees "Grown-ups only".
4. **Frames.** Open Notes and Status, click their counters or type in Notes, then switch between them: each keeps its state until you close it with the ✕ in the header.
5. **Blocked framing.** Open "Blocked site": the site sends `X-Frame-Options: DENY`, so the dashboard offers a new tab instead.
6. **Password policies.** Sign in as `olly` to see the "Before you continue" screen (Ops requires two-factor sign-in), or tighten the default policy and sign in as `dana` to be asked for a new password with the strength meter. Edit policies under Settings → System → Sign-in (default) and Settings → Users & Groups → Groups → a group → Password policy, and sign in again as someone affected.
7. **Two-factor.** Sign in as `olly` and set up an authenticator app from the QR code.
8. **Access check.** Settings → Users & Groups → Groups → *Check a user's access*: ask why Olly can read the audit log.
9. **Icons.** Settings → Menu → Edit an item and try icon names like `mdi-rocket`, `si-plex`, `hl-sonarr`, `fa-film` or an emoji.
10. **Signed out.** Sign out and reload Settings: you get the sign-in form, and only Guest items in the menu. The top right shows **Guest**, with About.
11. **About and credits.** Open the menu under your name (top right) → About. Only people with an admin permission (here, `admin`) see Settings.
12. **Reset passwords as a separate permission.** In Settings → Users & Groups → Groups → Staff, tick *Manage users*: *Reset passwords and two-factor sign-in* is ticked with it, indented underneath. Untick it, and Dana can manage users but no longer sees *Set password* or *Reset MFA*.
13. **Emails.** Settings → Users & Groups → Users → *Edit* changes a local user's name and email. Two local users can't share an email.
14. **Linking by email** (needs `npm run oidc:up`, and a fresh demo afterwards). Give Kim the email `alice@example.test`, then in Settings → System → Single sign-on edit **Keycloak** and tick *Link to an existing local user with the same verified email*. Sign in with Keycloak as `alice`: you arrive as **Kim**, now a Keycloak account (Ops from Keycloak, Staff and Kids kept). Kim's password no longer works. With Authentik this does nothing, because Authentik never marks emails as verified by default (see the README).
15. **Your own theme.** Sign in as anyone, open the menu under your name → **Account** → **Appearance**, and pick one of the themes from Rawn, **Harbor** (from `examples/themes`) or the built-in **Calomir**, then Dark, Light or *Follow my device*. Under *Cards*, try **Tinted glass** and **Frosted glass** with a theme that has a backdrop: the cards let it show through. The page changes at once; reload and it's already right before anything loads, because the server renders your choice into the page. Other users keep their own choice.
16. **Branding and defaults.** As `admin`, Settings → Appearance → **Branding and defaults**: rename the instance (header, sign-in page and browser tab follow), set a logo such as `mdi-home-heart`, or make Harbor the default for visitors and everyone who hasn't chosen.
17. **Install a theme.** In Settings → Appearance → **Themes**, choose `examples/themes/harbor.theme.json` as the theme file, name it `harbor-copy`, and press **Check** to see a preview in both modes. Edit a colour in the pasted JSON so text matches its background (or make `accent-soft` solid, so selected tabs become unreadable) and press Check again: it's refused with the reason. The built-in theme can't be replaced or removed. Removing any other theme, even the default, switches everyone using it to the built-in Calomir theme.
18. **Account and language.** Open the menu under your name → **Account**. *Profile* shows your details and the **Language** picker: choose Deutsch and the navigation, header and Account screens switch at once (Settings stays English for now). *Security* has your password and two-factor sign-in, *Appearance* your theme.
19. **Navigation.** Hover the left strip: it opens over the page without moving it. Pin it with the ☰ button to keep it open beside the page instead.
20. **Phone layout.** In your browser's developer tools, switch to a phone (device mode) and reload: the navigation becomes a drawer behind the ☰ button in the header, closing when you open something, tap outside it or press Escape. Wide tables (Users, Themes, the audit log) turn each row into a block. To see a page on a desktop, a tablet and a phone at once, run `npm run demo:shots -- /settings/appearance/themes`.
21. **Widgets: the calendar.** Home shows **Coming up**, the Calendar from Rawn, reading three fake services the demo starts: Sonarr, Anime Sonarr and Radarr. What you see depends on your groups: Dana and Kim (Staff) get family and untagged releases, Olly (Ops) also gets grown-up and anime ones, and admin gets everything. Change it under Settings → Widgets → Configuration → **Edit**: the *Who sees it* tab ticks groups, and the *What each sees* tab has a box per service with its **Tags** (try **Add a group…** under Anime Sonarr, pick Staff and tick **anime**); the calendar updates on its next read.
22. **Secrets stay secret.** Settings → Widgets → **Secrets** lists the three API keys by name, with the addresses each may be sent to. Values can be replaced but never shown. In the calendar's settings, a service's *Address* is a list of its secret's addresses, so it can't be pointed anywhere else; the server refuses any other address too. Add a second address to a secret and it appears in the list.
23. **The sandbox.** In the browser's developer tools, the calendar runs in a sandboxed frame with no cookies and no network access. Settings → Widgets → Installation → **Review…** shows every call the calendar may make.
24. **Repositories.** Settings → System → **Repositories** shows Rawn, enabled by the demo, with what it offers and when it was last checked. Settings → Widgets → Installation and Settings → Appearance → Themes list its packages, with **Update** when Rawn has a newer version than the one installed.
25. **Visitors.** In Settings → Widgets → Configuration, edit **Coming up** and tick **Guest** under *Sees it*: signed-out visitors now get a Home page with the calendar (read-only), and **Sign in** moves to the account menu.
26. **Automatic sign-in** (needs `npm run oidc:up`). As `admin`, open Settings → System → Single sign-on and drag **Authentik** (or Keycloak) above **Local accounts** in *Sign-in order*. In a private window, sign in once with that provider as `alice`. Then open a new private window, sign in to the provider directly at http://127.0.0.1:18190 (Authentik) and open Calomir: you're signed in without a click. **Sign out** signs you out of the provider too, and you land back on Calomir's sign-in page. `/signin?local` always shows the full sign-in page.
