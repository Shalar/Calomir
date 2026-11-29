// Purpose: Vite config for the React frontend. Builds frontend/ into dist/web, which the server serves.
// Dev: `npx vite` proxies /api and /health to the server on :8080.
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const version = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;

export default defineConfig({
  root: "frontend",
  // Shown in the About dialog.
  define: { __CALOMIR_VERSION__: JSON.stringify(version) },
  plugins: [react()],
  build: { outDir: "../dist/web", emptyOutDir: true },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/health": "http://127.0.0.1:8080",
    },
  },
});
