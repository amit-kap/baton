import React from "react";
import ReactDOM from "react-dom/client";
import { ThemeProvider } from "@amit-kap/glaze/theme";
import App from "./App";
import { trackInputMode } from "./lib/inputMode";
import "./styles.css";

trackInputMode();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider defaultMode="system" defaultDensity="compact">
      <App />
    </ThemeProvider>
  </React.StrictMode>,
);
