/**
 * Purpose: Unit tests for the repository publishing template (examples/repository/calomir-repo.mjs) against
 *          Calomir's own checks.
 * Responsibilities: keygen, build and sign give an index that verifyIndex accepts with the printed key; its zips
 *                   match their sha256 and size and pass the strict widget and theme readers; the same files give
 *                   the same zip; a changed index or the wrong key is refused.
 * Dependencies: vitest, node:child_process, node:crypto, src/repositories/repository-index,
 *               src/widgets/host/widget-package-reader, @diademwom/theme-engine/bundle, ../support/widget-packages
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readThemeBundle } from "@diademwom/theme-engine/bundle";
import { describe, expect, it } from "vitest";
import { RepositoryError } from "../../src/errors/app-errors.js";
import { verifyIndex, type RepositoryIndex } from "../../src/repositories/repository-index.js";
import { readWidgetPackage } from "../../src/widgets/host/widget-package-reader.js";
import { writerManifest } from "../support/widget-packages.js";

const SCRIPT = join(process.cwd(), "examples", "repository", "calomir-repo.mjs");
const run = (root: string, command: string, env: Record<string, string> = {}): string =>
  execFileSync(process.execPath, [SCRIPT, command, "--root", root], { encoding: "utf8", env: { ...process.env, ...env } });

function template(): string {
  const root = mkdtempSync(join(tmpdir(), "calomir-template-"));
  cpSync(join(process.cwd(), "examples", "repository", "packages"), join(root, "packages"), { recursive: true });
  cpSync(join(process.cwd(), "examples", "repository", "repository.json"), join(root, "repository.json"));
  const widget = join(root, "packages", "widgets", "writer");
  mkdirSync(join(widget, "ui"), { recursive: true });
  writeFileSync(join(widget, "manifest.json"), JSON.stringify(writerManifest()));
  writeFileSync(join(widget, "ui", "index.html"), "<!doctype html><title>w</title><script type=\"module\" src=\"app.js\"></script>");
  writeFileSync(join(widget, "ui", "app.js"), "console.log('widget');");
  return root;
}

describe("repository publishing template", () => {
  it("builds and signs a repository that Calomir accepts", () => {
    const root = template();
    const keys = run(root, "keygen");
    const publicKey = /ed25519:[A-Za-z0-9+/]{43}=/.exec(keys)?.[0] ?? "";
    const privateKey = /-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/.exec(keys)?.[0] ?? "";
    run(root, "build");
    run(root, "sign", { CALOMIR_REPO_KEY: privateKey });

    const bytes = readFileSync(join(root, "public", "index.json"));
    const signature = readFileSync(join(root, "public", "index.json.sig"));
    const index: RepositoryIndex = verifyIndex(bytes, signature, publicKey, null);
    expect(index.name).toBe("My Calomir packages");
    expect(index.packages.map((entry) => `${entry.kind}:${entry.id}@${entry.version}`).sort()).toEqual(["theme:harbor@1.0.0", "widget:writer@1.0.0"]);
    for (const entry of index.packages) {
      const zip = readFileSync(join(root, "public", entry.path));
      expect(zip.length).toBe(entry.size);
      expect(createHash("sha256").update(zip).digest("hex")).toBe(entry.sha256);
      if (entry.kind === "widget") {
        expect(readWidgetPackage(zip).manifest.id).toBe("writer");
      } else {
        const bundle = readThemeBundle(zip, { file: "harbor.zip" });
        expect(bundle.ok, JSON.stringify(bundle.ok ? [] : bundle.errors)).toBe(true);
      }
    }

    // The same files give the same zips; a changed index or another key is refused.
    const first = index.packages.map((entry) => entry.sha256);
    run(root, "build");
    const again = JSON.parse(readFileSync(join(root, "public", "index.json"), "utf8")) as RepositoryIndex;
    expect(again.packages.map((entry) => entry.sha256)).toEqual(first);
    expect(() => verifyIndex(Buffer.concat([bytes, Buffer.from(" ")]), signature, publicKey, null)).toThrow(RepositoryError);
    const other = /ed25519:[A-Za-z0-9+/]{43}=/.exec(run(root, "keygen"))?.[0] ?? "";
    expect(() => verifyIndex(bytes, signature, other, null)).toThrow(RepositoryError);
  });
});
