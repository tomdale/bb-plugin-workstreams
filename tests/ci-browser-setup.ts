import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const REPO_BROWSERS_DIR = join(REPO_ROOT, ".playwright-browsers");

function findLinuxChromiumBinary(): string | null {
  if (!existsSync(REPO_BROWSERS_DIR)) return null;
  for (const entry of readdirSync(REPO_BROWSERS_DIR)) {
    if (!entry.startsWith("chromium-")) continue;
    for (const dir of ["chrome-linux64", "chrome-linux"]) {
      const candidate = join(REPO_BROWSERS_DIR, entry, dir, "chrome");
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function hasMissingSharedLibraries(binary: string): boolean {
  const probe = spawnSync("ldd", [binary], { encoding: "utf8" });
  return probe.status === 0 && probe.stdout.includes("not found");
}

function hasAptGet(): boolean {
  return spawnSync("which", ["apt-get"], { stdio: "ignore" }).status === 0;
}

/**
 * Vercel CI bootstraps Playwright Chromium into the repo-local
 * `.playwright-browsers` directory because only files inside the workspace
 * snapshot carry over to task containers. OS shared libraries do not carry
 * over, so on Linux task containers (Ubuntu) we point Playwright at the
 * repo-local browsers directory and install missing Chromium shared libraries
 * once before worker processes start.
 */
export function setup(): void {
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(REPO_BROWSERS_DIR)) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = REPO_BROWSERS_DIR;
  }

  if (process.platform !== "linux") return;

  const binary = findLinuxChromiumBinary();
  if (!binary) return;
  if (!hasAptGet()) return;
  if (!hasMissingSharedLibraries(binary)) return;

  execFileSync(
    process.execPath,
    [
      join(REPO_ROOT, "node_modules/playwright-core/cli.js"),
      "install-deps",
      "chromium",
    ],
    { stdio: "inherit", env: process.env },
  );
}
