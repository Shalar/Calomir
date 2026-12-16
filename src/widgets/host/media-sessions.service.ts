/**
 * Purpose: Media sessions: the addresses widgets get for cameras and videos, each standing for one viewer watching one
 *          media action of one widget's service entry.
 * Responsibilities: Issue an address once the call path has checked the viewer may use the action (encrypted, so it
 *                   can't be read, made up or changed); open it again on each request, checking that the viewer is
 *                   still signed in (by their session, never a cookie: the widget's frame can't send one), still sees
 *                   the widget, and still may have that item (the action's `scope`); and work out the upstream
 *                   request with the entry's secret, as a call would.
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
import { NotFoundError } from "../../errors/app-errors.js";
import { PermissionResolver } from "../../permissions/permission-resolver.js";
import type { Principal } from "../../permissions/principal.js";
import { SecretStoreService } from "../../secrets/secret-store.service.js";
import { SecretVault } from "../../secrets/secret-vault.js";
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
  public constructor(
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
