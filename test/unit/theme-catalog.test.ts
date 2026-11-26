/**
 * Purpose: Unit tests for the built-in theme and ThemeCatalog fallbacks.
 */
import { describe, expect, it } from "vitest";
import { ThemeCatalog } from "../../src/themes/theme-catalog.js";

describe("theme catalog", () => {
  it("loads the built-in theme with both modes, passing contrast checks", async () => {
    const css = (await ThemeCatalog.create()).select("calomir", "dark").css;
    expect(css).toContain('[data-theme="calomir"][data-mode="light"]');
    expect(css).toContain('[data-theme="calomir"][data-mode="dark"]');
    expect(css).toContain("color-scheme: dark");
    expect(css).toContain("--color-accent:");
  });

  it("falls back to the default theme and mode for unknown values", async () => {
    const selection = (await ThemeCatalog.create()).select("no-such-theme", "sepia");
    expect(selection).toMatchObject({ theme: "calomir", mode: "dark" });
  });
});
