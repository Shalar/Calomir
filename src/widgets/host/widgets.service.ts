/**
 * Purpose: The widgets a viewer sees, and running their actions.
 * Responsibilities: List the widgets visible to a principal (enabled, allowed by their groups, package approved);
 *                   build a widget's start-up payload (non-secret settings, service entries without addresses or
 *                   secrets, read-only for guests); run an action for the viewer through OutboundCallService; check a
 *                   live stream the viewer asks to watch; the viewer's own sources (tried first). The Sign in dialog's
 *                   work is in ./sign-ins.service.
 * Public APIs: WidgetsService, WidgetSummary, WidgetStart, OwnSourcesView
 * Dependencies: @nestjs/common, ../../permissions, ./widget-store, ./widget-packages.service, ./outbound-call.service,
 *               ./widget-manifest, ./widget-visibility, ./service-tester (own sources are tried before saving),
 *               ./user-sign-ins.service (which services a viewer has signed in to)
 * Notes: The start-up payload is what an untrusted widget gets: no secret ids, no service addresses, nothing the
 *        viewer couldn't see on screen. Widgets whose package isn't approved are left out rather than failing.
 */
import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, InvalidInputError, NotFoundError } from "../../errors/app-errors.js";
import { PermissionResolver } from "../../permissions/permission-resolver.js";
import type { Principal } from "../../permissions/principal.js";
import { allowedLink } from "./widget-links.js";
import { ServiceTester } from "./service-tester.js";
import { PersonalSourcesService, type NewOwnSource, type OwnSource } from "./personal-sources.service.js";
import { isItemVisible } from "../../menu/menu-filter.js";
import { menuLinkFor, type MenuLinkTarget } from "../../menu/menu-links.js";
import { MenuStore } from "../../menu/menu-store.js";
import { OutboundCallService, type CallInput } from "./outbound-call.service.js";
import { personalOf, serviceEntriesOf, type SecretSpec, type ServiceEntry, type WidgetManifest } from "./widget-manifest.js";
import type { WidgetStream } from "./widget-streams.js";
import { UserSignInsService, type SignInState } from "./user-sign-ins.service.js";
import { placementLayout, type WidgetWidth } from "./widget-layout.js";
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
  /** How wide it would like to be (the admin's choice, else the manifest's); the board caps it at the columns that fit. */
  readonly width: WidgetWidth;
  /** Where its frame stops growing (px): it scrolls inside (desktop) or folds behind "Show more" (phone). Null: full height. */
  readonly maxHeight: number | null;
  /** Whether to offer "Your sources": the viewer may add their own here, or has some (or an admin's removal notice). */
  readonly ownSources: boolean;
  /** Whether to offer "Sign in": the widget has services each person signs in to themselves (signed-in viewers only). */
  readonly signIn: boolean;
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
  /** The widget's shared storage, if it has some: everyone who sees it reads, those who may change data write. */
  readonly sharedStorage?: "read" | "write";
}

@Injectable()
export class WidgetsService {

  public constructor(
    @Inject(WidgetStore) private readonly store: WidgetStore,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(OutboundCallService) private readonly outbound: OutboundCallService,
    @Inject(MenuStore) private readonly menu: MenuStore,
    @Inject(PersonalSourcesService) private readonly personal: PersonalSourcesService,
    @Inject(ServiceTester) private readonly tester: ServiceTester,
    @Inject(UserSignInsService) private readonly signIns: UserSignInsService,
  ) {}

  public async visible(principal: Principal): Promise<WidgetSummary[]> {
    const groups = await this.permissions.audienceOf(principal);
    const result: WidgetSummary[] = [];
    const owned = principal.kind === "user" ? await this.personal.widgetsWithSources(principal.userId) : new Set<string>();
    for (const widget of (await this.store.all()).filter((candidate) => isWidgetVisible(candidate, groups))) {
      const manifest = await this.approved(widget);
      if (manifest !== undefined) {
        result.push({
          id: widget.id, title: widget.title, package: manifest.id, minHeight: manifest.ui.minHeight,
          ...placementLayout(manifest.ui, OutboundCallService.settingsOf(manifest, widget), widget),
          ui: `/api/widget-ui/${encodeURIComponent(manifest.id)}/${encodeURIComponent(manifest.version)}/${manifest.ui.entry}`,
          ownSources: owned.has(widget.id) || (personalOf(manifest) !== undefined && canAddSources(widget, groups, principal.kind === "guest")),
          signIn: principal.kind === "user" && serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).some((entry) => manifest.services[entry.kind]?.userSignIn === true),
        });
      }
    }
    return result;
  }

  public async start(principal: Principal, id: string): Promise<WidgetStart> {
    const { widget, manifest } = await this.require(principal, id);
    const settings = OutboundCallService.settingsOf(manifest, widget);
    const plain: Record<string, string | number | boolean> = {};
    const entries = serviceEntriesOf(manifest, settings);
    const signedIn = principal.kind === "user" ? await this.signIns.signedIn(widget.id, principal.userId, new Map(entries.map((entry) => [entry.id, entry.url]))) : new Map<string, SignInState>();
    const services: WidgetStart["services"] = [
      // A service each person signs in to says whether this viewer has, so the widget can say "Sign in" instead of failing.
      // One signed in at an address the entry no longer has must sign in again: "needed".
      ...entries.map((entry) => ({ id: entry.id, name: entry.name, kind: entry.kind,
        ...(manifest.services[entry.kind]?.userSignIn === true ? { signIn: signedIn.get(entry.id) === "done" ? "done" as const : "needed" as const } : {}) })),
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
      ...(manifest.sharedStorage === undefined ? {} : { sharedStorage: canWrite(widget, groups, principal.kind === "guest") && principal.kind === "user" ? "write" as const : "read" as const }),
    };
  }

  public async run(principal: Principal, id: string, action: string, service: string, input: CallInput): Promise<unknown> {
    const { widget } = await this.require(principal, id);
    return this.outbound.call("view", principal, widget, action, service, input);
  }

  /** A widget the viewer sees, to report something about (its frame stopped). */
  public async reportable(principal: Principal, id: string): Promise<WidgetRecord> {
    return (await this.require(principal, id)).widget;
  }

  /**
   * A live stream of a widget the viewer sees, on one of its admin's service entries (people's own sources and
   * services they sign in to themselves have none): what the stream's watcher may hear about.
   */
  public async liveStream(principal: Principal, id: string, streamName: string, entryId: string): Promise<{ readonly widget: WidgetRecord; readonly manifest: WidgetManifest; readonly stream: WidgetStream; readonly entry: ServiceEntry }> {
    const { widget, manifest } = await this.require(principal, id);
    const stream = manifest.streams.find((candidate) => candidate.name === streamName);
    const entry = serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).find((candidate) => candidate.id === entryId);
    if (stream === undefined || entry?.kind !== stream.service) {
      throw new NotFoundError("That live stream isn't one of this widget's.");
    }
    return { widget, manifest, stream, entry };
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

  /** The widget and its manifest, if the viewer sees it (for the Sign in dialog). */
  public async viewable(principal: Principal, id: string): Promise<{ readonly widget: WidgetRecord; readonly manifest: WidgetManifest }> {
    return this.require(principal, id);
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

  /**
   * The widget's shared storage for this viewer: its size, and (to write) who they are. Anyone who sees the widget
   * reads it; only a signed-in viewer who may change data writes it.
   */
  public async sharedStorage(principal: Principal, id: string, write: boolean): Promise<{ readonly size: number; readonly userId?: string }> {
    const { widget, manifest } = await this.require(principal, id);
    if (manifest.sharedStorage === undefined) {
      throw new ForbiddenError(`The ${manifest.title} widget has no shared storage.`);
    }
    if (!write) {
      return { size: manifest.sharedStorage.size };
    }
    if (principal.kind !== "user" || principal.preview !== undefined || !canWrite(widget, await this.permissions.audienceOf(principal), false)) {
      throw new ForbiddenError("You can look at this widget, but not change what it keeps for everyone.");
    }
    return { size: manifest.sharedStorage.size, userId: principal.userId };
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
