// Custom window titlebar matching the Compact/Win11 style from the design
// reference: thin, light, outlined window-control glyphs with noticeable
// gaps, no permanent backgrounds (hover only), close button red on hover.
// Native decorations are disabled in tauri.conf.json (decorations: false).

import { useEffect, useState } from "react";
import { api } from "../api";

async function currentWin() {
  return (await import("@tauri-apps/api/window")).getCurrentWindow();
}

function MinimizeGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="1.2" y="5.9" width="9.6" height="1.1" rx="0.55" fill="currentColor" />
    </svg>
  );
}

function RestoreGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      {/* Back (outlined) frame — offset left-down */}
      <rect x="1.4" y="3.4" width="7.2" height="7.2" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.1" opacity="0.5" />
      {/* Front (filled outline) frame */}
      <rect x="5.2" y="1.2" width="7.2" height="7.2" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

function MaximizeGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M2.6 2.6 L9.4 9.4 M9.4 2.6 L2.6 9.4"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TitleBar({ version }: { version?: string }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const attach = async () => {
      try {
        const w = await currentWin();
        if (disposed) return;
        setMaximized(await w.isMaximized());
        const off = await (await import("@tauri-apps/api/event")).listen<boolean>(
          "tauri://resize",
          async () => {
            try {
              const m = await w.isMaximized();
              if (!disposed) setMaximized(m);
            } catch {
              /* window gone */
            }
          }
        );
        if (disposed) off();
        else unlisten = off;
      } catch {
        /* browser dev: no window, stay unmaximized */
      }
    };
    void attach();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const run = (fn: (w: Awaited<ReturnType<typeof currentWin>>) => Promise<unknown>) => {
    void currentWin()
      .then(fn)
      .catch(() => {}); // browser dev: no window, ignore
  };

  // Hide through the Rust command: it hides the window, suspends WebView2 and
  // trims the working set of the whole process tree (low background memory).
  const hideToTray = () => {
    void api.hideMain().catch(() => run((w) => w.hide()));
  };

  return (
    <div className="titlebar">
      <div className="titlebar-title">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <rect x="1.2" y="1.2" width="11.6" height="11.6" rx="2.8" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M4 7 h6 M7 4 v6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
        CopyBase{version ? ` · ${version}` : ""}
      </div>
      <div className="titlebar-drag" />
      <div className="titlebar-btns">
        <button className="tb-btn" title="Свернуть" onClick={() => run((w) => w.minimize())}>
          <MinimizeGlyph />
        </button>
        <button
          className="tb-btn"
          title={maximized ? "Восстановить" : "Развернуть"}
          onClick={() =>
            run(async (w) => {
              await w.toggleMaximize();
              setMaximized(await w.isMaximized());
            })
          }
        >
          {maximized ? <RestoreGlyph /> : <MaximizeGlyph />}
        </button>
        <button
          className="tb-btn close"
          title="Свернуть в трей"
          onClick={hideToTray}
        >
          <CloseGlyph />
        </button>
        <div className="tb-close-ext" onClick={hideToTray} />
      </div>
    </div>
  );
}