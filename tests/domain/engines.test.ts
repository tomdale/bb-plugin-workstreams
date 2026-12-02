import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const pkg = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as {
  engines: Record<string, string>;
  devDependencies: Record<string, string>;
};

it("requires the SDK with BB's thread action APIs, without requiring fork-only slots", () => {
  expect(pkg.engines).toEqual({ bb: ">=0.44", bbPluginSdk: ">=0.6.188" });
});

it("builds against an exact SDK version with a registry integrity hash", () => {
  const name = "@get-bb/plugin-sdk";
  const sdk = pkg.devDependencies[name];
  const lock = JSON.parse(
    readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"),
  );
  expect(sdk).toMatch(/^\d+\.\d+\.\d+$/);
  expect(lock.packages[`node_modules/${name}`]).toMatchObject({
    version: sdk,
    integrity: expect.stringMatching(/^sha512-/),
  });
});
