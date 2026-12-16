// Light build: vite with memory trimmed to the bone, no tsc.
// For machines where the Windows commit limit (RAM + pagefile) is exhausted
// and the full Node toolchain dies with "Zone Allocation failed".
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// 512 MB is plenty for this project's vite build; the default would be
// ~4 GB (half of RAM), which a tight machine cannot commit.
const res = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx",
  ["vite", "build", "--minify", "esbuild", "--logLevel", "warn"],
  {
    cwd: root,
    stdio: "inherit",
    shell: true,
    env: {
      ...process.env,
      NODE_OPTIONS: "--max-old-space-size=512",
    },
  }
);
process.exit(res.status ?? 1);
