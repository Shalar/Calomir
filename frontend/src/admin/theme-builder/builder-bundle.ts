/**
 * Purpose: The theme builder's images and bundles: which image files a theme uses, their checks in the browser, the
 *          .zip the server checks, installs and the admin downloads, and the preview's image addresses.
 * Responsibilities: List the files the image tokens refer to, give each its bundle file name from its type, refuse
 *                   the wrong type or size before upload, zip theme.json with the used images, encode it for the API,
 *                   and swap the engine's image addresses in preview CSS for the chosen files' blob URLs.
 * Public APIs: BuilderImage, BuilderImages, usedImageFiles, imageProblem, bundleFileName, buildBundle, toBase64,
 *              previewCssWithImages, IMAGE_TYPES, ImageSlot
 * Dependencies: fflate (zipSync), ../../../../src/themes/builder-values, ./builder-model
 * Notes: The server reads every bundle again with theme-engine's strict reader; these checks only save a round trip.
 *        A bundle holds only images some mode uses, since the engine refuses unused ones.
 */
import { strToU8, zipSync, type Zippable } from "fflate";
import type { BuilderImageFile } from "../../../../src/themes/builder-values.js";
import { asText, type BuilderTheme } from "./builder-model.js";

/** A chosen image file; `id` changes whenever it's replaced, so checks and previews know. */
export interface BuilderImage {
  readonly blob: Blob;
  readonly id: number;
}

export type BuilderImages = Readonly<Partial<Record<BuilderImageFile, BuilderImage>>>;

/** The types theme-engine accepts per slot, with their bundle extension. */
export const IMAGE_TYPES: Readonly<Record<ImageSlot, Readonly<Record<string, string>>>> = {
  backdrop: { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" },
  icon: { "image/svg+xml": "svg", "image/png": "png", "image/webp": "webp" },
  "backdrop-narrow": { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" },
};

/** theme-engine's image slots: the backdrop, the icon, and the backdrop for narrow screens. */
export type ImageSlot = "backdrop" | "icon" | "backdrop-narrow";

/** theme-engine's per-image limit. */
const MAX_IMAGE_BYTES = 1024 * 1024;

const slotOf = (file: BuilderImageFile): ImageSlot => (file.startsWith("icon") ? "icon" : file.startsWith("backdrop-narrow") ? "backdrop-narrow" : "backdrop");

/** The image files any mode of the theme refers to. */
export function usedImageFiles(theme: BuilderTheme): BuilderImageFile[] {
  const used = new Set<BuilderImageFile>();
  for (const mode of theme.modes) {
    for (const path of ["backdrop.image", "backdrop.narrow-image", "brand.icon"]) {
      const value = asText(theme.values[mode]?.[path]);
      if (value !== "" && value !== "none") {
        used.add(value as BuilderImageFile);
      }
    }
  }
  return [...used];
}

/** Why a file can't be this image ("type" or "size"), or undefined if it can. */
export function imageProblem(file: BuilderImageFile, blob: Blob): "type" | "size" | undefined {
  if (IMAGE_TYPES[slotOf(file)][blob.type] === undefined) {
    return "type";
  }
  return blob.size > MAX_IMAGE_BYTES ? "size" : undefined;
}

/** `backdrop-dark.png` for a PNG chosen as the dark backdrop. */
export function bundleFileName(file: BuilderImageFile, blob: Blob): string {
  return `${file}.${IMAGE_TYPES[slotOf(file)][blob.type] ?? "png"}`;
}

/** The bundle: theme.json plus every used image that's been chosen. */
export async function buildBundle(document: unknown, theme: BuilderTheme, images: BuilderImages): Promise<Uint8Array> {
  const files: Zippable = { "theme.json": strToU8(JSON.stringify(document, null, 2)) };
  for (const file of usedImageFiles(theme)) {
    const image = images[file];
    if (image !== undefined) {
      files[bundleFileName(file, image.blob)] = new Uint8Array(await image.blob.arrayBuffer());
    }
  }
  return zipSync(files, { level: 6 });
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

/** Preview CSS with the engine's addresses for `owner`'s images replaced by the chosen files' blob URLs. */
export function previewCssWithImages(css: string, owner: string, urls: Readonly<Partial<Record<BuilderImageFile, string>>>): string {
  return css.replace(/url\("\/api\/themes\/images\/theme-([a-z0-9-]+)"\)/g, (whole, name: string) => {
    const file = name.startsWith(`${owner}-`) ? (name.slice(owner.length + 1) as BuilderImageFile) : undefined;
    const url = file === undefined ? undefined : urls[file];
    return url === undefined ? whole : `url("${url}")`;
  });
}
