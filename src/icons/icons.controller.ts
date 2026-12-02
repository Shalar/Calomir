/**
 * Purpose: Serves cached icons to browsers.
 * Responsibilities: GET /api/icons/:namespace/:id returns a cached icon with safe headers, or 404.
 * Public APIs: IconsController
 * Dependencies: @nestjs/common, express, @diademwom/icon-resolver/server, ./icon-cache
 * Notes: Public, because guests see menu icons too. It only reads the cache and never fetches, and icons
 *        are served with a sandboxing CSP and nosniff (iconResponseHeaders), so a cached SVG can't run code.
 */
import { Controller, Get, Inject, Param, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { CurrentRequest } from "../permissions/current-request.js";
import { iconResponseHeaders } from "@diademwom/icon-resolver/server";
import { NotFoundError } from "../errors/app-errors.js";
import { AllowWhileActionsPending, Public } from "../permissions/route-access.js";
import { CustomIconsService } from "./custom-icons.service.js";
import { IconCache } from "./icon-cache.js";

@Controller("api/icons")
@AllowWhileActionsPending()
export class IconsController {
  public constructor(
    @Inject(IconCache) private readonly icons: IconCache,
    @Inject(CustomIconsService) private readonly custom: CustomIconsService,
  ) {}

  @Get(":namespace/:id")
  @Public()
  public async serve(@Param("namespace") namespace: string, @Param("id") id: string, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    if (namespace === "custom") {
      await this.serveCustom(id, request, response);
      return;
    }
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

  /** An uploaded icon: same sandboxing headers; browsers check back (ETag) so a replaced file shows at once. */
  private async serveCustom(name: string, request: Request, response: Response): Promise<void> {
    const icon = await this.custom.read(name);
    if (icon === null) {
      response.setHeader("Cache-Control", "no-store");
      throw new NotFoundError("Icon not found.");
    }
    const headers = iconResponseHeaders({ contentType: icon.mediaType, body: icon.bytes, sourceUrl: "", fetchedAt: 0 }, 0);
    for (const [header, value] of Object.entries(headers)) {
      response.setHeader(header, value);
    }
    const etag = `"${icon.sha256}"`;
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("ETag", etag);
    if (request.headers["if-none-match"] === etag) {
      response.status(304).end();
      return;
    }
    response.status(200).end(Buffer.from(icon.bytes));
  }
}
