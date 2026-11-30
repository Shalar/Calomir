/**
 * Purpose: An in-process fake Sonarr or Radarr for integration tests, following their real /api/v3 contract.
 * Responsibilities: Check the X-Api-Key header, serve system/status, tag and calendar (filtered by start/end and the
 *                   optional tags parameter), count requests, record what was asked, and misbehave on demand
 *                   (an error status, a redirect, or never answering).
 * Public APIs: FakeArr, FakeArrOptions, FakeTag
 * Dependencies: node:http
 * Notes: Shapes follow the projects' OpenAPI files: Sonarr's calendar returns episodes with series.tags (when
 *        includeSeries=true), Radarr's returns movies with tags and inCinemas/digitalRelease/physicalRelease.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeTag {
  readonly id: number;
  readonly label: string;
}

export interface FakeArrOptions {
  readonly kind: "sonarr" | "radarr";
  readonly apiKey: string;
  readonly tags: readonly FakeTag[];
  /** Episodes (Sonarr) or movies (Radarr), in the real API's shape. */
  readonly items: readonly Record<string, unknown>[];
}

export type Misbehaviour = { readonly kind: "status"; readonly status: number; readonly body?: string } | { readonly kind: "redirect"; readonly to: string } | { readonly kind: "hang" };

export class FakeArr {
  public readonly requests: { readonly path: string; readonly query: URLSearchParams; readonly apiKey: string | undefined; readonly method: string; readonly body: string }[] = [];
  public misbehave: Misbehaviour | undefined;
  /** The tags it lists; tests can change them (as if someone edited the tags in Sonarr or Radarr). */
  public tags: readonly FakeTag[];
  private readonly hanging = new Set<ServerResponse>();

  private constructor(private readonly server: Server, public readonly url: string, private readonly options: FakeArrOptions) {
    this.tags = options.tags;
  }

  public static async start(options: FakeArrOptions): Promise<FakeArr> {
    const holder: { fake?: FakeArr } = {};
    const server = createServer((request, response) => { void holder.fake?.handle(request, response); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const fake = new FakeArr(server, `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, options);
    holder.fake = fake;
    return fake;
  }

  /** Requests to a path (e.g. "/api/v3/calendar"). */
  public count(path: string): number {
    return this.requests.filter((request) => request.path === path).length;
  }

  public async stop(): Promise<void> {
    for (const response of this.hanging) {
      response.destroy();
    }
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => { resolve(); }));
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://fake");
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(chunk as Buffer);
    }
    const apiKey = request.headers["x-api-key"];
    this.requests.push({ path: url.pathname, query: url.searchParams, apiKey: typeof apiKey === "string" ? apiKey : undefined, method: request.method ?? "GET", body: Buffer.concat(chunks).toString("utf8") });
    const misbehave = this.misbehave;
    if (misbehave?.kind === "hang") {
      this.hanging.add(response);
      return;
    }
    if (misbehave?.kind === "redirect") {
      response.writeHead(302, { location: misbehave.to }).end();
      return;
    }
    if (misbehave?.kind === "status") {
      response.writeHead(misbehave.status, { "content-type": "text/plain" }).end(misbehave.body ?? "error");
      return;
    }
    if (apiKey !== this.options.apiKey) {
      response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    const json = (body: unknown): void => { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body)); };
    switch (url.pathname) {
      case "/api/v3/system/status":
        json({ appName: this.options.kind === "sonarr" ? "Sonarr" : "Radarr", version: this.options.kind === "sonarr" ? "4.0.20.3014" : "6.4.4.10685" });
        return;
      case "/api/v3/tag":
        json(this.tags);
        return;
      case "/api/v3/calendar":
        json(this.calendar(url.searchParams));
        return;
      case "/api/v3/command":
        if (request.method === "POST") {
          json({ id: 1, name: "fake", status: "queued" });
          return;
        }
        break;
      default:
        break;
    }
    response.writeHead(404, { "content-type": "application/json" }).end("{}");
  }

  private calendar(query: URLSearchParams): Record<string, unknown>[] {
    const start = Date.parse(query.get("start") ?? "1970-01-01T00:00:00Z");
    const end = Date.parse(query.get("end") ?? "2999-01-01T00:00:00Z");
    const wanted = (query.get("tags") ?? "").split(",").filter((tag) => tag !== "").map(Number);
    return this.options.items.filter((item) => {
      const dates = this.options.kind === "sonarr" ? [item["airDateUtc"]] : [item["inCinemas"], item["digitalRelease"], item["physicalRelease"]];
      const inRange = dates.some((date) => typeof date === "string" && Date.parse(date) >= start && Date.parse(date) < end);
      const tags = (this.options.kind === "sonarr" ? (item["series"] as { tags?: number[] } | undefined)?.tags : item["tags"] as number[] | undefined) ?? [];
      return inRange && (wanted.length === 0 || tags.some((tag) => wanted.includes(tag)));
    }).map((item) => (this.options.kind === "sonarr" && query.get("includeSeries") !== "true" ? { ...item, series: undefined } : item));
  }
}
