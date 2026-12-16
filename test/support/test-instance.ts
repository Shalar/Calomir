/**
 * Purpose: Boots a real dashboard server in-process for integration tests.
 * Responsibilities: Create a temp data directory, start Boot with a known setup token, expose a
 *                   supertest agent, and clean up.
 * Public APIs: TestInstance, TEST_SETUP_TOKEN, jsonHeaders
 * Dependencies: supertest, ../../src/kernel/boot, ../../src/config/*
 * Notes on options: `config` is written to config.json before boot (e.g. single-user settings); setup later
 *        adds the database URL to it. `oidcClients` swaps in a fake IdP client factory.
 * Notes: Uses the same request listener as production (AppHost), so setup-to-normal swaps are real.
 */
import type { MailTransport } from "../../src/email/email-transport.js";
import "reflect-metadata";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IconFetcher, MemoryIconStore } from "@diademwom/icon-resolver/server";
import supertest from "supertest";
import type { FrameStatus } from "../../src/db/entities/menu-item.entity.js";
import type { FrameProbe } from "../../src/menu/frame-probe.js";
import type { OidcClientFactory } from "../../src/auth/oidc/oidc-client.js";
import type { InstanceConfig } from "../../src/config/config-schema.js";
import { inspect } from "node:util";
import type { LoggerService } from "@nestjs/common";
import { DataPaths } from "../../src/config/data-paths.js";
import { NO_EXPERIMENTS, type Experiments } from "../../src/config/experiments.js";
import { DEFAULT_MEDIA_LIMITS, type MediaLimits } from "../../src/config/media-limits.js";
import type { RuntimeSettings } from "../../src/config/runtime-settings.js";
import { DEFAULT_SESSION_LIFETIME, type SessionLifetime } from "../../src/config/session-lifetime.js";
import { Boot, type RunningServer } from "../../src/kernel/boot.js";
import { SetupToken } from "../../src/setup/setup-token.js";

export const TEST_SETUP_TOKEN = "test-setup-token-0123456789";

export interface TestInstanceOptions {
  /** Reuse a data directory (to test restarts). A new temp directory is made when omitted. */
  readonly dataDir?: string;
  /** Sets DATABASE_URL. */
  readonly environmentDatabaseUrl?: string;
  /** Written to config.json before boot. */
  readonly config?: Omit<InstanceConfig, "version">;
  readonly oidcClients?: OidcClientFactory;
  /** Menu framing check; defaults to one that answers "unknown" without network access. */
  readonly frameProbe?: FrameProbe;
  /** Icon fetcher; defaults to an in-memory cache whose downloads all fail (no network in tests). */
  readonly iconFetcher?: IconFetcher;
  /** Session lengths, as SESSION_* environment variables would set them. Defaults otherwise. */
  readonly sessionLifetime?: SessionLifetime;
  /** Experimental features, as CALOMIR_EXPERIMENTAL_* environment variables would set them. Default: none. */
  readonly experiments?: Experiments;
  /** Limits on widgets' cameras and videos (default: DEFAULT_MEDIA_LIMITS). */
  readonly mediaLimits?: MediaLimits;
  /** A directory with an index.html, to test the rendered page (no frontend is served otherwise). */
  readonly webRoot?: string;
  /** Receives every server log line (the key-leak test greps them). */
  readonly logger?: LoggerService;
  /** How often the job scheduler looks for due jobs (default one minute, so jobs don't run during tests). */
  readonly jobTickMs?: number;
  /** Answers the update checker's request to GitHub; by default it fails (no network in tests). */
  readonly releasesFetch?: (url: string, init: RequestInit) => Promise<Response>;
  readonly repositoryFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Where plex.tv is, for Plex sign-ins (a fake). */
  readonly plexTvUrl?: string;
  /** Captures email instead of sending it. */
  readonly mailTransport?: MailTransport;
}

export class TestInstance {
  private constructor(
    public readonly server: RunningServer,
    public readonly dataDir: string,
    /** The settings the server booted with (the recovery command takes the same). */
    public readonly settings: RuntimeSettings,
    private readonly ownsDataDir: boolean,
  ) {}

  public static async start(options: TestInstanceOptions = {}): Promise<TestInstance> {
    const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), "calomir-data-"));
    const settings: RuntimeSettings = {
      port: 0,
      host: "127.0.0.1",
      dataDir,
      databaseUrl: options.environmentDatabaseUrl,
      webRoot: options.webRoot ?? join(dataDir, "no-web"),
      migrationsDir: "migrations",
      sessionLifetime: options.sessionLifetime ?? DEFAULT_SESSION_LIFETIME,
      experiments: options.experiments ?? NO_EXPERIMENTS,
      mediaLimits: options.mediaLimits ?? DEFAULT_MEDIA_LIMITS,
    };
    if (options.config !== undefined) {
      const paths = new DataPaths(dataDir);
      paths.ensureExists();
      writeFileSync(paths.configFile, JSON.stringify({ version: 1, ...options.config }), { mode: 0o600 });
    }
    const server = await new Boot({
      settings,
      nestLogger: options.logger ?? (process.env["CALOMIR_TEST_LOG"] === "1" ? ["warn", "error"] : false),
      setupToken: SetupToken.fromValue(TEST_SETUP_TOKEN),
      ...(options.oidcClients === undefined ? {} : { oidcClients: options.oidcClients }),
      frameProbe: options.frameProbe ?? { check: async (): Promise<FrameStatus> => Promise.resolve("unknown") },
      ...(options.jobTickMs === undefined ? {} : { jobTickMs: options.jobTickMs }),
      ...(options.mailTransport === undefined ? {} : { mailTransport: options.mailTransport }),
      ...(options.plexTvUrl === undefined ? {} : { plexTvUrl: options.plexTvUrl }),
      repositoryFetch: options.repositoryFetch ?? (async (): Promise<Response> => Promise.reject(new Error("no network in tests"))),
      releasesFetch: options.releasesFetch ?? (async (): Promise<Response> => Promise.reject(new Error("no network in tests"))),
      iconFetcher: options.iconFetcher ?? new IconFetcher({ store: new MemoryIconStore(), fetch: async (): Promise<Response> => Promise.reject(new Error("no network in tests")) }),
    }).start();
    return new TestInstance(server, dataDir, settings, options.dataDir === undefined);
  }

  /** A cookie-keeping client, like one browser. */
  public agent(): supertest.Agent {
    return supertest.agent(this.server.host.requestListener);
  }

  /** Completes setup on the given database and returns once the server is in normal mode. */
  public async completeSetup(url: string, admin: { username: string; password?: string } = { username: "admin", password: "correct horse battery" }): Promise<void> {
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

/** A Nest logger that keeps every line, for tests that check what reaches the logs. */
export class CapturingLogger implements LoggerService {
  public readonly lines: string[] = [];

  public log(message: unknown, ...rest: unknown[]): void { this.keep(message, rest); }
  public error(message: unknown, ...rest: unknown[]): void { this.keep(message, rest); }
  public warn(message: unknown, ...rest: unknown[]): void { this.keep(message, rest); }
  public debug(message: unknown, ...rest: unknown[]): void { this.keep(message, rest); }
  public verbose(message: unknown, ...rest: unknown[]): void { this.keep(message, rest); }

  private keep(message: unknown, rest: readonly unknown[]): void {
    this.lines.push([message, ...rest].map((part) => (typeof part === "string" ? part : inspect(part, { depth: 6 }))).join(" "));
  }
}
