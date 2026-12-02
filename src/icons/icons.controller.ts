/**
 * Purpose: Serves cached icons to browsers.
 * Responsibilities: GET /api/icons/:namespace/:id returns a cached icon with safe headers, or 404.
 * Public APIs: IconsController
 * Dependencies: @nestjs/common, express, @diademwom/icon-resolver/server, ./icon-cache
 * Notes: Public, because guests see menu icons too. It only reads the cache and never fetches, and icons
 *        are served with a sandboxing CSP and nosniff (iconResponseHeaders), so a cached SVG can't run code.
 */
import { Controller, Get, Inject, Param, Res } from "@nestjs/common";
import type { Response } from "express";
import { iconResponseHeaders } from "@diademwom/icon-resolver/server";
import { NotFoundError } from "../errors/app-errors.js";
import { AllowWhileActionsPending, Public } from "../permissions/route-access.js";
import { IconCache } from "./icon-cache.js";

@Controller("api/icons")
@AllowWhileActionsPending()
export class IconsController {
  public constructor(@Inject(IconCache) private readonly icons: IconCache) {}

  @Get(":namespace/:id")
  @Public()
  public async serve(@Param("namespace") namespace: string, @Param("id") id: string, @Res() response: Response): Promise<void> {
    const icon = await this.icons.read(`${namespace}/${id}`);
    if (icon === null) {
      // Not cached yet (or the fetch failed): browsers must ask again rather than keep the 404.
      response.setHeader("Cache-Control", "no-store");
      throw new NotFoundError("Icon not cached.");
    }
    for (const [name, value] of Object.entries(iconResponseHeaders(icon, 3600))) {
      response.setHeader(name, value);
    }
    response.status(200).end(Buffer.from(icon.body));
  }
}
