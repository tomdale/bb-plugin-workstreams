import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isSafeGitRef,
  parseGitCommits,
  parseGitDiffEvidence,
  readBranchEvidence,
  runGit,
} from "../../../src/server/prApproval/gitEvidence.ts";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

describe("gitEvidence", () => {
  it("validates git refs safely", () => {
    expect(isSafeGitRef("main")).toBe(true);
    expect(isSafeGitRef("tomdale/pr-code-evidence")).toBe(true);
    expect(isSafeGitRef("release/v1.2.3")).toBe(true);
    expect(isSafeGitRef("--exec=evil")).toBe(false);
    expect(isSafeGitRef("a..b")).toBe(false);
    expect(isSafeGitRef("HEAD@{1}")).toBe(false);
    expect(isSafeGitRef("branch with spaces")).toBe(false);
    expect(isSafeGitRef("")).toBe(false);
  });

  it("parses git commits and diff numstat/name-status including renames and binary files", () => {
    const commits = parseGitCommits(
      "abc1234\u001ffeat: add evidence\ndef5678\u001ffix: edge case\n",
    );
    expect(commits).toEqual([
      { sha: "abc1234", subject: "feat: add evidence" },
      { sha: "def5678", subject: "fix: edge case" },
    ]);

    const parsed = parseGitDiffEvidence(
      [
        "12\t3\tsrc/a.ts",
        "25\t0\tsrc/new.ts",
        "0\t8\tsrc/old.ts",
        "1\t1\tsrc/{before.ts => after.ts}",
        "-\t-\tassets/logo.png",
      ].join("\n"),
      [
        "M\tsrc/a.ts",
        "A\tsrc/new.ts",
        "D\tsrc/old.ts",
        "R090\tsrc/before.ts\tsrc/after.ts",
        "A\tassets/logo.png",
      ].join("\n"),
    );

    expect(parsed.stats).toEqual({
      filesChanged: 5,
      additions: 38,
      deletions: 12,
    });
    expect(parsed.files).toEqual([
      { path: "src/a.ts", additions: 12, deletions: 3, status: "modified" },
      { path: "src/new.ts", additions: 25, deletions: 0, status: "added" },
      { path: "src/old.ts", additions: 0, deletions: 8, status: "deleted" },
      {
        path: "src/{before.ts => after.ts}",
        additions: 1,
        deletions: 1,
        status: "renamed",
      },
      { path: "assets/logo.png", status: "added" },
    ]);
  });

  it("reads real commits, diffstat, changed files, and pushed status from a git checkout", async () => {
    const repo = mkdtempSync(join(tmpdir(), "ws-git-evidence-"));
    tempDirs.push(repo);

    git(repo, ["init", "-b", "main"]);
    writeFileSync(join(repo, "keep.txt"), "line1\nline2\n");
    writeFileSync(join(repo, "drop.txt"), "gone\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "initial commit"]);

    git(repo, ["checkout", "-b", "tomdale/feature"]);
    writeFileSync(join(repo, "keep.txt"), "line1\nline2 changed\nline3\n");
    writeFileSync(join(repo, "added.txt"), "hello\nworld\n");
    git(repo, ["rm", "drop.txt"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "feat: add and modify files"]);

    writeFileSync(join(repo, "added.txt"), "hello\nworld\nthird\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "chore: append third line"]);

    const beforePush = await readBranchEvidence(runGit, {
      workspacePath: repo,
      base: "main",
      head: "tomdale/feature",
    });
    expect(beforePush).not.toBeNull();
    expect(beforePush?.pushed).toBe(false);
    expect(beforePush?.commits?.map((c) => c.subject)).toEqual([
      "chore: append third line",
      "feat: add and modify files",
    ]);
    expect(
      beforePush?.commits?.every((c) => /^[0-9a-f]{40}$/.test(c.sha)),
    ).toBe(true);
    expect(beforePush?.stats).toEqual({
      filesChanged: 3,
      additions: 5,
      deletions: 2,
      totalCommits: 2,
    });
    expect(beforePush?.files).toEqual([
      { path: "added.txt", additions: 3, deletions: 0, status: "added" },
      { path: "drop.txt", additions: 0, deletions: 1, status: "deleted" },
      { path: "keep.txt", additions: 2, deletions: 1, status: "modified" },
    ]);

    // Simulate origin/tomdale/feature matching HEAD -> pushed becomes true
    const headSha = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["update-ref", "refs/remotes/origin/tomdale/feature", headSha]);

    const afterPush = await readBranchEvidence(runGit, {
      workspacePath: repo,
      base: "main",
      head: "tomdale/feature",
    });
    expect(afterPush?.pushed).toBe(true);
  });
});
