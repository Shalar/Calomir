/**
 * Purpose: The "refresh the icon cache" job: fetch remote icons again so changed favicons and icon sets show.
 * Responsibilities: Re-fetch, even if fresh, every remote icon in use: menu entries' icons (with their address, for
 *                   favicon and generative) and the instance logo. Count what was refreshed and what failed.
 * Public APIs: IconRefreshJob
 * Dependencies: @nestjs/common, ../db, ../icons/icon-cache, ../themes/appearance.service, ./job-definition
 * Notes: A failed fetch keeps the cached copy (IconFetcher), so a site being down never blanks an icon. Icons that
 *        aren't remote (fa-, emoji) are skipped and not counted.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { MenuItem } from "../db/entities/index.js";
import { IconCache } from "../icons/icon-cache.js";
import { AppearanceService } from "../themes/appearance.service.js";
import type { JobDefinition, JobResult } from "./job-definition.js";

@Injectable()
export class IconRefreshJob implements JobDefinition {
  public readonly key = "icons.refresh";
  public readonly defaultIntervalHours = 168;

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(IconCache) private readonly icons: IconCache,
    @Inject(AppearanceService) private readonly appearance: AppearanceService,
  ) {}

  public async run(): Promise<JobResult> {
    const entries = await this.database.fork().find(MenuItem, { icon: { $ne: null } }, { fields: ["icon", "url"] });
    const wanted = new Map<string, { icon: string; url: string | null }>();
    for (const entry of entries) {
      const icon = entry.icon?.trim() ?? "";
      if (icon !== "") {
        // The same icon string with the same address is the same cached file: fetch it once.
        wanted.set(`${icon}\n${entry.url ?? ""}`, { icon, url: entry.url ?? null });
      }
    }
    const logo = (await this.appearance.branding()).logo;
    if (logo !== null && logo.trim() !== "") {
      wanted.set(`${logo}\n`, { icon: logo, url: null });
    }
    let refreshed = 0;
    let failed = 0;
    for (const { icon, url } of wanted.values()) {
      const result = await this.icons.warm(icon, url, { force: true });
      if (result?.status === "stored" || result?.status === "cached") {
        refreshed += 1;
      } else if (result?.status === "failed") {
        failed += 1;
      }
    }
    return { refreshed, failed };
  }
}
