/**
 * Purpose: Unit tests for the decisions behind adding a widget in steps.
 * Responsibilities: Which steps a widget has; which step a server error belongs to; the catalog (states, order, and
 *                   that only someone who may install and approve sees anything but ready widgets); reading addresses;
 *                   matching saved secrets to a service and an address.
 * Dependencies: vitest, frontend/src/admin/widgets/add-widget-steps
 */
import { describe, expect, it } from "vitest";
import { addressOf, catalogOf, savedAddresses, secretsFor, stepOfPath, stepsFor } from "../../frontend/src/admin/widgets/add-widget-steps.js";
import type { AvailablePackage } from "../../frontend/src/admin/repositories/RepositoryPackages.js";
import type { Manifest, PackageView, SecretChoice, ServiceKind } from "../../frontend/src/admin/widgets/widget-admin-types.js";

const manifest = (id: string, extra: Partial<Manifest> = {}): Manifest => ({ id, version: "1.0.0", title: id.toUpperCase(), description: `${id} widget`, services: {}, settings: [], actions: [], ...extra });
const installed = (id: string, enabled: boolean, needsApproval = false): PackageView => ({
  manifest: manifest(id), enabled, approvedVersion: enabled ? "1.0.0" : null, needsApproval, calls: [], streams: [], installedAt: "", sha256: null, sourceRepo: null, widgets: 0,
});
const offer = (id: string, state: AvailablePackage["state"], version = "2.0.0"): AvailablePackage => ({
  repository: { id: "rawn", name: "Rawn" }, id, version, title: id.toUpperCase(), description: null, installedVersion: null, state, requiresVersion: state === "incompatible" ? "9.0.0" : null,
});

describe("stepsFor", () => {
  it("asks to connect only with services, and what each sees only with filters or people", () => {
    expect(stepsFor(undefined)).toEqual(["choose", "connect", "options", "access", "done"]);
    expect(stepsFor(manifest("clock"))).toEqual(["choose", "options", "access", "done"]);
    const services = { type: "services" as const, key: "services", label: "Services", kinds: ["sonarr"], min: 1, max: 3 };
    const filtered = { name: "list", service: "sonarr", access: "read" as const, method: "GET", path: "/x", fields: [], filters: [{ name: "tags", label: "Tags" }] };
    expect(stepsFor(manifest("calendar", { settings: [services], actions: [filtered] }))).toEqual(["choose", "connect", "options", "access", "filters", "done"]);
  });
});

describe("stepOfPath", () => {
  it("opens the step a refused field is on", () => {
    expect(stepOfPath("settings.services.0.url", "services")).toBe("connect");
    expect(stepOfPath("settings.view", "services")).toBe("options");
    expect(stepOfPath("title", "services")).toBe("options");
    expect(stepOfPath("maxHeight", undefined)).toBe("options");
    expect(stepOfPath("writeGroups.1", "services")).toBe("access");
    expect(stepOfPath("rules.0.scope", "services")).toBe("filters");
  });
});

describe("catalogOf", () => {
  const packages = [installed("ready", true), installed("waiting", true, true), installed("off", false), installed("stale", false)];
  const offers = [offer("fresh", "install"), offer("stale", "update"), offer("future", "incompatible"), offer("ready", "current", "1.0.0")];

  it("offers someone who may install everything, ready ones first", () => {
    const entries = catalogOf(packages, offers, true);
    expect(entries.map((entry) => [entry.id, entry.state])).toEqual([
      ["ready", "ready"], ["off", "approval"], ["waiting", "approval"], ["stale", "update"], ["fresh", "install"], ["future", "incompatible"],
    ]);
    // Waiting for approval with a newer version on offer: that version is the one added.
    expect(entries.find((entry) => entry.id === "stale")?.version).toBe("2.0.0");
    expect(entries.find((entry) => entry.id === "future")?.requires).toBe("9.0.0");
  });

  it("offers anyone else only widgets ready to add, with nothing to install or approve", () => {
    const entries = catalogOf(packages, offers, false);
    expect(entries.map((entry) => [entry.id, entry.state])).toEqual([["ready", "ready"]]);
    expect(entries.every((entry) => entry.offer === undefined)).toBe(true);
  });
});

describe("addresses and saved secrets", () => {
  const sonarr: ServiceKind = { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" } };
  const secret = (id: string, service: string, origins: string[], type: SecretChoice["type"] = "key"): SecretChoice => ({ id, name: id, type, service, allowedOrigins: origins, choices: null });
  const secrets = [
    secret("home", "sonarr", ["http://sonarr.lan:8989"]), secret("anime", "sonarr", ["http://sonarr.lan:8989/anime", "http://other.lan"]),
    secret("radarr", "radarr", ["http://sonarr.lan:8989"]), secret("login", "sonarr", ["http://sonarr.lan:8989"], "login"),
  ];

  it("reads an address as secrets list theirs", () => {
    expect(addressOf(" http://sonarr.lan:8989/ ")).toBe("http://sonarr.lan:8989");
    expect(addressOf("http://sonarr.lan:8989/anime/?x=1")).toBe("http://sonarr.lan:8989/anime");
    expect(addressOf("sonarr.lan")).toBeUndefined();
    expect(addressOf("ftp://sonarr.lan")).toBeUndefined();
  });

  it("matches the service's own secrets that allow the address, path included", () => {
    expect(secretsFor(secrets, "sonarr", sonarr, "http://sonarr.lan:8989").map((one) => one.id)).toEqual(["home"]);
    expect(secretsFor(secrets, "sonarr", sonarr, "http://sonarr.lan:8989/anime").map((one) => one.id)).toEqual(["anime"]);
    expect(secretsFor(secrets, "sonarr", sonarr, "http://elsewhere.lan")).toEqual([]);
    expect(secretsFor(secrets, "sonarr", sonarr).map((one) => one.id)).toEqual(["home", "anime"]);
  });

  it("suggests the addresses the service's secrets allow", () => {
    expect(savedAddresses(secrets, "sonarr", sonarr)).toEqual(["http://other.lan", "http://sonarr.lan:8989", "http://sonarr.lan:8989/anime"]);
  });
});
