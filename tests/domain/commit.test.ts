import { describe, expect, it } from "vitest";
import {
  gitHubCommitUrl,
  parseCommitTabParams,
  splitUnifiedDiff,
} from "../../src/domain/commit.ts";

describe("gitHubCommitUrl", () => {
  it.each([
    [
      "https://github.com/tomdale/bb-plugin-workstreams.git",
      "a1b2c3d4e5",
      "https://github.com/tomdale/bb-plugin-workstreams/commit/a1b2c3d4e5",
    ],
    [
      "https://github.com/tomdale/bb-plugin-workstreams",
      "a1b2c3d",
      "https://github.com/tomdale/bb-plugin-workstreams/commit/a1b2c3d",
    ],
    [
      "git@github.com:tomdale/bb-plugin-workstreams.git",
      "a1b2c3d",
      "https://github.com/tomdale/bb-plugin-workstreams/commit/a1b2c3d",
    ],
    [
      "ssh://git@github.com/tomdale/bb-plugin-workstreams.git",
      "a1b2c3d",
      "https://github.com/tomdale/bb-plugin-workstreams/commit/a1b2c3d",
    ],
  ])(
    "derives a canonical GitHub commit URL from %s",
    (remote, sha, expected) => {
      expect(gitHubCommitUrl(remote, sha)).toBe(expected);
    },
  );

  it("returns null for non-GitHub remotes and invalid SHAs", () => {
    expect(
      gitHubCommitUrl("https://gitlab.com/acme/web.git", "a1b2c3d"),
    ).toBeNull();
    expect(
      gitHubCommitUrl("git@bitbucket.org:acme/web.git", "a1b2c3d"),
    ).toBeNull();
    expect(
      gitHubCommitUrl("https://github.com/acme/web.git", "not-a-sha"),
    ).toBeNull();
    expect(gitHubCommitUrl("/local/path/repo", "a1b2c3d")).toBeNull();
  });
});

describe("parseCommitTabParams", () => {
  it("accepts valid commit params and rejects malformed input", () => {
    expect(
      parseCommitTabParams({ sha: "a1b2c3d", environmentId: "env_1" }),
    ).toEqual({ sha: "a1b2c3d", environmentId: "env_1" });
    expect(parseCommitTabParams({ sha: "a1b2c3d" })).toEqual({
      sha: "a1b2c3d",
    });
    expect(parseCommitTabParams({ sha: "xyz" })).toBeNull();
    expect(parseCommitTabParams(null)).toBeNull();
  });
});

describe("splitUnifiedDiff", () => {
  it("splits a multi-file diff into per-path patches", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1 +1 @@",
      "-old",
      "+new",
      "diff --git a/src/old.ts b/src/deleted.ts",
      "deleted file mode 100644",
      "--- a/src/old.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-gone",
      "diff --git a/src/before.ts b/src/after.ts",
      "similarity index 100%",
      "rename from src/before.ts",
      "rename to src/after.ts",
      "",
    ].join("\n");

    const map = splitUnifiedDiff(diff);
    expect(map.get("src/a.ts")).toContain("+new");
    expect(map.get("src/old.ts")).toContain("-gone");
    expect(map.get("src/after.ts")).toContain("rename to src/after.ts");
  });
});
