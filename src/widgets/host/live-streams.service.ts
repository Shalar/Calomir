/**
 * Purpose: Widgets' live streams on the server: one connection per widget, service entry and stream, shared by
 *          everyone watching it, that tells them when the stream's actions changed.
 * Responsibilities: Open a stream's connection when its first watcher arrives and close it a little after the last
 *                   leaves; make each connection with the entry's secret the way a call does (only for an address the
 *                   secret allows, of the type the service takes, signed in first when it needs a session), filling
 *                   "{secret}" in its messages with a key; tell watchers of changes; and count each refreshed action's
 *                   changes, so cached answers from before a change aren't handed out after it (generation()).
 * Public APIs: LiveStreamsService
 * Dependencies: @nestjs/common, rxjs, ../../secrets/secret-store.service, ./live-connection, ./service-target,
 *               ./service-sessions, ./service-http, ./widget-manifest, ./widget-streams, ./widget-store (types)
 * Notes: Whoever asks has already been checked (widgets.service.ts liveStream): this only ever sees an admin's
 *        service entry of a widget its watcher may see. Nothing a service sends is passed on: watchers only hear that
 *        something changed. Problems are logged with the entry's name, never a credential.
 */
import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { Observable } from "rxjs";
import { SecretStoreService } from "../../secrets/secret-store.service.js";
import { LiveConnection, type LiveEndpoint } from "./live-connection.js";
import { joinUrl } from "./service-http.js";
import { requestTarget, ServiceSessions } from "./service-sessions.js";
import { serviceTarget } from "./service-target.js";
import { serviceSlugOf, type ServiceEntry, type WidgetManifest } from "./widget-manifest.js";
import { STREAM_SECRET, type WidgetStream } from "./widget-streams.js";
import type { WidgetRecord } from "./widget-store.js";

/** How long a connection stays open after its last watcher leaves (a page reloading, a tab coming back). */
const IDLE_MS = 30_000;

interface Upstream {
  readonly connection: LiveConnection;
  readonly watchers: Set<() => void>;
  idle: ReturnType<typeof setTimeout> | undefined;
}

/** A copy of a JSON value with "{secret}" in its strings replaced by the key. */
function withSecret(value: unknown, secret: string): unknown {
  if (typeof value === "string") {
    return value.split(STREAM_SECRET).join(secret);
  }
  if (Array.isArray(value)) {
    return value.map((item) => withSecret(item, secret));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withSecret(inner, secret)]));
  }
  return value;
}

@Injectable()
export class LiveStreamsService implements OnModuleDestroy {
  private readonly logger = new Logger(LiveStreamsService.name);
  private readonly upstreams = new Map<string, Upstream>();
  private readonly generations = new Map<string, number>();

  public constructor(
    @Inject(SecretStoreService) private readonly secrets: SecretStoreService,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
  ) {}

  /** How many changes a stream has reported for this entry's action: part of its cached answers' key. */
  public generation(entryId: string, action: string): number {
    return this.generations.get(`${entryId}|${action}`) ?? 0;
  }

  /** Emits each time the stream says its actions changed, while subscribed. */
  public watch(widget: WidgetRecord, manifest: WidgetManifest, stream: WidgetStream, entry: ServiceEntry): Observable<void> {
    // A changed address or secret is a different connection.
    const key = [widget.id, entry.id, stream.name, entry.url, entry.secretId ?? "", entry.choice ?? ""].join("|");
    return new Observable<void>((subscriber) => {
      let upstream = this.upstreams.get(key);
      if (upstream === undefined) {
        const watchers = new Set<() => void>();
        const connection = new LiveConnection(stream, () => this.endpoint(manifest, stream, entry), () => {
          for (const action of stream.refresh) {
            const counted = `${entry.id}|${action}`;
            this.generations.set(counted, (this.generations.get(counted) ?? 0) + 1);
          }
          watchers.forEach((watcher) => { watcher(); });
        }, (reason) => { this.logger.warn(`Live stream "${stream.name}" of ${entry.name}: ${reason}; trying again.`); });
        upstream = { connection, watchers, idle: undefined };
        this.upstreams.set(key, upstream);
        connection.start();
      }
      const current = upstream;
      clearTimeout(current.idle);
      current.idle = undefined;
      const watcher = (): void => { subscriber.next(); };
      current.watchers.add(watcher);
      return (): void => {
        current.watchers.delete(watcher);
        if (current.watchers.size === 0) {
          current.idle = setTimeout(() => {
            current.connection.stop();
            this.upstreams.delete(key);
          }, IDLE_MS);
        }
      };
    });
  }

  public onModuleDestroy(): void {
    for (const upstream of this.upstreams.values()) {
      clearTimeout(upstream.idle);
      upstream.connection.stop();
    }
    this.upstreams.clear();
  }

  /** Where the stream connects and what it carries, from the entry's secret, as a call would. */
  private async endpoint(manifest: WidgetManifest, stream: WidgetStream, entry: ServiceEntry): Promise<LiveEndpoint> {
    const kind = manifest.services[stream.service];
    if (kind === undefined || entry.secretId === undefined) {
      throw new Error("its service has no secret");
    }
    const credential = await this.secrets.credentialFor(entry.secretId, entry.url, { type: kind.secret.type, service: serviceSlugOf(entry.kind, kind), ...(entry.choice === undefined ? {} : { choice: entry.choice }) });
    const target = serviceTarget(kind, entry.url, credential, stream.path, entry.name);
    const url = joinUrl(target.baseUrl, target.path, new URLSearchParams(target.query));
    // Shared with the entry's calls, so a session signed in for one serves both.
    const source = `${entry.url}#${entry.secretId}${entry.choice === undefined ? "" : `#${entry.choice}`}`;
    const headers = await this.sessions.run(source, kind.secret, credential, target.baseUrl, entry.name, (session) => Promise.resolve({ ...target.headers, ...session }), false, requestTarget("GET", url));
    const send = stream.send.map((message) => JSON.stringify(credential.type === "key" ? withSecret(message, credential.value) : message));
    return { url, headers, send };
  }
}
