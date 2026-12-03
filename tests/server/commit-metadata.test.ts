import { describe, expect, it, vi } from "vitest";
import { readCommitMetadata } from "../../src/server/commitMetadata.ts";
import type { GitRunner } from "../../src/server/prApproval/gitEvidence.ts";

const SEP = "\x1f";

describe("readCommitMetadata", () => {
  it("parses commit details and derives the GitHub commit URL from origin", async () => {
    const fullSha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
    const parentSha = "0123456789abcdef0123456789abcdef01234567";
    const run: GitRunner = vi.fn(async (_cwd, args) => {
      if (args[0] === "show") {
        return {
          code: 0,
          stdout: [
            fullSha,
            "Tom Dale",
            "2026-12-02T18:00:00-08:00",
            parentSha,
            "Remove hash colorization",
            "Replace tinted SHAs with a Commit side-panel tab.\n",
          ].join(SEP),
          stderr: "",
        };
      }
      if (args[0] === "remote") {
        return {
          code: 0,
          stdout: "git@github.com:tomdale/bb-plugin-workstreams.git\n",
          stderr: "",
        };
      }
      return { code: 1, stdout: "", stderr: "" };
    });

    const result = await readCommitMetadata(run, {
      workspacePath: "/work/repo",
      sha: "a1b2c3d",
    });

    expect(result).toEqual({
      found: true,
      sha: fullSha,
      subject: "Remove hash colorization",
      body: "Replace tinted SHAs with a Commit side-panel tab.",
      authorName: "Tom Dale",
      authorDate: "2026-12-02T18:00:00-08:00",
      parents: [parentSha],
      githubUrl: `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`,
    });
  });

  it("reports found: false while keeping githubUrl when the commit is missing locally", async () => {
    const run: GitRunner = vi.fn(async (_cwd, args) => {
      if (args[0] === "show") {
        return {
          code: 128,
          stdout: "",
          stderr:
            "fatal: ambiguous argument 'deadbeef^{commit}': unknown revision",
        };
      }
      return {
        code: 0,
        stdout: "https://github.com/tomdale/bb-plugin-workstreams.git\n",
        stderr: "",
      };
    });

    const result = await readCommitMetadata(run, {
      workspacePath: "/work/repo",
      sha: "deadbeef",
    });

    expect(result).toEqual({
      found: false,
      sha: "deadbeef",
      subject: null,
      body: null,
      authorName: null,
      authorDate: null,
      parents: [],
      githubUrl:
        "https://github.com/tomdale/bb-plugin-workstreams/commit/deadbeef",
    });
  });

  it("returns null for non-git workspaces and invalid SHAs", async () => {
    const run: GitRunner = vi.fn(async () => ({
      code: 128,
      stdout: "",
      stderr:
        "fatal: not a git repository (or any of the parent directories): .git",
    }));

    expect(
      await readCommitMetadata(run, {
        workspacePath: "/work/not-git",
        sha: "a1b2c3d",
      }),
    ).toBeNull();
    expect(
      await readCommitMetadata(run, {
        workspacePath: "/work/repo",
        sha: "--exec=bad",
      }),
    ).toBeNull();
  });
});
