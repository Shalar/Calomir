/**
 * Purpose: Per-connection Server-Sent Events fan-out, shared by the menu now and widgets later.
 * Responsibilities: For each open stream, compute every registered topic for that stream's principal, send
 *                   it on connect, and send it again only when its content changed (after a change-feed
 *                   signal or a periodic re-check). Re-resolve the principal from the session each time, so
 *                   sign-out, expiry and revalidation reach open streams; send keep-alive pings.
 * Public APIs: EventHub, LiveTopic, LIVE_TOPICS
 * Dependencies: @nestjs/common, rxjs, express types, ../auth/principal-resolver, ./change-feed
 * Notes: Content is computed per principal on the server, so a stream never carries anything its user
 *        can't see. Identity changes are sent as a "principal" event; the client then reloads /api/me.
 */
import { Inject, Injectable, Logger, type MessageEvent } from "@nestjs/common";
import type { Request } from "express";
import { Observable } from "rxjs";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import type { Principal } from "../permissions/principal.js";
import { ChangeFeed } from "./change-feed.js";

/** Something a stream keeps up to date, e.g. the user's menu. */
export interface LiveTopic {
  readonly name: string;
  compute(principal: Principal): Promise<unknown>;
}

export const LIVE_TOPICS = Symbol("LiveTopics");

/** Re-check even without a change signal, so session expiry and IdP revalidation are noticed. */
const RECHECK_MS = 60_000;
const PING_MS = 25_000;

@Injectable()
export class EventHub {
  private readonly logger = new Logger(EventHub.name);

  public constructor(
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(ChangeFeed) private readonly feed: ChangeFeed,
    @Inject(LIVE_TOPICS) private readonly topics: readonly LiveTopic[],
  ) {}

  public stream(request: Request): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      const sent = new Map<string, string>();
      let identity: string | undefined;
      let running: Promise<void> | undefined;
      let again = false;

      const refresh = async (): Promise<void> => {
        const principal = await this.principals.resolveFresh(request);
        const who = principal.kind === "guest" ? "guest" : `${principal.userId}:${principal.sessionId}`;
        if (identity !== undefined && identity !== who) {
          subscriber.next({ type: "principal", data: { kind: principal.kind } });
        }
        identity = who;
        for (const topic of this.topics) {
          const body = JSON.stringify(await topic.compute(principal));
          if (sent.get(topic.name) !== body) {
            sent.set(topic.name, body);
            subscriber.next({ type: topic.name, data: body });
          }
        }
      };
      const schedule = (): void => {
        if (running !== undefined) {
          again = true;
          return;
        }
        running = refresh()
          .catch((error: unknown) => {
            this.logger.warn(`Stream refresh failed: ${error instanceof Error ? error.constructor.name : "unknown error"}`);
          })
          .finally(() => {
            running = undefined;
            if (again) {
              again = false;
              schedule();
            }
          });
      };

      schedule();
      const unlisten = this.feed.listen(schedule);
      const recheck = setInterval(schedule, RECHECK_MS);
      const ping = setInterval(() => { subscriber.next({ type: "ping", data: "" }); }, PING_MS);
      return (): void => {
        unlisten();
        clearInterval(recheck);
        clearInterval(ping);
      };
    });
  }
}
