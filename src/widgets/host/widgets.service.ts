/**
 * Purpose: The widgets a viewer sees, and running their actions.
 * Responsibilities: List the widgets visible to a principal (enabled, allowed by their groups, package approved);
 *                   build a widget's start-up payload (non-secret settings, service entries without addresses or
 *                   secrets, read-only for guests); run an action for the viewer through OutboundCallService.
 * Public APIs: WidgetsService, WidgetSummary, WidgetStart
 * Dependencies: @nestjs/common, ../../permissions, ./widget-store, ./widget-packages.service, ./outbound-call.service,
 *               ./widget-manifest, ./widget-visibility
 * Notes: The start-up payload is what an untrusted widget gets: no secret ids, no service addresses, nothing the
 *        viewer couldn't see on screen. Widgets whose package isn't approved are left out rather than failing.
 */
import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, NotFoundError } from "../../errors/app-errors.js";
import { PermissionResolver } from "../../permissions/permission-resolver.js";
import type { Principal } from "../../permissions/principal.js";
import { allowedLink } from "./widget-links.js";
import { isItemVisible } from "../../menu/menu-filter.js";
import { menuLinkFor, type MenuLinkTarget } from "../../menu/menu-links.js";
import { MenuStore } from "../../menu/menu-store.js";
import { OutboundCallService, type CallInput } from "./outbound-call.service.js";
import { serviceEntriesOf, type WidgetManifest } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import { WidgetStore, type WidgetRecord } from "./widget-store.js";
import { canWrite, isWidgetVisible } from "./widget-visibility.js";

export interface WidgetSummary {
  readonly id: string;
  readonly title: string;
  readonly package: string;
  /** Where the sandboxed UI loads from. */
  readonly ui: string;
  readonly minHeight: number;
  /** Takes the board's full width (the manifest asks for it, e.g. a calendar's month grid). */
  readonly wide: boolean;
}

export interface WidgetStart {
  readonly widget: { readonly id: string; readonly title: string };
  /** Plain settings only (numbers, booleans, text, choices). */
  readonly settings: Readonly<Record<string, string | number | boolean>>;
  /** The widget's services, by id, name and kind only. */
  readonly services: readonly { readonly id: string; readonly name: string; readonly kind: string }[];
  /** True unless the viewer may change data (a write group, never a guest): the widget hides such controls. The server refuses them anyway. */
  readonly readonly: boolean;
  /** Whether this viewer can keep per-user storage here (the manifest declares it; signed-in viewers only). */
  readonly storage: boolean;
}

@Injectable()
export class WidgetsService {
  public constructor(
    @Inject(WidgetStore) private readonly store: WidgetStore,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(OutboundCallService) private readonly outbound: OutboundCallService,
    @Inject(MenuStore) private readonly menu: MenuStore,
  ) {}

  public async visible(principal: Principal): Promise<WidgetSummary[]> {
    const groups = await this.permissions.audienceOf(principal);
    const result: WidgetSummary[] = [];
    for (const widget of (await this.store.all()).filter((candidate) => isWidgetVisible(candidate, groups))) {
      const manifest = await this.approved(widget);
      if (manifest !== undefined) {
        result.push({
          id: widget.id, title: widget.title, package: manifest.id, minHeight: manifest.ui.minHeight, wide: manifest.ui.wide,
          ui: `/api/widget-ui/${encodeURIComponent(manifest.id)}/${encodeURIComponent(manifest.version)}/${manifest.ui.entry}`,
        });
      }
    }
    return result;
  }

  public async start(principal: Principal, id: string): Promise<WidgetStart> {
    const { widget, manifest } = await this.require(principal, id);
    const settings = OutboundCallService.settingsOf(manifest, widget);
    const plain: Record<string, string | number | boolean> = {};
    const services: WidgetStart["services"] = serviceEntriesOf(manifest, settings).map((entry) => ({ id: entry.id, name: entry.name, kind: entry.kind }));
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
