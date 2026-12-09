/**
 * Purpose: Reads widgets with their group rules.
 * Responsibilities: Load every widget (sorted by position) or one widget, each with its allowed and denied groups.
 * Public APIs: WidgetStore, WidgetRecord
 * Dependencies: @nestjs/common, ../../db
 * Notes: Positions are fractional-index keys, compared by code unit in code (never ORDER BY), as for the menu.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { Widget, WidgetGroup, WidgetUser } from "../../db/entities/index.js";
import { NotFoundError } from "../../errors/app-errors.js";
import { WIDGET_WIDTHS, type WidgetWidth } from "./widget-layout.js";

export interface WidgetRecord {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly position: string;
  readonly settings: unknown;
  readonly version: number;
  /** Groups that may see the widget (read only, or more if also in writeGroups). */
  readonly allowGroups: readonly string[];
  /** Allowed groups that may also use its actions that change data. Never Guest. */
  readonly writeGroups: readonly string[];
  /** Individual users who may see it, and those of them who may also change data. */
  readonly allowUsers: readonly string[];
  readonly writeUsers: readonly string[];
  /** Storage caps in bytes: per user (null without storage) and in total (null: unlimited). */
  readonly storagePerUser: number | null;
  readonly storageTotal: number | null;
  /** Who may add their own sources (beside seeing it). */
  readonly sourceGroups: readonly string[];
  readonly sourceUsers: readonly string[];
  /** Own sources per person (null: the manifest's maximum), and internal origins they may use. */
  readonly personalMax: number | null;
  readonly personalOrigins: readonly string[];
  /** The admin's width and height cap on Home (null: what the manifest asks for). */
  readonly width: WidgetWidth | null;
  readonly maxHeight: number | null;
}

@Injectable()
export class WidgetStore {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  /** Pass `em` to read inside a transaction. */
  public async all(em: Em = this.database.fork()): Promise<WidgetRecord[]> {
    const [widgets, rules, userRules] = await Promise.all([em.find(Widget, {}), em.find(WidgetGroup, {}), em.find(WidgetUser, {})]);
    return widgets
      .map((widget) => WidgetStore.record(widget, rules.filter((rule) => rule.widget === widget.id), userRules.filter((rule) => rule.widget === widget.id)))
      .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  }

  public async get(id: string, em: Em = this.database.fork()): Promise<WidgetRecord> {
    const widget = await em.findOne(Widget, { id });
    if (widget === null) {
      throw new NotFoundError("Widget not found.");
    }
    return WidgetStore.record(widget, await em.find(WidgetGroup, { widget: id }), await em.find(WidgetUser, { widget: id }));
  }

  private static record(widget: Widget, rules: readonly WidgetGroup[], userRules: readonly WidgetUser[]): WidgetRecord {
    return {
      id: widget.id, type: widget.type, title: widget.title, enabled: widget.enabled, position: widget.position,
      settings: widget.settings, version: widget.version,
      allowGroups: rules.map((rule) => rule.group),
      writeGroups: rules.filter((rule) => rule.rule === "write").map((rule) => rule.group),
      allowUsers: userRules.map((rule) => rule.user),
      writeUsers: userRules.filter((rule) => rule.rule === "write").map((rule) => rule.user),
      storagePerUser: widget.storagePerUser ?? null, storageTotal: widget.storageTotal ?? null,
      sourceGroups: rules.filter((rule) => rule.sources).map((rule) => rule.group),
      sourceUsers: userRules.filter((rule) => rule.sources).map((rule) => rule.user),
      personalMax: widget.personalMax ?? null, personalOrigins: widget.personalOrigins ?? [],
      width: WIDGET_WIDTHS.find((width) => width === widget.width) ?? null, maxHeight: widget.maxHeight ?? null,
    };
  }
}
