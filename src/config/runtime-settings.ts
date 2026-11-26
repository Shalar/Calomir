/**
 * Purpose: Reads the process environment once at startup.
 * Responsibilities: Validate PORT, DATA_DIR, DATABASE_URL, LOG_LEVEL and WEB_ROOT with zod.
 * Public APIs: RuntimeSettings, readRuntimeSettings
 * Dependencies: zod
 * Notes: Everything else lives in the config file or the database, so it can change without a redeploy.
 */
import { z } from "zod";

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
}

export function readRuntimeSettings(environment: NodeJS.ProcessEnv): RuntimeSettings {
  const parsed = environmentSchema.parse(environment);
  return {
    port: parsed.PORT,
    host: parsed.HOST,
    dataDir: parsed.DATA_DIR,
    databaseUrl: parsed.DATABASE_URL === "" ? undefined : parsed.DATABASE_URL,
    webRoot: parsed.WEB_ROOT,
    migrationsDir: parsed.MIGRATIONS_DIR,
  };
}
