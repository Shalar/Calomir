/**
 * Purpose: Unit tests that what @diademwom/repo-client publishes is what Calomir's strict readers accept.
 * Responsibilities: Build and sign a repository with a widget package and the Harbor theme; the index verifies with
 *                   the key; each artifact matches its sha256 and size and passes the widget reader or the theme
 *                   bundle reader; the same files give the same artifacts.
 * Dependencies: vitest, node:crypto, node:fs, @diademwom/repo-client (+ /node), @diademwom/theme-engine/bundle,
 *               src/widgets/host/widget-package-reader, ../support/widget-packages
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyIndex } from "@diademwom/repo-client";
import { buildRepository, generateKeyPair, signRepository } from "@diademwom/repo-client/node";
import { readThemeBundle } from "@diademwom/theme-engine/bundle";
import { describe, expect, it } from "vitest";
import { readWidgetPackage } from "../../src/widgets/host/widget-package-reader.js";
import { writerManifest } from "../support/widget-packages.js";

function repository(): string {
  const root = mkdtempSync(join(tmpdir(), "calomir-publish-"));
  writeFileSync(join(root, "repository.json"), JSON.stringify({ id: "example", name: "Example gemstones" }));
  const widget = join(root, "packages", "widgets", "writer");
  mkdirSync(join(widget, "ui"), { recursive: true });
  writeFileSync(join(widget, "manifest.json"), JSON.stringify(writerManifest()));
  writeFileSync(join(widget, "ui", "index.html"), "<!doctype html><title>w</title><script type=\"module\" src=\"app.js\"></script>");
  writeFileSync(join(widget, "ui", "app.js"), "console.log('widget');");
  const theme = join(root, "packages", "themes", "harbor");
  mkdirSync(theme, { recursive: true });
  writeFileSync(join(theme, "theme.json"), readFileSync("examples/themes/harbor.theme.json"));
  writeFileSync(join(theme, "gemstone.json"), JSON.stringify({ version: "1.0.0", title: "Harbor" }));
  return root;
}

describe("repository publishing with @diademwom/repo-client", () => {
  it("builds artifacts that Calomir's widget and theme readers accept", async () => {
    const root = repository();
    const keys = generateKeyPair();
    buildRepository({ root });
    signRepository(join(root, "public"), keys.privateKeyPem);
    const verified = await verifyIndex(readFileSync(join(root, "public", "index.json")), readFileSync(join(root, "public", "index.json.sig"), "utf8"), { publicKey: keys.publicKey });
    const { gemstones } = verified.index;
    expect(Object.keys(gemstones).sort()).toEqual(["themes", "widgets"]);
    expect(gemstones["widgets"]?.map((entry) => `${entry.id}@${entry.version}`)).toEqual(["writer@1.0.0"]);

    for (const [bucket, entries] of Object.entries(gemstones)) {
      for (const entry of entries) {
        const zip = readFileSync(join(root, "public", entry.path));
        expect(zip.length).toBe(entry.size);
        expect(createHash("sha256").update(zip).digest("hex")).toBe(entry.sha256);
        if (bucket === "widgets") {
          expect(readWidgetPackage(zip).manifest).toMatchObject({ id: entry.id, version: entry.version });
        } else {
          const bundle = readThemeBundle(zip, { file: "harbor.zip" });
          expect(bundle.ok, JSON.stringify(bundle.ok ? [] : bundle.errors)).toBe(true);
        }
      }
    }

    const first = Object.values(gemstones).flat().map((entry) => entry.sha256);
    buildRepository({ root });
    const again = JSON.parse(readFileSync(join(root, "public", "index.json"), "utf8")) as { gemstones: Record<string, { sha256: string }[]> };
    expect(Object.values(again.gemstones).flat().map((entry) => entry.sha256)).toEqual(first);
  });
});
