/**
 * Purpose: Unit tests for PageRenderer: attributes and inline theme CSS on the served HTML.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PageRenderer } from "../../src/http/page-renderer.js";
import { ThemeCatalog } from "../../src/themes/theme-catalog.js";

describe("page renderer", () => {
  it("adds theme attributes and inlines the theme CSS in <head>", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "calomir-page-")), "index.html");
    writeFileSync(file, '<!doctype html><html lang="en"><head><title>x</title></head><body></body></html>');
    const html = new PageRenderer(file, await ThemeCatalog.create()).render({ theme: "unknown", mode: "light", title: "Home & <Lab>", language: "de" });
    expect(html).toContain('<html lang="de" data-theme="calomir" data-mode="light">');
    expect(html).toMatch(/<style id="calomir-theme">[^<]+<\/style>\n<\/head>/);
    expect(html).toContain("<title>Home &amp; &lt;Lab&gt;</title>");
  });

  it("uses the defaults when there's no context (setup mode) and refuses unknown modes", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "calomir-page-")), "index.html");
    writeFileSync(file, '<!doctype html><html lang="en"><head><title>x</title></head><body></body></html>');
    const renderer = new PageRenderer(file, await ThemeCatalog.create());
    expect(renderer.render(undefined)).toContain('data-theme="calomir" data-mode="dark"');
    expect(renderer.render({ theme: "calomir", mode: '"><script>', title: "x", language: '"><x' })).toContain('<html lang="en" data-theme="calomir" data-mode="dark">');
    expect(renderer.render({ theme: "calomir", mode: "system", title: "x", language: "en" })).toContain('data-mode="system"');
  });
});
