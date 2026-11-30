/**
 * Purpose: Opens and checks an uploaded widget package (a zip) before anything is stored.
 * Responsibilities: Enforce size and file-count limits (also on the unpacked size, against zip bombs), allow only
 *                   manifest.json and files under ui/ with known types, refuse unsafe paths, validate the manifest,
 *                   check its UI entry exists, and hash the zip.
 * Public APIs: readWidgetPackage, ReadPackage, PackageFile, contentTypeOf, MAX_PACKAGE_BYTES
 * Dependencies: node:crypto, fflate, ../../errors/app-errors, ./widget-manifest
 * Notes: Pure apart from hashing. Errors list every problem found, for the admin's upload screen.
 */
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { InvalidInputError } from "../../errors/app-errors.js";
import { widgetManifestSchema, type WidgetManifest } from "./widget-manifest.js";

export const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 100;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  woff2: "font/woff2",
};

export interface PackageFile {
  readonly contentType: string;
  readonly content: Uint8Array;
}

export interface ReadPackage {
  readonly manifest: WidgetManifest;
  /** Paths relative to ui/ (e.g. "index.html", "assets/app.js"). */
  readonly files: ReadonlyMap<string, PackageFile>;
  readonly sha256: string;
}

/** The content type for a UI file name, or undefined when the type isn't allowed. */
export function contentTypeOf(path: string): string | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return extension === undefined ? undefined : CONTENT_TYPES[extension];
}

function safePath(path: string): boolean {
  return path.length <= 200 && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0")
    && path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".." && /^[A-Za-z0-9._-]+$/.test(segment));
}

export function readWidgetPackage(zip: Uint8Array): ReadPackage {
  if (zip.byteLength > MAX_PACKAGE_BYTES) {
    throw new InvalidInputError(`The package is larger than ${String(MAX_PACKAGE_BYTES / 1024 / 1024)} MB.`);
  }
  const problems: string[] = [];
  let unpacked = 0;
  let count = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip, {
      filter: (file) => {
        count += 1;
        unpacked += file.originalSize;
        if (count > MAX_FILES || unpacked > MAX_UNPACKED_BYTES) {
          throw new InvalidInputError(`The package holds more than ${String(MAX_FILES)} files or ${String(MAX_UNPACKED_BYTES / 1024 / 1024)} MB unpacked.`);
        }
        return !file.name.endsWith("/");
      },
    });
  } catch (error: unknown) {
    if (error instanceof InvalidInputError) {
      throw error;
    }
    throw new InvalidInputError("That isn't a readable zip file.");
  }
  const files = new Map<string, PackageFile>();
  let manifestBytes: Uint8Array | undefined;
  for (const [name, content] of Object.entries(entries)) {
    if (name === "manifest.json") {
      manifestBytes = content;
      continue;
    }
    if (!name.startsWith("ui/") || !safePath(name)) {
      problems.push(`${name}: only manifest.json and files under ui/ with plain names are allowed.`);
      continue;
    }
    const path = name.slice("ui/".length);
    const contentType = contentTypeOf(path);
    if (contentType === undefined) {
      problems.push(`${name}: this file type isn't allowed (html, js, css, json, svg, png, woff2).`);
      continue;
    }
    files.set(path, { contentType, content });
  }
  if (manifestBytes === undefined) {
    throw new InvalidInputError("The package has no manifest.json at its top level.", problems);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes));
  } catch {
    throw new InvalidInputError("manifest.json isn't valid JSON.", problems);
  }
  const parsed = widgetManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidInputError("manifest.json doesn't follow the widget manifest format.", [
      ...problems, ...parsed.error.issues.map((issue) => `${issue.path.join(".") || "manifest"}: ${issue.message}`),
    ]);
  }
  if (!files.has(parsed.data.ui.entry)) {
    problems.push(`The manifest's UI entry ui/${parsed.data.ui.entry} isn't in the package.`);
  }
  if (problems.length > 0) {
    throw new InvalidInputError("The package can't be installed.", problems);
  }
  return { manifest: parsed.data, files, sha256: createHash("sha256").update(zip).digest("hex") };
}
