// Purpose: Interactive dev demo: build, start the dashboard with sample data, and keep it running.
// Responsibilities: Start a few tiny local "apps" (one refuses framing), boot the server on a fresh data
//                   directory, complete setup, create users, groups, memberships and a sample menu, add the
//                   Keycloak/Authentik providers when their test containers are up, then print how to sign in.
//                   With --setup (npm run demo:setup), it stops at setup mode instead: no sample data, the
//                   setup token printed, and the Postgres/MariaDB test containers started (as `npm run db:up`)
//                   with empty databases made in them, so every database choice in the wizard can be tried.
// Usage: npm run demo            (rebuilds first)
//        npm run demo -- --no-build --keep
//        npm run demo:setup [-- --no-build --keep]
//          --no-build  skip `npm run build`;  --keep  reuse the data directory instead of starting fresh
//          --setup     try the setup wizard (data in ./demo-setup-data, so ./demo-data is left alone)
//          --no-db     with --setup: don't start the Postgres/MariaDB containers (SQLite only)
//          --image     the public demo image (Dockerfile.demo): port 8080 on every interface, /data, SQLite,
//                      admin / password and no password rules; nothing is built
//        The containers keep running after the demo stops (the integration tests use them too);
//        `npm run db:down` stops them. docs/demo.md lists their connection settings; keep it in step.
// Notes: Dev only. docs/demo.md describes the users, groups and menu created here; keep it in step.
//        Uses port 18480 because the test IdPs (npm run oidc:up) have that redirect URI registered,
//        so stop the demo before running `npm run test:e2e:oidc`, which needs the same port.
//        Passwords here are demo values; never reuse them.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { join, relative, resolve, sep } from "node:path";
import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { zipSync } from "fflate";

/** The calendar widget's package (test/fixtures/widgets/calendar, a copy of Rawn's) as an upload's base64 zip. */
function calendarPackageBase64() {
  const root = resolve("test/fixtures/widgets/calendar");
  const entries = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else entries[relative(root, full).split(sep).join("/")] = readFileSync(full);
    }
  };
  walk(root);
  return Buffer.from(zipSync(entries)).toString("base64");
}

const args = new Set(process.argv.slice(2));
// --image: the public demo image (Dockerfile.demo). Listens on every interface, keeps its data in /data (fresh on
// every start), and uses simple passwords with no password rules, so anyone can try it.
const IMAGE = args.has("--image");
const SETUP_ONLY = args.has("--setup");
const PORT = IMAGE ? Number(process.env.PORT ?? 8080) : 18480;
const HOST = IMAGE ? "0.0.0.0" : "127.0.0.1";
const APPS_PORT = 18490;
const BASE = `http://127.0.0.1:${PORT}`;
// The sample apps' address as visitors' browsers see it (the image publishes port 18490 too).
const APPS = IMAGE ? (process.env.DEMO_APPS_URL ?? `http://localhost:${APPS_PORT}`) : `http://127.0.0.1:${APPS_PORT}`;
const DATA_DIR = IMAGE ? (process.env.DATA_DIR ?? "/data") : resolve(SETUP_ONLY ? "demo-setup-data" : "demo-data");
// The dev demo's admin password meets the Administrators' policy below; the image has no password rules.
const ADMIN = { username: "admin", password: IMAGE ? "password" : "Velvet-Kettle-Orbit-Lantern-73!" };
const USER_PASSWORD = IMAGE ? "password" : "demo horse battery";
const USERS = [
  { username: "dana", password: USER_PASSWORD, displayName: "Dana (Staff)", email: "dana@demo.test", groups: ["staff"] },
  { username: "olly", password: USER_PASSWORD, displayName: "Olly (Ops)", email: "olly@demo.test", groups: ["ops"] },
  { username: "kim", password: USER_PASSWORD, displayName: "Kim (Staff + Kids)", email: "kim@demo.test", groups: ["staff", "kids"] },
];
/** The image's only password rule is the schema's floor: 8 characters. */
const NO_RULES = { minLength: 8, minUppercase: 0, minLowercase: 0, minDigits: 0, minSymbols: 0, minStrength: 0, disallowUsername: false, requireMfa: false };

// ---- Sample apps -------------------------------------------------------------------------------
const page = (title, colour, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:32px;background:${colour};color:#1b1b2f}
h1{margin-top:0}button{font-size:1.2rem;padding:8px 16px}textarea{width:100%;height:8rem}</style>
<h1>${title}</h1>${body}`;
const COUNTER = `<p>Click to change this page's state, switch to another app, then come back: the frame stays loaded.</p>
<button onclick="this.textContent='Clicked '+(++window.n)+' times'" >Clicked 0 times</button><script>window.n=0</script>
<p><textarea placeholder="Type something, switch away and back…"></textarea></p>`;
const apps = createServer((request, response) => {
  const path = (request.url ?? "/").split("?")[0];
  const html = (body, headers = {}) => response.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers }).end(body);
  if (path === "/blocked") {
    html(page("Blocked site", "#fde2e2", "<p>This page sends X-Frame-Options: DENY.</p>"), { "x-frame-options": "DENY" });
  } else if (path === "/notes") {
    html(page("Notes", "#e2f0fd", COUNTER));
  } else if (path === "/status") {
    html(page("Status", "#e5fde2", `<p>All systems nominal. Loaded at ${new Date().toLocaleTimeString()}.</p>${COUNTER}`));
  } else if (path === "/grown-ups") {
    html(page("Grown-ups only", "#f3e2fd", "<p>Allowed for Staff, but Kids is on the deny list.</p>"));
  } else if (path === "/admin") {
    html(page("Admin console", "#fdf3e2", "<p>Only Administrators see this in the menu.</p>"));
  } else if (path === "/lobby") {
    html(page("Lobby", "#eeeeee", "<p>Allowed for Guest only: signed-out visitors see it, signed-in users don't.</p>"));
  } else if (path === "/docs") {
    html(page("Docs", "#ffffff", "<p>This item opens in a new tab.</p>"));
  } else {
    html(page("Welcome board", "#fdfbe2", `<p>Allowed for Guest and Staff, so everyone sees it.</p>${COUNTER}`));
  }
});

// ---- Fake Sonarr and Radarr for the calendar widget ---------------------------------------------
// Small stand-ins following the real /api/v3 contract (X-Api-Key, tag, calendar, system/status), with
// releases through this month and the week after, so the calendar has something to show without real services.
const ARR = {
  sonarr: { port: 18491, key: "demo-sonarr-key-1234", kind: "sonarr", tags: [{ id: 1, label: "family" }, { id: 2, label: "grown-ups" }] },
  anime: { port: 18492, key: "demo-anime-key-5678", kind: "sonarr", tags: [{ id: 1, label: "anime" }] },
  radarr: { port: 18493, key: "demo-radarr-key-9012", kind: "radarr", tags: [{ id: 1, label: "family" }] },
};
const day = (offset, hour = 20) => { const date = new Date(); date.setUTCHours(hour, 0, 0, 0); return new Date(date.getTime() + offset * 86400000).toISOString().replace(/\.\d+Z$/, "Z"); };
const ep = (id, series, tags, offset, hasFile = false, monitored = true, number = id) => ({ id, seasonNumber: 1, episodeNumber: number, title: `Episode ${number}`, airDateUtc: day(offset), hasFile, monitored, overview: "", series: { title: series, tags } });
/**
 * Releases from the first of this month to a week past its end (counted from the day the demo starts), so the month
 * view and the week after it are full: several weekly shows, a daily one, anime, and films, with past episodes
 * downloaded except a few missing, and an unmonitored show.
 */
const today = new Date();
const FIRST = -(today.getDate() - 1);
const LAST = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 7;
/** A show airing every `every` days from `offset`, through the window; `missing` are aired episodes not downloaded. */
const series = (startId, title, tags, offset, every, missing = [], monitored = true) => {
  const items = [];
  for (let at = FIRST + offset, index = 0; at <= LAST; at += every, index += 1) {
    items.push(ep(startId + index, title, tags, at, monitored && at < 0 && !missing.includes(index), monitored, index + 1));
  }
  return items;
};
const film = (id, title, tags, date, hasFile = false) => ({ id, title, year: today.getFullYear(), ...date, hasFile, monitored: true, tags });
const ARR_ITEMS = {
  sonarr: [
    ...series(1, "The Garden Club", [1], 0, 7), ...series(100, "Night Shift", [2], 2, 7, [1]), ...series(200, "Harbour Lights", [1], 4, 7, [2]),
    ...series(300, "Cold Case Kitchen", [2], 5, 7), ...series(400, "Quiz Hour", [], 1, 3), ...series(500, "Old Reruns", [], 3, 10, [], false),
  ],
  anime: [...series(10, "Star Courier", [1], 1, 7), ...series(600, "Moon Bakery", [1], 6, 7, [1])],
  radarr: [
    film(1000, "The Lighthouse Year", [1], { digitalRelease: day(FIRST + 3, 0) }, true), film(1001, "Second Summer", [], { physicalRelease: day(FIRST + 9, 0) }),
    film(1002, "Paper Boats", [1], { inCinemas: day(2, 0) }), film(1003, "Midnight Freight", [], { digitalRelease: day(4, 0) }),
    film(1004, "Long Way North", [1], { inCinemas: day(Math.min(LAST, 12), 0) }), film(1005, "Quiet Engines", [], { digitalRelease: day(LAST - 1, 0) }),
  ],
};
const arrServers = SETUP_ONLY ? [] : Object.entries(ARR).map(([name, arr]) => createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://demo");
  const json = (body, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (request.headers["x-api-key"] !== arr.key) {
    json({ error: "Unauthorized" }, 401);
  } else if (url.pathname === "/api/v3/system/status") {
    json({ appName: arr.kind === "sonarr" ? "Sonarr" : "Radarr", version: arr.kind === "sonarr" ? "4.0.20.3014" : "6.4.4.10685" });
  } else if (url.pathname === "/api/v3/tag") {
    json(arr.tags);
  } else if (url.pathname === "/api/v3/calendar") {
    const start = Date.parse(url.searchParams.get("start") ?? "1970-01-01T00:00:00Z");
    const end = Date.parse(url.searchParams.get("end") ?? "2999-01-01T00:00:00Z");
    json(ARR_ITEMS[name].filter((item) => [item.airDateUtc, item.inCinemas, item.digitalRelease, item.physicalRelease]
      .some((date) => typeof date === "string" && Date.parse(date) >= start && Date.parse(date) < end)));
  } else {
    json({}, 404);
  }
}).listen(arr.port, "127.0.0.1"));

// ---- Small API client --------------------------------------------------------------------------
class Client {
  cookie = "";
  constructor(headers = {}) { this.headers = headers; }
  async call(method, path, body) {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: { accept: "application/json", ...(method === "GET" ? {} : { "content-type": "application/json" }), ...(this.cookie ? { cookie: this.cookie } : {}), ...this.headers },
      ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
    });
    const setCookie = response.headers.get("set-cookie");
    const session = setCookie === null ? null : /calomir_session=[^;]+/.exec(setCookie);
    if (session !== null) {
      this.cookie = session[0];
    }
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} answered ${response.status}: ${text}`);
    }
    return text === "" ? undefined : JSON.parse(text);
  }
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) {
        return;
      }
    } catch { /* not up yet */ }
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error("The server didn't become healthy. Its output is above.");
}

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

// ---- Setup mode -------------------------------------------------------------------------------
// Containers from docker-compose.test.yml (npm run db:up). Each gets two fresh databases: an empty one, and one
// holding another app's table, to see the wizard's warning about tables it doesn't own.
const SETUP_DATABASES = [
  {
    label: "Postgres 15", kind: "PostgreSQL", port: 55433, container: "calomir-test-postgres-1", url: (name) => `postgres://calomir:calomir_test_pw@127.0.0.1:55433/${name}?sslmode=disable`,
    run: (sql, database = "calomir") => ["psql", "-v", "ON_ERROR_STOP=1", "-U", "calomir", "-d", database, "-c", sql],
    quote: (name) => `"${name}"`, dropSuffix: " with (force)",
  },
  {
    label: "MariaDB 10.11", kind: "MariaDB", port: 53307, container: "calomir-test-mariadb-1", url: (name) => `mariadb://calomir:calomir_test_pw@127.0.0.1:53307/${name}?sslmode=disable`,
    run: (sql, database = "calomir") => ["mariadb", "-ucalomir", "-pcalomir_test_pw", database, "-e", sql],
    quote: (name) => `\`${name}\``, dropSuffix: "",
  },
];

/** Starts the test database containers (docker-compose.test.yml), waiting until they're healthy. */
function startDatabaseContainers() {
  if (args.has("--no-db")) {
    return;
  }
  console.log("Starting the Postgres and MariaDB containers (docker-compose.test.yml)…");
  const started = spawnSync("docker", ["compose", "-f", "docker-compose.test.yml", "up", "-d", "--wait"], { encoding: "utf8" });
  if (started.status !== 0) {
    console.error(`Couldn't start them, so only SQLite is offered:\n${(started.stderr || started.stdout || String(started.error ?? "")).trim()}`);
  }
}

function prepareSetupDatabases() {
  startDatabaseContainers();
  const ready = [];
  for (const db of SETUP_DATABASES) {
    const docker = (command) => spawnSync("docker", ["exec", db.container, ...command], { encoding: "utf8" });
    if (spawnSync("docker", ["inspect", "-f", "{{.State.Running}}", db.container], { encoding: "utf8" }).stdout.trim() !== "true") {
      continue;
    }
    let ok = true;
    for (const name of ["calomir_t_setup_demo", "calomir_t_setup_shared"]) {
      for (const sql of [`drop database if exists ${db.quote(name)}${db.dropSuffix}`, `create database ${db.quote(name)}`]) {
        const result = docker(db.run(sql));
        if (result.status !== 0) {
          console.error(`Couldn't prepare ${db.label} (${name}): ${result.stderr.trim()}`);
          ok = false;
        }
      }
    }
    ok = ok && docker(db.run("create table other_app_users (id integer primary key, name varchar(100))", "calomir_t_setup_shared")).status === 0;
    if (ok) {
      ready.push({ label: db.label, kind: db.kind, port: db.port, empty: db.url("calomir_t_setup_demo"), shared: db.url("calomir_t_setup_shared") });
    }
  }
  return ready;
}

function printSetupHelp(databases) {
  const token = /enter this one-time setup token:\s+(\S+)/.exec(output)?.[1];
  const dbLines = databases.length === 0
    ? "  Only the built-in SQLite database (the Postgres and MariaDB containers aren't running; see above)."
    : [
        "  The default (SQLite in the data directory), or one of these freshly made databases:",
        "",
        ...databases.flatMap((db) => [
          `  ${db.label}: choose ${db.kind}, then`,
          `    Host 127.0.0.1 · Port ${String(db.port)} · Username calomir · Password calomir_test_pw · Options sslmode=disable`,
          "    Database name calomir_t_setup_demo           (empty)",
          "    Database name calomir_t_setup_shared         (has another app's table: shows the warning)",
          `    or paste: ${db.empty}`,
          "",
        ]),
        "  A wrong password or port shows the wizard's error messages. See docs/demo.md.",
      ].join("\n");
  console.log(`
Calomir is running in setup mode: ${BASE}
${token === undefined ? "(Setup token: not printed, so setup was already finished in the kept data. Start without --keep.)" : `\nSetup token:\n  ${token}\n`}
Database step:
${dbLines}

Then create the first administrator. After that it switches to normal mode in place; sign in with what you chose.
Start again (npm run demo:setup) for a clean run; add -- --keep to continue a half-finished one.
Data lives in ./demo-setup-data. Press Ctrl+C to stop.`);
}

// ---- Seeding -----------------------------------------------------------------------------------
/** Who to sign in as and what they see, as aligned columns. */
function signInTable() {
  const rows = [
    [`admin / ${ADMIN.password}`, "everything; Settings (menu editor, users, groups, audit…)"],
    [`dana  / ${USERS[0].password}`, 'Staff items, including "Grown-ups only"'],
    [`olly  / ${USERS[1].password}`, `Staff items via Ops inheriting Staff, plus "Status"; can read the audit log${IMAGE ? "" : "\n(first asked to set up two-factor sign-in: Ops requires it)"}`],
    [`kim   / ${USERS[2].password}`, 'Staff items, but not "Grown-ups only" (Kids is denied)'],
    ["(signed out)", '"Welcome board" and "Lobby" (Guest)'],
  ];
  const width = Math.max(...rows.map(([who]) => who.length)) + 4;
  const indent = " ".repeat(width + 2);
  return [`  ${"Sign in as".padEnd(width)}Sees`, ...rows.map(([who, sees]) => `  ${who.padEnd(width)}${sees.split("\n").join(`\n${indent}`)}`)].join("\n");
}

/** What seeding installed from Rawn, for the summary. */
const seeded = { rawn: { widgets: [], themes: [], notes: [] } };

/**
 * Enables Rawn and installs every widget and theme it offers that this Calomir can take, approving the widgets.
 * Never fails the demo: anything Rawn can't give (offline, too new, refused by a check) is noted instead.
 */
async function installFromRawn(admin) {
  const result = { widgets: [], themes: [], notes: [] };
  try {
    await admin.call("POST", "/api/admin/repositories/rawn/enable", {});
  } catch (error) {
    result.notes.push(`Rawn unreachable, so nothing came from it (${String(error.message).slice(0, 120)})`);
    return result;
  }
  for (const bucket of ["widgets", "themes"]) {
    for (const gemstone of await admin.call("GET", `/api/admin/repositories/${bucket}`)) {
      try {
        await admin.call("POST", `/api/admin/repositories/${bucket}/install`, { repository: gemstone.repository.id, id: gemstone.id });
        if (bucket === "widgets") {
          await admin.call("PUT", `/api/admin/widget-packages/${gemstone.id}`, { enabled: true });
        }
        result[bucket].push(gemstone.id);
      } catch (error) {
        result.notes.push(`${gemstone.id} ${gemstone.version}: not installed (${String(error.message).replace(/^.*answered \d+: /, "").slice(0, 160)})`);
      }
    }
  }
  return result;
}

async function seed(token) {
  const setup = new Client({ "x-setup-token": token });
  const status = await setup.call("GET", "/api/setup/status");
  if (IMAGE) {
    // SQLite, and no password rules beyond the 8-character floor.
    await setup.call("POST", "/api/setup/finish", { database: { url: status.defaultDatabaseUrl }, policy: NO_RULES, admin: ADMIN, mfa: false });
  } else {
    await setup.call("POST", "/api/setup/database", { url: status.defaultDatabaseUrl });
    await setup.call("POST", "/api/setup/admin", ADMIN);
  }
  await new Promise((done) => setTimeout(done, 500));

  const admin = new Client();
  await admin.call("POST", "/api/auth/login", ADMIN);
  const builtIn = await admin.call("GET", "/api/admin/groups");
  const group = { guest: builtIn.find((g) => g.key === "guest").id, administrators: builtIn.find((g) => g.key === "administrators").id };
  for (const [key, name] of [["staff", "Staff"], ["ops", "Ops"], ["kids", "Kids"]]) {
    group[key] = (await admin.call("POST", "/api/admin/groups", { key, name })).id;
  }
  await admin.call("PUT", `/api/admin/groups/${group.ops}/parents/${group.staff}`, {});
  await admin.call("PUT", `/api/admin/groups/${group.ops}/permissions/audit.read`, {});
  // Policies: each user gets the maximum of every rule across the default policy and their groups.
  // Administrators need a stronger password (admin's already passes). Ops members must use two-factor sign-in, so
  // Olly is asked to set it up.
  // The image skips them: anyone trying it signs straight in with "password".
  if (!IMAGE) {
    const base = { minLength: 12, minUppercase: 0, minLowercase: 0, minDigits: 0, minSymbols: 0, minStrength: 2, disallowUsername: true, requireMfa: false };
    await admin.call("PUT", `/api/admin/password-policy/groups/${group.administrators}`, { ...base, minLength: 16, minUppercase: 1, minDigits: 1, minSymbols: 1, minStrength: 3 });
    await admin.call("PUT", `/api/admin/password-policy/groups/${group.ops}`, { ...base, requireMfa: true });
  }
  for (const user of USERS) {
    const { id } = await admin.call("POST", "/api/admin/users", { username: user.username, password: user.password, displayName: user.displayName, email: user.email });
    for (const key of user.groups) {
      await admin.call("PUT", `/api/admin/groups/${group[key]}/members/${id}`, {});
    }
  }

  const item = async (label, path, allow, extra = {}) =>
    (await admin.call("POST", "/api/admin/menu/entries", { kind: "item", label, url: `${APPS}${path}`, allowGroups: allow.map((key) => group[key]), ...extra })).id;
  const folder = async (label, icon) => (await admin.call("POST", "/api/admin/menu/entries", { kind: "folder", label, icon })).id;
  await item("Welcome board", "/", ["guest", "staff", "administrators"], { icon: "mdi-home-heart" });
  await item("Lobby", "/lobby", ["guest"], { icon: "🚪" });
  const tools = await folder("Tools", "fa-toolbox");
  await item("Notes", "/notes", ["staff", "administrators"], { parentId: tools, icon: "mdi-notebook-edit" });
  await item("Status", "/status", ["ops", "administrators"], { parentId: tools, icon: "si-grafana" });
  await item("Grown-ups only", "/grown-ups", ["staff", "administrators"], { parentId: tools, denyGroups: [group.kids], icon: "hl-jellyfin" });
  await folder("Empty folder", "fa-folder-open");
  await item("Blocked site", "/blocked", ["staff", "administrators"], { icon: "sh-home-assistant" });
  await item("Docs (new tab)", "/docs", ["staff", "administrators"], { openMode: "tab", icon: "fa-book" });
  await item("Admin console", "/admin", ["administrators"], { icon: "generative" });
  // A calendar widget on Home, reading the fake Sonarrs and Radarr through secrets Calomir holds.
  // Like in Settings, a secret is tested first and saved with the test's token (the fakes answer system/status).
  const secret = async (name, arr, service) => {
    const address = `http://127.0.0.1:${arr.port}`;
    const credential = { type: "key", value: arr.key };
    const { token } = await admin.call("POST", "/api/admin/secrets/test", { service, address, credential });
    return (await admin.call("POST", "/api/admin/secrets", { name, service, credential, allowedOrigins: [address], test: { token, address } })).id;
  };
  // Calomir ships no widgets or themes: like a real instance, the demo installs them from Rawn.
  const rawn = await installFromRawn(admin);
  if (!rawn.widgets.includes("calendar")) {
    // Offline (or Rawn lacks it): the calendar from the test fixtures, a copy of Rawn's package.
    await admin.call("POST", "/api/admin/widget-packages", { data: calendarPackageBase64() });
    await admin.call("PUT", "/api/admin/widget-packages/calendar", { enabled: true });
    rawn.notes.push("calendar: uploaded from test/fixtures instead");
  }
  seeded.rawn = rawn;
  const entries = {
    sonarr: { id: randomUUID(), name: "Sonarr", kind: "sonarr", url: `http://127.0.0.1:${ARR.sonarr.port}`, secretId: await secret("Sonarr key", ARR.sonarr, "sonarr") },
    anime: { id: randomUUID(), name: "Anime Sonarr", kind: "sonarr", url: `http://127.0.0.1:${ARR.anime.port}`, secretId: await secret("Anime Sonarr key", ARR.anime, "sonarr") },
    radarr: { id: randomUUID(), name: "Radarr", kind: "radarr", url: `http://127.0.0.1:${ARR.radarr.port}`, secretId: await secret("Radarr key", ARR.radarr, "radarr") },
  };
  const { id: calendar } = await admin.call("POST", "/api/admin/widgets", {
    type: "calendar", title: "Coming up", allowGroups: [group.staff, group.administrators],
    settings: { days: 7, services: Object.values(entries) },
  });
  const scope = (entry, tag) => (tag === undefined ? `${entry.id}:untagged` : `${entry.id}:tag:${tag}`);
  await admin.call("PUT", `/api/admin/widgets/${calendar}/scope-rules`, { rules: [
    ...[scope(entries.sonarr, 1), scope(entries.sonarr), scope(entries.radarr, 1), scope(entries.radarr)].map((s) => ({ groupId: group.staff, scope: s })),
    ...[scope(entries.sonarr, 2), scope(entries.anime, 1)].map((s) => ({ groupId: group.ops, scope: s })),
    ...[scope(entries.sonarr, 1), scope(entries.sonarr, 2), scope(entries.sonarr), scope(entries.anime, 1), scope(entries.radarr, 1), scope(entries.radarr)].map((s) => ({ groupId: group.administrators, scope: s })),
  ] });

  // The example theme from examples/themes, next to Rawn's.
  await admin.call("POST", "/api/admin/themes", { name: "harbor", document: JSON.parse(readFileSync("examples/themes/harbor.theme.json", "utf8")) });

  const providers = [];
  const idps = [
    { slug: "keycloak", displayName: "Keycloak", issuer: "http://127.0.0.1:18180/realms/calomir", clientId: "calomir", clientSecret: "calomir-keycloak-secret", scopes: "openid profile email" },
    { slug: "authentik", displayName: "Authentik", issuer: "http://127.0.0.1:18190/application/o/calomir/", clientId: "calomir", clientSecret: "calomir-authentik-secret", scopes: "openid profile email offline_access" },
  ];
  for (const idp of idps) {
    if (await reachable(`${idp.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`)) {
      const { id } = await admin.call("POST", "/api/admin/oidc-providers", { ...idp, groupsClaim: "groups", usernameClaim: "preferred_username", enabled: true, allowInsecureHttp: true });
      await admin.call("PUT", `/api/admin/oidc-providers/${id}/mappings`, { mappings: [{ externalGroup: "calomir-ops", groupId: group.ops }, { externalGroup: "calomir-admins", groupId: group.administrators }] });
      providers.push(idp.displayName);
    }
  }
  if (providers.length > 0) {
    await admin.call("PUT", "/api/admin/identity-mode", { mode: "combined" });
  }
  return providers;
}

// ---- Main --------------------------------------------------------------------------------------
if (!args.has("--no-build") && !IMAGE) {
  console.log("Building…");
  if (spawnSync("npm", ["run", "build"], { stdio: "inherit" }).status !== 0) {
    process.exit(1);
  }
}
if (await reachable(`${BASE}/health`)) {
  console.error(`Port ${PORT} is already in use (another demo, or the OIDC browser tests). Stop it first.`);
  process.exit(1);
}
const fresh = !args.has("--keep") || !existsSync(DATA_DIR);
if (fresh && existsSync(DATA_DIR)) {
  // Empty it rather than remove it: in the image it's a mounted volume.
  for (const entry of readdirSync(DATA_DIR)) {
    rmSync(join(DATA_DIR, entry), { recursive: true, force: true });
  }
}
if (!SETUP_ONLY) {
  await new Promise((done) => apps.listen(APPS_PORT, HOST, done));
}
let output = "";
const server = spawn(process.execPath, ["dist/server/main.js"], {
  env: { ...process.env, PORT: String(PORT), HOST, DATA_DIR, NO_COLOR: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", (chunk) => { output += chunk; if (args.has("--verbose")) process.stdout.write(chunk); });
server.stderr.on("data", (chunk) => { output += chunk; process.stderr.write(chunk); });
const stop = () => { server.kill("SIGTERM"); apps.close(); arrServers.forEach((arr) => arr.close()); };
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => { console.log("\nStopping the demo."); stop(); process.exit(0); });
}
server.on("exit", (code) => { if (code !== null && code !== 0) { console.error(`The server exited (${code}).\n${output.slice(-3000)}`); apps.close(); arrServers.forEach((arr) => arr.close()); process.exit(1); } });

try {
  await waitForHealth();
  if (SETUP_ONLY) {
    printSetupHelp(fresh ? prepareSetupDatabases() : []);
  } else {
    let providers = [];
    if (fresh) {
      const token = /enter this one-time setup token:\s+(\S+)/.exec(output)?.[1];
      if (token === undefined) {
        throw new Error(`No setup token in the server output:\n${output}`);
      }
      console.log("Loading sample data…");
      providers = await seed(token);
    }
    const rawn = seeded.rawn;
    const fromRawn = !fresh ? "" : `\nFrom Rawn: widgets ${rawn.widgets.join(", ") || "none"}; themes ${rawn.themes.join(", ") || "none"} (plus Harbor from examples/themes).${rawn.notes.map((note) => `\n  ${note}`).join("")}\n`;
    console.log(`
Calomir demo is running: ${IMAGE ? `http://localhost:${String(PORT)} (or wherever port ${String(PORT)} is published)` : BASE}${fromRawn}
(Open it in a normal and a private window to watch live updates between two users.)

${signInTable()}
${IMAGE ? "" : providers.length > 0 ? `\nSingle sign-on: ${providers.join(" and ")} (alice / alice-password-123 is in calomir-ops, boss / boss-password-123 in calomir-admins).\n` : "\nSingle sign-on: start the test IdPs with `npm run oidc:up` before `npm run demo` to get Keycloak and Authentik buttons.\n"}
Icons come from the icon resolver: mdi-, si-, hl- and sh- icons are fetched once by the server and served
from /api/icons (needs internet the first time); fa-, emoji and generative icons need no network.

Things to try:
  - Settings → Menu: drag entries, move items in and out of Tools, edit groups, then watch another window update.
  - Open Notes and Status, click their buttons, switch between them: frames keep their state until closed.
  - "Blocked site" refuses framing and shows a new-tab button instead.
  - Settings → Users & Groups → Groups: remove Dana from Staff and her menu empties live.
  - See as: on Users, "See the dashboard as kim"; on Groups, "See as a member" or "See as a visitor" (Guest). Stop previewing
    brings you back.
  - Account menu → Security: change your password (with a strength meter) and set up TOTP with the QR code.
  - Settings → System → Sign-in, and Users & Groups → Groups → a group → Password policy: edit policies.
  - Settings → Users & Groups → Groups: the permission list explains each permission; see also docs/permissions.md.
  - Settings → Menu → Edit an item: try icon names like mdi-rocket, si-plex, hl-sonarr, fa-film, 🎬.
  - Home → "Coming up" calendar (fake Sonarr, Anime Sonarr and Radarr): Dana and Kim (Staff) see family and
    untagged releases; Olly (Ops) also sees grown-up and anime ones. Settings → Widgets → Configuration changes who sees what;
    Settings → Widgets → Secrets holds the API keys (write-only), and adds new ones after a test.

${IMAGE ? "Everything resets when the container restarts." : "Data lives in ./demo-data (wiped on each start; add -- --keep to reuse it). Press Ctrl+C to stop."}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  stop();
  process.exit(1);
}
