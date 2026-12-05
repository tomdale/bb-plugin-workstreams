import { describe, expect, it, vi } from "vitest";
import {
  parseGitDiffTree,
  readCommitMetadata,
  readGitHubCommitMetadata,
} from "../../src/server/commitMetadata.ts";
import type { GitRunner } from "../../src/server/prApproval/gitEvidence.ts";
import type { GhRunner } from "../../src/server/pullRequests/github.ts";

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
      source: "local",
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
      source: "local",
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

  it("hydrates local diffstat and changed files from diff-tree -z output", async () => {
    const fullSha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
    const run: GitRunner = vi.fn(async (_cwd, args) => {
      if (args[0] === "show") {
        return {
          code: 0,
          stdout: [
            fullSha,
            "Tom Dale",
            "2026-12-04T18:00:00Z",
            "",
            "Add git hydration",
            "",
          ].join(SEP),
          stderr: "",
        };
      }
      if (args[0] === "remote") {
        return { code: 1, stdout: "", stderr: "" };
      }
      if (args[0] === "diff-tree" && args.includes("--numstat")) {
        return {
          code: 0,
          stdout:
            "12\t3\tsrc/app/Sha.tsx\x00-\t-\tassets/logo.png\x005\t2\t\x00old/name.ts\x00new/name.ts\x00",
          stderr: "",
        };
      }
      if (args[0] === "diff-tree" && args.includes("--name-status")) {
        return {
          code: 0,
          stdout:
            "M\x00src/app/Sha.tsx\x00A\x00assets/logo.png\x00R100\x00old/name.ts\x00new/name.ts\x00",
          stderr: "",
        };
      }
      return { code: 1, stdout: "", stderr: "" };
    });

    const result = await readCommitMetadata(run, {
      workspacePath: "/work/repo",
      sha: "a1b2c3d",
    });
    expect(result?.stats).toEqual({
      filesChanged: 3,
      additions: 17,
      deletions: 5,
    });
    expect(result?.files).toEqual([
      {
        path: "src/app/Sha.tsx",
        changeKind: "modified",
        additions: 12,
        deletions: 3,
      },
      {
        path: "assets/logo.png",
        changeKind: "added",
        additions: 0,
        deletions: 0,
        binary: true,
      },
      {
        path: "new/name.ts",
        previousPath: "old/name.ts",
        changeKind: "renamed",
        additions: 5,
        deletions: 2,
      },
    ]);
  });

  it("parses diff-tree truncation when more than 50 files changed", () => {
    const numstat = Array.from(
      { length: 55 },
      (_, i) => `1\t0\tsrc/file-${i}.ts\x00`,
    ).join("");
    const status = Array.from(
      { length: 55 },
      (_, i) => `A\x00src/file-${i}.ts\x00`,
    ).join("");
    const parsed = parseGitDiffTree(numstat, status);
    expect(parsed.stats).toEqual({
      filesChanged: 55,
      additions: 55,
      deletions: 0,
    });
    expect(parsed.files).toHaveLength(50);
    expect(parsed.filesTruncated).toBe(true);
  });
});

describe("readGitHubCommitMetadata", () => {
  it("hydrates commit details, stats, and patches from gh api", async () => {
    const fullSha = "a314086088e180a4078784ee25b912d7c525f2f6";
    const parentSha = "0123456789abcdef0123456789abcdef01234567";
    const gh: GhRunner = vi.fn(async (args) => {
      expect(args).toEqual([
        "api",
        "--hostname",
        "github.com",
        `repos/tomdale/bb-plugin-workstreams/commits/${fullSha}`,
      ]);
      return {
        code: 0,
        stdout: JSON.stringify({
          sha: fullSha,
          html_url: `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`,
          commit: {
            message: "Add Commit tab\n\nShow diffs inline and on GitHub.",
            author: { name: "Tom Dale", date: "2026-12-03T12:00:00Z" },
          },
          parents: [{ sha: parentSha }],
          stats: { additions: 14, deletions: 4 },
          files: [
            {
              filename: "src/app/Sha.tsx",
              status: "modified",
              additions: 14,
              deletions: 4,
              patch: "@@ -1,2 +1,3 @@\n-old\n+new\n+extra",
            },
          ],
        }),
        stderr: "",
      };
    });

    const result = await readGitHubCommitMetadata(
      {
        hostname: "github.com",
        url: `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`,
      },
      undefined,
      gh,
    );

    expect(result).toEqual({
      found: true,
      sha: fullSha,
      subject: "Add Commit tab",
      body: "Show diffs inline and on GitHub.",
      authorName: "Tom Dale",
      authorDate: "2026-12-03T12:00:00Z",
      parents: [parentSha],
      githubUrl: `https://github.com/tomdale/bb-plugin-workstreams/commit/${fullSha}`,
      source: "github",
      stats: { filesChanged: 1, additions: 14, deletions: 4 },
      files: [
        {
          path: "src/app/Sha.tsx",
          changeKind: "modified",
          additions: 14,
          deletions: 4,
          patch: "@@ -1,2 +1,3 @@\n-old\n+new\n+extra",
        },
      ],
    });
  });

  it("refuses mismatched hostnames and returns null on gh errors", async () => {
    const gh: GhRunner = vi.fn(async () => ({
      code: 1,
      stdout: "",
      stderr: "HTTP 404",
    }));
    expect(
      await readGitHubCommitMetadata(
        {
          hostname: "evil.example",
          url: "https://github.com/acme/web/commit/e2b460a1",
        },
        undefined,
        gh,
      ),
    ).toBeNull();
    expect(gh).not.toHaveBeenCalled();

    expect(
      await readGitHubCommitMetadata(
        {
          hostname: "github.com",
          url: "https://github.com/acme/web/commit/e2b460a1",
        },
        undefined,
        gh,
      ),
    ).toBeNull();
  });
});
