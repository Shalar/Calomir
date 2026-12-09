/**
 * Purpose: Unit tests for how widgets ask for room on Home: the manifest's ui block and a placement's layout.
 * Responsibilities: width, widthBy (checked against a choice setting) and maxHeight are accepted and checked; "wide":
 *                   true still means full width; the admin's width and height win over the manifest's.
 * Dependencies: vitest, ../../src/widgets/host/widget-manifest, ../../src/widgets/host/widget-layout, ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { placementLayout, widgetWidthOf } from "../../src/widgets/host/widget-layout.js";
import { widgetManifestSchema, type WidgetManifest } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

const withUi = (ui: Record<string, unknown>): ReturnType<typeof widgetManifestSchema.safeParse> => {
  const base = calendarManifest() as unknown as { ui: Record<string, unknown> };
  return widgetManifestSchema.safeParse({ ...base, ui: { entry: "index.html", minHeight: 220, ...ui } });
};
const parsed = (ui: Record<string, unknown>): WidgetManifest => {
  const result = withUi(ui);
  if (!result.success) {
    throw new Error(result.error.message);
  }
  return result.data;
};
const messages = (ui: Record<string, unknown>): string => {
  const result = withUi(ui);
  return result.success ? "" : result.error.issues.map((issue) => issue.message).join(" | ");
};

describe("widget layout", () => {
  it("asks for one column unless the manifest says otherwise, and reads the older wide flag as full width", () => {
    expect(widgetWidthOf(parsed({}).ui, {})).toBe("normal");
    expect(widgetWidthOf(parsed({ wide: true }).ui, {})).toBe("full");
    expect(widgetWidthOf(parsed({ wide: false }).ui, {})).toBe("normal");
    expect(widgetWidthOf(parsed({ width: "wide" }).ui, {})).toBe("wide");
  });

  it("picks the width from a choice setting, falling back to width for options it doesn't list", () => {
    const { ui } = parsed({ width: "full", widthBy: { setting: "view", widths: { list: "normal" } } });
    expect(widgetWidthOf(ui, { view: "list" })).toBe("normal");
    expect(widgetWidthOf(ui, { view: "month" })).toBe("full");
    expect(widgetWidthOf(ui, {})).toBe("full");
  });

  it("refuses a width given twice, a widthBy on a missing or non-choice setting or option, and a cap below the start height", () => {
    expect(messages({ wide: true, width: "full" })).toContain("Give the widget's width once");
    expect(messages({ widthBy: { setting: "nothing", widths: { a: "full" } } })).toContain("must be a choice (enum) setting");
    expect(messages({ widthBy: { setting: "days", widths: { a: "full" } } })).toContain("must be a choice (enum) setting");
    expect(messages({ widthBy: { setting: "view", widths: { year: "full" } } })).toContain("isn't one of setting \"view\"'s options");
    expect(messages({ maxHeight: 200 })).toContain("maxHeight can't be below its minHeight");
    expect(messages({ maxHeight: 5000 })).not.toBe("");
    expect(messages({ width: "huge" })).not.toBe("");
    expect(messages({ maxHeight: 600, width: "wide" })).toBe("");
  });

  it("uses the admin's width and height where set, else the manifest's", () => {
    const { ui } = parsed({ width: "full", widthBy: { setting: "view", widths: { list: "normal" } }, maxHeight: 700 });
    expect(placementLayout(ui, { view: "month" }, { width: null, maxHeight: null })).toEqual({ width: "full", maxHeight: 700 });
    expect(placementLayout(ui, { view: "list" }, { width: null, maxHeight: null })).toEqual({ width: "normal", maxHeight: 700 });
    expect(placementLayout(ui, { view: "month" }, { width: "wide", maxHeight: 400 })).toEqual({ width: "wide", maxHeight: 400 });
    expect(placementLayout(parsed({}).ui, {}, { width: null, maxHeight: null })).toEqual({ width: "normal", maxHeight: null });
  });
});
