import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Discovers every test file under `tests/` that imports `browser-fixture`,
 * so `test:unit` and `test:browser` form an exact, zero-drift partition of
 * the test suite without a manually maintained file list.
 */
export function findBrowserTestFiles(repoRoot: string): string[] {
  const testsRoot = join(repoRoot, "tests");
  const found: string[] = [];

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.test\.tsx?$/.test(entry.name)) {
        const source = readFileSync(full, "utf8");
        if (source.includes("browser-fixture")) {
          found.push(relative(repoRoot, full).replace(/\\/g, "/"));
        }
      }
    }
  };

  walk(testsRoot);
  return found.sort();
}
