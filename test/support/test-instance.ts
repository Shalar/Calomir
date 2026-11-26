/**
 * Purpose: Boots a real dashboard server in-process for integration tests.
 * Responsibilities: Create a temp data directory, start Boot with a known setup token, expose a
 *                   supertest agent, and clean up.
 * Public APIs: TestInstance, TEST_SETUP_TOKEN, jsonHeaders
 * Dependencies: supertest, ../../src/kernel/boot
 * Notes: Uses the same request listener as production (AppHost), so setup-to-normal swaps are real.
 */
import "reflect-metadata";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import supertest from "supertest";
import { Boot, type RunningServer } from "../../src/kernel/boot.js";
import { SetupToken } from "../../src/setup/setup-token.js";

export const TEST_SETUP_TOKEN = "test-setup-token-0123456789";

export interface TestInstanceOptions {
  /** Reuse a data directory (to test restarts). A new temp directory is made when omitted. */
  readonly dataDir?: string;
  /** Sets DATABASE_URL. */
  readonly environmentDatabaseUrl?: string;
}

export class TestInstance {
  private constructor(
    public readonly server: RunningServer,
    public readonly dataDir: string,
    private readonly ownsDataDir: boolean,
  ) {}

  public static async start(options: TestInstanceOptions = {}): Promise<TestInstance> {
    const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), "calomir-data-"));
    const server = await new Boot({
      settings: {
        port: 0,
        host: "127.0.0.1",
        dataDir,
        databaseUrl: options.environmentDatabaseUrl,
        webRoot: join(dataDir, "no-web"),
        migrationsDir: "migrations",
      },
      nestLogger: false,
      setupToken: SetupToken.fromValue(TEST_SETUP_TOKEN),
    }).start();
    return new TestInstance(server, dataDir, options.dataDir === undefined);
  }

  /** A cookie-keeping client, like one browser. */
  public agent(): supertest.Agent {
    return supertest.agent(this.server.host.requestListener);
  }

  /** Completes setup on the given database and returns once the server is in normal mode. */
  public async completeSetup(url: string, admin = { username: "admin", password: "correct horse battery" }): Promise<void> {
    const client = this.agent().set("x-setup-token", TEST_SETUP_TOKEN);
    const database = await client.post("/api/setup/database").send({ url, acknowledgeForeignTables: true });
    if (database.status !== 200) {
      throw new Error(`Database step failed: ${String(database.status)} ${JSON.stringify(database.body)}`);
    }
    const created = await client.post("/api/setup/admin").send(admin);
    if (created.status !== 200) {
      throw new Error(`Admin step failed: ${String(created.status)} ${JSON.stringify(created.body)}`);
    }
  }

  /** Stops the server. The data directory is kept when `keepData` is set (for restart tests). */
  public async stop(keepData = false): Promise<void> {
    await this.server.close();
    if (this.ownsDataDir && !keepData) {
      rmSync(this.dataDir, { recursive: true, force: true });
    }
  }
}
