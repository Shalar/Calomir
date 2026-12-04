/**
 * Purpose: Gemstone repositories in Calomir: the sources admins add and installs from them, through
 *          @diademwom/repo-client.
 * Responsibilities: Build the RepoClient (calomir_repository as its store, Calomir's name and version as the host,
 *                   the widgets and themes handlers); load the stored repositories at startup; add, enable, disable,
 *                   refresh and remove repositories, including suggested ones not enabled yet; list what they offer
 *                   in a bucket; install from them; and turn the client's failures into Calomir's errors.
 * Public APIs: RepositoryService, RepositoryView, AvailablePackage, PackageBucket
 * Dependencies: @nestjs/common, @diademwom/repo-client, ../db, ../db/entities, ../errors, ../config/app-version,
 *               ../widgets/host/widget-packages.service, ../themes/appearance.service, ./repo-store, ./handlers/*,
 *               ./repository-fetch
 * Notes: The client checks the signature, freshness, pinned id, compatibility, size and sha256; the handlers check
 *        the contents like an upload. A widget from a repository still needs approving. Nothing a repository sends
 *        is logged or echoed back. A suggested repository (seeded at setup) has no index until it's first enabled;
 *        the client doesn't see it, so this service lists, enables and removes it itself.
 */
import { Inject, Injectable, Logger, Optional, type OnModuleInit } from "@nestjs/common";
import { RepoClient, RepoClientError, type AvailableGemstone, type RepoFetch, type RepoSummary } from "@diademwom/repo-client";
import { appVersion } from "../config/app-version.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { Repository } from "../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError, RepositoryError, type RepositoryFailure } from "../errors/app-errors.js";
import { AppearanceService } from "../themes/appearance.service.js";
import { WidgetPackagesService } from "../widgets/host/widget-packages.service.js";
import type { InstallContext, InstallOutcome } from "./handlers/install-context.js";
import { ThemesHandler } from "./handlers/themes.handler.js";
import { WidgetsHandler } from "./handlers/widgets.handler.js";
import { MikroOrmRepoStore } from "./repo-store.js";
import { REPOSITORY_FETCH } from "./repository-fetch.js";

/** The buckets Calomir installs today. */
export type PackageBucket = "widgets" | "themes";

export interface RepositoryView {
  readonly id: string;
  readonly url: string;
  readonly name: string;
  readonly maintainer: string | null;
  readonly publicKey: string;
  /** A disabled repository is never fetched and offers nothing. */
  readonly enabled: boolean;
  /** The accepted index's updatedAt, or null if it has never been fetched (a suggestion not enabled yet). */
  readonly updatedAt: string | null;
  /** The stored index's expiry, or null if there is none or it can't be read. */
  readonly expiresAt: string | null;
  /** When it was last fetched, or null if never. */
  readonly checkedAt: string | null;
  /** The last refresh's failure (a RepoFailure code), or null if it worked. */
  readonly lastError: string | null;
  readonly widgets: number;
  readonly themes: number;
}

export type AvailablePackage = AvailableGemstone;

@Injectable()
export class RepositoryService implements OnModuleInit {
  private readonly logger = new Logger(RepositoryService.name);
  private readonly client: RepoClient<InstallContext>;
  private readonly database: DatabaseHandle;
  private loaded: Promise<void> | undefined;

  public constructor(
    @Inject(DatabaseHandle) database: DatabaseHandle,
    @Inject(WidgetPackagesService) packages: WidgetPackagesService,
    @Inject(AppearanceService) appearance: AppearanceService,
    @Optional() @Inject(REPOSITORY_FETCH) fetchFn: RepoFetch | undefined,
  ) {
    this.database = database;
    this.client = new RepoClient<InstallContext>({
      store: new MikroOrmRepoStore(database),
      host: { id: "calomir", version: appVersion() },
      handlers: [new WidgetsHandler(packages), new ThemesHandler(appearance)],
      userAgent: "Calomir-repository",
      ...(fetchFn === undefined ? {} : { fetch: fetchFn }),
    });
  }

  /** Loads the stored repositories at startup; a failure is logged and retried on first use, never fatal. */
  public async onModuleInit(): Promise<void> {
    await this.ready().catch((error: unknown) => {
      this.logger.warn(`Couldn't load the package repositories yet: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /** Every repository, including suggested ones not enabled yet, by name. */
  public async list(): Promise<RepositoryView[]> {
    await this.ready();
    const views = this.client.repositories().map((summary) => RepositoryService.view(summary));
    const suggested = (await this.suggestions()).map((row) => RepositoryService.suggestionView(row));
    return [...views, ...suggested].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  /** Adds a repository; its index must be reachable, signed with `publicKey` and current. Its id is pinned. */
  public async add(url: string, publicKey: string, actorId: string): Promise<RepositoryView> {
    await this.ready();
    if ((await this.suggestions()).some((row) => row.url === url.trim())) {
      throw new ConflictError("That repository is already listed; enable it instead.", [{ path: "url", code: "duplicate" }]);
    }
    return RepositoryService.view(await RepositoryService.translate(() => this.client.add(url, publicKey, { addedBy: actorId })));
  }

  /**
   * Enables or disables a repository. Enabling fetches its index and checks it first (for a suggestion, exactly
   * as adding it would); if that fails it stays disabled.
   */
  public async setEnabled(id: string, enabled: boolean): Promise<RepositoryView> {
    await this.ready();
    const suggestion = (await this.suggestions()).find((row) => row.id === id);
    if (suggestion === undefined) {
      return RepositoryService.view(await RepositoryService.translate(() => this.client.setEnabled(id, enabled)));
    }
    if (!enabled) {
      return RepositoryService.suggestionView(suggestion);
    }
    try {
      return RepositoryService.view(await RepositoryService.translate(() => this.client.add(suggestion.url, suggestion.publicKey, { addedBy: suggestion.addedBy ?? null })));
    } catch (error: unknown) {
      if (error instanceof RepositoryError) {
        await this.database.fork().nativeUpdate(Repository, { id, indexBytes: null }, { checkedAt: new Date(), lastError: error.reason });
      }
      throw error;
    }
  }

  /** Fetches the repository's index again; on failure the last good index is kept and the failure recorded. */
  public async refresh(id: string): Promise<RepositoryView> {
    await this.ready();
    if ((await this.suggestions()).some((row) => row.id === id)) {
      throw new RepositoryError("disabled", "The repository is disabled; enable it first.");
    }
    return RepositoryService.view(await RepositoryService.translate(() => this.client.refresh(id)));
  }

  /** Refreshes every repository (the refresh job). */
  public async refreshAll(): Promise<{ readonly refreshed: number; readonly failed: number }> {
    await this.ready();
    return this.client.refreshAll();
  }

  /** Removes a repository; what was installed from it stays installed. */
  public async remove(id: string): Promise<void> {
    await this.ready();
    if ((await this.suggestions()).some((row) => row.id === id)) {
      await this.database.fork().nativeDelete(Repository, { id, indexBytes: null });
      return;
    }
    await RepositoryService.translate(() => this.client.remove(id));
  }

  /** What every repository offers in a bucket, with what's installed. */
  public async available(bucket: PackageBucket): Promise<AvailablePackage[]> {
    await this.ready();
    return this.client.available(bucket);
  }

  /** Installs or updates a gemstone from a repository. Returns its version and whether it replaced something. */
  public async install(bucket: PackageBucket, repositoryId: string, id: string, actorId: string): Promise<{ readonly version: string; readonly replaced: boolean }> {
    await this.ready();
    const outcome = await RepositoryService.translate(() => this.client.install<InstallOutcome>(repositoryId, bucket, id, { actorId }));
    return { version: outcome.manifest.entry.version, replaced: outcome.result.replaced };
  }

  /** Suggested repositories nobody has enabled yet: rows without an index, which the client doesn't see. */
  private async suggestions(): Promise<Repository[]> {
    return this.database.fork().find(Repository, { indexBytes: null });
  }

  /** Loads the stored repositories once (again after a failure, such as the database not being ready yet). */
  private ready(): Promise<void> {
    this.loaded ??= this.client.load().then(() => undefined, (error: unknown) => {
      this.loaded = undefined;
      throw error;
    });
    return this.loaded;
  }

  /** Runs a client call, turning its failures into Calomir's errors. */
  private static async translate<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error: unknown) {
      if (!(error instanceof RepoClientError)) {
        throw error;
      }
      switch (error.reason) {
        case "not_found":
          throw new NotFoundError("There's no such repository.");
        case "unknown_gemstone":
          throw new NotFoundError(error.message);
        case "duplicate":
          throw new ConflictError(error.message, [{ path: "url", code: "duplicate" }]);
        case "builtin":
          throw new ConflictError(error.message);
        case "bad_url":
          throw new InvalidInputError(error.message, [], [{ path: "url", code: "invalid_url" }]);
        case "bad_key":
          throw new InvalidInputError(error.message, [], [{ path: "publicKey", code: "invalid_format" }]);
        default:
          throw new RepositoryError(error.reason satisfies RepositoryFailure, error.message);
      }
    }
  }

  private static suggestionView(row: Repository): RepositoryView {
    return {
      id: row.id, url: row.url, name: row.name, maintainer: row.maintainer ?? null, publicKey: row.publicKey, enabled: false, updatedAt: null,
      expiresAt: null, checkedAt: row.checkedAt?.toISOString() ?? null, lastError: row.lastError ?? null, widgets: 0, themes: 0,
    };
  }

  private static view(summary: RepoSummary): RepositoryView {
    return {
      id: summary.id, url: summary.url, name: summary.name, maintainer: summary.maintainer, publicKey: summary.publicKey, enabled: summary.enabled, updatedAt: summary.updatedAt,
      expiresAt: summary.expiresAt, checkedAt: summary.checkedAt, lastError: summary.lastError, widgets: summary.counts["widgets"] ?? 0, themes: summary.counts["themes"] ?? 0,
    };
  }
}
