/**
 * Purpose: Unit tests for XML request bodies and fixed headers: inputs filled in escaped, the manifest's checks
 *          (inputs used and declared, no DOCTYPE, reserved and credential headers refused, WebDAV methods), and a
 *          widget unable to add anything but its inputs.
 * Dependencies: vitest, ../../src/widgets/host (call-params, widget-manifest), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { buildXml } from "../../src/widgets/host/call-params.js";
import { widgetManifestSchema, type WidgetAction } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

const rtorrent = { label: "rTorrent", url: "base", testPath: "/status", secret: { type: "login" } };
const dav = { label: "Nextcloud", url: "base", testPath: "/status", secret: { type: "key", header: "X-Token" } };
const XMLRPC = "<?xml version=\"1.0\"?><methodCall><methodName>d.pause</methodName><params><param><value><string>{hash}</string></value></param></params></methodCall>";
const pause = { name: "pause", service: "rtorrent", access: "write", method: "POST", path: "/RPC2", format: "xml", fields: [], inputs: { hash: { type: "id" } }, xml: { template: XMLRPC } };

function manifest(services: Record<string, unknown>, actions: unknown[]): Record<string, unknown> {
  return { ...calendarManifest(), services, settings: [], ui: { entry: "index.html" }, actions };
}

function issues(raw: unknown): string {
  const parsed = widgetManifestSchema.safeParse(raw);
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

describe("XML bodies in the manifest", () => {
  it("takes XML-RPC with inputs, and WebDAV queries with fixed headers", () => {
    expect(issues(manifest({ rtorrent }, [pause]))).toBe("");
    const report = { name: "events", service: "dav", method: "REPORT", path: "/remote.php/dav/calendars/x", format: "xml", fields: ["multistatus.response.href"],
      headers: { Depth: "1" }, xml: { template: "<c:calendar-query xmlns:c=\"urn:ietf:params:xml:ns:caldav\"/>", contentType: "application/xml" } };
    expect(issues(manifest({ dav }, [report]))).toBe("");
  });

  it("refuses undeclared or unused inputs, body fields beside XML, a DOCTYPE, and XML on a GET", () => {
    expect(issues(manifest({ rtorrent }, [{ ...pause, inputs: {} }]))).toContain("\"{hash}\" in its XML body, which isn't one of its inputs");
    expect(issues(manifest({ rtorrent }, [{ ...pause, inputs: { hash: { type: "id" }, other: { type: "id" } } }]))).toContain("declares input \"other\"");
    expect(issues(manifest({ rtorrent }, [{ ...pause, body: { a: { type: "fixed", value: "1" } } }]))).toContain("can't also have body fields");
    expect(issues(manifest({ rtorrent }, [{ ...pause, xml: { template: "<!DOCTYPE x [<!ENTITY e SYSTEM \"file:///etc/passwd\">]><x>&e;{hash}</x>" } }]))).toContain("DOCTYPE");
    expect(issues(manifest({ rtorrent }, [{ ...pause, access: "read", method: "GET", inputs: {}, xml: { template: "<x/>" } }]))).toContain("can't have a body");
    expect(issues(manifest({ dav }, [{ name: "x", service: "dav", method: "PROPFIND", path: "/x", fields: [] }]))).toContain("read with an XML body");
  });

  it("refuses headers that carry credentials or steer the request", () => {
    for (const name of ["Authorization", "cookie", "Host", "Content-Type", "X-Forwarded-For", "Proxy-Authorization", "Accept"]) {
      expect(issues(manifest({ rtorrent }, [{ ...pause, headers: { [name]: "x" } }])), name).toContain("can't be set by an action");
    }
    expect(issues(manifest({ dav }, [{ name: "x", service: "dav", access: "write", method: "POST", path: "/x", fields: [], headers: { "x-token": "mine" } }]))).toContain("carries its service's credential");
  });
});

describe("building an XML body", () => {
  const parsed = widgetManifestSchema.parse(manifest({ rtorrent }, [pause, { ...pause, name: "many", inputs: { hash: { type: "ids", join: ";" } } }]));
  const action = (name: string): WidgetAction => {
    const found = parsed.actions.find((candidate) => candidate.name === name);
    if (found === undefined) {
      throw new Error(`no action ${name}`);
    }
    return found;
  };

  it("fills in each checked input and takes nothing else", () => {
    expect(buildXml(action("pause"), { hash: "ABC123" })).toEqual({ text: XMLRPC.replace("{hash}", "ABC123"), contentType: "text/xml" });
    expect(buildXml(action("many"), { hash: ["a1", "b2"] })?.text).toContain("<string>a1;b2</string>");
    expect(() => buildXml(action("pause"), { hash: "</string><x>" })).toThrow("wrong type or value");
    expect(() => buildXml(action("pause"), { hash: "a", methodName: "d.erase" })).toThrow("isn't a parameter");
    expect(() => buildXml(action("pause"), {})).toThrow("is needed");
  });
});
