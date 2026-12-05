import React from "react";
import ReactDOM from "react-dom/client";
import { ThemeProvider } from "@amit-kap/glaze/theme";
import { TooltipProvider } from "@amit-kap/glaze/components/tooltip";
import { trackInputMode } from "./lib/inputMode";
import "./styles.css";

trackInputMode();

async function boot() {
  // `npm run dev` in a plain browser has no backend: answer from memory instead.
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
    (await import("./dev/mock")).installMock();
  }
  const { default: App } = await import("./App");
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ThemeProvider defaultMode="system" defaultDensity="compact">
        <TooltipProvider delay={400}>
          <App />
        </TooltipProvider>
      </ThemeProvider>
    </React.StrictMode>,
  );
}

boot();
