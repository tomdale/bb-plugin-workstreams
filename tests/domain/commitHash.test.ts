import { describe, expect, it } from "vitest";
import {
  isCommitHash,
  splitCommitHashes,
} from "../../src/domain/commitHash.ts";

describe("commit hashes", () => {
  it("recognizes 7-40 char lowercase hex hashes with digits and letters", () => {
    expect(isCommitHash("a1b2c3d")).toBe(true);
    expect(isCommitHash("9f8e7d6c5b4a3210")).toBe(true);
    expect(isCommitHash("  a1b2c3d  ")).toBe(true);
    expect(isCommitHash("1234567")).toBe(false);
    expect(isCommitHash("abcdefa")).toBe(false);
    expect(isCommitHash("A1B2C3D")).toBe(false);
    expect(isCommitHash("a1b2c3")).toBe(false);
    expect(isCommitHash("a1b2c3dz")).toBe(false);
  });

  it("splits plain text around hashes without touching paths or words", () => {
    expect(splitCommitHashes("Committed a1b2c3d and 4d5e6f7.")).toEqual([
      "Committed ",
      { sha: "a1b2c3d" },
      " and ",
      { sha: "4d5e6f7" },
      ".",
    ]);
    expect(splitCommitHashes("No hashes in /tmp/a1b2c3d/file.ts")).toEqual([
      "No hashes in /tmp/a1b2c3d/file.ts",
    ]);
  });
});
