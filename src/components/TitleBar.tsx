// Custom window titlebar in the app's theme: drag region + Windows buttons.
// Native decorations are disabled in tauri.conf.json (decorations: false).
// Close hides to tray (monitoring continues); real exit lives in the tray menu.
// Maximize state via window events (no 600ms polling — polling on the webview
// thread kept the IPC busy and contributed to UI stalls).
//
// Note: the maximized/restore glyph uses Copy+rotate only in the old build.
// CopyBase uses the standard Square / DoubleSquare combo from lucide.

import { useEffect, useState } from "react";
import { Minus, Square, Copy, X } from "lucide-react";

async function currentWin() {
  return (await import("@tauri-apps/api/window")).getCurrentWindow();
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

  return (
    <div className="titlebar">
      <div className="titlebar-title">
        <Copy size={13} />
        CopyBase{version ? ` · ${version}` : ""}
      </div>
      <div className="titlebar-drag" />
      <div className="titlebar-btns">
        <button className="tb-btn" title="Свернуть" onClick={() => run((w) => w.minimize())}>
          <Minus size={15} />
        </button>
        <button
          className="tb-btn"
          title={maximized ? "Восстановить" : "Развернуть"}
          onClick={() => run((w) => w.toggleMaximize())}
        >
          {maximized ? (
            /* Standard "restore" glyph: two overlapping squares. */
            <span className="tb-restore">
              <Square size={13} />
              <Square size={13} className="tb-restore-back" />
            </span>
          ) : (
            <Square size={13} />
          )}
        </button>
        <button className="tb-btn close" title="Свернуть в трей" onClick={() => run((w) => w.hide())}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}