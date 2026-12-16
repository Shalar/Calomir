/**
 * Purpose: Reads the process environment once at startup.
 * Responsibilities: Validate PORT, HOST, DATA_DIR, DATABASE_URL, WEB_ROOT, MIGRATIONS_DIR, the session
 *                   lifetimes, experiments and widget media limits, and report a bad value as InvalidEnvironmentError naming the variable.
 * Public APIs: RuntimeSettings, readRuntimeSettings
 * Dependencies: zod, ./session-lifetime, ./experiments, ./media-limits, ../errors/app-errors
 * Notes: Everything else lives in the config file or the database, so it can change without a redeploy.
 *        docs/environment-variables.md lists every variable; keep it in step.
 */
import { z } from "zod";
import { InvalidEnvironmentError } from "../errors/app-errors.js";
import { readExperiments, type Experiments } from "./experiments.js";
import { readMediaLimits, type MediaLimits } from "./media-limits.js";
import { readSessionLifetime, type SessionLifetime } from "./session-lifetime.js";

const environmentSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  HOST: z.string().default("0.0.0.0"),
  DATA_DIR: z.string().min(1).default("./data"),
  DATABASE_URL: z.string().optional(),
  WEB_ROOT: z.string().default("dist/web"),
  MIGRATIONS_DIR: z.string().default("migrations"),
});

export interface RuntimeSettings {
  readonly port: number;
  readonly host: string;
  readonly dataDir: string;
  readonly databaseUrl: string | undefined;
  readonly webRoot: string;
  readonly migrationsDir: string;
  readonly sessionLifetime: SessionLifetime;
  readonly experiments: Experiments;
  readonly mediaLimits: MediaLimits;
}

export function readRuntimeSettings(environment: NodeJS.ProcessEnv): RuntimeSettings {
  const result = environmentSchema.safeParse(environment);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new InvalidEnvironmentError(`Invalid environment variable: ${problems}.`);
  }
  const parsed = result.data;
  return {
    port: parsed.PORT,
    host: parsed.HOST,
    dataDir: parsed.DATA_DIR,
    databaseUrl: parsed.DATABASE_URL === "" ? undefined : parsed.DATABASE_URL,
    webRoot: parsed.WEB_ROOT,
    migrationsDir: parsed.MIGRATIONS_DIR,
    sessionLifetime: readSessionLifetime(environment),
    experiments: readExperiments(environment),
    mediaLimits: readMediaLimits(environment),
  };
}
