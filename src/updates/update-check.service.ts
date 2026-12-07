/**
 * Purpose: Tells admins when a newer Calomir is out on their chosen release channel.
 * Responsibilities: Ask GitHub's releases API for shalar/calomir (sending nothing about this instance), pick the
 *                   newest published release on the channel that is newer than the running version, and keep the
 *                   result; hold the channel setting and each admin's dismissal of the notice.
 * Public APIs: UpdateCheckService, UpdatesView, RELEASES_FETCH, RELEASES_URL
 * Dependencies: @nestjs/common, zod, ../db, ../system/system-state-store, ../config/app-version, ./release-version
 * Notes: Never updates anything. The release notes are kept as plain text (shown as text, never as HTML). The check
 *        itself runs as the "updates.check" job, so turning that job off stops all requests to GitHub.
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";
import { appVersion } from "../config/app-version.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { ServiceCallError } from "../errors/app-errors.js";
import { SystemStateStore } from "../system/system-state-store.js";
import { channelOf, compareReleases, onChannel, parseRelease, RELEASE_CHANNELS, type ReleaseChannel } from "./release-version.js";

export const RELEASES_URL = "https://api.github.com/repos/shalar/calomir/releases?per_page=50";
/** Replaces fetch for the releases request (tests). */
export const RELEASES_FETCH = Symbol("ReleasesFetch");
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const KEYS = { channel: "updates.channel", latest: "updates.latest", dismissed: "updates.dismissed" } as const;
const IMAGE = "ghcr.io/shalar/calomir";
const NOTES_MAX = 20_000;

const releaseSchema = z.object({
  tag_name: z.string(),
  name: z.string().nullable().optional(),
  body: z.string().nullable().optional(),
  html_url: z.string(),
  draft: z.boolean(),
  published_at: z.string().nullable().optional(),
});

const availableSchema = z.object({
  version: z.string(), tag: z.string(), url: z.string(), notes: z.string(), publishedAt: z.string().nullable(), image: z.string(),
});
const latestSchema = z.object({ checkedAt: z.string(), channel: z.enum(RELEASE_CHANNELS), current: z.string(), available: availableSchema.nullable() });

export type AvailableUpdate = z.infer<typeof availableSchema>;

export interface UpdatesView {
  readonly current: string;
  readonly channel: ReleaseChannel;
  /** When GitHub was last asked; null if never. */
  readonly checkedAt: string | null;
  /** The newest release on the channel newer than this one; null if none (or not checked yet). */
  readonly available: AvailableUpdate | null;
  /** The version whose notice this admin dismissed, if any. */
  readonly dismissedVersion: string | null;
}

@Injectable()
export class UpdateCheckService {
  private readonly state = new SystemStateStore();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Optional() @Inject(RELEASES_FETCH) private readonly fetchFn: FetchLike | undefined,
  ) {}

  public async view(userId: string): Promise<UpdatesView> {
    const em = this.database.fork();
    const channel = await this.channel();
    const latest = await this.state.read(em, KEYS.latest, latestSchema);
    // A result from another channel or an older running version is out of date: don't offer it.
    const fresh = latest?.channel === channel && latest.current === appVersion() ? latest : undefined;
    const dismissed = (await this.state.read(em, KEYS.dismissed, z.record(z.string(), z.string()))) ?? {};
    return { current: appVersion(), channel, checkedAt: latest?.checkedAt ?? null, available: fresh?.available ?? null, dismissedVersion: dismissed[userId] ?? null };
  }

  public async channel(): Promise<ReleaseChannel> {
    // Until an admin chooses, the channel of the running version: an alpha hears about the next alpha.
    return (await this.state.read(this.database.fork(), KEYS.channel, z.enum(RELEASE_CHANNELS))) ?? channelOf(appVersion());
  }

  public async setChannel(channel: ReleaseChannel): Promise<void> {
    await this.state.write(this.database.fork(), KEYS.channel, channel);
  }

  /** Hides the notice about `version` for this admin (a newer release brings it back). */
  public async dismiss(userId: string, version: string): Promise<void> {
    const em = this.database.fork();
    const dismissed = (await this.state.read(em, KEYS.dismissed, z.record(z.string(), z.string()))) ?? {};
    await this.state.write(em, KEYS.dismissed, { ...dismissed, [userId]: version });
  }

  /** Asks GitHub and stores the result. Returns whether an update is available. */
  public async check(): Promise<boolean> {
    const channel = await this.channel();
    const current = parseRelease(appVersion());
    const releases = await this.releases();
    const candidates = releases.flatMap((release) => {
      const version = release.draft ? undefined : parseRelease(release.tag_name);
      return version !== undefined && onChannel(version, channel) && (current === undefined || compareReleases(version, current) > 0) ? [{ release, version }] : [];
    }).sort((a, b) => compareReleases(b.version, a.version));
    const best = candidates[0];
    const available: AvailableUpdate | null = best === undefined ? null : {
      version: best.version.text, tag: best.release.tag_name, url: best.release.html_url,
      notes: (best.release.body ?? "").slice(0, NOTES_MAX), publishedAt: best.release.published_at ?? null, image: `${IMAGE}:${best.version.text}`,
    };
    await this.state.write(this.database.fork(), KEYS.latest, { checkedAt: new Date().toISOString(), channel, current: appVersion(), available });
    return available !== null;
  }

  private async releases(): Promise<z.infer<typeof releaseSchema>[]> {
    const fetchFn: FetchLike = this.fetchFn ?? fetch;
    let response: Response;
    try {
      // No cookies, no instance details: a generic client name only.
      response = await fetchFn(RELEASES_URL, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Calomir-update-check" }, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new ServiceCallError("GitHub couldn't be reached.");
    }
    if (!response.ok) {
      throw new ServiceCallError(`GitHub answered ${String(response.status)}.`);
    }
    const parsed = z.array(z.unknown()).safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new ServiceCallError("GitHub's answer wasn't a list of releases.");
    }
    // Skip anything malformed rather than failing the whole check.
    return parsed.data.flatMap((item) => { const release = releaseSchema.safeParse(item); return release.success ? [release.data] : []; });
  }
}
