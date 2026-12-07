/**
 * Purpose: Unit tests for what download clients need: keys in the query, sign-in sessions on logins, reads by POST
 *          with fixed JSON bodies, form bodies and id parameters, and where a credential goes.
 * Dependencies: vitest, ../../src/widgets/host (widget-manifest, call-params, service-credentials),
 *               ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { buildBody, buildQuery } from "../../src/widgets/host/call-params.js";
import { basicAuthorization, credentialPlacement } from "../../src/widgets/host/service-credentials.js";
import { widgetManifestSchema, type SecretSpec, type WidgetAction } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

function manifest(services: Record<string, unknown>, actions: unknown[] = []): Record<string, unknown> {
  return { ...calendarManifest(), services, settings: [], actions };
}

function issues(raw: unknown): string {
  const parsed = widgetManifestSchema.safeParse(raw);
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

const sab = { label: "SABnzbd", url: "base", testPath: "/status", secret: { type: "key", query: "apikey" } };
const qbit = { label: "qBittorrent", url: "base", testPath: "/status", secret: { type: "login", session: {
  signIn: { method: "POST", path: "/api/v2/auth/login", form: { username: "{username}", password: "{password}" } },
  keep: { from: "cookie", names: ["SID"] },
} } };
const transmission = { label: "Transmission", url: "base", testPath: "/status", secret: { type: "login", session: { keep: { from: "header", name: "X-Transmission-Session-Id" }, handshakeStatus: 409, basic: true } } };

describe("download clients in the manifest", () => {
  it("takes a key in the query, and sign-in sessions of each kind", () => {
    expect(issues(manifest({ sab, qbit, transmission }))).toBe("");
    expect(issues(manifest({ deluge: { label: "Deluge", url: "base", testPath: "/status", secret: { type: "login", session: {
      signIn: { method: "POST", path: "/json", json: { method: "auth.login", params: ["{password}"], id: 1 } }, keep: { from: "cookie", names: ["_session_id"] },
    } } } }))).toBe("");
    expect(issues(manifest({ pihole: { label: "Pi-hole", url: "base", testPath: "/status", secret: { type: "login", session: {
      signIn: { method: "POST", path: "/api/auth", json: { password: "{password}" } }, keep: { from: "json", path: "session.sid", sendAs: "X-FTL-SID" },
    } } } }))).toBe("");
  });

  it("refuses a key in both or neither place, a session with no way to start, and a sign-in with two bodies", () => {
    expect(issues(manifest({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "key", header: "X-Api-Key", query: "apikey" } } }))).toContain("exactly one");
    expect(issues(manifest({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "key" } } }))).toContain("exactly one");
    expect(issues(manifest({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "login", session: { keep: { from: "cookie", names: ["SID"] } } } } }))).toContain("signs in first");
    expect(issues(manifest({ a: { label: "A", url: "base", testPath: "/status", secret: { type: "login", session: {
      signIn: { method: "POST", path: "/login", form: { u: "{username}" }, json: {} }, keep: { from: "cookie", names: ["SID"] },
    } } } }))).toContain("form or a JSON body");
  });

  it("lets reads POST a body (JSON-RPC) and writes be GETs (SABnzbd), but no body on a GET", () => {
    const rpc = { name: "torrents", service: "transmission", method: "POST", path: "/transmission/rpc", fields: ["arguments.torrents.name"],
      body: { method: { type: "fixed", value: "torrent-get" }, arguments: { type: "json", value: { fields: ["id", "name", "percentDone"] } } } };
    expect(issues(manifest({ transmission }, [rpc]))).toBe("");
    expect(issues(manifest({ sab }, [{ name: "pause", service: "sab", access: "write", method: "GET", path: "/api", query: { mode: { type: "fixed", value: "pause" } }, fields: [] }]))).toBe("");
    expect(issues(manifest({ sab }, [{ name: "x", service: "sab", method: "GET", path: "/api", body: { a: { type: "fixed", value: "1" } }, fields: [] }]))).toContain("can't have a body");
  });

  it("keeps fixed JSON values in JSON bodies, and a widget's query from posing as the key", () => {
    const formJson = { name: "x", service: "qbit", access: "write", method: "POST", path: "/api/v2/torrents/stop", bodyFormat: "form", body: { a: { type: "json", value: [1] } }, fields: [] };
    expect(issues(manifest({ qbit }, [formJson]))).toContain("can't hold fixed JSON");
    expect(issues(manifest({ sab }, [{ name: "x", service: "sab", method: "GET", path: "/api", query: { a: { type: "json", value: 1 } }, fields: [] }]))).toContain("only go in a JSON body");
    expect(issues(manifest({ sab }, [{ name: "x", service: "sab", method: "GET", path: "/api", query: { apikey: { type: "enum", values: ["a"] } }, fields: [] }]))).toContain("named like its service's key");
  });
});

describe("request values", () => {
  const parsed = widgetManifestSchema.parse(manifest({ qbit, transmission }, [
    { name: "stop", service: "qbit", access: "write", method: "POST", path: "/api/v2/torrents/stop", bodyFormat: "form", body: { hashes: { type: "id" } }, fields: [] },
    { name: "torrents", service: "transmission", method: "POST", path: "/transmission/rpc", fields: ["result"],
      body: { method: { type: "fixed", value: "torrent-get" }, arguments: { type: "json", value: { fields: ["id", "name"] } } } },
  ]));
  const action = (name: string): WidgetAction => {
    const found = parsed.actions.find((candidate) => candidate.name === name);
    if (found === undefined) {
      throw new Error(`no action ${name}`);
    }
    return found;
  };

  it("sends fixed JSON values as they are, and refuses a widget setting them", () => {
    expect(buildBody(action("torrents"), {})).toEqual({ method: "torrent-get", arguments: { fields: ["id", "name"] } });
    expect(() => buildBody(action("torrents"), { arguments: { fields: ["password"] } })).toThrow("isn't a parameter");
  });

  it("takes ids for id parameters, and nothing else", () => {
    expect(buildBody(action("stop"), { hashes: "8c2f0a91be" })).toEqual({ hashes: "8c2f0a91be" });
    for (const bad of ["a|b", "all&x=1", "a b", "", "a".repeat(65), { a: 1 }]) {
      expect(() => buildBody(action("stop"), { hashes: bad }), JSON.stringify(bad)).toThrow("wrong type or value");
    }
    expect(buildQuery(action("torrents"), {}).toString()).toBe("");
  });
});

function specOf(services: Record<string, unknown>, name: string): SecretSpec {
  const spec = widgetManifestSchema.parse(manifest(services)).services[name]?.secret;
  if (spec === undefined) {
    throw new Error(`no service ${name}`);
  }
  return spec;
}

describe("credentialPlacement", () => {
  const login = { type: "login", username: "me", password: "p:ss" } as const;

  it("puts a key in its query parameter, inside its format", () => {
    expect(credentialPlacement({ type: "key", query: "apikey" }, { type: "key", value: "k1" }, "SAB")).toEqual({ headers: {}, query: { apikey: "k1" } });
  });

  it("sends Basic for a plain login or a handshake session, and not for a sign-in session unless asked", () => {
    const basic = { Authorization: basicAuthorization("me", "p:ss") };
    expect(credentialPlacement({ type: "login" }, login, "T").headers).toEqual(basic);
    expect(credentialPlacement(specOf({ transmission }, "transmission"), login, "T").headers).toEqual(basic);
    expect(credentialPlacement(specOf({ qbit }, "qbit"), login, "Q").headers).toEqual({});
  });
});

describe("fields with * (maps keyed by id)", () => {
  it("keeps the named fields under every key, and treats odd keys as plain keys", async () => {
    const { projectFields } = await import("../../src/widgets/host/field-projection.js");
    const answer = JSON.parse('{"result":{"torrents":{"abc":{"name":"A","password":"x"},"__proto__":{"name":"B"}},"stats":{"up":1}}}') as unknown;
    const kept = projectFields(answer, ["result.torrents.*.name"]) as { result: { torrents: Record<string, unknown> } };
    expect(JSON.stringify(kept)).toBe('{"result":{"torrents":{"abc":{"name":"A"},"__proto__":{"name":"B"}}}}');
    expect(Object.getPrototypeOf(kept.result.torrents)).toBe(Object.prototype);
    expect(projectFields({ list: [{ m: { a: 1, b: { deep: 2 } } }] }, ["list.m.*"])).toEqual({ list: [{ m: { a: 1 } }] });
    expect(widgetManifestSchema.safeParse(manifest({ sab }, [{ name: "x", service: "sab", method: "GET", path: "/api", fields: ["queue.*.name", "*"] }])).success).toBe(true);
    expect(issues(manifest({ sab }, [{ name: "x", service: "sab", method: "GET", path: "/api", fields: ["queue.**"] }]))).not.toBe("");
  });
});
