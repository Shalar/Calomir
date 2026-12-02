/**
 * Purpose: The instance's own icons (`custom:<name>`): stored, checked, renamed and removed.
 * Responsibilities: List icons with where they're used (menu entries, the logo); add one (a free, valid name and a
 *                   checked file); replace its file; rename it, optionally updating the entries that use it; delete it;
 *                   read one for the icon route.
 * Public APIs: CustomIconsService, CustomIconView, StoredCustomIcon
 * Dependencies: @nestjs/common, node:crypto, ../db, ../system/version-counter, ../themes/appearance.service,
 *               ./custom-icon-file
 * Notes: Renaming entries bumps the menu version so open dashboards follow. Deleting an icon that entries use leaves
 *        them showing their first letter, as for any icon that can't load.
 */
import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { CustomIcon, MenuItem } from "../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError } from "../errors/app-errors.js";
import { VersionCounter, VersionKeys } from "../system/version-counter.js";
import { AppearanceService } from "../themes/appearance.service.js";
import { checkIconFile, ICON_NAME_PATTERN } from "./custom-icon-file.js";

export interface CustomIconView {
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly uploadedBy: string | null;
  readonly uploadedAt: string;
  readonly updatedAt: string;
  /** Menu entries using `custom:<name>`. */
  readonly usedBy: readonly { readonly id: string; readonly label: string }[];
  /** Whether the instance logo is this icon. */
  readonly logo: boolean;
}

export interface StoredCustomIcon {
  readonly mediaType: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

const iconValue = (name: string): string => `custom:${name}`;

@Injectable()
export class CustomIconsService {
  private readonly menuVersion = new VersionCounter(VersionKeys.menu);

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(AppearanceService) private readonly appearance: AppearanceService,
  ) {}

  public async list(): Promise<CustomIconView[]> {
    const em = this.database.fork();
    const [icons, entries] = await Promise.all([em.find(CustomIcon, {}, { orderBy: { name: "asc" } }), em.find(MenuItem, { icon: { $like: "custom:%" } })]);
    const logo = (await this.appearance.branding()).logo;
    return icons.map((icon) => ({
      name: icon.name, mediaType: icon.mediaType, size: icon.size, uploadedBy: icon.uploadedBy ?? null,
      uploadedAt: icon.uploadedAt.toISOString(), updatedAt: icon.updatedAt.toISOString(),
      usedBy: entries.filter((entry) => entry.icon?.trim() === iconValue(icon.name)).map((entry) => ({ id: entry.id, label: entry.label })),
      logo: logo?.trim() === iconValue(icon.name),
    }));
  }

  public async names(): Promise<string[]> {
    return (await this.database.fork().find(CustomIcon, {}, { fields: ["name"], orderBy: { name: "asc" } })).map((icon) => icon.name);
  }

  public async add(name: string, data: Uint8Array, uploadedBy: string): Promise<void> {
    CustomIconsService.checkName(name);
    const file = checkIconFile(data);
    const em = this.database.fork();
    if ((await em.count(CustomIcon, { name })) > 0) {
      throw new ConflictError(`There's already an icon called "${name}".`, [{ path: "name", code: "duplicate" }]);
    }
    const now = new Date();
    await em.insert(CustomIcon, { id: randomUUID(), name, mediaType: file.mediaType, bytes: Buffer.from(file.bytes), size: file.bytes.length, sha256: CustomIconsService.hash(file.bytes), uploadedBy, uploadedAt: now, updatedAt: now });
  }

  /** Replaces the file under the same name: every entry using it shows the new one. */
  public async replace(name: string, data: Uint8Array, uploadedBy: string): Promise<void> {
    const file = checkIconFile(data);
    const updated = await this.database.fork().nativeUpdate(CustomIcon, { name }, {
      mediaType: file.mediaType, bytes: Buffer.from(file.bytes), size: file.bytes.length, sha256: CustomIconsService.hash(file.bytes), uploadedBy, updatedAt: new Date(),
    });
    if (updated === 0) {
      throw new NotFoundError("Icon not found.");
    }
  }

  /** Renames an icon. With `updateEntries`, menu entries (and the logo) using the old name switch to the new one. */
  public async rename(name: string, newName: string, updateEntries: boolean): Promise<{ readonly updated: number }> {
    CustomIconsService.checkName(newName);
    let updated = 0;
    await this.database.fork().transactional(async (em) => {
      if ((await em.count(CustomIcon, { name: newName })) > 0) {
        throw new ConflictError(`There's already an icon called "${newName}".`, [{ path: "name", code: "duplicate" }]);
      }
      if ((await em.nativeUpdate(CustomIcon, { name }, { name: newName, updatedAt: new Date() })) === 0) {
        throw new NotFoundError("Icon not found.");
      }
      if (updateEntries) {
        await this.menuVersion.bumpLocked(em);
        updated = await em.nativeUpdate(MenuItem, { icon: iconValue(name) }, { icon: iconValue(newName), updatedAt: new Date() });
      }
    });
    if (updateEntries) {
      const settings = await this.appearance.settings();
      if (settings.logo?.trim() === iconValue(name)) {
        await this.appearance.updateSettings({ ...settings, logo: iconValue(newName) });
      }
    }
    return { updated };
  }

  /** Deletes an icon; returns the entries that used it (they fall back to their first letter). */
  public async delete(name: string): Promise<{ readonly usedBy: readonly string[] }> {
    const usedBy = (await this.list()).find((icon) => icon.name === name)?.usedBy.map((entry) => entry.label) ?? [];
    if ((await this.database.fork().nativeDelete(CustomIcon, { name })) === 0) {
      throw new NotFoundError("Icon not found.");
    }
    return { usedBy };
  }

  public async read(name: string): Promise<StoredCustomIcon | null> {
    if (!ICON_NAME_PATTERN.test(name)) {
      return null;
    }
    const icon = await this.database.fork().findOne(CustomIcon, { name }, { populate: ["bytes"] });
    return icon === null ? null : { mediaType: icon.mediaType, bytes: new Uint8Array(icon.bytes), sha256: icon.sha256 };
  }

  private static checkName(name: string): void {
    if (!ICON_NAME_PATTERN.test(name)) {
      throw new InvalidInputError("Use lowercase letters, digits and - for the name.", [], [{ path: "name", code: "invalid_format" }]);
    }
  }

  private static hash(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex");
  }
}
