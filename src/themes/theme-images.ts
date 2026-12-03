/**
 * Purpose: Stores and serves the images that come with theme bundles.
 * Responsibilities: ThemeImageStore saves the images an install returns, deletes stale or orphaned ones and reads one
 *                   for serving; ThemeImagesController serves GET /api/themes/images/:name (public, like theme CSS).
 * Public APIs: ThemeImageStore, ThemeImagesController, StoredThemeImage
 * Dependencies: @nestjs/common, @diademwom/icon-resolver/server (response headers), ../db, ../errors, ../permissions
 * Notes: Images are written only from a successful ThemeEngine load, so every stored image passed the bundle checks
 *        (type from the bytes, size and pixel limits, no active SVG content). They're served with the same sandboxing
 *        headers as icons, and browsers check back (ETag) so a replaced image shows at once.
 */
import { createHash } from "node:crypto";
import { Controller, Get, Inject, Injectable, Param, Res } from "@nestjs/common";
import { iconResponseHeaders } from "@diademwom/icon-resolver/server";
import type { ThemeImage as EngineImage } from "@diademwom/theme-engine";
import type { Request, Response } from "express";
import { DatabaseHandle } from "../db/database-handle.js";
import { ThemeImage } from "../db/entities/index.js";
import { NotFoundError } from "../errors/app-errors.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Public } from "../permissions/route-access.js";

export interface StoredThemeImage {
  readonly mediaType: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

/** Engine image names: theme-<lowercase theme name>-<slot>, or -<slot>-<mode> for a mode's own image. */
const IMAGE_NAME = /^theme-[a-z0-9][a-z0-9-]{0,63}-(backdrop|icon)(-(light|dark))?$/;

@Injectable()
export class ThemeImageStore {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  /** Stores a theme's images (replacing any of the same name) and deletes the ones nothing uses any more. */
  public async save(theme: string, images: readonly EngineImage[], stale: readonly string[]): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      for (const image of images) {
        const sha256 = createHash("sha256").update(image.bytes).digest("hex");
        await em.upsert(ThemeImage, { name: image.name, theme, mediaType: image.contentType, bytes: Buffer.from(image.bytes), size: image.bytes.byteLength, sha256, updatedAt: new Date() });
      }
      if (stale.length > 0) {
        await em.nativeDelete(ThemeImage, { name: { $in: [...stale] } });
      }
    });
  }

  /** After a theme is removed: deletes its images unless a loaded theme still uses them. */
  public async removeUnused(theme: string, inUse: ReadonlySet<string>): Promise<void> {
    const em = this.database.fork();
    const names = (await em.find(ThemeImage, { theme }, { fields: ["name"] })).map((row) => row.name).filter((name) => !inUse.has(name));
    if (names.length > 0) {
      await em.nativeDelete(ThemeImage, { name: { $in: names } });
    }
  }

  public async read(name: string): Promise<StoredThemeImage | null> {
    if (!IMAGE_NAME.test(name)) {
      return null;
    }
    const row = await this.database.fork().findOne(ThemeImage, { name }, { populate: ["bytes"] });
    return row === null ? null : { mediaType: row.mediaType, bytes: new Uint8Array(row.bytes), sha256: row.sha256 };
  }
}

@Controller("api/themes/images")
export class ThemeImagesController {
  public constructor(@Inject(ThemeImageStore) private readonly images: ThemeImageStore) {}

  @Get(":name")
  @Public()
  public async serve(@Param("name") name: string, @CurrentRequest() request: Request, @Res() response: Response): Promise<void> {
    const image = await this.images.read(name);
    if (image === null) {
      response.setHeader("Cache-Control", "no-store");
      throw new NotFoundError("Image not found.");
    }
    const headers = iconResponseHeaders({ contentType: image.mediaType, body: image.bytes, sourceUrl: "", fetchedAt: 0 }, 0);
    for (const [header, value] of Object.entries(headers)) {
      response.setHeader(header, value);
    }
    const etag = `"${image.sha256}"`;
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("ETag", etag);
    if (request.headers["if-none-match"] === etag) {
      response.status(304).end();
      return;
    }
    response.status(200).end(Buffer.from(image.bytes));
  }
}
