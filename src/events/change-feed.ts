/**
 * Purpose: Notices when shared data changed, on this instance or any other.
 * Responsibilities: While anyone listens, poll the version counters (authz, menu, widgets) and tell listeners when
 *                   one moved. poke() checks at once (called after local writes) so pushes are immediate;
 *                   signal() wakes listeners for changes that have no counter, such as revoked sessions.
 * Public APIs: ChangeFeed (listen, poke, signal), ChangeListener
 * Dependencies: @nestjs/common, ../db, ../system/version-counter
 * Notes: Polling the counters is one small query per interval and only runs while streams are open. It also
 *        catches changes made by other instances that share the database.
 */
import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { SystemState } from "../db/entities/index.js";
import { VersionKeys } from "../system/version-counter.js";

export type ChangeListener = () => void;

const POLL_MS = 1_000;
const WATCHED = [VersionKeys.authz, VersionKeys.menu, VersionKeys.widgets];

@Injectable()
export class ChangeFeed implements OnModuleDestroy {
  private readonly logger = new Logger(ChangeFeed.name);
  private readonly listeners = new Set<ChangeListener>();
  private timer: NodeJS.Timeout | undefined;
  private last = "";
  private checking: Promise<void> | undefined;

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public listen(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    if (this.timer === undefined) {
      void this.check();
      this.timer = setInterval(() => { void this.check(); }, POLL_MS);
    }
    return (): void => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.timer !== undefined) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    };
  }

  /** Tells listeners to re-check now, for changes with no counter (e.g. a session was revoked). */
  public signal(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }

  /** Checks the counters now instead of at the next poll. */
  public poke(): void {
    if (this.listeners.size > 0) {
      void this.check();
    }
  }

  public onModuleDestroy(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.listeners.clear();
  }

  private async check(): Promise<void> {
    // One check at a time; a poke during a check is covered by the next poll.
    if (this.checking !== undefined) {
      return this.checking;
    }
    this.checking = this.read().finally(() => { this.checking = undefined; });
    return this.checking;
  }

  private async read(): Promise<void> {
    try {
      const rows = await this.database.fork().find(SystemState, { key: { $in: WATCHED } });
      const current = WATCHED.map((key) => JSON.stringify(rows.find((row) => row.key === key)?.value ?? 0)).join(":");
      if (current !== this.last) {
        const first = this.last === "";
        this.last = current;
        if (!first) {
          for (const listener of [...this.listeners]) {
            listener();
          }
        }
      }
    } catch (error: unknown) {
      this.logger.warn(`Change check failed: ${error instanceof Error ? error.constructor.name : "unknown error"}`);
    }
  }
}
