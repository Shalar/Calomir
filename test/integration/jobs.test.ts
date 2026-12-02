/**
 * Purpose: Integration tests for the background jobs and the icon refresh job, on every database.
 * Responsibilities: Jobs are listed with their schedule; admins change the schedule or turn a job off (audited);
 *                   Run now refreshes remote icons even when fresh and records the result; a job can't run twice
 *                   at once; a due job runs on its own; a failing fetch is recorded without stopping anything.
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases, @diademwom/icon-resolver/server
 */
import { IconFetcher, MemoryIconStore } from "@diademwom/icon-resolver/server";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Job } from "../../src/db/entities/index.js";
import { createFreshDatabase, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

interface JobView { key: string; enabled: boolean; intervalHours: number; nextRunAt: string | null; running: boolean; lastStatus: string | null; lastFinishedAt: string | null; lastResult: Record<string, number> | null }

describe(`background jobs on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const fetched: string[] = [];
  /** While set, icon downloads wait for it (to hold a run open). */
  let gate: Promise<void> | undefined;
  let failing = false;

  beforeAll(async () => {
    database = await createFreshDatabase();
    const fetcher = new IconFetcher({
      store: new MemoryIconStore(),
      fetch: async (url: string): Promise<Response> => {
        fetched.push(url);
        await gate;
        return failing ? Promise.reject(new Error("offline")) : new Response(SVG, { status: 200, headers: { "content-type": "image/svg+xml" } });
      },
    });
    instance = await TestInstance.start({ iconFetcher: fetcher, jobTickMs: 100 });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Plex", url: "https://plex.example", icon: "hl-plex" })).status).toBe(201);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  const job = async (): Promise<JobView> => {
    const jobs = (await admin.get("/api/admin/jobs")).body as JobView[];
    const found = jobs.find((candidate) => candidate.key === "icons.refresh");
    if (found === undefined) {
      throw new Error("icons.refresh not listed");
    }
    return found;
  };
  /** Waits until the job isn't running and `done` holds (times are only to the second on MariaDB, so not by time). */
  const finished = async (done: (current: JobView) => boolean = () => true): Promise<JobView> => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const current = await job();
      if (!current.running && current.lastFinishedAt !== null && done(current)) {
        return current;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("the job didn't finish");
  };

  it("lists the icon refresh job, weekly by default, first due a week from now", async () => {
    const listed = await job();
    expect(listed).toMatchObject({ enabled: true, intervalHours: 168, running: false, lastStatus: null });
    expect(new Date(listed.nextRunAt ?? 0).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3_600_000);
    expect((await instance.agent().get("/api/admin/jobs")).status).toBe(401);
  });

  it("refreshes icons on request even when they're fresh, and records the result", async () => {
    const before = fetched.length;
    expect((await admin.post("/api/admin/jobs/icons.refresh/run").send({})).status).toBe(202);
    const done = await finished();
    expect(done).toMatchObject({ lastStatus: "ok", lastResult: { refreshed: 1, failed: 0 } });
    expect(fetched.length).toBeGreaterThan(before);
  });

  it("refuses a second run while one is going", async () => {
    let release = (): void => undefined;
    gate = new Promise((resolve) => { release = resolve; });
    expect((await admin.post("/api/admin/jobs/icons.refresh/run").send({})).status).toBe(202);
    expect((await job()).running).toBe(true);
    expect((await admin.post("/api/admin/jobs/icons.refresh/run").send({})).status).toBe(409);
    release();
    gate = undefined;
    await finished();
  });

  it("changes the schedule, turns a job off, and audits both", async () => {
    const daily = await admin.put("/api/admin/jobs/icons.refresh").send({ intervalHours: 24 });
    expect(daily.status).toBe(200);
    expect(daily.body).toMatchObject({ intervalHours: 24 });
    expect(new Date((daily.body as JobView).nextRunAt ?? 0).getTime()).toBeLessThan(Date.now() + 25 * 3_600_000);
    const off = await admin.put("/api/admin/jobs/icons.refresh").send({ enabled: false });
    expect(off.body).toMatchObject({ enabled: false, nextRunAt: null });
    const refused = await admin.put("/api/admin/jobs/icons.refresh").send({ intervalHours: 5 });
    expect(refused.status).toBe(400);
    expect((refused.body as { error: { fields: unknown } }).error.fields).toEqual([{ path: "intervalHours", code: "invalid_choice" }]);
    expect((await admin.put("/api/admin/jobs/no.such.job").send({ enabled: true })).status).toBe(404);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; target: string | null }[];
    expect(audit.filter((event) => event.action === "job.update" && event.target === "icons.refresh")).toHaveLength(2);
    expect(audit.some((event) => event.action === "job.run" && event.target === "icons.refresh")).toBe(true);
  });

  it("runs a due job on its own and records a failure without stopping", async () => {
    failing = true;
    expect((await admin.put("/api/admin/jobs/icons.refresh").send({ enabled: true })).status).toBe(200);
    // Make it due now; the scheduler (checking every 100 ms here) picks it up.
    await withAppDatabase(database.url, async (handle) => {
      await handle.fork().nativeUpdate(Job, { key: "icons.refresh" }, { nextRunAt: new Date(Date.now() - 1000) });
    });
    const done = await finished((current) => current.lastResult?.["failed"] === 1);
    // A failed fetch keeps the cached copy: the run itself is fine and counts the failure.
    expect(done).toMatchObject({ lastStatus: "ok", lastResult: { refreshed: 0, failed: 1 } });
    expect(new Date(done.nextRunAt ?? 0).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    failing = false;
  });
});
