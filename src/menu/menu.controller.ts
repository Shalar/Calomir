/**
 * Purpose: The menu for whoever is asking (user or guest), as JSON and as a live event stream.
 * Responsibilities: GET /api/menu returns the caller's filtered menu; GET /api/menu/events streams it again
 *                   whenever it changes for that caller (moves, edits, permission or membership changes).
 * Public APIs: MenuController, MenuTopic
 * Dependencies: @nestjs/common, rxjs, ../auth/principal-resolver, ../permissions/*, ../events/event-hub, ./menu-store
 * Notes: Both routes are public: guests have a menu too (items allowed for Guest). Filtering happens here
 *        on the server; the client never receives entries its principal can't see.
 */
import { Controller, Get, Header, Inject, Injectable, Sse, type MessageEvent } from "@nestjs/common";
import type { Request } from "express";
import type { Observable } from "rxjs";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { EventHub, type LiveTopic } from "../events/event-hub.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import type { Principal } from "../permissions/principal.js";
import { Public } from "../permissions/route-access.js";
import { buildUserMenu } from "./menu-filter.js";
import { MenuStore } from "./menu-store.js";
import type { UserMenu } from "./menu-types.js";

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
  ) {}

  @Get()
  @Public()
  public async current(@CurrentRequest() request: Request): Promise<UserMenu> {
    return this.menu.compute(await this.principals.resolve(request));
  }

  @Sse("events")
  @Public()
  // Tells nginx-style reverse proxies not to buffer the stream, so pushes arrive immediately.
  @Header("X-Accel-Buffering", "no")
  public events(@CurrentRequest() request: Request): Observable<MessageEvent> {
    return this.hub.stream(request);
  }
}
