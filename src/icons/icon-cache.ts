/**
 * Purpose: Server side of icons: grab remote icons into the local cache and serve them.
 * Responsibilities: Resolve an entry's icon string, warm the cache for remote images (once, when an admin
 *                   saves it), and read cached icons for the public route.
 * Public APIs: IconCache, ICON_FETCHER
 * Dependencies: @nestjs/common, @diademwom/icon-resolver (+ /server), ./icon-config
 * Notes: Only warm() touches the network, and it is called only from admin actions and the icon refresh job, so the public route
 *        can't be used to make the server fetch anything. Problems are logged, never thrown.
 */
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { IconResolver } from "@diademwom/icon-resolver";
import type { IconFetcher, StoredIcon, WarmResult } from "@diademwom/icon-resolver/server";
import { createIconResolver } from "./icon-config.js";

export const ICON_FETCHER = Symbol("IconFetcher");

@Injectable()
export class IconCache {
  private readonly logger = new Logger(IconCache.name);
  private readonly resolver: IconResolver = createIconResolver();

  public constructor(@Inject(ICON_FETCHER) private readonly fetcher: IconFetcher) {}

  /**
   * Grabs the icon for an entry if it comes from another site. Returns undefined for local icons. `force`
   * fetches again even when the cached copy is fresh (the refresh job); a failed fetch keeps the cached copy.
   */
  public async warm(icon: string | null, url: string | null, options: { readonly force?: boolean } = {}): Promise<WarmResult | undefined> {
    if (icon === null || icon.trim() === "") {
      return undefined;
    }
    const resolved = this.resolver.resolve(icon, url === null ? {} : { url });
    if (resolved.kind !== "image" || resolved.remote === undefined) {
      return undefined;
    }
    const result = await this.fetcher.warm(resolved, { force: options.force === true });
    if (result.status === "failed" && result.keptStale !== true) {
      this.logger.warn(`Couldn't fetch icon ${result.key ?? icon}: ${(result.errors ?? []).join("; ")}`);
    }
    return result;
  }

  public async read(key: string): Promise<StoredIcon | null> {
    return this.fetcher.get(key);
  }
}
