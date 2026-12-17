/**
 * Purpose: The only way a widget reaches an outside service.
 * Responsibilities: Run every call through these steps, in order:
 *                   (1) permission check: the package is enabled and approved at its version; write actions are
 *                       refused for guests; configuring needs widgets.manage;
 *                   (2) look the action up in the manifest's allowlist and check its parameters and service entry
 *                       (an admin's, or the viewer's own source: personal-sources);
 *                   (3) read the user and their groups from the session (viewers must be allowed to see the widget,
 *                       and a write action needs one of the widget's write groups);
 *                   (4) take the credential, only for an address on its allowed origins and of the pair (service
 *                       and type) the service kind declares, and work out where the request goes and what it carries
 *                       (service-target), signing in first when the service needs a session (service-sessions);
 *                   (5) call the service;
 *                   (6) keep only the declared response fields (images: check them and hand them over as data: URLs;
 *                       status checks: only whether and how fast the service answered; cameras: not fetched here, but
 *                       an address to watch them at, from media-sessions.service);
 *                   (7) apply the action's data filters for this viewer, on every read (not to a
 *                       person's own source, whose answers are cached under its own id and never shared);
 *                   (8) apply the action's people view: names of others hidden as the viewer's groups say, matched
 *                       through the viewer's linked account (people-views).
 *                   Reads are shared from the cache (steps 4 and 5 skipped on a hit) until a live stream says they
 *                   changed. Calls are rate-limited.
 * Public APIs: OutboundCallService, CallPurpose, CallInput
 * Dependencies: @nestjs/common, ../../permissions, ../../secrets/secret-store.service, ./service-http, ./service-target,
 *               ./response-cache, ./field-projection, ./widget-packages.service, ./scope-rule-store,
 *               ./widget-visibility, ./widget-manifest, ./data-filters, ./people-views, ./linked-account-store, ./call-params, ./widget-images, ./service-sessions, ./live-streams.service, ./media-sessions.service
 * Notes: No widget code runs here: the filter comes from the manifest, and the widget's iframe only ever receives
 *        the result. The cache holds full (projected, unfiltered) responses in server memory only.
 */
import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, NotFoundError, SignInNeededError, TooManyRequestsError } from "../../errors/app-errors.js";
import { PermissionResolver } from "../../permissions/permission-resolver.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import type { Principal } from "../../permissions/principal.js";
import { SecretStoreService } from "../../secrets/secret-store.service.js";
import { buildBody, buildPath, buildQuery, buildXml } from "./call-params.js";
import { projectFields } from "./field-projection.js";
import { ResponseCache } from "./response-cache.js";
import { applyDataFilters } from "./data-filters.js";
import { LinkedAccountStore } from "./linked-account-store.js";
import { LiveStreamsService } from "./live-streams.service.js";
import { MediaSessionsService } from "./media-sessions.service.js";
import { scopedValueName, scopeIdPaths, valuesAtPath } from "./media-scope.js";
import { signInSource, UserSignInsService } from "./user-sign-ins.service.js";
import { requestTarget } from "./service-sessions.js";
import { OAuthTokensService } from "./oauth-tokens.service.js";
import { applyPeopleView, peopleViewFor } from "./people-views.js";
import { ScopeRuleStore } from "./scope-rule-store.js";
import type { Credential } from "./service-credentials.js";
import { serviceTarget } from "./service-target.js";
import { ServiceSessions } from "./service-sessions.js";
import { PersonalSourcesService } from "./personal-sources.service.js";
import { checkWidgetImage, DEFAULT_IMAGE_TYPES, MAX_IMAGE_BYTES } from "./widget-images.js";
import { joinUrl, ServiceHttp } from "./service-http.js";
import { serviceEntriesOf, serviceSlugOf, settingsSchemaFor, type ServiceEntry, type WidgetManifest, type WidgetSettings } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import type { WidgetRecord } from "./widget-store.js";
import { canWrite, isWidgetVisible } from "./widget-visibility.js";
import { FEED_ACCEPT, feedEntries, feedEvents, METRICS_ACCEPT, metricSamples, XML_ACCEPT, xmlAnswer } from "./feed-request.js";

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
    @Inject(PersonalSourcesService) private readonly personal: PersonalSourcesService,
    @Inject(LinkedAccountStore) private readonly links: LinkedAccountStore,
    @Inject(UserSignInsService) private readonly signIns: UserSignInsService,
    @Inject(OAuthTokensService) private readonly oauthTokens: OAuthTokensService,
    @Inject(LiveStreamsService) private readonly live: LiveStreamsService,
    @Inject(MediaSessionsService) private readonly media: MediaSessionsService,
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
    // A list of the service's accounts is for linking them, in Settings: viewers would learn everyone's names.
    const accountsList = manifest.actions.some((other) => (other.people ?? []).some((spec) => spec.accounts?.action === action.name));
    if (accountsList && purpose === "view" && OutboundCallService.adminEntry(manifest, widget, entryId) !== undefined) {
      throw new ForbiddenError(`"${action.name}" lists the service's accounts, which only admins see.`);
    }
    // An admin's service entry, or (only for its owner, viewing) one of their own sources.
    const entry: ServiceEntry & { readonly personal?: true; readonly publicOnly?: boolean } = OutboundCallService.adminEntry(manifest, widget, entryId)
      ?? (purpose === "view" && principal.kind === "user" ? (await this.personal.entries(widget, principal.userId)).find((candidate) => candidate.id === entryId) : undefined)
      ?? OutboundCallService.notOurs();
    const personal = entry.personal === true && principal.kind === "user" ? principal.userId : undefined;
    // A service each person signs in to themselves: only their own sign-in, never a shared secret (and never while
    // previewing someone else's view, or for a visitor).
    const signInUser = manifest.services[entry.kind]?.userSignIn === true && personal === undefined
      ? (principal.kind === "user" && principal.preview === undefined ? principal.userId : OutboundCallService.signInNeeded(entry.name))
      : undefined;
    const signInKind = manifest.services[entry.kind];
    // An OAuth sign-in's token is refreshed first when it's about to run out.
    const ownCredential = signInUser === undefined ? undefined
      : (signInKind?.oauth !== undefined ? await this.oauthTokens.credentialFor(signInKind.oauth, entry.name, widget.id, signInUser, entry.id, entry.url) : await this.signIns.credentialFor(widget.id, signInUser, entry.id, entry.url))
        ?? OutboundCallService.signInNeeded(entry.name);
    if (entry.kind !== action.service) {
      throw new ForbiddenError(`"${action.name}" talks to ${manifest.services[action.service]?.label ?? action.service}, but that service entry is ${manifest.services[entry.kind]?.label ?? entry.kind}.`);
    }
    const path = buildPath(action, input.path ?? {});
    const query = buildQuery(action, input.query ?? {});
    // Writes, and reads that POST a body (JSON-RPC), send the declared body.
    const body = action.body === undefined ? undefined : buildBody(action, input.body ?? {});
    // An XML body (XML-RPC, SOAP, WebDAV) is built from the manifest's template; the widget only gives its inputs.
    const xml = buildXml(action, action.xml === undefined ? {} : input.body ?? {});
    // 3. Who is asking, from the session, and whether they may see this widget.
    const groups = await this.permissions.audienceOf(principal);
    if (purpose === "view" && !isWidgetVisible(widget, groups)) {
      throw new NotFoundError("Widget not found.");
    }
    if (action.access === "write" && (purpose !== "view" || !canWrite(widget, groups, principal.kind === "guest"))) {
      throw new ForbiddenError("You can look at this widget, but not change data through it.");
    }
    this.limit(principal, widget.id);
    // An item-scoped image or media action reaches only items the viewer's own (filtered) listing holds.
    if (action.scope !== undefined) {
      const name = scopedValueName(action) ?? "";
      const given: unknown = Object.hasOwn(input.path ?? {}, name) ? input.path?.[name] : input.query?.[name];
      const wanted = typeof given === "string" || typeof given === "number" ? String(given) : undefined;
      const answer = await this.call(purpose, principal, widget, action.scope.action, entryId, {});
      const listed = scopeIdPaths(action.scope).flatMap((path) => valuesAtPath(answer, path));
      if (wanted === undefined || !listed.some((value) => (typeof value === "string" || typeof value === "number") && String(value) === wanted)) {
        throw new NotFoundError("That item isn't one this widget shows you.");
      }
    }
    // A camera isn't fetched here: the widget gets an address to watch it at, for this entry and request only.
    if (action.format === "media") {
      if (personal !== undefined || signInUser !== undefined) {
        throw new ForbiddenError("A camera is shared by everyone who sees the widget, so it needs an admin's service entry.");
      }
      return this.media.address(principal, widget.id, entry.id, action.name, path, query);
    }
    // A personal source's key is its own id: its answers are never shared with anyone else.
    // A person's own sign-in is keyed by them: their sessions and answers are never anyone else's.
    const source = personal !== undefined ? `${entry.url}#personal:${entry.id}` : signInUser !== undefined ? signInSource(entry.url, signInUser, entry.id)
      : `${entry.url}#${entry.secretId ?? ""}${entry.choice === undefined ? "" : `#${entry.choice}`}`;
    // A live stream's change means an answer cached before it is out of date: its count is part of the key.
    const generation = personal === undefined && signInUser === undefined ? this.live.generation(entry.id, action.name) : 0;
    const cacheKey = ResponseCache.keyOf(source, `${manifest.id}.${action.name}${generation === 0 ? "" : `@${String(generation)}`}${path}${body === undefined ? "" : `#${JSON.stringify(body)}`}${xml === undefined ? "" : `#${xml.text}`}`, Object.fromEntries(query));
    let full = action.access === "read" ? this.cache.get(cacheKey) : undefined;
    if (full === undefined) {
      // 4. The credential, only for an address it may go to and of the type the service takes; 5. the call;
      // 6. only the declared fields.
      const kind = manifest.services[entry.kind];
      if (kind === undefined) {
        throw new ForbiddenError("That service isn't one of this widget's.");
      }
      const credential: Credential = ownCredential ?? (personal !== undefined ? (await this.personal.credentialOf(entry.id, personal)).credential
        : await this.secrets.credentialFor(entry.secretId ?? OutboundCallService.notOurs(), entry.url, { type: kind.secret.type, service: serviceSlugOf(entry.kind, kind), ...(entry.choice === undefined ? {} : { choice: entry.choice }) }));
      // A person's own source reaches public addresses only, unless the admin allowed its internal origin.
      const publicOnly = entry.publicOnly === true;
      // Where the request goes and what it carries: the entry's address with a key or login, the secret's own
      // address, or a filled template.
      const target = serviceTarget(kind, entry.url, credential, path, entry.name);
      // A credential in the query joins it only now, after the cache key: it's never part of what's cached or compared.
      const sent = new URLSearchParams(query);
      for (const [name, value] of Object.entries(target.query)) {
        sent.set(name, value);
      }
      // A Digest answer covers one request: its method and target (the path and query as sent).
      const signedIn = <T>(send: (headers: Readonly<Record<string, string>>) => Promise<T>, method: string = action.method, url: string = joinUrl(target.baseUrl, target.path, sent)): Promise<T> =>
        this.sessions.run(source, kind.secret, credential, target.baseUrl, entry.name, async (session) => send({ ...target.headers, ...session }), publicOnly, requestTarget(method, url));
      if (action.format === "status") {
        // Only how the service answered; its body is never read, so nothing of it can reach the widget.
        const status = await signedIn((headers) => this.http.status({ baseUrl: target.baseUrl, path: target.path, query: sent, headers, publicOnly }), "GET");
        this.cache.set(cacheKey, status, action.cacheSeconds);
        return status;
      }
      if (action.format === "image") {
        // Checked by its bytes and handed over as a data: URL; nothing to project.
        const accept = action.accept ?? DEFAULT_IMAGE_TYPES;
        const bytes = await signedIn((headers) => this.http.requestBytes({ service: entry.name, baseUrl: target.baseUrl, path: target.path, query: sent, headers, accept: "image/*", maxBytes: MAX_IMAGE_BYTES, publicOnly }), "GET");
        const image = checkWidgetImage(bytes, accept, entry.name);
        this.cache.set(cacheKey, image, action.cacheSeconds);
        return image;
      }
      let data: unknown;
      const request = { service: entry.name, method: action.method, baseUrl: target.baseUrl, path: target.path, query: sent, bodyFormat: action.bodyFormat, publicOnly, rawBody: xml, fixedHeaders: action.headers, ...(body === undefined ? {} : { body }) };
      if (action.format === "ics") {
        // The host parses the feed; its range comes from the query and isn't sent on (only a credential placed in it is).
        const url = joinUrl(target.baseUrl, target.path, new URLSearchParams(target.query));
        data = feedEvents(await signedIn((headers) => this.http.requestText({ service: entry.name, url, accept: "text/calendar", headers, publicOnly }), "GET", url), entry.name, query);
      } else if (action.format === "feed") {
        data = feedEntries(await signedIn((headers) => this.http.requestDocument({ ...request, headers, accept: FEED_ACCEPT })), entry.name);
      } else if (action.format === "xml") {
        // The lists data filters read (this action's own, or another's that takes its tags from this one) are always
        // lists too, so filtering never meets a lone element.
        const lists = [...(action.lists ?? []), ...(action.filters ?? []).flatMap((filter) => (filter.items === undefined ? [] : [filter.items])),
          ...manifest.actions.flatMap((other) => (other.filters ?? []).flatMap((filter) => ("action" in filter.options && filter.options.action === action.name && filter.options.items !== undefined ? [filter.options.items] : [])))];
        data = xmlAnswer(await signedIn((headers) => this.http.requestDocument({ ...request, headers, accept: XML_ACCEPT })), lists, entry.name);
      } else if (action.format === "metrics") {
        data = metricSamples(await signedIn((headers) => this.http.requestDocument({ ...request, headers, accept: METRICS_ACCEPT })), action.metrics ?? [], entry.name);
      } else {
        data = await signedIn((headers) => this.http.requestJson({ ...request, headers }));
      }
      full = projectFields(data, action.fields);
      if (action.access === "read") {
        this.cache.set(cacheKey, full, action.cacheSeconds);
      }
    }
    // 7. The per-viewer filter, on every read.
    // Data filters and people views are the admin's, for shared services; a person's own source shows them
    // everything it has, and an admin setting the widget up (the choices for its filters) sees the whole answer.
    const filters = action.filters ?? [];
    const people = action.people ?? [];
    if ((filters.length === 0 && people.length === 0) || personal !== undefined || signInUser !== undefined || purpose === "configure") {
      return full;
    }
    const grants = await this.scopes.grantsFor(widget.id, groups);
    const filtered = applyDataFilters(filters, full, entry.id, grants);
    // 8. The people view: the filters read the real values first; then names are hidden as this viewer's view says.
    if (people.length === 0) {
      return filtered;
    }
    const view = peopleViewFor(entry.id, grants);
    const viewer = principal.kind !== "user" ? undefined : principal.preview === undefined ? principal.userId : principal.preview.kind === "user" ? principal.preview.id ?? undefined : undefined;
    const linked = view === "self" && viewer !== undefined ? await this.links.externalIdFor(viewer, widget.id, entry.id) : undefined;
    return applyPeopleView(people, filtered, view, linked);
  }

  /** The widget's settings, checked against its package's current manifest. */
  public static settingsOf(manifest: WidgetManifest, widget: WidgetRecord): WidgetSettings {
    const parsed = settingsSchemaFor(manifest).safeParse(widget.settings);
    if (!parsed.success) {
      throw new ForbiddenError(`"${widget.title}" needs its settings saved again for this version of ${manifest.title}.`);
    }
    return parsed.data;
  }

  private static adminEntry(manifest: WidgetManifest, widget: WidgetRecord, entryId: string): ServiceEntry | undefined {
    return serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).find((candidate) => candidate.id === entryId);
  }

  private static signInNeeded(service: string): never {
    throw new SignInNeededError(`Sign in to ${service} to use it here.`);
  }

  private static notOurs(): never {
    throw new ForbiddenError("That service isn't one of this widget's.");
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
