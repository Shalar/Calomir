/**
 * Purpose: Unit tests for the interface's reading of per-field issues.
 * Responsibilities: Malformed entries are dropped; list positions become "*" in patterns; a form's own wording
 *                   wins over the default, which gets the limit.
 * Dependencies: vitest, frontend/src/api/field-issues
 */
import { describe, expect, it } from "vitest";
import { messageFor, patternOf, readFieldIssues } from "../../frontend/src/api/field-issues.js";

describe("field issues", () => {
  it("keeps only well-formed issues with known codes", () => {
    expect(readFieldIssues([{ path: "name", code: "required" }, { path: "a", code: "made_up" }, { code: "required" }, "x", null, { path: "b", code: "too_long", limit: 8 }]))
      .toEqual([{ path: "name", code: "required" }, { path: "b", code: "too_long", limit: 8 }]);
    expect(readFieldIssues(undefined)).toEqual([]);
  });

  it("turns list positions into wildcards", () => {
    expect(patternOf("settings.services.12.name")).toBe("settings.services.*.name");
    expect(patternOf("title")).toBe("title");
  });

  it("prefers the form's wording, else the default with its limit", () => {
    const translate = (code: string, limit: number): string => `${code}:${String(limit)}`;
    expect(messageFor({ path: "name", code: "required" }, translate, { required: "Enter a name." })).toBe("Enter a name.");
    expect(messageFor({ path: "name", code: "too_long", limit: 8 }, translate, { required: "Enter a name." })).toBe("too_long:8");
  });
});
