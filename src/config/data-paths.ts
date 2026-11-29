/**
 * Purpose: Names every file the server keeps on the data volume.
 * Responsibilities: Resolve paths under DATA_DIR and create the directory with owner-only permissions.
 * Public APIs: DataPaths
 * Dependencies: node:fs, node:path
 * Notes: The directory is 0700 and secret files are 0600, so only the app's user can read them.
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export class DataPaths {
  public readonly root: string;

  public constructor(root: string) {
    this.root = resolve(root);
  }

  /** Saved instance configuration (database settings, setup completion). */
  public get configFile(): string {
    return join(this.root, "config.json");
  }

  /** Default SQLite database file offered during setup. */
  public get defaultSqliteFile(): string {
    return join(this.root, "calomir.db");
  }

  /** AES-256 master key that encrypts secrets at rest. */
  public get masterKeyFile(): string {
    return join(this.root, "master.key");
  }

  /** Ed25519 instance key pair, kept for future IdP pairing. */
  public get instanceKeyFile(): string {
    return join(this.root, "instance-key.pem");
  }

  /** Icons grabbed from other sites (menu icons), served from /api/icons. Safe to delete; it refills. */
  public get iconCacheDir(): string {
    return join(this.root, "icon-cache");
  }

  public ensureExists(): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
  }
}
