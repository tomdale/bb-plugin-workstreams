import { describe, expect, it } from "vitest";
import {
  isCommitHash,
  isCommitRefLabel,
  parseGitHubCommitUrl,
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
    expect(splitCommitHashes("Ignore foo.a1b2c3d extension")).toEqual([
      "Ignore foo.a1b2c3d extension",
    ]);
    expect(
      splitCommitHashes("Range 4d4d42c..347583b and a1b2c3d...e4f5a6b"),
    ).toEqual([
      "Range ",
      { sha: "4d4d42c" },
      "..",
      { sha: "347583b" },
      " and ",
      { sha: "a1b2c3d" },
      "...",
      { sha: "e4f5a6b" },
    ]);
  });

  it("parses exact GitHub and GHE commit URLs and ignores anchors or non-commit paths", () => {
    expect(
      parseGitHubCommitUrl(
        "https://github.com/tomdale/bb-plugin-workstreams/commit/E2B460A1b5cd334e6106ca1fc76587d431ed729c/",
      ),
    ).toEqual({
      url: "https://github.com/tomdale/bb-plugin-workstreams/commit/E2B460A1b5cd334e6106ca1fc76587d431ed729c",
      repository: "tomdale/bb-plugin-workstreams",
      sha: "e2b460a1b5cd334e6106ca1fc76587d431ed729c",
    });
    expect(
      parseGitHubCommitUrl(
        "https://github.com/acme/web/pull/42/commits/deadbeef",
      ),
    ).toEqual({
      url: "https://github.com/acme/web/pull/42/commits/deadbeef",
      repository: "acme/web",
      sha: "deadbeef",
    });
    expect(
      parseGitHubCommitUrl(
        "https://github.enterprise.local/org/repo/commit/1234567",
      ),
    ).toEqual({
      url: "https://github.enterprise.local/org/repo/commit/1234567",
      repository: "org/repo",
      sha: "1234567",
    });
    // Deep links with query/hash stay plain URLs so anchors keep working.
    expect(
      parseGitHubCommitUrl(
        "https://github.com/acme/web/commit/e2b460a1#diff-1234",
      ),
    ).toBeNull();
    expect(
      parseGitHubCommitUrl("https://github.com/acme/web/commit/e2b460a1?w=1"),
    ).toBeNull();
    expect(
      parseGitHubCommitUrl("http://github.com/acme/web/commit/e2b460a1"),
    ).toBeNull();
    expect(
      parseGitHubCommitUrl("https://github.com/acme/web/commit/abc123"),
    ).toBeNull();
    expect(
      parseGitHubCommitUrl("https://github.com/acme/web/pull/42"),
    ).toBeNull();
  });

  it("identifies redundant commit reference labels vs descriptive custom labels", () => {
    const commit = {
      url: "https://github.com/tomdale/bb-plugin-workstreams/commit/e2b460a1b5cd",
      repository: "tomdale/bb-plugin-workstreams",
      sha: "e2b460a1b5cd",
    };
    expect(isCommitRefLabel("e2b460a", commit)).toBe(true);
    expect(isCommitRefLabel("`e2b460a1`", commit)).toBe(true);
    expect(isCommitRefLabel("Commit", commit)).toBe(true);
    expect(isCommitRefLabel("commit", commit)).toBe(true);
    expect(isCommitRefLabel("Commit e2b460a", commit)).toBe(true);
    expect(
      isCommitRefLabel("tomdale/bb-plugin-workstreams@e2b460a", commit),
    ).toBe(true);
    expect(isCommitRefLabel("bb-plugin-workstreams@e2b460a1", commit)).toBe(
      true,
    );
    expect(isCommitRefLabel(commit.url, commit)).toBe(true);
    expect(isCommitRefLabel("Fix webhook retry race", commit)).toBe(false);
    expect(isCommitRefLabel("other/repo@e2b460a", commit)).toBe(false);
  });
});
