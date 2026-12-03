/**
 * Purpose: Installed widget packages: built-in ones from disk, uploaded ones from the database.
 * Responsibilities: Load and re-validate packages at startup (skipping any that no longer pass), install or replace
 *                   an uploaded package, enable it (approving its current version) or disable it, remove it, hand out
 *                   manifests (approved ones for running), and serve its UI files.
 * Public APIs: WidgetPackagesService, PackageView, WIDGETS_DIR
 * Dependencies: @nestjs/common, node:fs, node:path, ../../db, ./widget-package-reader, ./widget-manifest
 * Notes: A new version of a package keeps its enabled flag but needs approving again before its widgets can call
 *        anything. Built-in packages (dist/widgets/<id>/) can't be replaced or removed, only enabled or disabled.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { Widget, WidgetFile, WidgetPackage } from "../../db/entities/index.js";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "../../errors/app-errors.js";
import { widgetManifestSchema, type WidgetManifest } from "./widget-manifest.js";
import { contentTypeOf, readWidgetPackage, type PackageFile } from "./widget-package-reader.js";

/** Injection token: the directory holding built-in packages (dist/widgets), or undefined. */
export const WIDGETS_DIR = Symbol("WIDGETS_DIR");

export interface PackageView {
  readonly manifest: WidgetManifest;
  readonly builtin: boolean;
  readonly enabled: boolean;
  readonly approvedVersion: string | null;
  /** Enabled, but this version hasn't been approved: its widgets can't call anything yet. */
  readonly needsApproval: boolean;
  readonly installedAt: string;
  readonly sha256: string | null;
  readonly sourceRepo: string | null;
  readonly widgets: number;
}

interface Loaded {
  readonly manifest: WidgetManifest;
  readonly builtin: boolean;
}

@Injectable()
export class WidgetPackagesService implements OnModuleInit {
  private readonly logger = new Logger(WidgetPackagesService.name);
  private readonly loaded = new Map<string, Loaded>();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(WIDGETS_DIR) private readonly builtinDir: string | undefined,
  ) {}

  public async onModuleInit(): Promise<void> {
    const em = this.database.fork();
    for (const manifest of this.readBuiltins()) {
      const row = await em.findOne(WidgetPackage, { id: manifest.id });
      if (row === null) {
        await em.insert(WidgetPackage, { id: manifest.id, version: manifest.version, manifest, builtin: true, enabled: false, installedAt: new Date() });
      } else {
        await em.nativeUpdate(WidgetPackage, { id: manifest.id }, { version: manifest.version, manifest, builtin: true });
      }
      this.loaded.set(manifest.id, { manifest, builtin: true });
    }
    for (const row of await em.find(WidgetPackage, { builtin: false })) {
      const parsed = widgetManifestSchema.safeParse(row.manifest);
      if (parsed.success) {
        this.loaded.set(row.id, { manifest: parsed.data, builtin: false });
      } else {
        this.logger.warn(`Widget package "${row.id}" no longer passes the manifest checks and was skipped.`);
      }
    }
  }

  public async list(): Promise<PackageView[]> {
    const em = this.database.fork();
    const rows = await em.find(WidgetPackage, {});
    const widgets = await em.find(Widget, {});
    return [...this.loaded.values()].flatMap(({ manifest, builtin }) => {
      const row = rows.find((candidate) => candidate.id === manifest.id);
      if (row === undefined) {
        return [];
      }
      return [{
        manifest, builtin, enabled: row.enabled, approvedVersion: row.approvedVersion ?? null,
        needsApproval: row.enabled && row.approvedVersion !== manifest.version,
        installedAt: row.installedAt.toISOString(), sha256: row.sha256 ?? null, sourceRepo: row.sourceRepo ?? null,
        widgets: widgets.filter((widget) => widget.type === manifest.id).length,
      }];
    }).sort((a, b) => a.manifest.title.localeCompare(b.manifest.title));
  }

  /**
   * Installs (or replaces) an uploaded package, or one from a repository (`sourceRepo`, its id). `expected` is what
   * the repository's index says the zip holds; a package that differs is refused.
   */
  public async install(zip: Uint8Array, actorId: string, sourceRepo: string | null = null, expected?: { readonly id: string; readonly version: string }): Promise<{ readonly manifest: WidgetManifest; readonly replaced: boolean }> {
    const read = readWidgetPackage(zip);
    if (expected !== undefined && (read.manifest.id !== expected.id || read.manifest.version !== expected.version)) {
      throw new InvalidInputError(`The package holds ${read.manifest.id} ${read.manifest.version}, not ${expected.id} ${expected.version} as its repository lists.`);
    }
    const existing = this.loaded.get(read.manifest.id);
    if (existing?.builtin === true) {
      throw new ConflictError(`"${read.manifest.id}" is a built-in widget and can't be replaced.`);
    }
    await this.database.fork().transactional(async (em) => {
      const row = await em.findOne(WidgetPackage, { id: read.manifest.id });
      if (row === null) {
        await em.insert(WidgetPackage, {
          id: read.manifest.id, version: read.manifest.version, manifest: read.manifest, builtin: false, enabled: false,
          installedBy: actorId, installedAt: new Date(), sha256: read.sha256, sourceRepo,
        });
      } else {
        await em.nativeUpdate(WidgetPackage, { id: read.manifest.id }, { version: read.manifest.version, manifest: read.manifest, installedBy: actorId, installedAt: new Date(), sha256: read.sha256, sourceRepo });
      }
      await em.nativeDelete(WidgetFile, { package: read.manifest.id });
      for (const [path, file] of read.files) {
        await em.insert(WidgetFile, { package: read.manifest.id, path, contentType: file.contentType, content: Buffer.from(file.content) });
      }
    });
    this.loaded.set(read.manifest.id, { manifest: read.manifest, builtin: false });
    return { manifest: read.manifest, replaced: existing !== undefined };
  }

  /** Enabling approves the package's current version and everything its manifest declares. */
  public async setEnabled(id: string, enabled: boolean, actorId: string): Promise<void> {
    const loaded = this.require(id);
    const update = enabled
      ? { enabled: true, approvedVersion: loaded.manifest.version, approvedBy: actorId, approvedAt: new Date() }
      : { enabled: false };
    await this.database.fork().nativeUpdate(WidgetPackage, { id }, update);
  }

  public async remove(id: string): Promise<void> {
    if (this.require(id).builtin) {
      throw new ConflictError("Built-in widgets can't be removed; disable them instead.");
    }
    const used = await this.database.fork().count(Widget, { type: id });
    if (used > 0) {
      throw new ConflictError(`${String(used)} widget${used === 1 ? " uses" : "s use"} this package. Remove ${used === 1 ? "it" : "them"} from Home first.`);
    }
    await this.database.fork().nativeDelete(WidgetPackage, { id });
    this.loaded.delete(id);
  }

  /** Any installed package's manifest (for configuring widgets). */
  public manifest(id: string): WidgetManifest {
    return this.require(id).manifest;
  }

  /** The manifest of a package that's enabled and approved at its current version; otherwise refused. */
  public async approvedManifest(id: string): Promise<WidgetManifest> {
    const { manifest } = this.require(id);
    const row = await this.database.fork().findOne(WidgetPackage, { id });
    if (row?.enabled !== true) {
      throw new ForbiddenError(`The ${manifest.title} widget isn't enabled.`);
    }
    if (row.approvedVersion !== manifest.version) {
      throw new ForbiddenError(`The ${manifest.title} widget was updated and needs approving again.`);
    }
    return manifest;
  }

  /** A UI file of the package's current version, served only while the package is enabled and that version approved. */
  public async file(id: string, version: string, path: string): Promise<PackageFile> {
    const loaded = this.require(id);
    const contentType = contentTypeOf(path);
    if (loaded.manifest.version !== version || contentType === undefined || !/^[A-Za-z0-9._/-]{1,200}$/.test(path) || path.split("/").some((segment) => segment === ".." || segment === "")) {
      throw new NotFoundError("Not found.");
    }
    try {
      await this.approvedManifest(id);
    } catch (error: unknown) {
      if (error instanceof ForbiddenError) {
        throw new NotFoundError("Not found.");
      }
      throw error;
    }
    if (loaded.builtin && this.builtinDir !== undefined) {
      const root = resolve(this.builtinDir, id, "ui");
      const full = resolve(root, path);
      if (!full.startsWith(root + sep) || !existsSync(full)) {
        throw new NotFoundError("Not found.");
      }
      return { contentType, content: readFileSync(full) };
    }
    const row = await this.database.fork().findOne(WidgetFile, { package: id, path }, { populate: ["content"] });
    if (row === null) {
      throw new NotFoundError("Not found.");
    }
    return { contentType: row.contentType, content: row.content };
  }

  private require(id: string): Loaded {
    const loaded = this.loaded.get(id);
    if (loaded === undefined) {
      throw new NotFoundError(`There's no widget package "${id}".`);
    }
    return loaded;
  }

  private readBuiltins(): WidgetManifest[] {
    if (this.builtinDir === undefined || !existsSync(this.builtinDir)) {
      return [];
    }
    return readdirSync(this.builtinDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).flatMap((entry) => {
      const file = join(this.builtinDir ?? "", entry.name, "manifest.json");
      if (!existsSync(file)) {
        return [];
      }
      try {
        const manifest = widgetManifestSchema.parse(JSON.parse(readFileSync(file, "utf8")));
        if (manifest.id !== entry.name) {
          throw new InvalidInputError(`its folder is "${entry.name}" but its id is "${manifest.id}"`);
        }
        return [manifest];
      } catch (error: unknown) {
        // A broken built-in is a build problem: fail loudly at startup.
        throw new Error(`Built-in widget "${entry.name}" is invalid: ${error instanceof Error ? error.message : "unknown error"}`, { cause: error });
      }
    });
  }
}
