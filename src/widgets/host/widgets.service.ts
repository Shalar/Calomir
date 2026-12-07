/**
 * Purpose: The widgets a viewer sees, and running their actions.
 * Responsibilities: List the widgets visible to a principal (enabled, allowed by their groups, package approved);
 *                   build a widget's start-up payload (non-secret settings, service entries without addresses or
 *                   secrets, read-only for guests); run an action for the viewer through OutboundCallService; the
 *                   viewer's own sources and their own sign-ins to services each person signs in to (tried first).
 * Public APIs: WidgetsService, WidgetSummary, WidgetStart, OwnSourcesView, SignInsView
 * Dependencies: @nestjs/common, ../../permissions, ./widget-store, ./widget-packages.service, ./outbound-call.service,
 *               ./widget-manifest, ./widget-visibility, ./service-tester (own sources and sign-ins are tried before
 *               saving), ./user-sign-ins.service, ./service-sessions, ./response-cache
 * Notes: The start-up payload is what an untrusted widget gets: no secret ids, no service addresses, nothing the
 *        viewer couldn't see on screen. Widgets whose package isn't approved are left out rather than failing.
 */
import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { ForbiddenError, InvalidInputError, NotFoundError, TooManyRequestsError } from "../../errors/app-errors.js";
import { PermissionResolver } from "../../permissions/permission-resolver.js";
import type { Principal } from "../../permissions/principal.js";
import { allowedLink } from "./widget-links.js";
import { ServiceTester } from "./service-tester.js";
import { PersonalSourcesService, type NewOwnSource, type OwnSource } from "./personal-sources.service.js";
import { isItemVisible } from "../../menu/menu-filter.js";
import { menuLinkFor, type MenuLinkTarget } from "../../menu/menu-links.js";
import { MenuStore } from "../../menu/menu-store.js";
import { OutboundCallService, type CallInput } from "./outbound-call.service.js";
import { personalOf, serviceEntriesOf, type SecretSpec, type ServiceEntry, type ServiceKind, type WidgetManifest } from "./widget-manifest.js";
import { ResponseCache } from "./response-cache.js";
import { ServiceSessions } from "./service-sessions.js";
import { signInSource, UserSignInsService } from "./user-sign-ins.service.js";
import { decodeCredential, encodeCredential } from "../../secrets/credential-codec.js";
import type { CredentialInput } from "../../secrets/secret-schemas.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import { WidgetStore, type WidgetRecord } from "./widget-store.js";
import { canAddSources, canWrite, isWidgetVisible } from "./widget-visibility.js";

export interface WidgetSummary {
  readonly id: string;
  readonly title: string;
  readonly package: string;
  /** Where the sandboxed UI loads from. */
  readonly ui: string;
  readonly minHeight: number;
  /** Takes the board's full width (the manifest asks for it, e.g. a calendar's month grid). */
  readonly wide: boolean;
  /** Whether to offer "Your sources": the viewer may add their own here, or has some (or an admin's removal notice). */
  readonly ownSources: boolean;
  /** Whether to offer "Sign in": the widget has services each person signs in to themselves (signed-in viewers only). */
  readonly signIn: boolean;
}

/** What the Sign in dialog shows: each service the viewer signs in to themselves, and whether they have. */
export interface SignInsView {
  readonly services: readonly { readonly entryId: string; readonly name: string; readonly label: string; readonly secret: SecretSpec; readonly signedIn: boolean }[];
}

/** What "Your sources" shows: the viewer's own, whether they may add more, and the kinds they may add. */
export interface OwnSourcesView {
  readonly sources: readonly OwnSource[];
  readonly canAdd: boolean;
  readonly max: number;
  readonly kinds: readonly { readonly kind: string; readonly label: string; readonly secret: SecretSpec }[];
}

export interface WidgetStart {
  readonly widget: { readonly id: string; readonly title: string };
  /** Plain settings only (numbers, booleans, text, choices). */
  readonly settings: Readonly<Record<string, string | number | boolean>>;
  /** The widget's services, by id, name and kind only. */
  readonly services: readonly { readonly id: string; readonly name: string; readonly kind: string; readonly personal?: boolean; readonly signIn?: "needed" | "done" }[];
  /** True unless the viewer may change data (a write group, never a guest): the widget hides such controls. The server refuses them anyway. */
  readonly readonly: boolean;
  /** Whether this viewer can keep per-user storage here (the manifest declares it; signed-in viewers only). */
  readonly storage: boolean;
}

/** Sign-in tries a person may make per service entry and minute. */
const MAX_SIGN_IN_TRIES = 5;

@Injectable()
export class WidgetsService {
  private readonly signInTries = new Map<string, number[]>();

  public constructor(
    @Inject(WidgetStore) private readonly store: WidgetStore,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(OutboundCallService) private readonly outbound: OutboundCallService,
    @Inject(MenuStore) private readonly menu: MenuStore,
    @Inject(PersonalSourcesService) private readonly personal: PersonalSourcesService,
    @Inject(ServiceTester) private readonly tester: ServiceTester,
    @Inject(UserSignInsService) private readonly signIns: UserSignInsService,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
    @Inject(ResponseCache) private readonly cache: ResponseCache,
  ) {}

  public async visible(principal: Principal): Promise<WidgetSummary[]> {
    const groups = await this.permissions.audienceOf(principal);
    const result: WidgetSummary[] = [];
    const owned = principal.kind === "user" ? await this.personal.widgetsWithSources(principal.userId) : new Set<string>();
    for (const widget of (await this.store.all()).filter((candidate) => isWidgetVisible(candidate, groups))) {
      const manifest = await this.approved(widget);
      if (manifest !== undefined) {
        result.push({
          id: widget.id, title: widget.title, package: manifest.id, minHeight: manifest.ui.minHeight, wide: manifest.ui.wide,
          ui: `/api/widget-ui/${encodeURIComponent(manifest.id)}/${encodeURIComponent(manifest.version)}/${manifest.ui.entry}`,
          ownSources: owned.has(widget.id) || (personalOf(manifest) !== undefined && canAddSources(widget, groups, principal.kind === "guest")),
          signIn: principal.kind === "user" && WidgetsService.signInEntries(manifest, widget).length > 0,
        });
      }
    }
    return result;
  }

  public async start(principal: Principal, id: string): Promise<WidgetStart> {
    const { widget, manifest } = await this.require(principal, id);
    const settings = OutboundCallService.settingsOf(manifest, widget);
    const plain: Record<string, string | number | boolean> = {};
    const signedIn = principal.kind === "user" ? await this.signIns.signedIn(widget.id, principal.userId) : new Set<string>();
    const services: WidgetStart["services"] = [
      // A service each person signs in to says whether this viewer has, so the widget can say "Sign in" instead of failing.
      ...serviceEntriesOf(manifest, settings).map((entry) => ({ id: entry.id, name: entry.name, kind: entry.kind,
        ...(manifest.services[entry.kind]?.userSignIn === true ? { signIn: signedIn.has(entry.id) ? "done" as const : "needed" as const } : {}) })),
      // The viewer's own sources, marked as theirs.
      ...(principal.kind === "user" ? (await this.personal.entries(widget, principal.userId)).map((entry) => ({ id: entry.id, name: entry.name, kind: entry.kind, personal: true })) : []),
    ];
    for (const field of manifest.settings) {
      const value = settings[field.key];
      if (field.type === "services") {
        continue;
      } else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        plain[field.key] = value;
      }
    }
    const groups = await this.permissions.audienceOf(principal);
    return {
      widget: { id: widget.id, title: widget.title }, settings: plain, services, readonly: !canWrite(widget, groups, principal.kind === "guest"),
      storage: principal.kind === "user" && manifest.storage !== undefined && widget.storagePerUser !== null,
    };
  }

  public async run(principal: Principal, id: string, action: string, service: string, input: CallInput): Promise<unknown> {
    const { widget } = await this.require(principal, id);
    return this.outbound.call("view", principal, widget, action, service, input);
  }

  /**
   * Where a link this widget asks to open goes, if it may open it at all (its services' origins or its declared links):
   * the link itself, or, when it's on a menu app the viewer has (by its address or ping address), that app's public
   * address and the item to open it in.
   */
  public async link(principal: Principal, id: string, link: string): Promise<MenuLinkTarget> {
    const { widget, manifest } = await this.require(principal, id);
    const allowed = allowedLink(manifest, serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)), link);
    if (allowed === undefined) {
      throw new ForbiddenError(`The ${manifest.title} widget can't open that link.`);
    }
    const audience = await this.permissions.audienceOf(principal);
    const visible = (await this.menu.snapshot()).entries.filter((entry) => isItemVisible(entry, audience));
    return menuLinkFor(visible, allowed);
  }

  /** The Sign in dialog: the services the viewer signs in to themselves, and whether they have. */
  public async signInsOf(principal: Principal, id: string): Promise<SignInsView> {
    const { widget, manifest, userId } = await this.ownSourcesOf(principal, id);
    const signedIn = await this.signIns.signedIn(widget.id, userId);
    return {
      services: WidgetsService.signInEntries(manifest, widget).map(({ entry, kind }) => ({
        entryId: entry.id, name: entry.name, label: kind.label, secret: kind.secret, signedIn: signedIn.has(entry.id),
      })),
    };
  }

  /** Signs the viewer in to one of the widget's services: tried first, saved only if it works. */
  public async signIn(principal: Principal, id: string, entryId: string, credential: CredentialInput): Promise<void> {
    const { widget, manifest, userId } = await this.ownSourcesOf(principal, id);
    const found = WidgetsService.signInEntries(manifest, widget).find((candidate) => candidate.entry.id === entryId);
    if (found === undefined) {
      throw new NotFoundError("This widget has no such service to sign in to.");
    }
    if (credential.type !== found.kind.secret.type || credential.type === "template") {
      throw new InvalidInputError("That isn't the kind of sign-in this service takes.", [], [{ path: "credential", code: "invalid" }]);
    }
    const source = signInSource(found.entry.url, userId, entryId);
    // A few tries a minute, so the dialog can't be used to guess a password (or get the account locked).
    const now = Date.now();
    const tries = (this.signInTries.get(source) ?? []).filter((at) => now - at < 60_000);
    if (tries.length >= MAX_SIGN_IN_TRIES) {
      throw new TooManyRequestsError("Too many sign-in attempts. Wait a minute, then try again.");
    }
    this.signInTries.set(source, [...tries, now]);
    const decoded = decodeCredential(credential.type, encodeCredential(credential).plain, null, undefined, found.entry.name);
    // Tried at the admin's address only, under a key of its own (forgotten after), so it never disturbs the saved one.
    const testKey = `sign-in-test#${source}#${randomUUID()}`;
    try {
      await this.tester.test(manifest, found.entry.kind, found.entry.url, decoded, testKey);
    } finally {
      this.sessions.forget(testKey);
    }
    await this.signIns.save(widget.id, userId, entryId, credential);
    this.forget(source);
  }

  /** Signs the viewer out of one of the widget's services: their sign-in, session and cached answers are gone. */
  public async signOut(principal: Principal, id: string, entryId: string): Promise<void> {
    const { widget, manifest, userId } = await this.ownSourcesOf(principal, id);
    await this.signIns.remove(widget.id, userId, entryId);
    const found = WidgetsService.signInEntries(manifest, widget).find((candidate) => candidate.entry.id === entryId);
    if (found !== undefined) {
      this.forget(signInSource(found.entry.url, userId, entryId));
    }
  }

  private forget(source: string): void {
    this.sessions.forget(source);
    this.cache.forgetSource(source);
  }

  /** The widget's service entries whose kind each person signs in to themselves. */
  private static signInEntries(manifest: WidgetManifest, widget: WidgetRecord): { readonly entry: ServiceEntry; readonly kind: ServiceKind }[] {
    return serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).flatMap((entry) => {
      const kind = manifest.services[entry.kind];
      return kind?.userSignIn === true ? [{ entry, kind }] : [];
    });
  }

  /** "Your sources" for the signed-in viewer: their own, and what they may add. */
  public async ownSources(principal: Principal, id: string): Promise<OwnSourcesView> {
    const { widget, manifest, userId } = await this.ownSourcesOf(principal, id);
    const rules = personalOf(manifest);
    const groups = await this.permissions.audienceOf(principal);
    return {
      sources: await this.personal.list(widget.id, userId),
      canAdd: rules !== undefined && canAddSources(widget, groups, false),
      max: Math.min(rules?.max ?? 0, widget.personalMax ?? rules?.max ?? 0),
      kinds: (rules?.kinds ?? []).flatMap((kind) => {
        const service = manifest.services[kind];
        return service === undefined ? [] : [{ kind, label: service.label, secret: service.secret }];
      }),
    };
  }

  /** Adds a source of the viewer's own, if they may. */
  public async addOwnSource(principal: Principal, id: string, input: NewOwnSource): Promise<string> {
    const { widget, manifest, userId } = await this.ownSourcesOf(principal, id);
    const rules = personalOf(manifest);
    if (rules === undefined || !canAddSources(widget, await this.permissions.audienceOf(principal), false)) {
      throw new ForbiddenError("You can't add sources of your own to this widget.");
    }
    const kind = rules.kinds.includes(input.kind) ? manifest.services[input.kind] : undefined;
    if (kind === undefined) {
      throw new InvalidInputError("You can't add that kind of source here.", [], [{ path: "kind", code: "invalid" }]);
    }
    // Like every new secret, a source is tried before it's saved (and on public addresses only, unless allowed).
    const prepared = await this.personal.prepare(widget, kind.secret, input);
    await this.tester.test(manifest, input.kind, prepared.url, prepared.credential, `own-source-test#${userId}#${prepared.url}`, prepared.publicOnly);
    return this.personal.add(widget, userId, Math.min(rules.max, widget.personalMax ?? rules.max), input, prepared.url);
  }

  /** Removes one of the viewer's own sources, or dismisses an admin's removal of one. */
  public async removeOwnSource(principal: Principal, id: string, sourceId: string): Promise<void> {
    const { widget, userId } = await this.ownSourcesOf(principal, id);
    await this.personal.remove(widget.id, userId, sourceId);
  }

  private async ownSourcesOf(principal: Principal, id: string): Promise<{ readonly widget: WidgetRecord; readonly manifest: WidgetManifest; readonly userId: string }> {
    const { widget, manifest } = await this.require(principal, id);
    if (principal.kind !== "user" || principal.preview !== undefined) {
      throw new ForbiddenError(principal.kind === "user" ? "Stop previewing to change your own sources and sign-ins." : "Sign in to add sources of your own.");
    }
    return { widget, manifest, userId: principal.userId };
  }

  /** The signed-in viewer's id, if they may keep storage in this widget (they see it, and it has storage). */
  public async storageUser(principal: Principal, id: string): Promise<string> {
    const { widget, manifest } = await this.require(principal, id);
    if (principal.kind !== "user") {
      throw new ForbiddenError("Sign in to save anything in a widget.");
    }
    if (manifest.storage === undefined || widget.storagePerUser === null) {
      throw new ForbiddenError(`The ${manifest.title} widget has no storage.`);
    }
    return principal.userId;
  }

  private async require(principal: Principal, id: string): Promise<{ readonly widget: WidgetRecord; readonly manifest: WidgetManifest }> {
    const widget = await this.store.get(id).catch(() => undefined);
    const groups = await this.permissions.audienceOf(principal);
    const manifest = widget === undefined || !isWidgetVisible(widget, groups) ? undefined : await this.approved(widget);
    if (widget === undefined || manifest === undefined) {
      throw new NotFoundError("Widget not found.");
    }
    return { widget, manifest };
  }

  private async approved(widget: WidgetRecord): Promise<WidgetManifest | undefined> {
    try {
      return await this.packages.approvedManifest(widget.type);
    } catch {
      return undefined;
    }
  }
}
