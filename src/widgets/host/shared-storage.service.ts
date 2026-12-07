/**
 * Purpose: Widgets' shared storage: values everyone who sees a widget reads, such as a household's to-do list.
 * Responsibilities: Read, list, write and remove shared values within the manifest's size (writes that grow it past
 *                   the size are refused; shrinking and removing always work); report use; clear it for an admin.
 * Public APIs: SharedStorageService, SharedStorageUsage
 * Dependencies: @nestjs/common, ../../db, ../../errors/app-errors, ./widget-storage.service (key rule and sizes)
 * Notes: Callers check who may read (anyone who sees the widget) and write (those who may change data). Each write
 *        locks the widget's row first, like per-user storage, so writes made at the same time can't together pass
 *        the size. Values are stored wrapped ({ v: value }), so a JSON null is never confused with a missing value.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { WidgetSharedStorage } from "../../db/entities/index.js";
import { InvalidInputError, StorageFullError } from "../../errors/app-errors.js";
import { STORAGE_KEY, storageEntrySize } from "./widget-storage.service.js";

export interface SharedStorageUsage {
  /** Bytes used. */
  readonly used: number;
  /** The manifest's size, in bytes. */
  readonly size: number;
}

@Injectable()
export class SharedStorageService {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async get(widgetId: string, key: string): Promise<unknown> {
    SharedStorageService.checkKey(key);
    const row = await this.database.fork().findOne(WidgetSharedStorage, { widget: widgetId, key });
    return row === null ? undefined : (row.value as { v?: unknown }).v ?? null;
  }

  public async keys(widgetId: string, size: number): Promise<SharedStorageUsage & { readonly keys: readonly string[] }> {
    const rows = await this.database.fork().find(WidgetSharedStorage, { widget: widgetId }, { fields: ["key", "size"], orderBy: { key: "asc" } });
    return { keys: rows.map((row) => row.key), used: rows.reduce((sum, row) => sum + row.size, 0), size };
  }

  public async set(widgetId: string, size: number, userId: string, key: string, value: unknown): Promise<void> {
    SharedStorageService.checkKey(key);
    if (value === undefined) {
      throw new InvalidInputError("A stored value can't be undefined; remove the key instead.");
    }
    const entry = storageEntrySize(key, value);
    await this.database.fork().transactional(async (em) => {
      // The widget's row first, before anything is read (see WidgetStorageService.storageOf).
      await em.getConnection().execute("update calomir_widget set storage_per_user = storage_per_user where id = ?", [widgetId], "run", em.getTransactionContext());
      const rows = await em.find(WidgetSharedStorage, { widget: widgetId }, { fields: ["key", "size"] });
      const before = rows.find((row) => row.key === key)?.size ?? 0;
      const used = rows.reduce((sum, row) => sum + row.size, 0);
      if (entry > before && used - before + entry > size) {
        throw new StorageFullError(`This widget's shared storage is full (${String(size)} bytes). Remove something first.`, "total");
      }
      const existing = await em.findOne(WidgetSharedStorage, { widget: widgetId, key });
      if (existing === null) {
        await em.insert(WidgetSharedStorage, { id: randomUUID(), widget: widgetId, key, value: { v: value }, size: entry, updatedAt: new Date(), updatedBy: userId });
      } else {
        await em.nativeUpdate(WidgetSharedStorage, { id: existing.id }, { value: { v: value }, size: entry, updatedAt: new Date(), updatedBy: userId });
      }
    });
  }

  public async remove(widgetId: string, key: string): Promise<void> {
    SharedStorageService.checkKey(key);
    await this.database.fork().nativeDelete(WidgetSharedStorage, { widget: widgetId, key });
  }

  /** For an admin: how much is used. */
  public async usage(widgetId: string, size: number): Promise<SharedStorageUsage> {
    const rows = await this.database.fork().find(WidgetSharedStorage, { widget: widgetId }, { fields: ["size"] });
    return { used: rows.reduce((sum, row) => sum + row.size, 0), size };
  }

  /** For an admin: deletes all of a widget's shared values. Returns how many went. */
  public async clear(widgetId: string): Promise<number> {
    return this.database.fork().nativeDelete(WidgetSharedStorage, { widget: widgetId });
  }

  private static checkKey(key: string): void {
    if (!STORAGE_KEY.test(key)) {
      throw new InvalidInputError("Storage keys are 1 to 64 letters, digits, \".\", \"_\" and \"-\".");
    }
  }
}
