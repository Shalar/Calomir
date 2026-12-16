/**
 * Purpose: Media sessions: the addresses widgets get for cameras and videos, each standing for one viewer watching one
 *          media action of one widget's service entry.
 * Responsibilities: Issue an address once the call path has checked the viewer may use the action (encrypted, so it
 *                   can't be read, made up or changed); open it again on each request, checking that the viewer is
 *                   still signed in (by their session, never a cookie: the widget's frame can't send one), still sees
 *                   the widget, and still may have that item (the action's `scope`); and work out the upstream
 *                   request with the entry's secret, as a call would; and keep to the limits (MediaLimits): streams at
 *                   once per viewer and per widget, and the optional cap on all media relayed together.
 * Public APIs: MediaSessionsService, MediaSession, MEDIA_PATH, MEDIA_SESSION_MS
 * Dependencies: @nestjs/common, ../../auth/principal-resolver, ../../permissions, ../../secrets, ./service-target,
 *               ./service-sessions, ./service-http, ./widget-manifest, ./widget-packages.service, ./widget-store,
 *               ./widget-visibility, ./media-scope
 * Notes: An address works for as long as its viewer stays signed in and may see the widget (checked on every request,
 *        and every minute during a stream), and at most MEDIA_SESSION_MS: signing out, being removed from a group or
 *        losing the item ends playback at once. Like anything a widget shows, a widget could pass its address on; it
 *        then works only while the viewer's own access does.
 */
import { Inject, Injectable } from "@nestjs/common";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import { MEDIA_LIMITS, type MediaLimits } from "../../config/media-limits.js";
import { ForbiddenError, NotFoundError, TooManyRequestsError } from "../../errors/app-errors.js";
import { PermissionResolver } from "../../permissions/permission-resolver.js";
import type { Principal } from "../../permissions/principal.js";
import { SecretStoreService } from "../../secrets/secret-store.service.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import { timingSafeEqual } from "node:crypto";
import type { PartKind } from "./hls-playlist.js";
import { credentialPlacement } from "./service-credentials.js";
import { joinUrl } from "./service-http.js";
import { requestTarget, ServiceSessions } from "./service-sessions.js";
import { serviceTarget } from "./service-target.js";
import { serviceEntriesOf, serviceSlugOf, settingsSchemaFor, type ServiceEntry, type WidgetAction, type WidgetManifest } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import { WidgetStore, type WidgetRecord } from "./widget-store.js";
import { isWidgetVisible } from "./widget-visibility.js";

/** Where media addresses are served: "/api/widget-media/<address>". */
export const MEDIA_PATH = "/api/widget-media/";
/** The longest an address works, however long its viewer stays signed in: a widget then asks again. */
export const MEDIA_SESSION_MS = 12 * 60 * 60_000;
/** An HLS session counts as playing while it was used this recently. */
const HLS_IDLE_MS = 30_000;
const CONTEXT = "widget-media";

/** What an address stands for. */
interface MediaGrant {
  readonly expires: number;
  readonly viewer: Principal;
  readonly widget: string;
  readonly entry: string;
  readonly action: string;
  readonly path: string;
  readonly query: string;
}

/** An address opened: what it may reach, for whom, and how to check again that it still may. */
export interface MediaSession {
  /** Identifies the session (the address's request): for sharing a camera, and for limits. */
  readonly key: string;
  readonly viewer: Principal;
  readonly widget: WidgetRecord;
  readonly manifest: WidgetManifest;
  readonly entry: ServiceEntry;
  readonly action: WidgetAction;
  readonly path: string;
  readonly query: string;
  /** Whether the viewer still may watch (signed in, sees the widget, and the address hasn't run out). */
  stillAllowed(): Promise<boolean>;
}

@Injectable()
export class MediaSessionsService {
  /** Streams running now, by "viewer:<who>" and "widget:<id>". */
  private readonly running = new Map<string, number>();
  /** HLS sessions (many short requests, not one long one), by viewer and widget: when each was last used. */
  private readonly playing = new Map<string, Map<string, number>>();
  /** The relay budget (MEDIA_MAX_MBPS): bytes that may go out now, refilled as time passes, up to a second's worth. */
  private budget = { bytes: 0, at: Date.now() };

  public constructor(
    @Inject(MEDIA_LIMITS) private readonly limits: MediaLimits,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(SecretStoreService) private readonly secrets: SecretStoreService,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(WidgetStore) private readonly store: WidgetStore,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
  ) {}

  /** An address for this viewer's (already checked) request; the widget puts it in an <img> or <video>. */
  public address(viewer: Principal, widget: string, entry: string, action: string, path: string, query: URLSearchParams, now = Date.now()): string {
    const grant: MediaGrant = { expires: now + MEDIA_SESSION_MS, viewer, widget, entry, action, path, query: query.toString() };
    return `${MEDIA_PATH}${this.vault.encrypt(JSON.stringify(grant), CONTEXT)}`;
  }

  /** Opens an address, checking it as for a new request. Refused (not found) for one that's wrong or no longer allowed. */
  public async open(address: string, now = Date.now()): Promise<MediaSession> {
    let grant: MediaGrant;
    try {
      grant = JSON.parse(this.vault.decrypt(address, CONTEXT)) as MediaGrant;
    } catch {
      throw new NotFoundError("Not found.");
    }
    const widget = await this.store.get(grant.widget).catch(() => undefined);
    const manifest = widget === undefined ? undefined : await this.packages.approvedManifest(widget.type).catch(() => undefined);
    const settings = widget === undefined || manifest === undefined ? undefined : settingsSchemaFor(manifest).safeParse(widget.settings);
    const entry = manifest === undefined || settings?.success !== true ? undefined : serviceEntriesOf(manifest, settings.data).find((candidate) => candidate.id === grant.entry);
    const action = manifest?.actions.find((candidate) => candidate.name === grant.action);
    if (widget === undefined || manifest === undefined || entry === undefined || action?.format !== "media" || action.service !== entry.kind) {
      throw new NotFoundError("That media can't be watched here any more.");
    }
    const stillAllowed = async (): Promise<boolean> => {
      if (!(grant.expires > Date.now())) {
        return false;
      }
      const viewer = await this.principals.stillSignedIn(grant.viewer);
      return viewer !== undefined && isWidgetVisible(widget, await this.permissions.audienceOf(viewer));
    };
    if (!(grant.expires > now) || !(await stillAllowed())) {
      throw new NotFoundError("This address no longer works: the widget asks for a new one.");
    }
    const key = [entry.url, entry.secretId ?? "", entry.choice ?? "", grant.path, grant.query].join("|");
    return { key, viewer: grant.viewer, widget, manifest, entry, action, path: grant.path, query: grant.query, stillAllowed };
  }

  /**
   * Counts a stream starting for this session (`address` is the viewer's network address, for visitors), refusing it
   * when its viewer or widget already has as many as the limits allow. Returns how to count it ended (once).
   */
  public admit(session: MediaSession, address: string | undefined): () => void {
    const viewer = this.viewerKey(session, address);
    const widget = `widget:${session.widget.id}`;
    if (this.count(viewer) >= this.limits.streamsPerViewer) {
      throw new TooManyRequestsError(`You're watching ${String(this.limits.streamsPerViewer)} cameras or videos already: close one first.`);
    }
    if (this.count(widget) >= this.limits.streamsPerWidget) {
      throw new TooManyRequestsError("This widget is showing as many cameras and videos as it may: try again later.");
    }
    const change = (key: string, by: number): void => {
      const next = (this.running.get(key) ?? 0) + by;
      if (next <= 0) {
        this.running.delete(key);
      } else {
        this.running.set(key, next);
      }
    };
    change(viewer, 1);
    change(widget, 1);
    let ended = false;
    return (): void => {
      if (!ended) {
        ended = true;
        change(viewer, -1);
        change(widget, -1);
      }
    };
  }

  /**
   * Counts an HLS session as playing (each of its requests calls this): a session used in the last HLS_IDLE_MS counts
   * toward the same limits as a running stream, and a new one is refused when they're reached.
   */
  public touch(session: MediaSession, address: string | undefined, now = Date.now()): void {
    const keys = [this.viewerKey(session, address), `widget:${session.widget.id}`];
    const fresh = keys.some((key) => (this.playing.get(key)?.get(session.key) ?? 0) > now - HLS_IDLE_MS);
    if (!fresh) {
      if (this.count(keys[0] ?? "", now) >= this.limits.streamsPerViewer) {
        throw new TooManyRequestsError(`You're watching ${String(this.limits.streamsPerViewer)} cameras or videos already: close one first.`);
      }
      if (this.count(keys[1] ?? "", now) >= this.limits.streamsPerWidget) {
        throw new TooManyRequestsError("This widget is showing as many cameras and videos as it may: try again later.");
      }
    }
    for (const key of keys) {
      const sessions = this.playing.get(key) ?? new Map<string, number>();
      sessions.set(session.key, now);
      this.playing.set(key, sessions);
    }
  }

  private viewerKey(session: MediaSession, address: string | undefined): string {
    return `viewer:${session.viewer.kind === "user" ? session.viewer.userId : `guest:${address ?? ""}`}`;
  }

  /** Streams running for a viewer or widget, and HLS sessions used lately (forgetting older ones). */
  private count(key: string, now = Date.now()): number {
    const sessions = this.playing.get(key);
    for (const [id, at] of sessions ?? []) {
      if (at <= now - HLS_IDLE_MS) {
        sessions?.delete(id);
      }
    }
    if (sessions?.size === 0) {
      this.playing.delete(key);
    }
    return (this.running.get(key) ?? 0) + (sessions?.size ?? 0);
  }

  /** Whether `bytes` may go out now under the relay budget (always, without one); takes them from it if so. */
  public spend(bytes: number): boolean {
    const cap = this.limits.maxBytesPerSecond;
    if (cap === undefined) {
      return true;
    }
    const now = Date.now();
    this.budget = { bytes: Math.min(cap, this.budget.bytes + ((now - this.budget.at) / 1000) * cap), at: now };
    if (this.budget.bytes < bytes && this.budget.bytes < cap) {
      return false;
    }
    // A chunk larger than a whole second's budget still goes once the budget is full, leaving it in debt.
    this.budget = { bytes: this.budget.bytes - bytes, at: now };
    return true;
  }

  /** Waits until `bytes` may go out under the relay budget (at once, without one). */
  public async wait(bytes: number): Promise<void> {
    while (!this.spend(bytes)) {
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
  }

  /**
   * An address for one part of a session's media (a playlist's segment, key or variant): the session's address and
   * the part, tied to it by a keyed hash, so a part can't be named that the playlist didn't.
   */
  public partAddress(address: string, kind: PartKind, url: string): string {
    const part = Buffer.from(JSON.stringify([kind, url])).toString("base64url");
    return `${MEDIA_PATH}${address}/${part}.${this.partHash(address, part)}`;
  }

  /** The part an address names, if its hash fits the session's address; else refused (not found). */
  public partOf(address: string, part: string): { readonly kind: PartKind; readonly url: string } {
    const [payload = "", hash = ""] = part.split(".");
    const expected = this.partHash(address, payload);
    if (hash.length !== expected.length || !timingSafeEqual(Buffer.from(hash), Buffer.from(expected))) {
      throw new NotFoundError("Not found.");
    }
    const [kind, url] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as [PartKind, string];
    return { kind, url };
  }

  /**
   * The upstream request for a part at `url` (resolved from a playlist): only where the entry's secret may go (its
   * listed addresses, or a template's own site), carrying the secret as the service takes it.
   */
  public async partUpstream(session: MediaSession, url: string): Promise<{ readonly url: string; readonly headers: Readonly<Record<string, string>> }> {
    const { manifest, entry, action } = session;
    const kind = manifest.services[action.service];
    if (kind === undefined || entry.secretId === undefined) {
      throw new Error("its service has no secret");
    }
    // Refused for an address the secret doesn't allow: a playlist can't send Calomir (or the secret) elsewhere.
    if (!(await this.secrets.allowsUnder(entry.secretId, url))) {
      throw new ForbiddenError(`${entry.name}'s secret may not be sent to ${new URL(url).origin}: add that address to the secret to play media from it.`);
    }
    const credential = await this.secrets.credentialFor(entry.secretId, entry.url, { type: kind.secret.type, service: serviceSlugOf(entry.kind, kind), ...(entry.choice === undefined ? {} : { choice: entry.choice }) });
    if (credential.type === "template") {
      return { url, headers: {} };
    }
    const placement = credentialPlacement(kind.secret, credential, entry.name);
    const target = new URL(url);
    Object.entries(placement.query).forEach(([name, value]) => { target.searchParams.set(name, value); });
    const source = `${entry.url}#${entry.secretId}${entry.choice === undefined ? "" : `#${entry.choice}`}`;
    const headers = await this.sessions.run(source, kind.secret, credential, entry.url, entry.name, (held) => Promise.resolve({ ...placement.headers, ...held }), false, requestTarget("GET", target.href));
    return { url: target.href, headers };
  }

  private partHash(address: string, part: string): string {
    return this.vault.keyedHash("widget-media-part", `${address}|${part}`).toString("base64url");
  }

  /** The upstream request for a session's media (or `path` instead of its own, for a playlist's parts): address and headers. */
  public async upstream(session: MediaSession, path: string = session.path, query: string = session.query): Promise<{ readonly url: string; readonly headers: Readonly<Record<string, string>> }> {
    const { manifest, entry, action } = session;
    const kind = manifest.services[action.service];
    if (kind === undefined || entry.secretId === undefined) {
      throw new Error("its service has no secret");
    }
    const credential = await this.secrets.credentialFor(entry.secretId, entry.url, { type: kind.secret.type, service: serviceSlugOf(entry.kind, kind), ...(entry.choice === undefined ? {} : { choice: entry.choice }) });
    const target = serviceTarget(kind, entry.url, credential, path, entry.name);
    const params = new URLSearchParams(query);
    Object.entries(target.query).forEach(([name, value]) => { params.set(name, value); });
    const url = joinUrl(target.baseUrl, target.path, params);
    const source = `${entry.url}#${entry.secretId}${entry.choice === undefined ? "" : `#${entry.choice}`}`;
    const headers = await this.sessions.run(source, kind.secret, credential, target.baseUrl, entry.name, (held) => Promise.resolve({ ...target.headers, ...held }), false, requestTarget("GET", url));
    return { url, headers };
  }
}
