import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { it } from "vitest";

const REPO_ROOT = resolve(__dirname, "../..");

function findRepoPlaywrightChromium(): string | undefined {
  const browsersDir = join(REPO_ROOT, ".playwright-browsers");
  if (!existsSync(browsersDir)) return undefined;
  for (const entry of readdirSync(browsersDir)) {
    if (!entry.startsWith("chromium-")) continue;
    const candidates = [
      join(browsersDir, entry, "chrome-linux64", "chrome"),
      join(browsersDir, entry, "chrome-linux", "chrome"),
      join(
        browsersDir,
        entry,
        "chrome-mac-arm64",
        "Google Chrome for Testing.app",
        "Contents",
        "MacOS",
        "Google Chrome for Testing",
      ),
      join(
        browsersDir,
        entry,
        "chrome-mac-x64",
        "Google Chrome for Testing.app",
        "Contents",
        "MacOS",
        "Google Chrome for Testing",
      ),
    ];
    const found = candidates.find((candidate) => existsSync(candidate));
    if (found) return found;
  }
  return undefined;
}

const executablePath = [
  process.env.CHROME_PATH,
  findRepoPlaywrightChromium(),
  chromium.executablePath(),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path): path is string => !!path && existsSync(path));

// A browser process is expensive; contexts isolate cookies, storage, pages,
// and emulation between tests without launching Chrome for every assertion.
export const browserTest = it.extend<{ browser: Browser; page: Page }>({
  browser: [
    // Vitest's it.extend requires an object destructuring pattern for the 1st arg.
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide) => {
      const server = await chromium.launchServer({
        executablePath,
        headless: true,
      });
      try {
        await provide(await chromium.connect(server.wsEndpoint()));
      } finally {
        await server.kill();
      }
    },
    { scope: "file" },
  ],
  page: async ({ browser }, provide) => {
    const context = await browser.newContext();
    try {
      await provide(await context.newPage());
    } finally {
      await context.close();
    }
  },
});
if (
  process.env.CI &&
  process.env.VITEST_SUITE === "browser" &&
  !executablePath
) {
  throw new Error(
    "Playwright Chromium executable not found in CI browser suite; check vercel.json bootstrapping and PLAYWRIGHT_BROWSERS_PATH.",
  );
}
export const browserUnavailable = !executablePath;
