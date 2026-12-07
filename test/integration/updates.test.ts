/**
 * Purpose: Integration tests for the update checker, against a fake GitHub releases API, on every database.
 * Responsibilities: The newest release on the chosen channel that is newer than the running version is offered,
 *                   with its notes and image tag; drafts and stray tags are ignored; changing the channel needs a
 *                   new check; dismissal is per admin; the request carries nothing about the instance; a failed
 *                   request is recorded on the job.
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases, src/updates/update-check.service
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appVersion } from "../../src/config/app-version.js";
import { channelOf } from "../../src/updates/release-version.js";
import { RELEASES_URL } from "../../src/updates/update-check.service.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const release = (tag: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  tag_name: tag, name: tag, body: `Notes for ${tag}`, html_url: `https://github.com/Shalar/Calomir/releases/tag/${tag}`, draft: false, prerelease: tag.includes("-"), published_at: "2027-01-01T00:00:00Z", ...extra,
});
const RELEASES = [
  release("v99.0.0", { draft: true }), release("nightly"), release("v9.1.0-alpha.1"), release("v9.0.0-beta.1"), release("v8.0.0"), release("v0.0.1"),
];

interface UpdatesView { current: string; channel: string; checkedAt: string | null; available: { version: string; image: string; notes: string; url: string } | null; dismissedVersion: string | null }
interface JobView { key: string; running: boolean; lastFinishedAt: string | null; lastStatus: string | null; lastError: string | null; intervalHours: number }

describe(`update checker on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const requests: { url: string; headers: Record<string, string> }[] = [];
  let offline = false;

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({
      releasesFetch: async (url: string, init: RequestInit): Promise<Response> => {
        requests.push({ url, headers: Object.fromEntries(new Headers(init.headers).entries()) });
        return offline ? Promise.reject(new Error("offline")) : Promise.resolve(Response.json(RELEASES));
      },
    });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  const job = async (): Promise<JobView> => ((await admin.get("/api/admin/jobs")).body as JobView[]).find((candidate) => candidate.key === "updates.check") ?? ({} as JobView);
  const check = async (): Promise<UpdatesView> => {
    // The run is claimed before the 202, so "not running" afterwards means it's done (times are only to the
    // second on MariaDB, so they can't tell two runs apart).
    expect((await admin.post("/api/admin/updates/check").send({})).status).toBe(202);
    for (let attempt = 0; attempt < 200 && (await job()).running; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    return (await admin.get("/api/admin/updates")).body as UpdatesView;
  };

  it("is a daily job, and nothing is offered before the first check", async () => {
    expect(await job()).toMatchObject({ intervalHours: 24, lastStatus: null });
    // Until an admin chooses, the channel is the running version's (an alpha hears about the next alpha).
    expect((await admin.get("/api/admin/updates")).body).toMatchObject({ channel: channelOf(appVersion()), checkedAt: null, available: null });
    expect((await instance.agent().get("/api/admin/updates")).status).toBe(401);
  });

  it("offers the newest full release on the stable channel, with notes and the image to pull", async () => {
    expect((await admin.put("/api/admin/updates").send({ channel: "stable" })).status).toBe(200);
    const view = await check();
    expect(view.available).toMatchObject({ version: "8.0.0", image: "ghcr.io/shalar/calomir:8.0.0", notes: "Notes for v8.0.0" });
    expect(view.checkedAt).not.toBeNull();
    const sent = requests.at(-1);
    expect(sent?.url).toBe(RELEASES_URL);
    expect(sent?.headers["user-agent"]).toBe("Calomir-update-check");
    expect(Object.keys(sent?.headers ?? {}).sort()).toEqual(["accept", "user-agent"]);
  });

  it("follows the chosen channel, which needs a new check", async () => {
    const semi = await admin.put("/api/admin/updates").send({ channel: "semiStable" });
    expect(semi.body).toMatchObject({ channel: "semiStable", available: null });
    expect((await check()).available?.version).toBe("9.0.0-beta.1");
    expect((await admin.put("/api/admin/updates").send({ channel: "cuttingEdge" })).status).toBe(200);
    expect((await check()).available?.version).toBe("9.1.0-alpha.1");
    expect((await admin.put("/api/admin/updates").send({ channel: "nightly" })).status).toBe(400);
  });

  it("remembers a dismissal per admin", async () => {
    expect((await admin.post("/api/admin/updates/dismiss").send({ version: "9.1.0-alpha.1" })).status).toBe(204);
    expect((await admin.get("/api/admin/updates")).body).toMatchObject({ dismissedVersion: "9.1.0-alpha.1" });
  });

  it("records a failed request on the job", async () => {
    offline = true;
    await check();
    expect(await job()).toMatchObject({ lastStatus: "failed", lastError: "GitHub couldn't be reached." });
    offline = false;
  });
});
