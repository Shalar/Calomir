// Purpose: Builds the built-in widget packages (widgets/<id>/ui) into dist/widgets/<id>/, with their manifest.json.
// Widget pages run sandboxed under a strict CSP (no inline scripts), so the module-preload polyfill (an inline
// script) is off and every path is relative (the files are served from /api/widget-ui/<id>/<version>/).
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

/** The built-in widget built by this config. More built-ins would each get a build step. */
const WIDGET = "calendar";

function copyManifest(id: string): Plugin {
  return {
    name: "calomir-widget-manifest",
    closeBundle(): void {
      mkdirSync(resolve("dist/widgets", id), { recursive: true });
      copyFileSync(resolve("widgets", id, "manifest.json"), resolve("dist/widgets", id, "manifest.json"));
    },
  };
}

export default defineConfig({
  root: `widgets/${WIDGET}/ui`,
  base: "./",
  plugins: [copyManifest(WIDGET)],
  build: {
    outDir: resolve("dist/widgets", WIDGET, "ui"),
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
});
