/**
 * Purpose: Widget routes for everyone (guests included, when an admin allows them a widget).
 * Responsibilities: GET /api/widgets (the viewer's widgets), GET /api/widgets/:id/start (a widget's start-up
 *                   payload), POST /api/widgets/:id/actions/:action (run one of its declared actions), GET
 *                   /api/widgets/:id/open?url= (redirect to a link the widget may open), POST /api/widgets/:id/link
 *                   (check one, to open it in a menu app's frame), the viewer's own storage under
 *                   /api/widgets/:id/storage (list, read, write, remove; signed-in viewers of widgets that declare
 *                   it), the widget's shared storage under /api/widgets/:id/shared-storage (everyone who sees it
 *                   reads; those who may change data write), the viewer's own sources under /api/widgets/:id/sources (list, add, remove), their own sign-ins to the
 *                   widget's services under /api/widgets/:id/sign-ins (list, sign in, sign out, and flows at the
 *                   service: start and follow), GET /api/widgets/live?s=<widget>:<stream>:<entry> (an event stream
 *                   saying when the widgets' live streams changed), and the live topic that keeps open boards' widget
 *                   lists current.
 * Public APIs: WidgetsController, WidgetsTopic
 * Dependencies: @nestjs/common, rxjs, ../../auth/principal-resolver, ./widgets.service, ./widget-schemas,
 *               ./live-streams.service
 * Notes: These are called by Calomir's own page on behalf of the sandboxed widget iframe, which can't reach the API
 *        itself (no cookies, opaque origin, and API writes need same-site JSON). Identity comes from the session.
 */
import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Injectable, Param, Post, Put, Query, Res, Sse, type MessageEvent } from "@nestjs/common";
import { Observable, type Subscription } from "rxjs";
import type { Request, Response } from "express";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import type { LiveTopic } from "../../events/event-hub.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import type { Principal } from "../../permissions/principal.js";
import { Public } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { z } from "zod";
import type { MenuLinkTarget } from "../../menu/menu-links.js";
import { WidgetStorageService, type StorageUsage } from "./widget-storage.service.js";
import { actionCallSchema, ownSourceSchema, signInSchema } from "./widget-schemas.js";
import { WidgetsService, type OwnSourcesView, type WidgetStart, type WidgetSummary } from "./widgets.service.js";
import { SignInsService, type FlowView, type SignInsView } from "./sign-ins.service.js";
import { SharedStorageService, type SharedStorageUsage } from "./shared-storage.service.js";
import { LiveStreamsService } from "./live-streams.service.js";
import { AuditLog } from "../../audit/audit-log.js";

const id = z.uuid();
const actionName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);
/** One live stream to watch: "<widget id>:<stream name>:<service entry id>". */
const LIVE_WANTED = /^([0-9a-f-]{36}):([a-z][a-zA-Z0-9]{0,39}):([0-9a-f-]{36})$/;
const MAX_LIVE = 50;
const LIVE_RECHECK_MS = 60_000;
const LIVE_PING_MS = 25_000;

@Injectable()
export class WidgetsTopic implements LiveTopic {
  public readonly name = "widgets";

  public constructor(@Inject(WidgetsService) private readonly widgets: WidgetsService) {}

  public async compute(principal: Principal): Promise<WidgetSummary[]> {
    return this.widgets.visible(principal);
  }
}

@Controller("api/widgets")
@Public()
export class WidgetsController {
  public constructor(
    @Inject(WidgetsService) private readonly widgets: WidgetsService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(WidgetStorageService) private readonly storage: WidgetStorageService,
    @Inject(SignInsService) private readonly signInService: SignInsService,
    @Inject(SharedStorageService) private readonly shared: SharedStorageService,
    @Inject(LiveStreamsService) private readonly live: LiveStreamsService,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  /** When a widget was last reported stopped for leaving its page, by widget and viewer: one audit entry per while. */
  private readonly stoppedReports = new Map<string, number>();

  /**
   * The page stopped a widget's frame for trying to leave its own page (navigating elsewhere, or starting over):
   * recorded in the audit log, at most once per widget and viewer every ten minutes, for a widget the viewer sees.
   */
  @Post(":id/stopped")
  @HttpCode(204)
  public async stopped(@Param("id") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(z.object({ reason: z.enum(["navigated", "restarted"]) }).strict(), body);
    const principal = await this.principals.resolve(request);
    const widget = await this.widgets.reportable(principal, parseInput(id, widgetId));
    const key = `${widget.id}|${principal.kind === "user" ? principal.userId : `guest:${request.ip ?? ""}`}`;
    const last = this.stoppedReports.get(key) ?? 0;
    if (Date.now() - last < 10 * 60_000) {
      return;
    }
    if (this.stoppedReports.size > 10_000) {
      this.stoppedReports.clear();
    }
    this.stoppedReports.set(key, Date.now());
    await this.audit.record({ actor: principal, action: "widget.frameStopped", target: widget.id, details: { widget: widget.title, package: widget.type, reason: input.reason } });
  }

  /**
   * The live streams this page's widgets watch, as one event stream: "changed" when a stream's actions changed,
   * "unavailable" when the viewer may not (or no longer) watch one. Each is checked as the viewer, on connect and
   * every minute; a change of who is signed in ends the stream (the page opens it again).
   */
  @Sse("live")
  // Tells nginx-style reverse proxies not to buffer the stream, so changes arrive immediately.
  @Header("X-Accel-Buffering", "no")
  public liveStreams(@Query("s") wanted: unknown, @CurrentRequest() request: Request): Observable<MessageEvent> {
    const list = (Array.isArray(wanted) ? wanted : [wanted]).filter((one): one is string => typeof one === "string").slice(0, MAX_LIVE);
    return new Observable<MessageEvent>((subscriber) => {
      const watching = new Map<string, Subscription>();
      const refused = new Set<string>();
      let identity: string | undefined;
      const check = async (): Promise<void> => {
        const principal = await this.principals.resolveFresh(request);
        const who = principal.kind === "guest" ? "guest" : `${principal.userId}:${principal.sessionId}`;
        if (identity !== undefined && identity !== who) {
          subscriber.complete();
          return;
        }
        identity = who;
        for (const one of new Set(list)) {
          const match = LIVE_WANTED.exec(one);
          const said = { widget: match?.[1] ?? "", stream: match?.[2] ?? "", service: match?.[3] ?? "" };
          try {
            if (match === null) {
              throw new Error("malformed");
            }
            const found = await this.widgets.liveStream(principal, said.widget, said.stream, said.service);
            refused.delete(one);
            if (!watching.has(one) && !subscriber.closed) {
              watching.set(one, this.live.watch(found.widget, found.manifest, found.stream, found.entry).subscribe(() => {
                subscriber.next({ type: "changed", data: JSON.stringify(said) });
              }));
            }
          } catch {
            watching.get(one)?.unsubscribe();
            watching.delete(one);
            if (!refused.has(one)) {
              refused.add(one);
              subscriber.next({ type: "unavailable", data: JSON.stringify(said) });
            }
          }
        }
      };
      void check();
      const recheck = setInterval(() => { void check(); }, LIVE_RECHECK_MS);
      const ping = setInterval(() => { subscriber.next({ type: "ping", data: "" }); }, LIVE_PING_MS);
      return (): void => {
        clearInterval(recheck);
        clearInterval(ping);
        watching.forEach((subscription) => { subscription.unsubscribe(); });
      };
    });
  }

  @Get()
  public async list(@CurrentRequest() request: Request): Promise<WidgetSummary[]> {
    return this.widgets.visible(await this.principals.resolve(request));
  }

  @Get(":id/start")
  public async start(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<WidgetStart> {
    return this.widgets.start(await this.principals.resolve(request), parseInput(id, widgetId));
  }

  /**
   * host.openLink: redirects to the link if this viewer may open it from this widget. The frame opens this route in
   * a new tab without an opener, so the check is the server's and the tab starts from the viewer's own click.
   */
  @Get(":id/open")
  public async open(@Param("id") widgetId: string, @Query("url") url: unknown, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    const target = await this.widgets.link(await this.principals.resolve(request), parseInput(id, widgetId), parseInput(z.string().min(1).max(2000), url));
    response.set({ "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" }).redirect(302, target.url);
  }

  /** host.openLink into a menu app's frame: where the link goes (and in which item), if this viewer may open it. */
  @Post(":id/link")
  @HttpCode(200)
  public async link(@Param("id") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<MenuLinkTarget> {
    const input = parseInput(z.object({ url: z.string().min(1).max(2000) }).strict(), body);
    return this.widgets.link(await this.principals.resolve(request), parseInput(id, widgetId), input.url);
  }

  /** "Your sources": the viewer's own sources here, and what they may add. */
  @Get(":id/sources")
  public async ownSources(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<OwnSourcesView> {
    return this.widgets.ownSources(await this.principals.resolve(request), parseInput(id, widgetId));
  }

  @Post(":id/sources")
  public async addOwnSource(@Param("id") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<{ readonly id: string }> {
    const input = parseInput(ownSourceSchema, body);
    return { id: await this.widgets.addOwnSource(await this.principals.resolve(request), parseInput(id, widgetId), input) };
  }

  @Delete(":id/sources/:sourceId")
  @HttpCode(204)
  public async removeOwnSource(@Param("id") widgetId: string, @Param("sourceId") sourceId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.widgets.removeOwnSource(await this.principals.resolve(request), parseInput(id, widgetId), parseInput(id, sourceId));
  }

  /** The Sign in dialog: the services the viewer signs in to themselves, and whether they have. */
  @Get(":id/sign-ins")
  public async signIns(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<SignInsView> {
    return this.signInService.list(await this.principals.resolve(request), parseInput(id, widgetId));
  }

  /** Starts a sign-in at the service itself (Plex, Jellyfin Quick Connect): where to approve it, or the code. */
  @Post(":id/sign-ins/:entryId/flow")
  public async startFlow(@Param("id") widgetId: string, @Param("entryId") entryId: string, @CurrentRequest() request: Request): Promise<FlowView> {
    return this.signInService.startFlow(await this.principals.resolve(request), parseInput(id, widgetId), parseInput(id, entryId));
  }

  /** Whether that sign-in is done yet (then it's tried and saved). */
  @Get(":id/sign-ins/:entryId/flow/:flowId")
  public async followFlow(@Param("id") widgetId: string, @Param("entryId") entryId: string, @Param("flowId") flowId: string, @CurrentRequest() request: Request): Promise<FlowView> {
    return this.signInService.followFlow(await this.principals.resolve(request), parseInput(id, widgetId), parseInput(id, entryId), parseInput(id, flowId));
  }

  /** Signs the viewer in to one service: tried first, saved (encrypted) only if it works. */
  @Put(":id/sign-ins/:entryId")
  @HttpCode(204)
  public async signIn(@Param("id") widgetId: string, @Param("entryId") entryId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(signInSchema, body);
    await this.signInService.signIn(await this.principals.resolve(request), parseInput(id, widgetId), parseInput(id, entryId), input.credential);
  }

  @Delete(":id/sign-ins/:entryId")
  @HttpCode(204)
  public async signOut(@Param("id") widgetId: string, @Param("entryId") entryId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.signInService.signOut(await this.principals.resolve(request), parseInput(id, widgetId), parseInput(id, entryId));
  }

  /** The viewer's own storage keys, and how much of their cap they use. */
  @Get(":id/storage")
  public async storageKeys(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<StorageUsage & { readonly keys: readonly string[] }> {
    const widget = parseInput(id, widgetId);
    return this.storage.keys(widget, await this.widgets.storageUser(await this.principals.resolve(request), widget));
  }

  @Get(":id/storage/:key")
  public async storageGet(@Param("id") widgetId: string, @Param("key") key: string, @CurrentRequest() request: Request): Promise<{ readonly found: boolean; readonly value?: unknown }> {
    const widget = parseInput(id, widgetId);
    const value = await this.storage.get(widget, await this.widgets.storageUser(await this.principals.resolve(request), widget), key);
    return value === undefined ? { found: false } : { found: true, value };
  }

  @Put(":id/storage/:key")
  @HttpCode(204)
  public async storageSet(@Param("id") widgetId: string, @Param("key") key: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const widget = parseInput(id, widgetId);
    const input = parseInput(z.object({ value: z.json() }).strict(), body);
    await this.storage.set(widget, await this.widgets.storageUser(await this.principals.resolve(request), widget), key, input.value);
  }

  @Delete(":id/storage/:key")
  @HttpCode(204)
  public async storageRemove(@Param("id") widgetId: string, @Param("key") key: string, @CurrentRequest() request: Request): Promise<void> {
    const widget = parseInput(id, widgetId);
    await this.storage.remove(widget, await this.widgets.storageUser(await this.principals.resolve(request), widget), key);
  }

  /** The widget's shared storage: its keys and use (anyone who sees the widget). */
  @Get(":id/shared-storage")
  public async sharedKeys(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<SharedStorageUsage & { readonly keys: readonly string[] }> {
    const widget = parseInput(id, widgetId);
    const access = await this.widgets.sharedStorage(await this.principals.resolve(request), widget, false);
    return this.shared.keys(widget, access.size);
  }

  @Get(":id/shared-storage/:key")
  public async sharedGet(@Param("id") widgetId: string, @Param("key") key: string, @CurrentRequest() request: Request): Promise<{ readonly found: boolean; readonly value?: unknown }> {
    const widget = parseInput(id, widgetId);
    await this.widgets.sharedStorage(await this.principals.resolve(request), widget, false);
    const value = await this.shared.get(widget, key);
    return value === undefined ? { found: false } : { found: true, value };
  }

  @Put(":id/shared-storage/:key")
  @HttpCode(204)
  public async sharedSet(@Param("id") widgetId: string, @Param("key") key: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const widget = parseInput(id, widgetId);
    const input = parseInput(z.object({ value: z.json() }).strict(), body);
    const access = await this.widgets.sharedStorage(await this.principals.resolve(request), widget, true);
    await this.shared.set(widget, access.size, access.userId ?? "", key, input.value);
  }

  @Delete(":id/shared-storage/:key")
  @HttpCode(204)
  public async sharedRemove(@Param("id") widgetId: string, @Param("key") key: string, @CurrentRequest() request: Request): Promise<void> {
    const widget = parseInput(id, widgetId);
    await this.widgets.sharedStorage(await this.principals.resolve(request), widget, true);
    await this.shared.remove(widget, key);
  }

  @Post(":id/actions/:action")
  @HttpCode(200)
  public async run(@Param("id") widgetId: string, @Param("action") action: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<{ readonly data: unknown }> {
    const input = parseInput(actionCallSchema, body);
    const data = await this.widgets.run(await this.principals.resolve(request), parseInput(id, widgetId), parseInput(actionName, action), input.service, {
      ...(input.path === undefined ? {} : { path: input.path }),
      ...(input.query === undefined ? {} : { query: input.query }),
      ...(input.body === undefined ? {} : { body: input.body }),
    });
    return { data };
  }
}
