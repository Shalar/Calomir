/**
 * Purpose: Reads and writes the instance configuration file on the data volume.
 * Responsibilities: Validate config.json on load, write it atomically with mode 0600,
 *                   and apply the DATABASE_URL environment override.
 * Public APIs: ConfigStore
 * Dependencies: node:fs, ./config-schema, ./data-paths
 * Notes: A missing file means "not configured". An invalid file throws: guessing could point
 *        the app at the wrong database.
 */
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ConfigFileError } from "../errors/app-errors.js";
import { instanceConfigSchema, type InstanceConfig } from "./config-schema.js";
import type { DataPaths } from "./data-paths.js";

export class ConfigStore {
  public constructor(
    private readonly paths: DataPaths,
    private readonly environmentDatabaseUrl: string | undefined,
  ) {}

  public load(): InstanceConfig {
    const file = this.paths.configFile;
    if (!existsSync(file)) {
      return instanceConfigSchema.parse({ version: 1 });
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (error: unknown) {
      throw new ConfigFileError(`${file} is not valid JSON.`, { cause: error });
    }
    const parsed = instanceConfigSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
      throw new ConfigFileError(`${file} is invalid: ${issues.join("; ")}`);
    }
    return parsed.data;
  }

  public save(config: InstanceConfig): void {
    this.paths.ensureExists();
    const validated = instanceConfigSchema.parse(config);
    const temporary = `${this.paths.configFile}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(validated, null, 2)}\n`, { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, this.paths.configFile);
  }

  /** True when DATABASE_URL is set, so setup must not save a URL of its own. */
  public get hasEnvironmentOverride(): boolean {
    return this.environmentDatabaseUrl !== undefined && this.environmentDatabaseUrl !== "";
  }

  /** The database URL to use: DATABASE_URL first, then the saved file, else undefined. */
  public resolveDatabaseUrl(config: InstanceConfig): string | undefined {
    if (this.hasEnvironmentOverride) {
      return this.environmentDatabaseUrl;
    }
    return config.database?.url;
  }
}
