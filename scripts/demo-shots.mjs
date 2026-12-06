// Purpose: Screenshots demo pages on a desktop, a tablet and a phone, and lists any layout problems.
// Responsibilities: Sign in to the running demo (npm run demo) as a demo user, open each page given, save a full-page
//                   screenshot per screen into ./demo-shots, and print what the layout checks find there (the same
//                   checks as test/e2e/layout.e2e.ts).
// Usage: npm run demo:shots -- /settings/appearance/themes [/account/appearance …] [--as dana] [--signed-out]
//        Paths may include a query (?builder=calomir). Screenshots are named <path>-<screen>.png.
// Dependencies: @playwright/test, test/e2e/layout-checks.ts (Node strips its types)
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, devices } from "@playwright/test";
import { layoutProblems } from "../test/e2e/layout-checks.ts";

const BASE = "http://127.0.0.1:18480";
const OUT = resolve("demo-shots");
// The demo's users (scripts/demo.mjs). Olly must set up two-factor sign-in first, so he isn't offered here.
const PASSWORDS = { admin: "Velvet-Kettle-Orbit-Lantern-73!", dana: "demo horse battery", kim: "demo horse battery" };

const args = process.argv.slice(2);
const asIndex = args.indexOf("--as");
const user = asIndex === -1 ? "admin" : args[asIndex + 1];
const signedOut = args.includes("--signed-out");
const paths = args.filter((arg, index) => arg.startsWith("/") && (asIndex === -1 || index !== asIndex + 1));
if (paths.length === 0 || (!signedOut && PASSWORDS[user] === undefined)) {
  console.error("Usage: npm run demo:shots -- <path> [<path>…] [--as admin|dana|kim] [--signed-out]");
  process.exit(1);
}

/** A device profile without its browser choice: everything runs in Chromium. */
const inChromium = (device) => Object.fromEntries(Object.entries(device).filter(([key]) => key !== "defaultBrowserType"));
const SCREENS = [
  { name: "desktop", profile: { viewport: { width: 1280, height: 800 } }, touch: false },
  { name: "tablet", profile: inChromium(devices["iPad Mini"]), touch: true },
  { name: "phone", profile: inChromium(devices["Pixel 7"]), touch: true },
];

try {
  await fetch(`${BASE}/health`);
} catch {
  console.error(`The demo isn't running at ${BASE}. Start it with npm run demo first.`);
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
let problemCount = 0;
for (const screen of SCREENS) {
  const context = await browser.newContext(screen.profile);
  const page = await context.newPage();
  if (!signedOut) {
    const answer = await context.request.post(`${BASE}/api/auth/login`, { data: { username: user, password: PASSWORDS[user] }, headers: { "content-type": "application/json" } });
    if (!answer.ok()) {
      console.error(`Signing in as ${user} failed (${answer.status()}). Was the demo started with --keep after its passwords changed?`);
      process.exit(1);
    }
  }
  for (const path of paths) {
    await page.goto(`${BASE}${path}`);
    await page.waitForLoadState("networkidle");
    // Runs in the browser, where document exists.
    await page.evaluate(async () => { await globalThis.document.fonts.ready; });
    const file = join(OUT, `${path.replace(/^\//, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/-$/, "") || "home"}-${screen.name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    const problems = await layoutProblems(page, screen.touch);
    // Widgets draw in their own frames.
    for (const frame of page.frames().filter((candidate) => candidate !== page.mainFrame())) {
      const title = (await frame.frameElement().then((element) => element.getAttribute("title")).catch(() => null)) ?? frame.url();
      problems.push(...(await layoutProblems(frame, screen.touch).catch(() => [])).map((problem) => `(in ${title}) ${problem}`));
    }
    problemCount += problems.length;
    console.log(`${screen.name.padEnd(7)} ${path}  →  ${file}${problems.map((problem) => `\n          ${problem}`).join("")}`);
  }
  await context.close();
}
await browser.close();
console.log(problemCount === 0 ? "No layout problems." : `${String(problemCount)} layout problem(s).`);
process.exitCode = problemCount === 0 ? 0 : 2;
