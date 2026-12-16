// Guard for tauri's beforeBuildCommand: the frontend is ALREADY built by
// npm run build / build:frontend (that runs tsc + vite). Rebuilding here
// would spawn a second full Node toolchain — on machines where the Windows
// commit limit (RAM + pagefile) is tight, that second chain crashed Node
// with "Zone Allocation failed - process out of memory".
//
// This script exits 0 immediately if dist/ exists and is fresh enough;
// otherwise it builds the frontend once (vite only, no tsc — CI checks
// types separately).
import { existsSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, "dist");

const hasIndex = existsSync(path.join(dist, "index.html"));
const stale = (() => {
  if (!hasIndex) return true;
  const distMtime = statSync(dist).mtimeMs;
  // Compare with the newest source file under src/.
  let newest = 0;
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (p.endsWith(".ts") || p.endsWith(".tsx") || p.endsWith(".css")) {
        newest = Math.max(newest, statSync(p).mtimeMs);
      }
    }
  };
  if (existsSync(path.join(root, "src"))) walk(path.join(root, "src"));
  return newest > distMtime;
})();

if (hasIndex && !stale) {
  console.log("[skip-if-dist] frontend already built — skipping rebuild");
  process.exit(0);
}

console.log("[skip-if-dist] dist missing or stale — building frontend (vite)");
const res = spawnSync("npx", ["vite", "build"], {
  cwd: root,
  stdio: "inherit",
  shell: true,
});
process.exit(res.status ?? 1);
