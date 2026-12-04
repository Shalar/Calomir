/**
 * Purpose: Checks an image a widget's `image` action fetched, and turns it into what the widget receives.
 * Responsibilities: Recognise the type by its bytes (never the claimed type), keep only the types the action accepts,
 *                   refuse raster images too large in pixels, pass SVGs through the same active-content check as icons,
 *                   and build the data: URL.
 * Public APIs: checkWidgetImage, DEFAULT_IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGE_SIDE
 * Dependencies: @diademwom/icon-resolver/server (sniffImageType, prepareSvg), ../../icons/raster-size,
 *               ../../errors/app-errors, ./widget-manifest
 * Notes: The widget shows the result as <img src="data:...">, which never runs scripts; SVGs are checked anyway, and
 *        only when the action asks for them. Errors name the service, never its address.
 */
import { prepareSvg, sniffImageType } from "@diademwom/icon-resolver/server";
import { ServiceCallError } from "../../errors/app-errors.js";
import { rasterSize } from "../../icons/raster-size.js";
import type { ImageType } from "./widget-manifest.js";

export const MAX_IMAGE_BYTES = 1024 * 1024;
export const MAX_IMAGE_SIDE = 4096;

const MEDIA_TYPES: Readonly<Record<ImageType, string>> = {
  png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
};

/** Raster types an image action takes unless it lists its own. */
export const DEFAULT_IMAGE_TYPES: readonly ImageType[] = ["png", "jpeg", "webp"];

/** The image as a data: URL, if it's one of `accept` and passes the checks. */
export function checkWidgetImage(bytes: Uint8Array, accept: readonly ImageType[], service: string): string {
  const sniffed = sniffImageType(bytes);
  const allowed = new Set(accept.map((type) => MEDIA_TYPES[type]));
  if (sniffed === null || !allowed.has(sniffed)) {
    throw new ServiceCallError(`${service} didn't answer with an image of a type this widget takes.`);
  }
  let checked = bytes;
  if (sniffed === "image/svg+xml") {
    const prepared = prepareSvg(bytes);
    if (!prepared.ok) {
      throw new ServiceCallError(`${service} sent an SVG with active content, which isn't shown.`);
    }
    checked = prepared.bytes;
  } else {
    const size = rasterSize(bytes, sniffed);
    if (size === undefined || size.width < 1 || size.height < 1 || size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE) {
      throw new ServiceCallError(`${service} sent an image that couldn't be read or is larger than ${String(MAX_IMAGE_SIDE)}×${String(MAX_IMAGE_SIDE)} pixels.`);
    }
  }
  return `data:${sniffed};base64,${Buffer.from(checked).toString("base64")}`;
}
