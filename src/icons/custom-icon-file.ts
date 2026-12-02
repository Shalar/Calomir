/**
 * Purpose: Checks an uploaded icon file before it's stored, and the rules for icon names.
 * Responsibilities: Accept SVG, PNG, WebP, JPEG, GIF and ICO up to 1 MB, recognised by their bytes (never the file
 *                   name or a claimed type); pass SVGs through the same safety check as downloaded icons (nothing that
 *                   runs code or loads other resources); refuse raster images larger than 1024×1024; check names.
 * Public APIs: checkIconFile, CheckedIconFile, ICON_NAME_PATTERN, MAX_ICON_BYTES, rasterSize, iconNameFromFile
 * Dependencies: @diademwom/icon-resolver/server (sniffImageType, prepareSvg), ../errors/app-errors
 * Notes: Problems come back as InvalidInputError on the "data" field, in plain words.
 */
import { prepareSvg, sniffImageType } from "@diademwom/icon-resolver/server";
import { InvalidInputError } from "../errors/app-errors.js";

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

/** Width and height of a PNG, GIF, JPEG or WebP from its header; undefined if it can't be read. */
export function rasterSize(bytes: Uint8Array, mediaType: string): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (mediaType === "image/png") {
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (mediaType === "image/gif") {
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }
    if (mediaType === "image/webp") {
      const chunk = String.fromCharCode(...bytes.subarray(12, 16));
      if (chunk === "VP8X") {
        return { width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) };
      }
      if (chunk === "VP8L") {
        const bits = view.getUint32(21, true);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
      }
      if (chunk === "VP8 ") {
        return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
      }
      return undefined;
    }
    if (mediaType === "image/jpeg") {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          return undefined;
        }
        const marker = bytes[offset + 1] ?? 0;
        const length = view.getUint16(offset + 2);
        // Start-of-frame markers (baseline, progressive, ...) hold the size; DHT, JPG and DAC share the range.
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
        }
        offset += 2 + length;
      }
      return undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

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
