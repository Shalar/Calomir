/**
 * Purpose: Unit tests for the widget editor's exposure checks: which hosts count as the local network, when a secret
 *          would go unencrypted beyond it, and when it travels in the address.
 * Dependencies: vitest, frontend/src/admin/widgets/exposure
 */
import { describe, expect, it } from "vitest";
import { exposureOf, isPrivateHost } from "../../frontend/src/admin/widgets/exposure.js";

describe("isPrivateHost", () => {
  it("counts Docker names, local suffixes and private ranges as the local network", () => {
    for (const host of ["sonarr", "localhost", "nas.lan", "printer.local", "box.home.arpa", "svc.internal", "10.0.0.5", "172.16.0.1", "172.31.255.1",
      "192.168.1.20", "127.0.0.1", "169.254.1.1", "100.64.0.1", "100.127.1.1", "[::1]", "[fd12:3456::1]", "[fe80::1]"]) {
      expect(isPrivateHost(host), host).toBe(true);
    }
  });

  it("counts everything else as beyond it", () => {
    for (const host of ["sonarr.example.com", "8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.1.1", "100.63.0.1", "100.128.0.1", "[2001:db8::1]", "lan.example", "notlocal"]) {
      expect(isPrivateHost(host), host).toBe(host === "notlocal");
    }
  });
});

describe("exposureOf", () => {
  const key = { type: "key", header: "X-Api-Key" } as const;
  const queryKey = { type: "key", query: "apikey" } as const;

  it("warns for any secret over plain http beyond the local network, not for https or local hosts", () => {
    expect(exposureOf(key, "http://sonarr.example.com:8989").unencrypted).toBe(true);
    expect(exposureOf({ type: "login" }, "http://203.0.113.5/").unencrypted).toBe(true);
    expect(exposureOf(key, "https://sonarr.example.com").unencrypted).toBe(false);
    expect(exposureOf(key, "http://sonarr:8989").unencrypted).toBe(false);
    expect(exposureOf(key, "http://192.168.1.20:8989").unencrypted).toBe(false);
    expect(exposureOf(undefined, "http://weather.example.com").unencrypted).toBe(false);
    expect(exposureOf(key, "not an address").unencrypted).toBe(false);
  });

  it("notes a secret in the address whatever the host", () => {
    expect(exposureOf(queryKey, "http://sabnzbd:8080").inAddress).toBe(true);
    expect(exposureOf({ type: "template", fields: [] }, "https://calendar.example.com").inAddress).toBe(true);
    expect(exposureOf(key, "http://sonarr.example.com").inAddress).toBe(false);
  });
});
