/**
 * Purpose: Package repositories: the sources admins add, their verified indexes, and installs from them.
 * Responsibilities: Add a repository (address plus pinned key; its index must verify first), refresh one or all
 *                   (refusing expired and rolled-back indexes, keeping the last good index on failure), remove one,
 *                   list the widgets or themes they offer with what's installed, and install or update a package:
 *                   fetch its zip, check size and sha256 against the signed index, then hand it to the strict
 *                   widget or theme reader.
 * Public APIs: RepositoryService, RepositoryView, AvailablePackage, PackageState
 * Dependencies: @nestjs/common, node:crypto, ../db, ../errors, ../widgets/host/widget-packages.service,
 *               ../themes/appearance.service, ./repository-index, ./repository-http
 * Notes: A widget from a repository lands like an upload: a new version needs approving before it can call
 *        anything. Nothing a repository sends is logged or echoed back.
 */
import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Repository } from "../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError, RepositoryError } from "../errors/app-errors.js";
import { AppearanceService } from "../themes/appearance.service.js";
import { WidgetPackagesService } from "../widgets/host/widget-packages.service.js";
import { entryUrl, MAX_INDEX_BYTES, MAX_SIGNATURE_BYTES, repositoryIndexSchema, verifyIndex, type PackageKind, type RepositoryEntry, type RepositoryIndex } from "./repository-index.js";
import { REPOSITORY_FETCH, RepositoryHttp, type RepositoryFetch } from "./repository-http.js";

export interface RepositoryView {
  readonly id: string;
  readonly url: string;
  readonly name: string;
  readonly publicKey: string;
  readonly generatedAt: string;
  readonly expiresAt: string;
  readonly checkedAt: string;
  /** The last refresh's failure (a RepositoryFailure code), or null if it worked. */
  readonly lastError: string | null;
  readonly widgets: number;
  readonly themes: number;
}

/**
 * install: not installed; update: installed from this repository at another version; current: installed from it at
 * this version; elsewhere: a package with this id came from somewhere else (installing replaces it); builtin: a
 * built-in one, which can't be replaced.
 */
export type PackageState = "install" | "update" | "current" | "elsewhere" | "builtin";

export interface AvailablePackage {
  readonly repository: { readonly id: string; readonly name: string };
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly description: string | null;
  readonly installedVersion: string | null;
  readonly state: PackageState;
}

interface Installed {
  readonly version: string | null;
  readonly source: string | null;
  readonly builtin: boolean;
}

@Injectable()
export class RepositoryService {
  private readonly http: RepositoryHttp;

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(AppearanceService) private readonly appearance: AppearanceService,
    @Optional() @Inject(REPOSITORY_FETCH) fetchFn: RepositoryFetch | undefined,
  ) {
    this.http = new RepositoryHttp(fetchFn);
  }

  public async list(): Promise<RepositoryView[]> {
    const rows = await this.database.fork().find(Repository, {}, { orderBy: { name: "asc" } });
    return rows.map((row) => RepositoryService.view(row));
  }

  /** Adds a repository; its index must be reachable, signed with `publicKey` and current. */
  public async add(url: string, publicKey: string, actorId: string): Promise<RepositoryView> {
    const em = this.database.fork();
    if (await em.count(Repository, { url }) > 0) {
      throw new ConflictError("That repository is already added.", [{ path: "url", code: "duplicate" }]);
    }
    const index = await this.fetchIndex(url, publicKey, null);
    const row = em.create(Repository, {
      id: randomUUID(), url, publicKey, name: index.name, signedIndex: index, generatedAt: new Date(index.generatedAt), checkedAt: new Date(), lastError: null, addedBy: actorId, addedAt: new Date(),
    });
    await em.persist(row).flush();
    return RepositoryService.view(row);
  }

  /** Fetches the repository's index again; on failure the last good index is kept and the failure recorded. */
  public async refresh(id: string): Promise<RepositoryView> {
    const em = this.database.fork();
    const row = await this.require(em, id);
    try {
      const index = await this.fetchIndex(row.url, row.publicKey, row.generatedAt);
      Object.assign(row, { name: index.name, signedIndex: index, generatedAt: new Date(index.generatedAt), checkedAt: new Date(), lastError: null });
      await em.flush();
      return RepositoryService.view(row);
    } catch (error: unknown) {
      if (error instanceof RepositoryError) {
        Object.assign(row, { checkedAt: new Date(), lastError: error.reason });
        await em.flush();
      }
      throw error;
    }
  }

  /** Refreshes every repository (the refresh job). */
  public async refreshAll(): Promise<{ readonly refreshed: number; readonly failed: number }> {
    let refreshed = 0;
    let failed = 0;
    for (const row of await this.database.fork().find(Repository, {})) {
      try {
        await this.refresh(row.id);
        refreshed += 1;
      } catch (error: unknown) {
        if (!(error instanceof RepositoryError)) {
          throw error;
        }
        failed += 1;
      }
    }
    return { refreshed, failed };
  }

  /** Removes a repository; what was installed from it stays installed. */
  public async remove(id: string): Promise<void> {
    const em = this.database.fork();
    await em.remove(await this.require(em, id)).flush();
  }

  /** The widgets or themes every repository offers, with what's installed. */
  public async available(kind: PackageKind): Promise<AvailablePackage[]> {
    const installed = await this.installed(kind);
    const rows = await this.database.fork().find(Repository, {}, { orderBy: { name: "asc" } });
    return rows.flatMap((row) => (RepositoryService.indexOf(row)?.packages ?? []).filter((entry) => entry.kind === kind).map((entry): AvailablePackage => {
      const current = installed.get(entry.id);
      return {
        repository: { id: row.id, name: row.name }, id: entry.id, version: entry.version, title: entry.title, description: entry.description ?? null,
        installedVersion: current?.version ?? null, state: RepositoryService.stateOf(row.id, entry, current),
      };
    }));
  }

  /** Installs or updates a package from a repository. Returns its title and version (for the audit log). */
  public async install(kind: PackageKind, repositoryId: string, id: string, actorId: string): Promise<{ readonly version: string; readonly replaced: boolean }> {
    const row = await this.require(this.database.fork(), repositoryId);
    const index = RepositoryService.indexOf(row);
    if (index === undefined || new Date(index.expiresAt).getTime() <= Date.now()) {
      throw new RepositoryError("expired", "The repository's index has expired; refresh it first.");
    }
    const entry = index.packages.find((candidate) => candidate.kind === kind && candidate.id === id);
    if (entry === undefined) {
      throw new NotFoundError(`The repository doesn't offer "${id}".`);
    }
    if ((await this.installed(kind)).get(id)?.builtin === true) {
      throw new ConflictError(`"${id}" is built in and can't be replaced.`);
    }
    const bytes = await this.http.get(entryUrl(row.url, entry), entry.size);
    if (bytes.byteLength !== entry.size || createHash("sha256").update(bytes).digest("hex") !== entry.sha256) {
      throw new RepositoryError("checksum", "The downloaded package doesn't match the repository's signed index.");
    }
    if (kind === "widget") {
      const result = await this.packages.install(bytes, actorId, row.id, { id: entry.id, version: entry.version });
      return { version: entry.version, replaced: result.replaced };
    }
    const result = await this.appearance.installBundle(entry.id, bytes, actorId, { repository: row.id, version: entry.version });
    if (!result.ok) {
      throw new InvalidInputError("The theme from the repository doesn't pass the theme checks.", result.errors.map((error) => error.message));
    }
    return { version: entry.version, replaced: result.replaced };
  }

  private async fetchIndex(url: string, publicKey: string, previous: Date | null): Promise<RepositoryIndex> {
    const bytes = await this.http.get(url, MAX_INDEX_BYTES);
    const signature = await this.http.get(`${url}.sig`, MAX_SIGNATURE_BYTES);
    return verifyIndex(bytes, signature, publicKey, previous);
  }

  private async installed(kind: PackageKind): Promise<Map<string, Installed>> {
    if (kind === "widget") {
      return new Map((await this.packages.list()).map((view) => [view.manifest.id, { version: view.manifest.version, source: view.sourceRepo, builtin: view.builtin }]));
    }
    const sources = await this.appearance.themeSources();
    return new Map((await this.appearance.installedThemes()).map((theme) => {
      const source = sources.get(theme.name);
      return [theme.name, { version: source?.version ?? null, source: source?.repository ?? null, builtin: theme.builtin }];
    }));
  }

  private static stateOf(repositoryId: string, entry: RepositoryEntry, installed: Installed | undefined): PackageState {
    if (installed === undefined) {
      return "install";
    }
    if (installed.builtin) {
      return "builtin";
    }
    if (installed.source !== repositoryId) {
      return "elsewhere";
    }
    return installed.version === entry.version ? "current" : "update";
  }

  /** The stored index, validated again (it was verified when stored). */
  private static indexOf(row: Repository): RepositoryIndex | undefined {
    const parsed = repositoryIndexSchema.safeParse(row.signedIndex);
    return parsed.success ? parsed.data : undefined;
  }

  private static view(row: Repository): RepositoryView {
    const index = RepositoryService.indexOf(row);
    const count = (kind: PackageKind): number => index?.packages.filter((entry) => entry.kind === kind).length ?? 0;
    return {
      id: row.id, url: row.url, name: row.name, publicKey: row.publicKey, generatedAt: row.generatedAt.toISOString(), expiresAt: index?.expiresAt ?? row.generatedAt.toISOString(),
      checkedAt: row.checkedAt.toISOString(), lastError: row.lastError ?? null, widgets: count("widget"), themes: count("theme"),
    };
  }

  private async require(em: ReturnType<DatabaseHandle["fork"]>, id: string): Promise<Repository> {
    const row = /^[0-9a-f-]{36}$/.test(id) ? await em.findOne(Repository, { id }) : null;
    if (row === null) {
      throw new NotFoundError("There's no such repository.");
    }
    return row;
  }
}
