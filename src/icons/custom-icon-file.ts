/**
 * Purpose: Checks an uploaded icon file before it's stored, and the rules for icon names.
 * Responsibilities: Accept SVG, PNG, WebP, JPEG, GIF and ICO up to 1 MB, recognised by their bytes (never the file
 *                   name or a claimed type); pass SVGs through the same safety check as downloaded icons (nothing that
 *                   runs code or loads other resources); refuse raster images larger than 1024×1024; check names.
 * Public APIs: checkIconFile, CheckedIconFile, ICON_NAME_PATTERN, MAX_ICON_BYTES, iconNameFromFile
 * Dependencies: @diademwom/icon-resolver/server (sniffImageType, prepareSvg), ../errors/app-errors, ./raster-size
 * Notes: Problems come back as InvalidInputError on the "data" field, in plain words.
 */
import { prepareSvg, sniffImageType } from "@diademwom/icon-resolver/server";
import { InvalidInputError } from "../errors/app-errors.js";
import { rasterSize } from "./raster-size.js";

export const MAX_ICON_BYTES = 1024 * 1024;
const MAX_SIDE = 1024;
/** Lowercase letters, digits and "-", 1 to 64 characters, not starting or ending with "-". */
export const ICON_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

const ALLOWED = new Set(["image/svg+xml", "image/png", "image/webp", "image/jpeg", "image/gif", "image/x-icon"]);

export interface CheckedIconFile {
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

const refuse = (message: string): never => {
  throw new InvalidInputError(message, [], [{ path: "data", code: "invalid" }]);
};

export function checkIconFile(bytes: Uint8Array): CheckedIconFile {
  if (bytes.length === 0) {
    refuse("The file is empty.");
  }
  if (bytes.length > MAX_ICON_BYTES) {
    refuse("Icons can be at most 1 MB.");
  }
  const sniffed = sniffImageType(bytes);
  const mediaType = sniffed !== null && ALLOWED.has(sniffed) ? sniffed : refuse("This isn't an SVG, PNG, WebP, JPEG, GIF or ICO image.");
  if (mediaType === "image/svg+xml") {
    const prepared = prepareSvg(bytes);
    return { mediaType, bytes: prepared.ok ? prepared.bytes : refuse(`This SVG can't be used: ${prepared.reason}`) };
  }
  if (mediaType !== "image/x-icon") {
    const size = rasterSize(bytes, mediaType);
    if (size === undefined) {
      refuse("The image couldn't be read.");
    } else if (size.width > MAX_SIDE || size.height > MAX_SIDE) {
      refuse(`Icons can be at most ${String(MAX_SIDE)}×${String(MAX_SIDE)} pixels; this one is ${String(size.width)}×${String(size.height)}.`);
    }
  }
  return { mediaType, bytes };
}

/** A name suggested from a file name: "My App.png" → "my-app". */
export function iconNameFromFile(fileName: string): string {
  return fileName.replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
}
