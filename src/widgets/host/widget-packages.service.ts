/**
 * Purpose: Installed widget packages, uploaded or installed from a repository, kept in the database.
 * Responsibilities: Load and re-validate packages at startup (skipping any that no longer pass), install or replace
 *                   an uploaded package, enable it (approving its current version) or disable it, remove it, hand out
 *                   manifests (approved ones for running), and serve its UI files.
 * Public APIs: WidgetPackagesService, PackageView
 * Dependencies: @nestjs/common, @diademwom/repo-client (version check), ../../config/app-version, ../../db,
 *               ./widget-package-reader, ./widget-manifest, ./widget-permissions
 * Notes: A package whose manifest `requires` a newer Calomir is refused at install. A new version keeps its enabled
 *        flag; it keeps its approval too when it asks for nothing the approved version couldn't do
 *        (widget-permissions.ts), and otherwise needs approving again before its widgets can call anything. Approving
 *        a version that adds storage (and every start) gives existing widgets without a storage limit the manifest's
 *        recommended one. Calomir ships no widgets: they come from uploads or repositories.
 */
import { unmetRequirement } from "@diademwom/repo-client";
import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { appVersion } from "../../config/app-version.js";
import { DatabaseHandle } from "../../db/database-handle.js";
import { Widget, WidgetFile, WidgetPackage } from "../../db/entities/index.js";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "../../errors/app-errors.js";
import { widgetManifestSchema, type WidgetManifest } from "./widget-manifest.js";
import { contentTypeOf, readWidgetPackage, type PackageFile } from "./widget-package-reader.js";
import { callPermissions, newPermissions, streamPermissions, type CallPermission, type StreamPermission } from "./widget-permissions.js";

export interface PackageView {
  readonly manifest: WidgetManifest;
  readonly enabled: boolean;
  readonly approvedVersion: string | null;
  /** Enabled, but this version hasn't been approved: its widgets can't call anything yet. */
  readonly needsApproval: boolean;
  /** What each of its calls lets the widget do, as Calomir works it out from the manifest. */
  readonly calls: readonly CallPermission[];
  /** The live streams Calomir keeps open for it. */
  readonly streams: readonly StreamPermission[];
  readonly installedAt: string;
  readonly sha256: string | null;
  readonly sourceRepo: string | null;
  readonly widgets: number;
}

interface Loaded {
  readonly manifest: WidgetManifest;
}

@Injectable()
export class WidgetPackagesService implements OnModuleInit {
  private readonly logger = new Logger(WidgetPackagesService.name);
  private readonly loaded = new Map<string, Loaded>();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async onModuleInit(): Promise<void> {
    for (const row of await this.database.fork().find(WidgetPackage, {})) {
      const parsed = widgetManifestSchema.safeParse(row.manifest);
      if (parsed.success) {
        this.loaded.set(row.id, { manifest: parsed.data });
      } else {
        this.logger.warn(`Widget package "${row.id}" no longer passes the manifest checks and was skipped.`);
      }
    }
    // Widgets made before their package declared storage get its recommended limit (approved earlier versions too).
    for (const [id, { manifest }] of this.loaded) {
      await this.giveStorage(id, manifest);
    }
  }

  public async list(): Promise<PackageView[]> {
    const em = this.database.fork();
    const rows = await em.find(WidgetPackage, {});
    const widgets = await em.find(Widget, {});
    return [...this.loaded.values()].flatMap(({ manifest }) => {
      const row = rows.find((candidate) => candidate.id === manifest.id);
      if (row === undefined) {
        return [];
      }
      return [{
        manifest, enabled: row.enabled, approvedVersion: row.approvedVersion ?? null,
        needsApproval: row.enabled && row.approvedVersion !== manifest.version, calls: callPermissions(manifest), streams: streamPermissions(manifest),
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
    const minimum = unmetRequirement(read.manifest.requires, { id: "calomir", version: appVersion() });
    if (minimum !== null) {
      throw new InvalidInputError(`${read.manifest.title} ${read.manifest.version} needs Calomir ${minimum} or newer; this is Calomir ${appVersion()}.`, [], [{ path: "data", code: "invalid" }]);
    }
    if (expected !== undefined && (read.manifest.id !== expected.id || read.manifest.version !== expected.version)) {
      throw new InvalidInputError(`The package holds ${read.manifest.id} ${read.manifest.version}, not ${expected.id} ${expected.version} as its repository lists.`);
    }
    const existing = this.loaded.get(read.manifest.id);
    await this.database.fork().transactional(async (em) => {
      const row = await em.findOne(WidgetPackage, { id: read.manifest.id });
      if (row === null) {
        await em.insert(WidgetPackage, {
          id: read.manifest.id, version: read.manifest.version, manifest: read.manifest, enabled: false,
          installedBy: actorId, installedAt: new Date(), sha256: read.sha256, sourceRepo,
        });
      } else {
        // A version that asks for nothing the approved one couldn't do keeps its approval.
        const approved = row.approvedVersion === row.version ? widgetManifestSchema.safeParse(row.manifest) : undefined;
        const keeps = approved?.success === true && newPermissions(approved.data, read.manifest).length === 0;
        await em.nativeUpdate(WidgetPackage, { id: read.manifest.id }, {
          version: read.manifest.version, manifest: read.manifest, installedBy: actorId, installedAt: new Date(), sha256: read.sha256, sourceRepo,
          ...(keeps ? { approvedVersion: read.manifest.version } : {}),
        });
      }
      await em.nativeDelete(WidgetFile, { package: read.manifest.id });
      for (const [path, file] of read.files) {
        await em.insert(WidgetFile, { package: read.manifest.id, path, contentType: file.contentType, content: Buffer.from(file.content) });
      }
    });
    this.loaded.set(read.manifest.id, { manifest: read.manifest });
    return { manifest: read.manifest, replaced: existing !== undefined };
  }

  /** Enabling approves the package's current version and everything its manifest declares. */
  public async setEnabled(id: string, enabled: boolean, actorId: string): Promise<void> {
    const loaded = this.require(id);
    const update = enabled
      ? { enabled: true, approvedVersion: loaded.manifest.version, approvedBy: actorId, approvedAt: new Date() }
      : { enabled: false };
    await this.database.fork().nativeUpdate(WidgetPackage, { id }, update);
    if (enabled) {
      await this.giveStorage(id, loaded.manifest);
    }
  }

  /**
   * A version that adds storage gives the package's widgets that have none its recommended per-person limit (the
   * total stays unlimited), as a new widget would start with. Widgets with a limit already keep theirs.
   */
  private async giveStorage(id: string, manifest: WidgetManifest): Promise<void> {
    if (manifest.storage !== undefined) {
      await this.database.fork().nativeUpdate(Widget, { type: id, storagePerUser: null }, { storagePerUser: manifest.storage.perUser });
    }
  }

  public async remove(id: string): Promise<void> {
    this.require(id);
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
}
