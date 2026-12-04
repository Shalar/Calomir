/**
 * Purpose: Widget routes for everyone (guests included, when an admin allows them a widget).
 * Responsibilities: GET /api/widgets (the viewer's widgets), GET /api/widgets/:id/start (a widget's start-up
 *                   payload), POST /api/widgets/:id/actions/:action (run one of its declared actions), and the live
 *                   topic that keeps open boards' widget lists current.
 * Public APIs: WidgetsController, WidgetsTopic
 * Dependencies: @nestjs/common, ../../auth/principal-resolver, ./widgets.service, ./widget-schemas
 * Notes: These are called by Calomir's own page on behalf of the sandboxed widget iframe, which can't reach the API
 *        itself (no cookies, opaque origin, and API writes need same-site JSON). Identity comes from the session.
 */
import { Body, Controller, Get, HttpCode, Inject, Injectable, Param, Post } from "@nestjs/common";
import type { Request } from "express";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import type { LiveTopic } from "../../events/event-hub.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import type { Principal } from "../../permissions/principal.js";
import { Public } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { z } from "zod";
import { actionCallSchema } from "./widget-schemas.js";
import { WidgetsService, type WidgetStart, type WidgetSummary } from "./widgets.service.js";

const id = z.uuid();
const actionName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);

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
  ) {}

  @Get()
  public async list(@CurrentRequest() request: Request): Promise<WidgetSummary[]> {
    return this.widgets.visible(await this.principals.resolve(request));
  }

  @Get(":id/start")
  public async start(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<WidgetStart> {
    return this.widgets.start(await this.principals.resolve(request), parseInput(id, widgetId));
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
