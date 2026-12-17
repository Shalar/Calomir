/**
 * Purpose: The Sign in dialog's work: people signing in to a widget's services themselves (`userSignIn`), by typing
 *          their own login or key, or by approving Calomir at the service (Plex, Jellyfin Quick Connect, OAuth).
 * Responsibilities: List the services a viewer signs in to; sign in (tried at the admin's address before saving, a
 *                   few tries a minute); start and follow a sign-in flow (its token tried and saved the same way);
 *                   after a sign-in, ask the service who they are and link that account on the widget's services the
 *                   manifest names (for people views); sign out (the sign-in, its session, cached answers and the
 *                   links it made go).
 * Public APIs: SignInsService, SignInsView, FlowView
 * Dependencies: @nestjs/common, node:crypto, ../../errors/app-errors, ../../permissions/principal, ../../secrets,
 *               ./widgets.service, ./outbound-call.service, ./service-tester, ./service-sessions, ./response-cache,
 *               ./user-sign-ins.service, ./sign-in-flows, ./linked-account-store, ./data-filters, ./widget-manifest
 * Notes: The person comes from the session only, never while previewing someone else. A flow in progress lives in
 *        memory for 10 minutes and only its starter can follow it; its token never reaches the browser.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { EmailSettingsStore } from "../../email/email-settings.js";
import { AppError, ForbiddenError, InvalidInputError, NotFoundError, ServiceCallError, TooManyRequestsError } from "../../errors/app-errors.js";
import { authorizeAddress, OAuth, pkcePair, type OAuthClient, type OAuthSpec, type OAuthTokens } from "./oauth.js";
import { OAuthClientsService } from "./oauth-clients.service.js";
import { OAuthTokensService } from "./oauth-tokens.service.js";
import { ServiceHttp } from "./service-http.js";
import type { SignInFlow } from "./service-kinds.js";
import type { Principal, UserPrincipal } from "../../permissions/principal.js";
import { decodeCredential, encodeCredential } from "../../secrets/credential-codec.js";
import type { CredentialInput } from "../../secrets/secret-schemas.js";
import { valueAt } from "./data-filters.js";
import { LinkedAccountStore } from "./linked-account-store.js";
import { OutboundCallService } from "./outbound-call.service.js";
import { ResponseCache } from "./response-cache.js";
import { ServiceSessions } from "./service-sessions.js";
import { ServiceTester } from "./service-tester.js";
import { SignInFlows, type FlowResult, type PendingFlow } from "./sign-in-flows.js";
import { signInSource, UserSignInsService } from "./user-sign-ins.service.js";
import { serviceEntriesOf, type SecretSpec, type ServiceEntry, type ServiceKind, type WidgetManifest } from "./widget-manifest.js";
import type { WidgetRecord } from "./widget-store.js";
import { WidgetsService } from "./widgets.service.js";

/** What the Sign in dialog shows: each service the viewer signs in to themselves, and whether they have. */
export interface SignInsView {
  readonly services: readonly { readonly entryId: string; readonly name: string; readonly label: string; readonly secret: SecretSpec; readonly flow?: SignInFlow; readonly signedIn: boolean;
    /** Signed in before the service's address changed: that sign-in was erased, and they're asked again. */
    readonly moved?: true }[];
}

/** A flow as the dialog follows it: where to approve, or the code to enter; then whether it's done. */
export interface FlowView {
  readonly flowId: string;
  readonly status: "waiting" | "done";
  readonly url?: string;
  readonly code?: string;
}

/** Sign-in tries a person may make per service entry and minute. */
const MAX_SIGN_IN_TRIES = 5;
const FLOW_LIFETIME_MS = 10 * 60 * 1000;
/** Flows one person may have running at once. */
const MAX_FLOWS = 3;

/** An OAuth sign-in in progress: the browser flow (waiting for the callback) or the device flow (polled). */
type OAuthPending =
  | { readonly flow: "oauth-code"; readonly state: string; readonly verifier: string; readonly redirectUri: string; outcome?: string }
  | { readonly flow: "oauth-device"; readonly deviceCode: string; interval: number; nextPollAt: number };

interface Running {
  readonly userId: string;
  readonly widgetId: string;
  readonly entryId: string;
  readonly pending: PendingFlow | OAuthPending;
  readonly expires: number;
}

/** What a browser flow's callback reached: done, or why not (shown on the page it lands on). */
const DONE = "done";

interface Found {
  readonly widget: WidgetRecord;
  readonly manifest: WidgetManifest;
  readonly user: UserPrincipal;
}

@Injectable()
export class SignInsService {
  private readonly tries = new Map<string, number[]>();
  private readonly flows = new Map<string, Running>();

  public constructor(
    @Inject(WidgetsService) private readonly widgets: WidgetsService,
    @Inject(OutboundCallService) private readonly outbound: OutboundCallService,
    @Inject(ServiceTester) private readonly tester: ServiceTester,
    @Inject(UserSignInsService) private readonly signIns: UserSignInsService,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
    @Inject(ResponseCache) private readonly cache: ResponseCache,
    @Inject(SignInFlows) private readonly signInFlows: SignInFlows,
    @Inject(LinkedAccountStore) private readonly links: LinkedAccountStore,
    @Inject(OAuthClientsService) private readonly oauthClients: OAuthClientsService,
    @Inject(OAuthTokensService) private readonly oauthTokens: OAuthTokensService,
    @Inject(EmailSettingsStore) private readonly emailSettings: EmailSettingsStore,
    @Inject(ServiceHttp) private readonly http: ServiceHttp,
  ) {}

  public async list(principal: Principal, id: string): Promise<SignInsView> {
    const { widget, manifest, user } = await this.viewer(principal, id);
    const entries = SignInsService.entries(manifest, widget);
    const states = await this.signIns.signedIn(widget.id, user.userId, new Map(entries.map(({ entry }) => [entry.id, entry.url])));
    return {
      services: entries.map(({ entry, kind }) => ({
        entryId: entry.id, name: entry.name, label: kind.label, secret: kind.secret, signedIn: states.get(entry.id) === "done",
        // Signed in before its address changed: asked again, and told why.
        ...(states.get(entry.id) === "moved" ? { moved: true } : {}),
        ...(kind.signInFlow === undefined ? {} : { flow: kind.signInFlow }),
      })),
    };
  }

  /** Signs the viewer in with what they typed: tried first, saved only if it works. */
  public async signIn(principal: Principal, id: string, entryId: string, credential: CredentialInput): Promise<void> {
    const found = await this.viewer(principal, id);
    const { entry, kind } = SignInsService.entry(found, entryId);
    if (credential.type !== kind.secret.type || credential.type === "template") {
      throw new InvalidInputError("That isn't the kind of sign-in this service takes.", [], [{ path: "credential", code: "invalid" }]);
    }
    this.countTry(signInSource(entry.url, found.user.userId, entry.id));
    await this.trySaveAndLink(found, entry, credential);
  }

  /** Starts a sign-in at the service itself (Plex, Jellyfin Quick Connect) and says where to approve it. */
  public async startFlow(principal: Principal, id: string, entryId: string): Promise<FlowView> {
    const found = await this.viewer(principal, id);
    const { entry, kind } = SignInsService.entry(found, entryId);
    if (kind.signInFlow === undefined) {
      throw new InvalidInputError("This service is signed in to with a key or a login.");
    }
    this.countTry(signInSource(entry.url, found.user.userId, entry.id));
    const now = Date.now();
    for (const [flowId, running] of this.flows) {
      if (running.expires <= now) {
        this.flows.delete(flowId);
      }
    }
    if ([...this.flows.values()].filter((running) => running.userId === found.user.userId).length >= MAX_FLOWS) {
      throw new TooManyRequestsError("Finish or cancel your other sign-ins first.");
    }
    const flowId = randomUUID();
    const base = { userId: found.user.userId, widgetId: found.widget.id, entryId: entry.id, expires: now + FLOW_LIFETIME_MS };
    if (kind.signInFlow === "oauth" && kind.oauth !== undefined) {
      const started = await this.startOAuth(found, entry, kind.label, kind.oauth);
      this.flows.set(flowId, { ...base, pending: started.pending });
      return { flowId, status: "waiting", ...started.shown };
    }
    const started = await this.signInFlows.start(kind.signInFlow, entry.url, `${found.widget.id}:${entry.id}:${found.user.userId}`);
    this.flows.set(flowId, { ...base, pending: started.pending });
    return { flowId, status: "waiting", ...started.shown };
  }

  /** Follows a flow: still waiting, or done (the token tried, saved and linked). Only its starter can follow it. */
  public async followFlow(principal: Principal, id: string, entryId: string, flowId: string): Promise<FlowView> {
    const found = await this.viewer(principal, id);
    const running = this.flows.get(flowId);
    if (running !== undefined && running.expires <= Date.now()) {
      this.flows.delete(flowId);
    }
    // Someone else's flow is left alone: only its starter can follow (or end) it.
    if (running?.userId !== found.user.userId || running.widgetId !== found.widget.id || running.entryId !== entryId || running.expires <= Date.now()) {
      throw new NotFoundError("That sign-in ran out of time. Start again.");
    }
    const { entry, kind } = SignInsService.entry(found, entryId);
    const pending = running.pending;
    if (pending.flow === "oauth-code") {
      if (pending.outcome === undefined) {
        return { flowId, status: "waiting" };
      }
      this.flows.delete(flowId);
      if (pending.outcome !== DONE) {
        throw new ServiceCallError(pending.outcome);
      }
      return { flowId, status: "done" };
    }
    if (pending.flow === "oauth-device") {
      return this.followDevice(found, entry, kind, flowId, pending);
    }
    let result: FlowResult | undefined;
    try {
      result = await this.signInFlows.poll(pending);
    } catch (error: unknown) {
      this.flows.delete(flowId);
      throw error;
    }
    if (result === undefined) {
      return { flowId, status: "waiting" };
    }
    this.flows.delete(flowId);
    await this.trySaveAndLink(found, entry, { type: "key", value: result.token }, result.accountId);
    return { flowId, status: "done" };
  }

  /**
   * The browser flow's way back: the provider sends the person to Calomir's callback with a code (or an error) and the
   * state Calomir gave it. Only the person who started that flow can finish it. Says how it went, for the page.
   */
  public async completeCallback(principal: Principal, state: string, code: string | undefined, refused: string | undefined): Promise<string> {
    const match = [...this.flows.entries()].find(([, running]) => running.pending.flow === "oauth-code" && running.pending.state === state);
    if (match === undefined || principal.kind !== "user" || match[1].userId !== principal.userId || match[1].expires <= Date.now()) {
      throw new NotFoundError("That sign-in isn't running any more. Start again from the widget.");
    }
    const [, running] = match;
    const pending = running.pending as Extract<OAuthPending, { flow: "oauth-code" }>;
    const found = await this.viewer(principal, running.widgetId);
    const { entry, kind } = SignInsService.entry(found, running.entryId);
    if (refused !== undefined || code === undefined || kind.oauth === undefined) {
      pending.outcome = `You didn't allow Calomir at ${kind.label}.`;
      return pending.outcome;
    }
    try {
      const client = await this.oauthClient(found, entry, kind.label);
      const tokens = await new OAuth(this.http, kind.label).exchangeCode(kind.oauth, client, code, pending.redirectUri, pending.verifier);
      await this.trySaveAndLink(found, entry, { type: "key", value: tokens.accessToken }, undefined, tokens);
      pending.outcome = DONE;
      return `You're signed in to ${entry.name}. You can close this tab and go back to Calomir.`;
    } catch (error: unknown) {
      if (!(error instanceof AppError)) {
        throw error;
      }
      pending.outcome = error.message;
      return error.message;
    }
  }

  /** Signs the viewer out of one service: their sign-in, session, cached answers and the links it made go. */
  public async signOut(principal: Principal, id: string, entryId: string): Promise<void> {
    const found = await this.viewer(principal, id);
    const { entry, kind } = SignInsService.entry(found, entryId);
    if (kind.oauth !== undefined) {
      await this.oauthTokens.revoke(kind.oauth, kind.label, found.widget.id, found.user.userId, entryId, entry.url);
    }
    const account = await this.signIns.remove(found.widget.id, found.user.userId, entryId);
    this.forget(signInSource(entry.url, found.user.userId, entryId));
    if (account !== undefined) {
      await this.links.removeMatching(found.user.userId, found.widget.id, SignInsService.linkedEntries(found, kind).map((linked) => linked.id), account);
    }
  }

  /** Starts an OAuth sign-in: the browser flow when there's a way back to Calomir, else the device flow. */
  private async startOAuth(found: Found, entry: ServiceEntry, label: string, spec: OAuthSpec): Promise<{ readonly shown: { readonly url?: string; readonly code?: string }; readonly pending: OAuthPending }> {
    const client = await this.oauthClient(found, entry, label);
    const publicUrl = (await this.emailSettings.view()).publicUrl;
    if (spec.authorizeUrl !== undefined && publicUrl !== "") {
      const state = randomBytes(24).toString("base64url");
      const { verifier, challenge } = pkcePair();
      const redirectUri = `${publicUrl}/api/oauth/callback`;
      return { shown: { url: authorizeAddress(spec, client, redirectUri, state, challenge) }, pending: { flow: "oauth-code", state, verifier, redirectUri } };
    }
    if (spec.deviceUrl === undefined) {
      throw new InvalidInputError(`An admin needs to set Calomir's public address (Settings → System → Email) so ${label} can send people back after they sign in.`);
    }
    const device = await new OAuth(this.http, label).startDevice(spec, client);
    return { shown: { url: device.url, code: device.userCode }, pending: { flow: "oauth-device", deviceCode: device.deviceCode, interval: device.interval, nextPollAt: Date.now() + device.interval * 1000 } };
  }

  /** Follows a device flow at the pace the provider asks for. */
  private async followDevice(found: Found, entry: ServiceEntry, kind: ServiceKind, flowId: string, pending: Extract<OAuthPending, { flow: "oauth-device" }>): Promise<FlowView> {
    if (Date.now() < pending.nextPollAt || kind.oauth === undefined) {
      return { flowId, status: "waiting" };
    }
    let result: OAuthTokens | "waiting" | "slower";
    try {
      result = await new OAuth(this.http, kind.label).pollDevice(kind.oauth, await this.oauthClient(found, entry, kind.label), pending.deviceCode);
    } catch (error: unknown) {
      this.flows.delete(flowId);
      throw error;
    }
    if (result === "waiting" || result === "slower") {
      pending.interval += result === "slower" ? 5 : 0;
      pending.nextPollAt = Date.now() + pending.interval * 1000;
      return { flowId, status: "waiting" };
    }
    this.flows.delete(flowId);
    await this.trySaveAndLink(found, entry, { type: "key", value: result.accessToken }, undefined, result);
    return { flowId, status: "done" };
  }

  private async oauthClient(found: Found, entry: ServiceEntry, label: string): Promise<OAuthClient> {
    const client = await this.oauthClients.clientFor(found.widget.id, entry.id);
    if (client === undefined) {
      throw new InvalidInputError(`An admin needs to register Calomir as an app with ${label} first, in this widget's settings.`);
    }
    return client;
  }

  /** Tries the credential at the admin's address (under a key of its own), saves it, then links who they are. */
  private async trySaveAndLink(found: Found, entry: ServiceEntry, credential: CredentialInput & { readonly type: "key" | "login" }, flowAccount?: string, oauth?: OAuthTokens): Promise<void> {
    const source = signInSource(entry.url, found.user.userId, entry.id);
    const decoded = decodeCredential(credential.type, encodeCredential(credential).plain, null, undefined, entry.name);
    const testKey = `sign-in-test#${source}#${randomUUID()}`;
    try {
      await this.tester.test(found.manifest, entry.kind, entry.url, decoded, testKey);
    } finally {
      this.sessions.forget(testKey);
    }
    await this.signIns.save(found.widget.id, found.user.userId, entry.id, entry.url, credential, oauth === undefined ? undefined : { ...(oauth.refreshToken === undefined ? {} : { refreshToken: oauth.refreshToken }), ...(oauth.expiresAt === undefined ? {} : { expiresAt: oauth.expiresAt }) });
    this.forget(source);
    await this.linkWhoTheyAre(found, entry, flowAccount);
  }

  /**
   * Asks the service who the person is (the manifest's `whoAmI` action; else the account a flow signed in) and links
   * that account on the widget's services of the kinds it names. A service that doesn't say leaves the sign-in
   * working, unlinked.
   */
  private async linkWhoTheyAre(found: Found, entry: ServiceEntry, flowAccount: string | undefined): Promise<void> {
    const kind = found.manifest.services[entry.kind];
    const whoAmI = kind?.whoAmI;
    if (kind === undefined || whoAmI === undefined) {
      return;
    }
    let account: unknown = flowAccount;
    if (whoAmI.action !== undefined && whoAmI.id !== undefined) {
      try {
        account = valueAt(await this.outbound.call("view", found.user, found.widget, whoAmI.action, entry.id, {}), whoAmI.id);
      } catch (error: unknown) {
        if (!(error instanceof AppError)) {
          throw error;
        }
      }
    }
    if ((typeof account !== "string" || account === "" || account.length > 255) && (typeof account !== "number" || !Number.isFinite(account))) {
      return;
    }
    const accountId = String(account);
    await this.signIns.setAccount(found.widget.id, found.user.userId, entry.id, accountId);
    for (const linked of SignInsService.linkedEntries(found, kind)) {
      await this.links.set(found.user.userId, found.widget.id, linked.id, accountId);
    }
  }

  private countTry(source: string): void {
    const now = Date.now();
    const recent = (this.tries.get(source) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= MAX_SIGN_IN_TRIES) {
      throw new TooManyRequestsError("Too many sign-in attempts. Wait a minute, then try again.");
    }
    this.tries.set(source, [...recent, now]);
  }

  private forget(source: string): void {
    this.sessions.forget(source);
    this.cache.forgetSource(source);
  }

  /** The signed-in viewer (not a visitor, not while previewing) and a widget they see. */
  private async viewer(principal: Principal, id: string): Promise<Found> {
    if (principal.kind !== "user" || principal.preview !== undefined) {
      throw new ForbiddenError(principal.kind === "user" ? "Stop previewing to change your own sign-ins." : "Sign in to Calomir first.");
    }
    const { widget, manifest } = await this.widgets.viewable(principal, id);
    return { widget, manifest, user: principal };
  }

  /** The widget's service entries whose kind each person signs in to themselves. */
  private static entries(manifest: WidgetManifest, widget: WidgetRecord): { readonly entry: ServiceEntry; readonly kind: ServiceKind }[] {
    return serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).flatMap((entry) => {
      const kind = manifest.services[entry.kind];
      return kind?.userSignIn === true ? [{ entry, kind }] : [];
    });
  }

  private static entry(found: Found, entryId: string): { readonly entry: ServiceEntry; readonly kind: ServiceKind } {
    const one = SignInsService.entries(found.manifest, found.widget).find((candidate) => candidate.entry.id === entryId);
    if (one === undefined) {
      throw new NotFoundError("This widget has no such service to sign in to.");
    }
    return one;
  }

  /** The widget's entries of the kinds a sign-in's account is linked on. */
  private static linkedEntries(found: Found, kind: ServiceKind): ServiceEntry[] {
    const kinds = kind.whoAmI?.linkKinds ?? [];
    return serviceEntriesOf(found.manifest, OutboundCallService.settingsOf(found.manifest, found.widget)).filter((candidate) => kinds.includes(candidate.kind));
  }
}
