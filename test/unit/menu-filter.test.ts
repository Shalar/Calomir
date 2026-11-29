/**
 * Purpose: Unit tests for menu visibility rules.
 * Responsibilities: Allow groups, deny-after-allow, Guest, inheritance via the expanded group set, disabled
 *                   entries, folders shown only with visible items, order kept, and the admin tree shape.
 * Dependencies: ../../src/menu/menu-filter
 */
import { describe, expect, it } from "vitest";
import { buildAdminMenu, buildUserMenu } from "../../src/menu/menu-filter.js";
import type { MenuSnapshot, SnapshotEntry } from "../../src/menu/menu-types.js";

function entry(id: string, overrides: Partial<SnapshotEntry> = {}): SnapshotEntry {
  return {
    id, kind: "item", parentId: null, position: id, label: id, url: `https://${id}.example`, openMode: "frame",
    icon: null, enabled: true, frameStatus: null, version: 1, allowGroups: [], denyGroups: [], ...overrides,
  };
}

const snapshot: MenuSnapshot = {
  menuVersion: 1,
  entries: [
    entry("a-public", { allowGroups: ["guest", "users"] }),
    entry("b-users", { allowGroups: ["users"] }),
    entry("c-users-not-kids", { allowGroups: ["users"], denyGroups: ["kids"] }),
    entry("d-nobody"),
    entry("e-disabled", { allowGroups: ["users"], enabled: false }),
    entry("f-folder", { kind: "folder", url: null }),
    entry("g-empty-folder", { kind: "folder", url: null }),
    entry("h-in-folder", { parentId: "f-folder", allowGroups: ["ops"] }),
  ],
};

const ids = (groups: string[]): string[] => buildUserMenu(snapshot, new Set(groups)).entries.flatMap((item) => (item.kind === "folder" ? [item.id, ...item.items.map((child) => child.id)] : [item.id]));

describe("menu filter", () => {
  it("shows Guest items to guests only through the guest group", () => {
    expect(ids(["guest"])).toEqual(["a-public"]);
  });

  it("shows items allowed for any of the user's groups, in order", () => {
    expect(ids(["users"])).toEqual(["a-public", "b-users", "c-users-not-kids"]);
  });

  it("applies deny groups after allowed groups", () => {
    expect(ids(["users", "kids"])).toEqual(["a-public", "b-users"]);
  });

  it("shows a folder only when it holds a visible item", () => {
    expect(ids(["ops"])).toEqual(["f-folder", "h-in-folder"]);
  });

  it("hides disabled items and items with no allowed groups", () => {
    expect(ids(["users", "ops", "guest"])).not.toContain("d-nobody");
    expect(ids(["users", "ops", "guest"])).not.toContain("e-disabled");
  });

  it("hides a disabled folder with its items", () => {
    const disabled: MenuSnapshot = { menuVersion: 1, entries: snapshot.entries.map((item) => (item.id === "f-folder" ? { ...item, enabled: false } : item)) };
    expect(buildUserMenu(disabled, new Set(["ops"])).entries).toEqual([]);
  });

  it("nests children under their folder in the admin tree, including empty folders", () => {
    const tree = buildAdminMenu(snapshot);
    expect(tree.entries.map((item) => item.id)).toEqual(["a-public", "b-users", "c-users-not-kids", "d-nobody", "e-disabled", "f-folder", "g-empty-folder"]);
    expect(tree.entries.find((item) => item.id === "f-folder")?.children.map((child) => child.id)).toEqual(["h-in-folder"]);
  });
});
