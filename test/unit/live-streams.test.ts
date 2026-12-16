/**
 * Purpose: Unit tests for widgets' live streams: the manifest's checks, telling changes from other messages, and a
 *          connection's limits on how often it reports, reconnecting after a drop, and stopping.
 * Dependencies: vitest, ../../src/widgets/host (widget-manifest, live-connection, widget-permissions),
 *               ../support/widget-packages
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isChange, LiveConnection, type LiveEndpoint, type LiveHandlers } from "../../src/widgets/host/live-connection.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { newPermissions } from "../../src/widgets/host/widget-permissions.js";
import { writerManifest } from "../support/widget-packages.js";

const printer = {
  name: "printer", service: "sonarr", protocol: "websocket", path: "/websocket",
  send: [{ jsonrpc: "2.0", method: "printer.objects.subscribe", params: { objects: { extruder: null } }, id: 1 }],
  changes: { field: "method", values: ["notify_status_update"] }, refresh: ["tags"], minSeconds: 1,
};

function issues(streams: unknown[], services?: Record<string, unknown>): string {
  const parsed = widgetManifestSchema.safeParse({ ...writerManifest(), ...(services === undefined ? {} : { services }), streams });
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

describe("streams in the manifest", () => {
  it("connect to a declared service and refresh its reads", () => {
    expect(issues([printer])).toBe("");
    expect(issues([{ ...printer, protocol: "events", send: [] }])).toBe("");
    expect(issues([printer, printer])).toContain("declared twice");
    expect(issues([{ ...printer, service: "radarr" }])).toContain("isn't declared");
    expect(issues([{ ...printer, refresh: ["refresh"] }])).toContain("must be a read action");
    expect(issues([{ ...printer, refresh: ["nothing"] }])).toContain("must be a read action");
    expect(issues([{ ...printer, path: "/ws/{id}" }])).not.toBe("");
    expect(issues([{ ...printer, path: "/../ws" }])).not.toBe("");
    expect(issues([{ ...printer, protocol: "events" }])).toContain("only a WebSocket");
  });

  it("put the key in a message only for a key secret, and never for people's own sign-ins or Digest", () => {
    const auth = { ...printer, send: [{ type: "auth", access_token: "{secret}" }] };
    expect(issues([auth])).toBe("");
    const login = { sonarr: { label: "Sonarr", secret: { type: "login" }, url: "base", testPath: "/api" } };
    expect(issues([auth], login)).toContain("{secret}");
    expect(issues([printer], { sonarr: { label: "Sonarr", secret: { type: "login", digest: true }, url: "base", testPath: "/api" } })).toContain("Digest");
    expect(issues([printer], { sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" }, url: "base", userSignIn: true } })).toContain("signs in to themselves");
  });

  it("are permissions: a new or changed stream needs approving again", () => {
    const approved = widgetManifestSchema.parse({ ...writerManifest(), streams: [printer] });
    expect(newPermissions(approved, widgetManifestSchema.parse({ ...writerManifest(), streams: [printer] }))).toEqual([]);
    expect(newPermissions(approved, widgetManifestSchema.parse({ ...writerManifest(), streams: [{ ...printer, path: "/other" }] }))).not.toEqual([]);
    expect(newPermissions(widgetManifestSchema.parse(writerManifest()), approved)).not.toEqual([]);
  });
});

describe("changes", () => {
  it("are the messages whose field holds one of the values, or every message without a rule", () => {
    const changes = { field: "method", values: ["notify_status_update"] };
    expect(isChange(changes, { method: "notify_status_update" })).toBe(true);
    expect(isChange(changes, { method: "notify_proc_stat_update" })).toBe(false);
    expect(isChange(changes, "text")).toBe(false);
    expect(isChange({ field: "event", values: ["state_changed"] }, { event: "state_changed", data: {} })).toBe(true);
    expect(isChange(undefined, "anything")).toBe(true);
  });
});

describe("a live connection", () => {
  let handlers: LiveHandlers | undefined;
  let opened = 0;
  let closed = 0;
  const transport = (_endpoint: LiveEndpoint, given: LiveHandlers): { close(): void } => {
    opened += 1;
    handlers = given;
    return { close: (): void => { closed += 1; } };
  };
  const endpoint = (): Promise<LiveEndpoint> => Promise.resolve({ url: "http://printer.lan/websocket", headers: {}, send: [] });

  beforeEach(() => {
    vi.useFakeTimers();
    handlers = undefined;
    opened = 0;
    closed = 0;
  });
  afterEach(() => { vi.useRealTimers(); });

  it("reports a change at once, then at most one per gap, keeping the last of a burst", async () => {
    const changes = vi.fn();
    const connection = new LiveConnection({ protocol: "websocket", changes: { field: "method", values: ["changed"] }, minSeconds: 2 }, endpoint, changes, () => undefined, transport);
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
    handlers?.opened();
    handlers?.message({ method: "changed" });
    expect(changes).toHaveBeenCalledTimes(1);
    handlers?.message({ method: "changed" });
    handlers?.message({ method: "other" });
    handlers?.message({ method: "changed" });
    expect(changes).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(changes).toHaveBeenCalledTimes(2);
    handlers?.message(undefined);
    await vi.advanceTimersByTimeAsync(2000);
    expect(changes).toHaveBeenCalledTimes(3);
    connection.stop();
  });

  it("reconnects after a drop with growing pauses, and reports a change once back", async () => {
    const changes = vi.fn();
    const problems: string[] = [];
    const connection = new LiveConnection({ protocol: "websocket", changes: undefined, minSeconds: 1 }, endpoint, changes, (reason) => { problems.push(reason); }, transport);
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
    handlers?.opened();
    handlers?.closed("it closed the connection (1006)");
    expect(problems).toEqual(["it closed the connection (1006)"]);
    await vi.advanceTimersByTimeAsync(999);
    expect(opened).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(opened).toBe(2);
    handlers?.closed("the connection failed");
    await vi.advanceTimersByTimeAsync(1999);
    expect(opened).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(opened).toBe(3);
    expect(changes).not.toHaveBeenCalled();
    handlers?.opened();
    expect(changes).toHaveBeenCalledTimes(1);
    connection.stop();
  });

  it("stops for good: no reconnecting, nothing reported after", async () => {
    const changes = vi.fn();
    const connection = new LiveConnection({ protocol: "websocket", changes: undefined, minSeconds: 1 }, endpoint, changes, () => undefined, transport);
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
    handlers?.opened();
    const last = handlers;
    connection.stop();
    expect(closed).toBe(1);
    last?.closed("it closed the connection (1000)");
    last?.message("late");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(opened).toBe(1);
    expect(changes).not.toHaveBeenCalled();
  });

  it("tries again when it can't work out where to connect (a deleted secret)", async () => {
    const problems: string[] = [];
    let asked = 0;
    const failing = (): Promise<LiveEndpoint> => { asked += 1; return Promise.reject(new Error("The widget's secret no longer exists.")); };
    const connection = new LiveConnection({ protocol: "events", changes: undefined, minSeconds: 1 }, failing, () => undefined, (reason) => { problems.push(reason); }, transport);
    connection.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(asked).toBe(2);
    expect(problems[0]).toContain("no longer exists");
    connection.stop();
  });
});
