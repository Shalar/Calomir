/**
 * Purpose: Widgets' per-user storage, within the caps the admin set.
 * Responsibilities: Read, list, write and remove a viewer's own values; refuse a write that would grow storage past
 *                   the per-user cap or the widget's total cap (shrinking and removing always work, so a lowered cap
 *                   never deletes anything and people can free space); report usage; clear one user's or everyone's
 *                   data for an admin.
 * Public APIs: WidgetStorageService, StorageUsage, storageEntrySize, STORAGE_KEY
 * Dependencies: @nestjs/common, ../../db, ../../errors/app-errors
 * Notes: Callers check who may use a widget; the user always comes from the session. Each write locks the widget's
 *        row before reading anything (a no-op update, held to commit on Postgres and MariaDB; SQLite has one writer),
 *        then checks and writes, so writes made at the same time can't together pass a cap. Sizes count the key and JSON value in
 *        UTF-8 bytes plus a fixed overhead, so many tiny keys still add up. Values are stored wrapped ({ v: value }),
 *        so a JSON null is never confused with a missing value by any database.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { Widget, WidgetStorage } from "../../db/entities/index.js";
import { ForbiddenError, InvalidInputError, NotFoundError, StorageFullError } from "../../errors/app-errors.js";

/** Storage keys: letters, digits, ".", "_" and "-". */
export const STORAGE_KEY = /^[A-Za-z0-9_.-]{1,64}$/;
const ENTRY_OVERHEAD = 64;

export function storageEntrySize(key: string, value: unknown): number {
  return Buffer.byteLength(key, "utf8") + Buffer.byteLength(JSON.stringify(value), "utf8") + ENTRY_OVERHEAD;
}

export interface StorageUsage {
  /** Bytes used by the viewer (or, for an admin, everyone). */
  readonly used: number;
  readonly perUser: number;
  /** Null: unlimited. */
  readonly total: number | null;
}

@Injectable()
export class WidgetStorageService {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async get(widgetId: string, userId: string, key: string): Promise<unknown> {
    WidgetStorageService.checkKey(key);
    const row = await this.database.fork().findOne(WidgetStorage, { widget: widgetId, user: userId, key });
    return row === null ? undefined : (row.value as { v?: unknown }).v ?? null;
  }

  /** The viewer's keys and how much of their cap they use. */
  public async keys(widgetId: string, userId: string): Promise<StorageUsage & { readonly keys: readonly string[] }> {
    const em = this.database.fork();
    const widget = await WidgetStorageService.storageOf(em, widgetId);
    const rows = await em.find(WidgetStorage, { widget: widgetId, user: userId }, { fields: ["key", "size"], orderBy: { key: "asc" } });
    return { keys: rows.map((row) => row.key), used: rows.reduce((sum, row) => sum + row.size, 0), perUser: widget.perUser, total: widget.total };
  }

  public async set(widgetId: string, userId: string, key: string, value: unknown): Promise<void> {
    WidgetStorageService.checkKey(key);
    if (value === undefined) {
      throw new InvalidInputError("A stored value can't be undefined; remove the key instead.");
    }
    const size = storageEntrySize(key, value);
    await this.database.fork().transactional(async (em) => {
      const caps = await WidgetStorageService.storageOf(em, widgetId, true);
      const existing = await em.findOne(WidgetStorage, { widget: widgetId, user: userId, key });
      const before = existing?.size ?? 0;
      if (size > before) {
        const rows = await em.find(WidgetStorage, { widget: widgetId }, { fields: ["user", "size"] });
        const mine = rows.filter((row) => row.user === userId).reduce((sum, row) => sum + row.size, 0);
        const all = rows.reduce((sum, row) => sum + row.size, 0);
        if (mine - before + size > caps.perUser) {
          throw new StorageFullError(`This widget's storage for you is full (${String(caps.perUser)} bytes). Remove something first.`, "perUser");
        }
        if (caps.total !== null && all - before + size > caps.total) {
          throw new StorageFullError(`This widget's storage is full for everyone (${String(caps.total)} bytes). An admin can raise its limit.`, "total");
        }
      }
      if (existing === null) {
        await em.insert(WidgetStorage, { id: randomUUID(), widget: widgetId, user: userId, key, value: { v: value }, size, updatedAt: new Date() });
      } else {
        await em.nativeUpdate(WidgetStorage, { id: existing.id }, { value: { v: value }, size, updatedAt: new Date() });
      }
    });
  }

  public async remove(widgetId: string, userId: string, key: string): Promise<void> {
    WidgetStorageService.checkKey(key);
    await this.database.fork().nativeDelete(WidgetStorage, { widget: widgetId, user: userId, key });
  }

  /** For an admin: total use, and each user's. */
  public async usage(widgetId: string): Promise<StorageUsage & { readonly users: readonly { readonly userId: string; readonly used: number }[] }> {
    const em = this.database.fork();
    const caps = await WidgetStorageService.storageOf(em, widgetId);
    const byUser = new Map<string, number>();
    for (const row of await em.find(WidgetStorage, { widget: widgetId }, { fields: ["user", "size"] })) {
      byUser.set(row.user, (byUser.get(row.user) ?? 0) + row.size);
    }
    const users = [...byUser].map(([userId, used]) => ({ userId, used })).sort((a, b) => b.used - a.used);
    return { used: users.reduce((sum, user) => sum + user.used, 0), perUser: caps.perUser, total: caps.total, users };
  }

  /** For an admin: delete one user's data, or everyone's. Returns how many values went. */
  public async clear(widgetId: string, userId?: string): Promise<number> {
    const em = this.database.fork();
    await WidgetStorageService.storageOf(em, widgetId);
    return em.nativeDelete(WidgetStorage, { widget: widgetId, ...(userId === undefined ? {} : { user: userId }) });
  }

  /**
   * The widget's caps. With `lock` (inside a transaction), its row is locked first, before anything is read: MariaDB's
   * repeatable read fixes a transaction's view at its first read, so reading before the lock could miss values another
   * write just committed. The update changes nothing; it only takes the row's write lock until commit.
   */
  private static async storageOf(em: Em, widgetId: string, lock = false): Promise<{ readonly perUser: number; readonly total: number | null }> {
    if (lock) {
      // Inside the transaction's own context: outside it, SQLite's single connection would wait on the transaction.
      await em.getConnection().execute("update calomir_widget set storage_per_user = storage_per_user where id = ?", [widgetId], "run", em.getTransactionContext());
    }
    const widget = await em.findOne(Widget, { id: widgetId });
    if (widget === null) {
      throw new NotFoundError("Widget not found.");
    }
    if (widget.storagePerUser === null || widget.storagePerUser === undefined) {
      throw new ForbiddenError(`The "${widget.title}" widget has no storage.`);
    }
    return { perUser: widget.storagePerUser, total: widget.storageTotal ?? null };
  }

  private static checkKey(key: string): void {
    if (!STORAGE_KEY.test(key)) {
      throw new InvalidInputError("Storage keys are 1 to 64 letters, digits, \".\", \"_\" and \"-\".");
    }
  }
}
