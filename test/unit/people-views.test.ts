/**
 * Purpose: Unit tests for people views (#32): each view, rows found through lists on the way, pseudonyms within one
 *          answer, failing closed, which view a viewer gets, and the manifest's checks.
 * Dependencies: vitest, ../../src/widgets/host (people-views, widget-manifest), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { applyPeopleView, peopleViewFor, viewScope, type PeopleSpec } from "../../src/widgets/host/people-views.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

const spec: PeopleSpec = { items: "response.data.rows", id: "user_id", names: ["user", "friendly_name"], images: ["user_thumb"], hidden: ["ip"] };
const row = (id: number, name: string, plays: number): Record<string, unknown> => ({ user_id: id, user: name, friendly_name: name, user_thumb: `/${name}.png`, ip: "10.0.0.1", total_plays: plays });
const answer = {
  response: {
    result: "success",
    data: [
      { stat_id: "top_users", rows: [row(1, "ann", 9), row(2, "bob", 5)] },
      { stat_id: "last_watched", rows: [row(2, "bob", 1), row(3, "cy", 1)] },
    ],
  },
};
interface Row { user_id: unknown; user: unknown; friendly_name: unknown; user_thumb: unknown; ip: unknown; total_plays: number }
const rows = (value: unknown): Row[] => (value as { response: { data: { rows: Row[] }[] } }).response.data.flatMap((group) => group.rows);

describe("people views", () => {
  it("changes nothing for Everything", () => {
    expect(applyPeopleView([spec], answer, "everyone", undefined)).toBe(answer);
  });

  it("hides everyone for Anonymous, keeping the other fields and one pseudonym per person", () => {
    const shown = rows(applyPeopleView([spec], answer, "anonymous", "1"));
    expect(JSON.stringify(shown)).not.toMatch(/ann|bob|"cy"|\.png|10\.0\.0\.1/);
    expect(shown.map((one) => one.total_plays)).toEqual([9, 5, 1, 1]);
    expect(shown.map((one) => [one.user_thumb, one.ip])).toEqual([[null, null], [null, null], [null, null], [null, null]]);
    // bob is the same pseudonym in both lists; ann, bob and cy are three different ones; id and names agree.
    expect(shown[1]?.user).toBe(shown[2]?.user);
    expect(new Set(shown.map((one) => one.user)).size).toBe(3);
    expect(shown.every((one) => one.user === one.friendly_name && one.user === one.user_id)).toBe(true);
  });

  it("keeps the viewer's own rows for Self and anonymous", () => {
    const shown = rows(applyPeopleView([spec], answer, "self", "2"));
    expect(shown.filter((one) => one.user === "bob")).toHaveLength(2);
    expect(shown[1]).toEqual(row(2, "bob", 5));
    expect(JSON.stringify(shown)).not.toMatch(/ann|"cy"/);
  });

  it("is anonymous for Self and anonymous without a linked account", () => {
    expect(JSON.stringify(rows(applyPeopleView([spec], answer, "self", undefined)))).not.toMatch(/ann|bob|"cy"/);
  });

  it("gives fresh pseudonyms in every answer", () => {
    const names = new Set<unknown>();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      names.add(rows(applyPeopleView([spec], answer, "anonymous", undefined))[0]?.user);
    }
    expect(names.size).toBeGreaterThan(1);
  });

  it("treats a row without a readable id as someone else, and a row that isn't an object as nothing", () => {
    const odd = { response: { data: [{ rows: [{ user: "dee", user_id: { nested: 1 } }, "ann", { user: "eve" }] }] } };
    const shown = rows(applyPeopleView([spec], odd, "self", "1"));
    expect(JSON.stringify(shown)).not.toMatch(/dee|ann|eve/);
    expect(shown[1]).toBeNull();
  });

  it("works on the answer itself and on a single row", () => {
    const flat: PeopleSpec = { id: "id", names: ["name"], images: [], hidden: [] };
    expect(applyPeopleView([flat], [{ id: "a", name: "Ann" }], "anonymous", undefined)).not.toEqual([{ id: "a", name: "Ann" }]);
    const one: PeopleSpec = { items: "session.user", id: "id", names: ["name"], images: [], hidden: [] };
    expect(JSON.stringify(applyPeopleView([one], { session: { title: "Film", user: { id: "a", name: "Ann" } } }, "anonymous", undefined))).not.toContain("Ann");
  });
});

describe("which view a viewer gets", () => {
  it("is the most open one of their groups, and Anonymous by default", () => {
    expect(peopleViewFor("e", [])).toBe("anonymous");
    expect(peopleViewFor("e", [new Set([viewScope("e", "self")]), new Set([viewScope("e", "anonymous")])])).toBe("self");
    expect(peopleViewFor("e", [new Set([viewScope("e", "self")]), new Set([viewScope("e", "everyone")])])).toBe("everyone");
    expect(peopleViewFor("e", [new Set([viewScope("other", "everyone")])])).toBe("anonymous");
  });
});

describe("the manifest's checks for people", () => {
  const manifest = (actions: unknown[]): unknown => ({
    ...calendarManifest(),
    services: { sonarr: (calendarManifest()["services"] as Record<string, unknown>)["sonarr"] },
    settings: [], ui: { entry: "index.html" },
    actions,
  });
  const messages = (value: unknown): string => widgetManifestSchema.safeParse(value).error?.issues.map((issue) => issue.message).join(" ") ?? "";
  const stats = (fields: string[], people: unknown): unknown => ({ name: "stats", service: "sonarr", method: "GET", path: "/stats", fields, people: [people] });
  const users = { name: "users", service: "sonarr", method: "GET", path: "/users", fields: ["user_id", "friendly_name"] };

  it("wants every people field kept, and an accounts list that's a plain read keeping its fields", () => {
    const people = { items: "rows", id: "user_id", names: ["user"], images: ["thumb"], accounts: { action: "users", id: "user_id", label: "friendly_name" } };
    expect(messages(manifest([stats(["rows.user_id", "rows.user", "rows.thumb"], people), users]))).toBe("");
    expect(messages(manifest([stats(["rows.user_id", "rows.user"], people), users]))).toContain("rows.thumb");
    expect(messages(manifest([stats(["rows.user_id", "rows.user", "rows.thumb"], { ...people, accounts: { action: "users", id: "id" } }), users]))).toContain("lists accounts");
  });

  it("keeps the name people for people views", () => {
    const filter = { name: "people", label: "People", value: "x", options: { fixed: [{ value: "a", label: "A" }] } };
    expect(messages(manifest([{ name: "x", service: "sonarr", method: "GET", path: "/x", fields: ["x"], filters: [filter] }]))).toContain("taken by people views");
  });
});
