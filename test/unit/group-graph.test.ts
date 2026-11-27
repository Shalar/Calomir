/**
 * Purpose: Unit tests for GroupGraph: cycles, inheritance closure (including diamonds) and paths.
 */
import { describe, expect, it } from "vitest";
import { GroupGraph } from "../../src/permissions/group-graph.js";

const diamond = new GroupGraph([
  { child: "d", parent: "b" },
  { child: "d", parent: "c" },
  { child: "b", parent: "a" },
  { child: "c", parent: "a" },
]);

describe("group graph", () => {
  it("rejects self-edges", () => {
    expect(new GroupGraph([]).wouldCreateCycle("a", "a")).toBe(true);
  });

  it("rejects direct cycles", () => {
    expect(new GroupGraph([{ child: "a", parent: "b" }]).wouldCreateCycle("b", "a")).toBe(true);
  });

  it("rejects indirect cycles", () => {
    expect(diamond.wouldCreateCycle("a", "d")).toBe(true);
    expect(diamond.wouldCreateCycle("b", "d")).toBe(true);
  });

  it("allows edges that keep the graph acyclic, including a second parent", () => {
    expect(diamond.wouldCreateCycle("d", "a")).toBe(false);
    expect(diamond.wouldCreateCycle("b", "c")).toBe(false);
  });

  it("inherits through a diamond exactly once per group", () => {
    expect([...diamond.inheritedBy(["d"])].sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("finds the shortest inheritance path", () => {
    expect(diamond.pathTo(["d"], "a")).toHaveLength(3);
    expect(diamond.pathTo(["d"], "d")).toEqual(["d"]);
    expect(diamond.pathTo(["b"], "c")).toBeUndefined();
  });
});
