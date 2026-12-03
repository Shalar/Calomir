/**
 * Purpose: Unit tests for the group graph's layered layout.
 * Responsibilities: Parents above children (longest path), each group once, a diamond stays uncrossed, ties keep the
 *                   input order, and ancestors/descendants for highlighting.
 * Dependencies: vitest, frontend/src/admin/groups/group-layout
 */
import { describe, expect, it } from "vitest";
import { layoutGroups, related, type GroupNode } from "../../frontend/src/admin/groups/group-layout.js";

const node = (id: string, ...parents: string[]): GroupNode => ({ id, parents });

describe("group graph layout", () => {
  it("puts every group below everything it inherits from, once", () => {
    const groups = [node("staff"), node("oncall"), node("ops", "staff", "oncall"), node("lead", "ops"), node("intern", "staff")];
    const { layers, position } = layoutGroups(groups);
    expect(layers.flat().sort()).toEqual(groups.map((group) => group.id).sort());
    for (const group of groups) {
      for (const parent of group.parents) {
        expect(position.get(parent)?.layer).toBeLessThan(position.get(group.id)?.layer ?? -1);
      }
    }
    expect(position.get("lead")?.layer).toBe(2);
  });

  it("orders a layer to avoid crossings, keeping the input order for ties", () => {
    // b's child listed first would cross a's child; the sweep straightens it.
    const { layers } = layoutGroups([node("a"), node("b"), node("child-of-b", "b"), node("child-of-a", "a")]);
    expect(layers[1]).toEqual(["child-of-a", "child-of-b"]);
    expect(layoutGroups([node("x"), node("y")]).layers[0]).toEqual(["x", "y"]);
  });

  it("finds what a group inherits from and what inherits from it", () => {
    const groups = [node("staff"), node("ops", "staff"), node("lead", "ops"), node("other")];
    const ops = related(groups, "ops");
    expect([...ops.above]).toEqual(["staff"]);
    expect([...ops.below]).toEqual(["lead"]);
    expect(related(groups, "lead").above).toEqual(new Set(["ops", "staff"]));
  });
});
