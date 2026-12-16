/**
 * Purpose: Unit tests for what download clients need: keys in the query, sign-in sessions on logins, reads by POST
 *          with fixed JSON bodies, form bodies and id parameters, inputs inside JSON-RPC bodies, lists of ids, free
 *          text, and where a credential goes.
 * Dependencies: vitest, ../../src/widgets/host (widget-manifest, call-params, service-credentials),
 *               ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { buildBody, buildQuery, buildXml } from "../../src/widgets/host/call-params.js";
import { basicAuthorization, credentialPlacement } from "../../src/widgets/host/service-credentials.js";
import { settingsSchemaFor, widgetManifestSchema, type SecretSpec, type WidgetAction } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

function manifest(services: Record<string, unknown>, actions: unknown[] = []): Record<string, unknown> {
  return { ...calendarManifest(), services, settings: [], ui: { entry: "index.html" }, actions };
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

  it("lets a key sign in instead of going on each request, but not both, and not with Basic", () => {
    const session = { signIn: { method: "POST", path: "/api/v1/auth/plex", json: { authToken: "{secret}" } }, keep: { from: "cookie", names: ["connect.sid"] } };
    expect(issues(manifest({ seerr: { label: "Seerr", url: "base", testPath: "/me", secret: { type: "key", session } } }))).toBe("");
    expect(issues(manifest({ seerr: { label: "Seerr", url: "base", testPath: "/me", secret: { type: "key", header: "X-Api-Key", session } } }))).toContain("or signs in through a session");
    expect(issues(manifest({ seerr: { label: "Seerr", url: "base", testPath: "/me", secret: { type: "key", session: { ...session, basic: true } } } }))).toContain("without Basic");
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
    expect(issues(manifest({ qbit }, [formJson]))).toContain("can't hold JSON");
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

describe("inputs inside a JSON-RPC body, and lists of ids", () => {
  const deluge = { label: "Deluge", url: "base", testPath: "/status", secret: { type: "login", session: {
    signIn: { method: "POST", path: "/json", json: { method: "auth.login", params: ["{password}"], id: 1 } }, keep: { from: "cookie", names: ["_session_id"] },
  } } };
  const pause = { name: "pause", service: "deluge", access: "write", method: "POST", path: "/json", fields: [], inputs: { hashes: { type: "ids", max: 3 } },
    body: { method: { type: "fixed", value: "core.pause_torrent" }, params: { type: "json", value: [["x"], "{hashes}"] }, id: { type: "json", value: 1 } } };
  const stop = { name: "stop", service: "transmission", access: "write", method: "POST", path: "/transmission/rpc", fields: [], inputs: { id: { type: "id" } },
    body: { method: { type: "fixed", value: "torrent-stop" }, arguments: { type: "json", value: { ids: ["{id}"], keep: "{other}" } } } };
  const several = { name: "stopMany", service: "qbit", access: "write", method: "POST", path: "/api/v2/torrents/stop", bodyFormat: "form", body: { hashes: { type: "ids", join: "|" } }, fields: [] };

  it("refuses placeholders without inputs, inputs the body doesn't use, and a name used twice", () => {
    expect(issues(manifest({ deluge }, [pause]))).toBe("");
    expect(issues(manifest({ transmission }, [stop]))).toContain("\"{other}\" in its body, which isn't one of its inputs");
    expect(issues(manifest({ deluge }, [{ ...pause, inputs: { hashes: { type: "ids" }, extra: { type: "id" } } }]))).toContain("declares input \"extra\"");
    expect(issues(manifest({ deluge }, [{ ...pause, inputs: { hashes: { type: "ids" }, method: { type: "id" } } }]))).toContain("both named \"method\"");
    expect(issues(manifest({ deluge }, [{ ...pause, inputs: { hashes: { type: "fixed", value: "x" } } }]))).toContain("not fixed or json");
  });

  it("puts each checked input where the JSON names it, keeping its type, and requires every input", () => {
    const parsed = widgetManifestSchema.parse(manifest({ deluge, transmission, qbit }, [pause, { ...stop, body: { ...stop.body, arguments: { type: "json", value: { ids: ["{id}"] } } } }, several]));
    const action = (name: string): WidgetAction => {
      const found = parsed.actions.find((candidate) => candidate.name === name);
      if (found === undefined) {
        throw new Error(`no action ${name}`);
      }
      return found;
    };
    expect(buildBody(action("pause"), { hashes: ["ab12", "cd34"] })).toEqual({ method: "core.pause_torrent", params: [["x"], ["ab12", "cd34"]], id: 1 });
    expect(buildBody(action("stop"), { id: 7 })).toEqual({ method: "torrent-stop", arguments: { ids: [7] } });
    expect(() => buildBody(action("stop"), {})).toThrow("is needed");
    for (const bad of [[], ["a", "b", "c", "d"], ["a|b"], "ab12", [{ a: 1 }]]) {
      expect(() => buildBody(action("pause"), { hashes: bad }), JSON.stringify(bad)).toThrow("wrong type or value");
    }
    expect(() => buildBody(action("stop"), { id: "x", method: "core.remove_torrent" })).toThrow("isn't a parameter");
    // A form joins the ids with the declared separator; a separator can't be a letter or digit.
    expect(buildBody(action("stopMany"), { hashes: ["ab12", "cd34"] })).toEqual({ hashes: "ab12|cd34" });
  });
});

describe("services people sign in to themselves", () => {
  const seerr = { label: "Seerr", url: "base", userSignIn: true, testPath: "/api/v1/auth/me", secret: { type: "login" } };
  const read = { name: "me", service: "seerr", method: "GET", path: "/api/v1/auth/me", fields: ["id"] };

  it("take a login or key, no data filters or people, and aren't also own sources", () => {
    expect(issues(manifest({ seerr }, [read]))).toBe("");
    expect(issues(manifest({ seerr: { ...seerr, secret: { type: "template", fields: [] } } }, [read]))).toContain("a login or a key");
    expect(issues(manifest({ seerr }, [{ ...read, filters: [{ name: "x", label: "X", value: "id", options: { fixed: [{ value: "1", label: "1" }] } }] }]))).toContain("their own data");
    expect(issues({ ...manifest({ seerr }, [read]), settings: [{ type: "services", key: "services", label: "S", kinds: ["seerr"], min: 1, max: 1, perUser: { kinds: ["seerr"], max: 1 } }] })).toContain("can't also be a source");
  });

  it("take a sign-in flow only with a key, and whoAmI only with an action or a flow", () => {
    const plex = { label: "Plex", url: "base", userSignIn: true, signInFlow: "plex", testPath: "/identity", secret: { type: "key", header: "X-Plex-Token" } };
    const identity = { name: "identity", service: "plex", method: "GET", path: "/identity", fields: ["id"] };
    expect(issues(manifest({ plex: { ...plex, whoAmI: { linkKinds: [] } } }, [identity]))).toBe("");
    expect(issues(manifest({ plex: { ...plex, signInFlow: "github" } }, [identity]))).not.toBe("");
    expect(issues(manifest({ plex: { ...plex, secret: { type: "login" } } }, [identity]))).toContain("taking a key");
    expect(issues(manifest({ plex: { ...plex, userSignIn: false } }, [identity]))).toContain("sign-in flow is for a service");
    expect(issues(manifest({ seerr: { ...seerr, whoAmI: { linkKinds: [] } } }, [read]))).toContain("needs an action");
    expect(issues(manifest({ seerr: { ...seerr, whoAmI: { action: "me" } } }, [read]))).toContain("or neither");
    expect(issues(manifest({ seerr: { ...seerr, whoAmI: { action: "me", id: "id", linkKinds: ["nope"] } } }, [read]))).toContain("isn't one of its services");
    expect(issues(manifest({ seerr: { ...seerr, whoAmI: { action: "me", id: "email" } } }, [read]))).toContain("keeping email");
    expect(issues(manifest({ seerr: { ...seerr, whoAmI: { action: "me", id: "id" } } }, [read]))).toBe("");
  });

  it("are set up in a widget with an address and no secret", () => {
    const parsed = widgetManifestSchema.parse({ ...manifest({ seerr }, [read]), settings: [{ type: "services", key: "services", label: "S", kinds: ["seerr"], min: 1, max: 1 }] });
    const schema = settingsSchemaFor(parsed);
    const entry = { id: "f1111111-1111-4111-8111-111111111111", name: "Seerr", kind: "seerr", url: "https://seerr.example" };
    expect(schema.safeParse({ services: [entry] }).success).toBe(true);
    expect(schema.safeParse({ services: [{ ...entry, secretId: "f2222222-2222-4222-8222-222222222222" }] }).success).toBe(false);
  });
});

describe("free text", () => {
  const search = { name: "search", service: "sab", method: "GET", path: "/api", fields: [], query: { q: { type: "text", maxLength: 20 } } };
  const submit = { name: "submit", service: "sab", access: "write", method: "POST", path: "/api", fields: [], body: { title: { type: "text" } } };
  const xml = { name: "find", service: "sab", access: "write", method: "POST", path: "/api", fields: [], inputs: { term: { type: "text" } }, xml: { template: "<q>{term}</q>" } };
  const parsed = widgetManifestSchema.parse(manifest({ sab }, [search, submit, xml]));
  const action = (name: string): WidgetAction => {
    const found = parsed.actions.find((candidate) => candidate.name === name);
    if (found === undefined) {
      throw new Error(`no action ${name}`);
    }
    return found;
  };

  it("is sent encoded wherever it goes", () => {
    expect(buildQuery(action("search"), { q: "Tom & Jerry=1?x#" }).toString()).toBe("q=Tom+%26+Jerry%3D1%3Fx%23");
    expect(buildBody(action("submit"), { title: "Say \"hi\"" })).toEqual({ title: "Say \"hi\"" });
    expect(buildXml(action("find"), { term: "<b>&</b>" })?.text).toBe("<q>&lt;b&gt;&amp;&lt;/b&gt;</q>");
  });

  it("refuses control characters, line breaks, empty and too-long text, and anything that isn't a string", () => {
    for (const bad of ["a\nb", "a\u0000", "a\u2028", "", "x".repeat(21), 5, ["a"]]) {
      expect(() => buildQuery(action("search"), { q: bad }), JSON.stringify(bad)).toThrow("wrong type or value");
    }
    expect(issues(manifest({ sab }, [{ ...search, path: "/api/{q}", pathParams: { q: { type: "text" } } }]))).not.toBe("");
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
    // Only a lone "*" is special: "**" is a key like any other, and empty keys can't be named.
    expect(issues(manifest({ sab }, [{ name: "x", service: "sab", method: "GET", path: "/api", fields: ["queue.**"] }]))).toBe("");
    expect(issues(manifest({ sab }, [{ name: "x", service: "sab", method: "GET", path: "/api", fields: ["queue..name"] }]))).not.toBe("");
  });
});
