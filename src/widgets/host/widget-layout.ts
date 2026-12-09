/**
 * Purpose: How a widget sits on Home: the manifest's `ui` block and the size a placement ends up with.
 * Responsibilities: The `ui` schema (entry page, starting height, width request, width chosen by a setting, height
 *                   cap) and its cross-checks against the manifest's settings; the width a widget asks for with its
 *                   settings; and a placement's layout once the admin's overrides are applied.
 * Public APIs: WIDGET_WIDTHS, WidgetWidth, widgetWidthSchema, MAX_HEIGHT_MIN, MAX_HEIGHT_MAX, widgetUiSchema,
 *              WidgetUi, checkWidgetUi, widgetWidthOf, placementLayout, PlacementLayout
 * Dependencies: zod
 * Notes: A width is a request: the board caps it at the columns that fit (one on a phone). `wide: true` is the
 *        older spelling of `width: "full"`, kept so published widgets keep working. The height cap is where a widget
 *        scrolls inside its card (desktop, tablet) or folds behind "Show more" (phone).
 */
import { z } from "zod";

/** How wide a widget would like to be on Home: one column, two, or the whole row. */
export const WIDGET_WIDTHS = ["normal", "wide", "full"] as const;
export type WidgetWidth = (typeof WIDGET_WIDTHS)[number];
export const widgetWidthSchema = z.enum(WIDGET_WIDTHS);
/** Heights (px) a widget's frame may be capped at, by its manifest or the admin. */
export const MAX_HEIGHT_MIN = 120;
export const MAX_HEIGHT_MAX = 4000;

/** A setting key, as the manifest spells them. */
const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);

export const widgetUiSchema = z.object({
  entry: z.string().regex(/^[A-Za-z0-9_-]+\.html$/),
  minHeight: z.number().int().min(40).max(2000).default(160),
  /** Older spelling of `width: "full"`. */
  wide: z.boolean().optional(),
  width: widgetWidthSchema.optional(),
  /** The width per option of one choice setting (a calendar: month full, agenda normal); unlisted options use `width`. */
  widthBy: z.object({ setting: key, widths: z.record(z.string().min(1).max(40), widgetWidthSchema) }).strict().optional(),
  maxHeight: z.number().int().min(MAX_HEIGHT_MIN).max(MAX_HEIGHT_MAX).optional(),
}).strict();
export type WidgetUi = z.infer<typeof widgetUiSchema>;

/** The `ui` block's checks against the manifest's settings. */
export function checkWidgetUi(ui: WidgetUi, settings: readonly { readonly key: string; readonly type: string; readonly options?: readonly string[] }[], issue: (message: string) => void): void {
  if (ui.wide !== undefined && ui.width !== undefined) {
    issue("Give the widget's width once: \"width\" (\"wide\": true is its older spelling).");
  }
  if (ui.maxHeight !== undefined && ui.maxHeight < ui.minHeight) {
    issue("The widget's maxHeight can't be below its minHeight.");
  }
  const by = ui.widthBy;
  if (by !== undefined) {
    const field = settings.find((candidate) => candidate.key === by.setting);
    if (field?.type !== "enum") {
      issue(`ui.widthBy names setting "${by.setting}", which must be a choice (enum) setting.`);
    } else {
      for (const option of Object.keys(by.widths).filter((candidate) => !(field.options ?? []).includes(candidate))) {
        issue(`ui.widthBy gives a width for "${option}", which isn't one of setting "${by.setting}"'s options.`);
      }
    }
  }
}

/** The width a widget asks for with these settings: its widthBy choice, else its width ("wide": true means full). */
export function widgetWidthOf(ui: WidgetUi, settings: Readonly<Record<string, unknown>>): WidgetWidth {
  const chosen = ui.widthBy === undefined ? undefined : settings[ui.widthBy.setting];
  const picked = ui.widthBy !== undefined && typeof chosen === "string" ? ui.widthBy.widths[chosen] : undefined;
  return picked ?? ui.width ?? (ui.wide === true ? "full" : "normal");
}

export interface PlacementLayout {
  readonly width: WidgetWidth;
  /** Where the frame stops growing (px), or null for its full height. */
  readonly maxHeight: number | null;
}

/** A placement's layout: the admin's width and height where set, else what the manifest asks for. */
export function placementLayout(ui: WidgetUi, settings: Readonly<Record<string, unknown>>, overrides: { readonly width: WidgetWidth | null; readonly maxHeight: number | null }): PlacementLayout {
  return { width: overrides.width ?? widgetWidthOf(ui, settings), maxHeight: overrides.maxHeight ?? ui.maxHeight ?? null };
}
