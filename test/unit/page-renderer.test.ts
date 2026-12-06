/**
 * Purpose: Unit tests for PageRenderer: attributes and inline theme CSS on the served HTML.
 */
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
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

  it("writes the visitor's card choice only for known values, and nothing for the theme's own cards", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "calomir-page-")), "index.html");
    writeFileSync(file, '<!doctype html><html lang="en"><head><title>x</title></head><body></body></html>');
    const renderer = new PageRenderer(file, await ThemeCatalog.create());
    const base = { theme: "calomir", mode: "dark", title: "x", language: "en" };
    expect(renderer.render({ ...base, card: "frosted", cardOpacity: 80 })).toContain('data-mode="dark" data-card="frosted" data-card-opacity="80">');
    expect(renderer.render({ ...base, card: "theme", cardOpacity: null })).toContain('data-mode="dark">');
    expect(renderer.render({ ...base, card: "tinted", cardOpacity: null })).toContain('data-mode="dark" data-card="tinted">');
    // Anything else is left out rather than written into the page.
    const odd = renderer.render({ ...base, card: '"><script>', cardOpacity: 82 });
    expect(odd).toContain('data-mode="dark">');
    expect(odd).not.toContain("data-card");
  });

  it("reads index.html again when it changes, as after a rebuild", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "calomir-page-")), "index.html");
    writeFileSync(file, '<!doctype html><html lang="en"><head><title>x</title><script src="/assets/index-old.js"></script></head><body></body></html>');
    const renderer = new PageRenderer(file, await ThemeCatalog.create());
    expect(renderer.render(undefined)).toContain("index-old.js");
    writeFileSync(file, '<!doctype html><html lang="en"><head><title>x</title><script src="/assets/index-new.js"></script></head><body></body></html>');
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(renderer.render(undefined)).toContain("index-new.js");
  });
});
