/**
 * Purpose: Unit tests for the group inheritance outline.
 * Responsibilities: Groups nest under what they inherit from, in input order; a group with two parents appears under
 *                   both, names the other one, and has its inheritors expanded only the first time; every group
 *                   appears even with a loop or an unknown parent in the input.
 * Dependencies: vitest, frontend/src/admin/groups/group-outline
 */
import { describe, expect, it } from "vitest";
import type { GroupNode } from "../../frontend/src/admin/groups/group-layout.js";
import { outlineGroups, selectedPlace, type OutlineNode } from "../../frontend/src/admin/groups/group-outline.js";

const node = (id: string, ...parents: string[]): GroupNode => ({ id, parents });

/** "id" per node, children indented by two spaces; "*" marks a later appearance pointing elsewhere. */
function render(nodes: readonly OutlineNode[], depth = 0): string[] {
  return nodes.flatMap((entry) => [
    `${"  ".repeat(depth)}${entry.id}${entry.expandedUnder === undefined ? "" : `*${entry.expandedUnder}`}`,
    ...render(entry.children, depth + 1),
  ]);
}

describe("group outline", () => {
  it("nests each group under what it inherits from, in input order", () => {
    const outline = outlineGroups([node("staff"), node("ops", "staff"), node("lead", "ops"), node("intern", "staff"), node("admins")]);
    expect(render(outline)).toEqual(["staff", "  ops", "    lead", "  intern", "admins"]);
    expect(outline[0]?.children[0]?.parent).toBe("staff");
  });

  it("lists a group with two parents under both, expanding its inheritors once", () => {
    const outline = outlineGroups([node("staff"), node("oncall"), node("ops", "staff", "oncall"), node("lead", "ops")]);
    expect(render(outline)).toEqual(["staff", "  ops", "    lead", "oncall", "  ops*staff"]);
    const [first, second] = [outline[0]?.children[0], outline[1]?.children[0]];
    expect(first?.otherParents).toEqual(["oncall"]);
    expect(second?.otherParents).toEqual(["staff"]);
  });

  it("doesn't point a repeated group without inheritors anywhere", () => {
    const outline = outlineGroups([node("a"), node("b"), node("leaf", "a", "b")]);
    expect(render(outline)).toEqual(["a", "  leaf", "b", "  leaf"]);
  });

  it("keeps every group when the input has a loop or an unknown parent", () => {
    expect(render(outlineGroups([node("x", "y"), node("y", "x"), node("z", "gone")]))).toEqual(["z", "x", "  y"]);
    expect(outlineGroups([node("self", "self")]).map((entry) => entry.id)).toEqual(["self"]);
  });

  it("keeps a selection at its place, or moves it to the group's first place when that place goes", () => {
    const before = outlineGroups([node("desk"), node("juniors"), node("staff")]);
    const after = outlineGroups([node("desk"), node("juniors", "desk", "staff"), node("staff")]);
    expect(selectedPlace(before, "juniors", "/juniors")).toBe("/juniors");
    // Selected at the top level just before it got two parents: it now shows at its first place.
    expect(selectedPlace(after, "juniors", "/juniors")).toBe("/desk/juniors");
    // A place that still exists stays chosen, even when it isn't the first.
    expect(selectedPlace(after, "juniors", "/staff/juniors")).toBe("/staff/juniors");
    expect(selectedPlace(after, "gone", "/gone")).toBeUndefined();
    expect(selectedPlace(after, undefined, undefined)).toBeUndefined();
  });
});
