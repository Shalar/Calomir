/**
 * Purpose: The menu for whoever is asking (user or guest), as JSON and as a live event stream.
 * Responsibilities: GET /api/menu returns the caller's filtered menu; GET /api/menu/status says whether each of its
 *                   apps answers (menu.status); GET /api/menu/frame/:id is the page an app is framed in (see
 *                   ./menu-frame); GET /api/menu/events streams it again
 *                   whenever it changes for that caller (moves, edits, permission or membership changes).
 * Public APIs: MenuController, MenuTopic
 * Dependencies: @nestjs/common, rxjs, ../auth/principal-resolver, ../permissions/*, ../events/event-hub, ./menu-store
 * Notes: Both routes are public: guests have a menu too (items allowed for Guest). Filtering happens here
 *        on the server; the client never receives entries its principal can't see.
 */
import { Controller, Get, Header, Inject, Injectable, Param, Query, Res, Sse, type MessageEvent } from "@nestjs/common";
import type { Request, Response } from "express";
import type { Observable } from "rxjs";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { EventHub, type LiveTopic } from "../events/event-hub.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import type { Principal } from "../permissions/principal.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { Public, RequirePermission } from "../permissions/route-access.js";
import { ForbiddenError, NotFoundError } from "../errors/app-errors.js";
import { buildUserMenu, isItemVisible } from "./menu-filter.js";
import { frameAddress, framePage, fromCalomir, MENU_FRAME_CSP } from "./menu-frame.js";
import { MenuStore } from "./menu-store.js";
import { MenuStatusService, type AppStatus } from "./menu-status.js";
import type { UserMenu, UserMenuItem } from "./menu-types.js";

@Injectable()
export class MenuTopic implements LiveTopic {
  public readonly name = "menu";

  public constructor(
    @Inject(MenuStore) private readonly store: MenuStore,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
  ) {}

  public async compute(principal: Principal): Promise<UserMenu> {
    return buildUserMenu(await this.store.snapshot(), await this.permissions.audienceOf(principal));
  }
}

@Controller("api/menu")
export class MenuController {
  public constructor(
    @Inject(MenuTopic) private readonly menu: MenuTopic,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(EventHub) private readonly hub: EventHub,
    @Inject(MenuStore) private readonly store: MenuStore,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(MenuStatusService) private readonly statuses: MenuStatusService,
  ) {}

  @Get()
  @Public()
  public async current(@CurrentRequest() request: Request): Promise<UserMenu> {
    return this.menu.compute(await this.principals.resolve(request));
  }

  /** Whether each app the viewer has answers, for the badges on menu icons. */
  @Get("status")
  @RequirePermission(Permissions.menuStatus)
  public async status(@CurrentRequest() request: Request): Promise<Record<string, AppStatus>> {
    const principal = await this.principals.resolve(request);
    const audience = await this.permissions.audienceOf(principal);
    return this.statuses.statusOf((await this.store.snapshot()).entries.filter((entry) => isItemVisible(entry, audience)));
  }

  /** The page an app the viewer has is framed in: its address, or `to` under it (a widget's link). */
  @Get("frame/:id")
  @Public()
  public async frame(@Param("id") id: string, @Query("to") to: unknown, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    if (!fromCalomir(request.headers, request.headers.host)) {
      throw new ForbiddenError("Apps are framed only by Calomir's own page.");
    }
    const items = (await this.menu.compute(await this.principals.resolve(request))).entries
      .flatMap((entry): readonly UserMenuItem[] => entry.kind === "folder" ? entry.items : [entry]);
    const item = items.find((candidate) => candidate.id === id);
    const address = item === undefined ? undefined : frameAddress(item, typeof to === "string" && to !== "" ? to : undefined);
    if (item === undefined || address === undefined) {
      throw new NotFoundError("No such app to frame.");
    }
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader("Content-Security-Policy", MENU_FRAME_CSP);
    response.setHeader("Cache-Control", "no-store");
    response.status(200).end(framePage(address, item.label));
  }

  @Sse("events")
  @Public()
  // Tells nginx-style reverse proxies not to buffer the stream, so pushes arrive immediately.
  @Header("X-Accel-Buffering", "no")
  public events(@CurrentRequest() request: Request): Observable<MessageEvent> {
    return this.hub.stream(request);
  }
}
