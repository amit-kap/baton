import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { execSync } from "node:child_process";

const host = process.env.TAURI_DEV_HOST;

// Baton's own build number: the count of commits, worked out when the app is built (never stored).
let build = "dev";
try {
  build = execSync("git rev-list --count HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || build;
} catch {
  // Not a git checkout: keep "dev".
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  define: { __BUILD__: JSON.stringify(build) },
  server: {
    port: 1430,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1431 } : undefined,
    watch: { ignored: ["**/src-tauri/**", "**/fixtures/**"] },
  },
});
