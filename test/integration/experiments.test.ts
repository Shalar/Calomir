/**
 * Purpose: Integration test that the experimental group graph is offered only when switched on.
 * Responsibilities: GET /api/admin/group-graph says off on a default instance and on when
 *                   CALOMIR_EXPERIMENTAL_GROUP_GRAPH is set, and needs groups.manage either way.
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases, src/config/experiments
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readExperiments } from "../../src/config/experiments.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };

describe(`the experimental group graph on ${testDialect}`, () => {
  const databases: FreshDatabase[] = [];
  const instances: TestInstance[] = [];

  const start = async (environment: NodeJS.ProcessEnv): Promise<TestInstance> => {
    const database = await createFreshDatabase();
    databases.push(database);
    const instance = await TestInstance.start({ experiments: readExperiments(environment) });
    instances.push(instance);
    await instance.completeSetup(database.url, ADMIN);
    return instance;
  };

  let plain: TestInstance;
  let switchedOn: TestInstance;

  beforeAll(async () => {
    plain = await start({});
    switchedOn = await start({ CALOMIR_EXPERIMENTAL_GROUP_GRAPH: "true" });
  });

  afterAll(async () => {
    await Promise.all(instances.map(async (instance) => instance.stop()));
    await Promise.all(databases.map(async (database) => database.dispose()));
  });

  it("is off by default and on when the variable says true", async () => {
    const admin = plain.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.get("/api/admin/group-graph")).body).toEqual({ enabled: false });

    const other = switchedOn.agent();
    expect((await other.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await other.get("/api/admin/group-graph")).body).toEqual({ enabled: true });
  });

  it("needs groups.manage", async () => {
    expect((await switchedOn.agent().get("/api/admin/group-graph")).status).toBe(401);
  });
});
