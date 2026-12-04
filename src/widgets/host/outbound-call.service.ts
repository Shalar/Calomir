/**
 * Purpose: The only way a widget reaches an outside service.
 * Responsibilities: Run every call through these steps, in order:
 *                   (1) permission check: the package is enabled and approved at its version; write actions are
 *                       refused for guests; configuring needs widgets.manage;
 *                   (2) look the action up in the manifest's allowlist and check its parameters and service entry;
 *                   (3) read the user and their groups from the session (viewers must be allowed to see the widget,
 *                       and a write action needs one of the widget's write groups);
 *                   (4) take the credential, only for an address on its allowed origins and of the type the
 *                       service kind declares, and place it in headers or the query (service-credentials), signing
 *                       in first when the service needs a session (service-sessions);
 *                   (5) call the service;
 *                   (6) keep only the declared response fields (images: check them and hand them over as data: URLs;
 *                       status checks: only whether and how fast the service answered);
 *                   (7) apply the action's declarative scope filter for this viewer, on every read.
 *                   Reads are shared from the cache (steps 4 and 5 skipped on a hit). Calls are rate-limited.
 * Public APIs: OutboundCallService, CallPurpose, CallInput
 * Dependencies: @nestjs/common, ../../permissions, ../../secrets/secret-store.service, ./service-http, ./service-credentials,
 *               ./response-cache, ./field-projection, ./widget-packages.service, ./scope-rule-store,
 *               ./widget-visibility, ./widget-manifest, ./scope-filter, ./call-params, ./widget-images, ./service-sessions
 * Notes: No widget code runs here: the filter comes from the manifest, and the widget's iframe only ever receives
 *        the result. The cache holds full (projected, unfiltered) responses in server memory only.
 */
import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, NotFoundError, TooManyRequestsError } from "../../errors/app-errors.js";
import { PermissionResolver } from "../../permissions/permission-resolver.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import type { Principal } from "../../permissions/principal.js";
import { SecretStoreService } from "../../secrets/secret-store.service.js";
import { buildBody, buildPath, buildQuery } from "./call-params.js";
import { projectFields } from "./field-projection.js";
import { ResponseCache } from "./response-cache.js";
import { applyScopeFilter } from "./scope-filter.js";
import { ScopeRuleStore } from "./scope-rule-store.js";
import { credentialPlacement, type Credential } from "./service-credentials.js";
import { ServiceSessions } from "./service-sessions.js";
import { checkWidgetImage, DEFAULT_IMAGE_TYPES, MAX_IMAGE_BYTES } from "./widget-images.js";
import { ServiceHttp } from "./service-http.js";
import { serviceEntriesOf, settingsSchemaFor, type ServiceEntry, type WidgetManifest, type WidgetSettings } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import type { WidgetRecord } from "./widget-store.js";
import { canWrite, isWidgetVisible } from "./widget-visibility.js";
import { feedEvents, secretFeedUrl } from "./feed-request.js";

/** "view": someone looking at the widget (filtered for them). "configure": an admin setting it up. */
export type CallPurpose = "view" | "configure";

export interface CallInput {
  /** Values for the action's `{name}` path segments. */
  readonly path?: Readonly<Record<string, unknown>>;
  readonly query?: Readonly<Record<string, unknown>>;
  readonly body?: Readonly<Record<string, unknown>>;
}

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 120;

@Injectable()
export class OutboundCallService {
  private readonly recent = new Map<string, number[]>();

  public constructor(
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(SecretStoreService) private readonly secrets: SecretStoreService,
    @Inject(ServiceHttp) private readonly http: ServiceHttp,
    @Inject(ResponseCache) private readonly cache: ResponseCache,
    @Inject(ScopeRuleStore) private readonly scopes: ScopeRuleStore,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
  ) {}

  public async call(purpose: CallPurpose, principal: Principal, widget: WidgetRecord, actionName: string, entryId: string, input: CallInput): Promise<unknown> {
    // 1. Permission check.
    const manifest = await this.packages.approvedManifest(widget.type);
    const action = manifest.actions.find((candidate) => candidate.name === actionName);
    if (action?.access === "write" && principal.kind === "guest") {
      throw new ForbiddenError("Sign in to do that: visitors can only look.");
    }
    if (purpose === "configure" && !(await this.permissions.effectiveFor(principal)).has(Permissions.widgetsManage)) {
      throw new ForbiddenError("Configuring widgets needs Manage widgets.");
    }
    // 2. The action must be declared; its parameters and service entry must fit it.
    if (action === undefined) {
      throw new ForbiddenError(`The ${manifest.title} widget doesn't declare "${actionName}".`);
    }
    const entry = OutboundCallService.entry(manifest, widget, entryId);
    if (entry.kind !== action.service) {
      throw new ForbiddenError(`"${action.name}" talks to ${manifest.services[action.service]?.label ?? action.service}, but that service entry is ${manifest.services[entry.kind]?.label ?? entry.kind}.`);
    }
    const path = buildPath(action, input.path ?? {});
    const query = buildQuery(action, input.query ?? {});
    // Writes, and reads that POST a body (JSON-RPC), send the declared body.
    const body = action.body === undefined ? undefined : buildBody(action, input.body ?? {});
    // 3. Who is asking, from the session, and whether they may see this widget.
    const groups = await this.permissions.audienceOf(principal);
    if (purpose === "view" && !isWidgetVisible(widget, groups)) {
      throw new NotFoundError("Widget not found.");
    }
    if (action.access === "write" && (purpose !== "view" || !canWrite(widget, groups, principal.kind === "guest"))) {
      throw new ForbiddenError("You can look at this widget, but not change data through it.");
    }
    this.limit(principal, widget.id);
    const cacheKey = ResponseCache.keyOf(`${entry.url}#${entry.secretId ?? "none"}`, `${manifest.id}.${action.name}${path}${body === undefined ? "" : `#${JSON.stringify(body)}`}`, Object.fromEntries(query));
    let full = action.access === "read" ? this.cache.get(cacheKey) : undefined;
    if (full === undefined) {
      // 4. The credential, only for an address it may go to and of the type the service takes; 5. the call;
      // 6. only the declared fields.
      const kind = manifest.services[entry.kind];
      if (kind === undefined) {
        throw new ForbiddenError("That service isn't one of this widget's.");
      }
      const credential: Credential = kind.secret.type === "none" || entry.secretId === undefined
        ? { type: "none" }
        : await this.secrets.credentialFor(entry.secretId, entry.url, kind.secret.type);
      const placement = credentialPlacement(kind.secret, credential, entry.name);
      // A key in the query joins it only now, after the cache key: it's never part of what's cached or compared.
      const sent = new URLSearchParams(query);
      for (const [name, value] of Object.entries(placement.query)) {
        sent.set(name, value);
      }
      const signedIn = <T>(send: (headers: Readonly<Record<string, string>>) => Promise<T>): Promise<T> =>
        this.sessions.run(`${entry.url}#${entry.secretId ?? "none"}`, kind.secret, credential, entry.url, entry.name, async (session) => send({ ...placement.headers, ...session }));
      if (action.format === "status") {
        // Only how the service answered; its body is never read, so nothing of it can reach the widget.
        const status = await signedIn((headers) => this.http.status({ baseUrl: entry.url, path, query: sent, headers }));
        this.cache.set(cacheKey, status, action.cacheSeconds);
        return status;
      }
      if (action.format === "image") {
        // Checked by its bytes and handed over as a data: URL; nothing to project.
        const accept = action.accept ?? DEFAULT_IMAGE_TYPES;
        const bytes = await signedIn((headers) => this.http.requestBytes({ service: entry.name, baseUrl: entry.url, path, query: sent, headers, accept: "image/*", maxBytes: MAX_IMAGE_BYTES }));
        const image = checkWidgetImage(bytes, accept, entry.name);
        this.cache.set(cacheKey, image, action.cacheSeconds);
        return image;
      }
      let data: unknown;
      if (action.format === "ics") {
        // The host parses the feed; its range comes from the query and isn't sent on (only a key placed in it is).
        const keyQuery = new URLSearchParams(placement.query);
        const url = credential.type === "address" ? secretFeedUrl(credential.address, entry.url, entry.name) : `${entry.url}${path}${keyQuery.size > 0 ? `?${keyQuery.toString()}` : ""}`;
        data = feedEvents(await signedIn((headers) => this.http.requestText({ service: entry.name, url, accept: "text/calendar", headers })), entry.name, query);
      } else {
        data = await signedIn((headers) => this.http.requestJson({
          service: entry.name, method: action.method, baseUrl: entry.url, path, query: sent, headers, bodyFormat: action.bodyFormat, ...(body === undefined ? {} : { body }),
        }));
      }
      full = projectFields(data, action.fields);
      if (action.access === "read") {
        this.cache.set(cacheKey, full, action.cacheSeconds);
      }
    }
    // 7. The per-viewer filter, on every read.
    if (action.scope === undefined) {
      return full;
    }
    const granted = purpose === "view" ? await this.scopes.scopesFor(widget.id, groups) : new Set<string>();
    return applyScopeFilter(action.scope, full, entry.id, granted);
  }

  /** The widget's settings, checked against its package's current manifest. */
  public static settingsOf(manifest: WidgetManifest, widget: WidgetRecord): WidgetSettings {
    const parsed = settingsSchemaFor(manifest).safeParse(widget.settings);
    if (!parsed.success) {
      throw new ForbiddenError(`"${widget.title}" needs its settings saved again for this version of ${manifest.title}.`);
    }
    return parsed.data;
  }

  private static entry(manifest: WidgetManifest, widget: WidgetRecord, entryId: string): ServiceEntry {
    const entry = serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).find((candidate) => candidate.id === entryId);
    if (entry === undefined) {
      throw new ForbiddenError("That service isn't one of this widget's.");
    }
    return entry;
  }

  private limit(principal: Principal, widgetId: string): void {
    const who = principal.kind === "guest" ? "guest" : principal.userId;
    const key = `${who}|${widgetId}`;
    const now = Date.now();
    const recent = (this.recent.get(key) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
    if (recent.length >= RATE_LIMIT) {
      throw new TooManyRequestsError("This widget is asking too often. Try again in a minute.");
    }
    recent.push(now);
    this.recent.set(key, recent);
  }
}
