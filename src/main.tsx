import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Install the IPC mock whenever we are NOT inside the real Tauri runtime —
// covers both `vite dev` and `vite preview` (browser preview of a prod build).
// Inside Tauri, __TAURI_INTERNALS__ exists and the mock stays off.
if (!(window as unknown as Record<string, unknown>)["__TAURI_INTERNALS__"]) {
  await import("./mockInstall").then((m) => m.installMock());
}

import "./styles.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
