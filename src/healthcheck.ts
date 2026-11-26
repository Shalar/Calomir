/**
 * Purpose: Container HEALTHCHECK probe.
 * Responsibilities: GET http://127.0.0.1:$PORT/health and exit 0 when it answers 200, else 1.
 * Public APIs: none (run with `node dist/server/healthcheck.js`)
 * Dependencies: fetch
 * Notes: Kept separate from main.ts so the probe doesn't load NestJS.
 */
const port = process.env["PORT"] ?? "8080";

try {
  const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(4_000) });
  process.exit(response.ok ? 0 : 1);
} catch {
  process.exit(1);
}
