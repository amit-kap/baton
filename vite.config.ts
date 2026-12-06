import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const host = process.env.TAURI_DEV_HOST;

// Baton's own build number: the count of commits, worked out when the app is built (never stored).
let build = "dev";
try {
  build = execSync("git rev-list --count main", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || build;
} catch {
  // Not a git checkout: keep "dev".
}

// The version is MAJOR.MINOR; the manifests carry MAJOR.MINOR.0.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const version = pkg.version.split(".").slice(0, 2).join(".");

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  define: { __BUILD__: JSON.stringify(build), __VERSION__: JSON.stringify(version) },
  server: {
    port: 1430,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1431 } : undefined,
    watch: { ignored: ["**/src-tauri/**", "**/fixtures/**"] },
  },
});
