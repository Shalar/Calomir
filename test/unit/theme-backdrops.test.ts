/**
 * Purpose: Unit tests for backdrops on phones (theme-engine 0.5): a theme's focal point and its narrow backdrop in
 *          the CSS Calomir writes (including "follow my device" mode, whose media queries must keep the narrow one
 *          inside its own), and the theme builder reading and writing both.
 * Dependencies: vitest, node:fs, ../../src/themes/theme-catalog, ../../frontend/src/admin/theme-builder
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { usedImageFiles } from "../../frontend/src/admin/theme-builder/builder-bundle.js";
import { fromValues, toDocument } from "../../frontend/src/admin/theme-builder/builder-model.js";
import { ThemeCatalog } from "../../src/themes/theme-catalog.js";

type TokenGroup = Record<string, unknown>;

/** Harbor (dark and light) with a backdrop image, a focal point and, unless left out, a phone backdrop for dark. */
function harborWithBackdrop(narrow = true): TokenGroup {
  const theme = JSON.parse(readFileSync("examples/themes/harbor.theme.json", "utf8")) as { sets: { base: { sources: TokenGroup[] } }; modifiers: { mode: { contexts: { dark: TokenGroup[] } } } };
  const base = theme.sets.base.sources[0] ?? {};
  theme.sets.base.sources[0] = {
    ...base,
    backdrop: {
      image: { $type: "string", $value: "backdrop" },
      layout: { $type: "string", $value: "cover" },
      focus: { $type: "string", $value: "70% 30%" },
      "narrow-image": { $type: "string", $value: "none" },
    },
  };
  if (narrow) {
    theme.modifiers.mode.contexts.dark.push({ backdrop: { "narrow-image": { $type: "string", $value: "backdrop-narrow-dark" } } });
  }
  return theme;
}

describe("backdrops on phones", () => {
  it("crops around the focal point, and swaps in the phone backdrop below 640px, in the mode that has one", async () => {
    const catalog = await ThemeCatalog.create();
    expect((await catalog.install("lake", harborWithBackdrop(), "installed")).errors).toEqual([]);
    const css = catalog.cssFor("lake");
    expect(css).toContain("--backdrop-position: 70% 30%");
    expect(css).toContain('@media (max-width: 640px) {\n[data-theme="lake"][data-mode="dark"] {\n  --backdrop-layers: url("/api/themes/images/theme-lake-backdrop-narrow-dark")');
    // Only dark mode swaps in the phone picture: the theme's default rule (Harbor opens in dark), dark mode itself,
    // and follow-my-device when the device is dark.
    expect(css.match(/--backdrop-layers: url\("\/api\/themes\/images\/theme-lake-backdrop-narrow/g)?.length).toBe(3);
    expect(css).not.toMatch(/\[data-mode="light"\] \{\n {2}--backdrop-layers: url\("\/api\/themes\/images\/theme-lake-backdrop-narrow/);
  });

  it("keeps the phone backdrop inside its media query in follow-my-device mode", async () => {
    const catalog = await ThemeCatalog.create();
    await catalog.install("lake", harborWithBackdrop(), "installed");
    const system = /@media \(prefers-color-scheme: dark\) \{\n([\s\S]*?)\n\}\n(?=@media \(prefers-color-scheme|$)/.exec(catalog.cssFor("lake"))?.[1] ?? "";
    expect(system).toContain('@media (max-width: 640px) {\n[data-theme="lake"][data-mode="system"] {\n  --backdrop-layers: url("/api/themes/images/theme-lake-backdrop-narrow-dark")');
    // Outside the narrow query, follow-my-device keeps the ordinary backdrop.
    expect(system.replace(/@media \(max-width: 640px\) \{[\s\S]*?\}\n\}/, "")).not.toContain('--backdrop-layers: url("/api/themes/images/theme-lake-backdrop-narrow');
  });

  it("writes nothing extra for a theme without a phone backdrop, and the base centres it", async () => {
    const catalog = await ThemeCatalog.create();
    await catalog.install("plain", harborWithBackdrop(false), "installed");
    expect(catalog.cssFor("plain")).not.toContain("max-width");
    expect(catalog.cssFor("calomir")).not.toContain("max-width");
  });

  it("round-trips through the theme builder, which bundles the phone backdrop", async () => {
    const catalog = await ThemeCatalog.create();
    await catalog.install("lake", harborWithBackdrop(), "installed");
    const values = catalog.builderValues("lake");
    expect(values?.values["dark"]?.["backdrop.focus"]).toBe("70% 30%");
    expect(values?.values["dark"]?.["backdrop.narrow-image"]).toBe("backdrop-narrow-dark");
    expect(values?.values["light"]?.["backdrop.narrow-image"]).toBe("none");
    const theme = fromValues(values ?? { displayName: "", modes: [], values: {}, images: {} }, "Lake copy");
    expect(usedImageFiles(theme).sort()).toEqual(["backdrop", "backdrop-narrow-dark"]);
    const check = await catalog.check("lake-copy", toDocument(theme), "installed");
    expect(check.errors.map((error) => error.message)).toEqual([]);
  });
});
