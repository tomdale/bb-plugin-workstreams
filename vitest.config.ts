import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";
import { fileURLToPath } from "node:url";
import { availableParallelism } from "node:os";

/**
 * Cold CI runs sort test files by file size descending, which pushes small
 * files that spawn builds or browsers (like `gallery-build.test.ts`) to the
 * very end of the queue and leaves other workers idle at the tail. Start
 * known long-running small files first.
 */
const FRONT_LOADED_TESTS = [
  "tests/app/gallery-build.test.ts",
  "tests/app/gallery.test.ts",
  "tests/app/gallery-sidebar.test.ts",
  "tests/app/sidebar-suggestions.test.tsx",
];

class FrontLoadSlowSequencer extends BaseSequencer {
  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    const rank = (spec: TestSpecification) => {
      const idx = FRONT_LOADED_TESTS.findIndex((suffix) =>
        spec.moduleId.endsWith(suffix),
      );
      return idx === -1 ? FRONT_LOADED_TESTS.length : idx;
    };
    return sorted.sort((a, b) => rank(a) - rank(b));
  }
}

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
    dedupe: ["react", "react-dom"],
  },
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    globalSetup: ["tests/ci-browser-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    experimental: { fsModuleCache: true },
    // Each process owns its native modules; VM contexts isolate test globals
    // while reusing compiled dependencies. Cap local runs at 8 workers so they
    // don't contend with Chrome or BB, while letting CI's 16-CPU container scale.
    pool: "vmForks",
    maxWorkers: Math.min(process.env.CI ? 16 : 8, availableParallelism()),
    // Browser scenarios have independent contexts, but share CPU with workers.
    maxConcurrency: process.env.CI ? 4 : 2,
    vmMemoryLimit: "512MB",
    sequence: {
      sequencer: FrontLoadSlowSequencer,
    },
  },
});
