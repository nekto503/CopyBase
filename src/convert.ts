// asset: protocol conversion for local images.
// Uses @tauri-apps/api/core convertFileSrc when running inside Tauri;
// in browser dev mode returns the input unchanged (mock images are data URLs).

let inTauri: boolean | null = null;

function detectTauri(): boolean {
  if (inTauri === null) {
    inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  }
  return inTauri;
}

/** Module-level cached converter (resolves once, sync after that). */
let cachedConvert: ((p: string, scheme: string) => string) | null = null;
let resolved = false;

export function convertFileSrcOpt(path: string | null): string | undefined {
  if (!path) return undefined;
  // Already a URL (data:, http:, asset:) — use as-is.
  if (/^(data|asset|http|blob):/i.test(path)) return path;
  if (!detectTauri()) return path;
  if (resolved && cachedConvert) return cachedConvert(path, "asset");
  // Synchronous fallback: the asset URL format is deterministic on Windows —
  // http://asset.localhost/<url-encoded-absolute-path>. Use it directly;
  // the protocol is registered in tauri.conf.json.
  const encoded = encodeURIComponent(path);
  return `http://asset.localhost/${encoded}`;
}
