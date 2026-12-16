/**
 * Purpose: Opens and checks an uploaded widget package (a zip) before anything is stored.
 * Responsibilities: Read the zip with the strict reader (safe-zip, the same rules as theme bundles): only
 *                   manifest.json and files under ui/ with plain names and known types, each within its own size
 *                   limit (so nothing inflates past it), no links, encryption, hidden or prepended data, duplicates or
 *                   checksum mismatches. Check that images, SVGs and fonts are what their names say (SVGs must not run
 *                   code or load anything), refuse files that would have the browser reach another site by itself
 *                   (connection hints, srcdoc frames: ./connection-hints), validate the manifest, check its UI entry
 *                   exists, and hash the zip.
 * Public APIs: readWidgetPackage, ReadPackage, PackageFile, contentTypeOf, servedFileProblem, MAX_PACKAGE_BYTES
 * Dependencies: node:crypto, @diademwom/icon-resolver/server (sniffImageType, findSvgActiveContent),
 *               ../../errors/app-errors, ./safe-zip, ./widget-manifest, ./connection-hints
 * Notes: Pure apart from hashing. Problems come back in plain words for the admin's upload screen.
 */
import { createHash } from "node:crypto";
import { findSvgActiveContent, sniffImageType } from "@diademwom/icon-resolver/server";
import { InvalidInputError } from "../../errors/app-errors.js";
import { readZip, ZipError, type ZipEntry } from "./safe-zip.js";
import { REFUSAL_REASONS, refusedWordIn } from "./connection-hints.js";
import { widgetManifestSchema, type WidgetManifest } from "./widget-manifest.js";

export const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 100;
const MAX_MANIFEST_BYTES = 256 * 1024;
/** Unpacked size allowed per file, by type: no single file can inflate past this (zip bombs). */
const MAX_FILE_BYTES: Readonly<Record<string, number>> = { html: 1024 * 1024, js: 2 * 1024 * 1024, mjs: 2 * 1024 * 1024, css: 1024 * 1024, json: 1024 * 1024, svg: 512 * 1024, png: 1024 * 1024, woff2: 1024 * 1024 };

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
  /** Why the allow-list refused a name, for a plain message when the reader stops at it. */
  let refusedBecause: string | undefined;
  let entries: readonly ZipEntry[];
  try {
    entries = readZip(zip, {
      maxArchiveBytes: MAX_PACKAGE_BYTES,
      maxEntries: MAX_FILES,
      maxEntryBytes: (name) => {
        if (name === "manifest.json") {
          return MAX_MANIFEST_BYTES;
        }
        if (!name.startsWith("ui/") || !safePath(name)) {
          refusedBecause = `${name}: only manifest.json and files under ui/ with plain names are allowed.`;
          return undefined;
        }
        const limit = MAX_FILE_BYTES[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ""];
        if (limit === undefined) {
          refusedBecause = `${name}: this file type isn't allowed (html, js, css, json, svg, png, woff2).`;
        }
        return limit;
      },
    });
  } catch (error: unknown) {
    if (error instanceof ZipError) {
      throw new InvalidInputError("The package can't be installed.", [refusedBecause ?? error.message]);
    }
    throw new InvalidInputError("That isn't a readable zip file.");
  }
  const unpacked = entries.reduce((total, entry) => total + entry.bytes.length, 0);
  if (unpacked > MAX_UNPACKED_BYTES) {
    throw new InvalidInputError(`The package holds more than ${String(MAX_UNPACKED_BYTES / 1024 / 1024)} MB unpacked.`);
  }
  const files = new Map<string, PackageFile>();
  let manifestBytes: Uint8Array | undefined;
  for (const { name, bytes: content } of entries) {
    if (name === "manifest.json") {
      manifestBytes = content;
      continue;
    }
    const path = name.slice("ui/".length);
    const contentType = contentTypeOf(path) ?? "";
    const mismatch = fileProblem(contentType, content);
    if (mismatch !== undefined) {
      problems.push(`${name}: ${mismatch}`);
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

/**
 * What's wrong with a text file Calomir would serve to a widget's frame: a refused word (./connection-hints), as a
 * sentence. Checked at install, and again when served (for packages installed before the check).
 */
export function servedFileProblem(contentType: string, content: Uint8Array): string | undefined {
  if (!/^(text\/|image\/svg\+xml|application\/json)/.test(contentType)) {
    return undefined;
  }
  const word = refusedWordIn(new TextDecoder("utf-8").decode(content), contentType.startsWith("text/html"));
  return word === undefined ? undefined : `this file can't be used: ${REFUSAL_REASONS[word] ?? word}.`;
}

/** Binary and SVG files must be what their names say, and SVGs must be inert, like icons; text can't reach out. */
function fileProblem(contentType: string, content: Uint8Array): string | undefined {
    const reaching = servedFileProblem(contentType, content);
    if (reaching !== undefined) {
      return reaching;
    }
    if (contentType === "image/png" && sniffImageType(content) !== "image/png") {
      return "this isn't a PNG image.";
    }
    if (contentType === "image/svg+xml") {
      if (sniffImageType(content) !== "image/svg+xml") {
        return "this isn't an SVG image.";
      }
      const unsafe = findSvgActiveContent(content);
      return unsafe === null ? undefined : `this SVG can't be used (${unsafe}).`;
    }
    if (contentType === "font/woff2" && String.fromCharCode(...content.subarray(0, 4)) !== "wOF2") {
      return "this isn't a WOFF2 font.";
    }
  return undefined;
}
