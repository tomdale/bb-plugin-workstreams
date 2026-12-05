import { beforeAll, afterAll, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import hostEntry from "../../../src/server/inference/host.ts";
import {
  parseCommentableLines,
  readPrReviewCodeOnHost,
} from "../../../src/server/prReview/code.ts";
let dir: string,
  baseSha: string,
  headSha: string,
  moved: string,
  changed: string,
  diverged: string;
const path = "widget.ts";
const read = (
  args: Partial<Parameters<typeof readPrReviewCodeOnHost>[0]> = {},
) =>
  readPrReviewCodeOnHost({
    workspacePath: dir,
    path,
    baseSha,
    headSha,
    number: 7,
    line: 2,
    side: "RIGHT",
    ...args,
  });
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "review-code-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  const commit = (text: string) => {
    writeFileSync(join(dir, path), text);
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "fixture",
    );
    return git("rev-parse", "HEAD");
  };
  const tail = "3\n4\n5\n6\n7\n8\n";
  writeFileSync(join(dir, "binary"), Buffer.from([1, 0, 2]));
  writeFileSync(join(dir, "large"), "x".repeat(256 * 1024 + 1));
  writeFileSync(
    join(dir, "source"),
    Array.from({ length: 40 }, (_, i) => (i === 10 ? "" : String(i))).join(
      "\n",
    ),
  );
  writeFileSync(join(dir, "steady"), "untouched\n");
  writeFileSync(join(dir, "over-cap"), "abcdefghij\n".repeat(25000));
  baseSha = commit("one\ntwo\n" + tail);
  writeFileSync(join(dir, "added"), "new file\n");
  renameSync(join(dir, "source"), join(dir, "renamed"));
  writeFileSync(
    join(dir, "renamed"),
    Array.from({ length: 40 }, (_, i) =>
      i === 10 ? "" : i === 9 || i === 20 ? "edited" : String(i),
    ).join("\n"),
  );
  writeFileSync(
    join(dir, "over-cap"),
    "first\n" + "abcdefghij\n".repeat(25000),
  );
  headSha = commit("one\nTWO\n" + tail);
  moved = commit("intro\none\nTWO\n" + tail);
  changed = commit("intro\none\ntwo again\n" + tail);
  git("checkout", "-q", baseSha);
  diverged = commit("upstream only\ntwo\n" + tail);
  git("update-ref", "refs/remotes/origin/trunk", diverged);
  git("update-ref", "refs/remotes/origin/main", headSha);
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
  git("config", "diff.suppressBlankEmpty", "true");
  git("config", "diff.interHunkContext", "12");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
it("returns a pinned diff through the host entry contract", async () => {
  const host = experimental_createHostEntryHarness(hostEntry);
  try {
    const code = await host.experimental_call("readPrReviewCode", {
      workspacePath: dir,
      headSha,
      baseSha,
      path,
      line: 2,
      side: "RIGHT",
      number: 7,
    });
    expect(code).toMatchObject({
      anchor: { status: "current" },
      patch: expect.stringContaining("-two"),
    });
  } finally {
    await host.experimental_dispose();
  }
});
it("counts both sides, including context, across hunks and missing newlines", () => {
  expect(
    parseCommentableLines(
      "--- a\n+++ b\n@@ -1,2 +1,3 @@\n context\n-deleted\n+added\n+extra\n\\ No newline at end of file\n@@ -20 +21 @@\n-old\n+new",
    ),
  ).toEqual({ LEFT: [1, 2, 20], RIGHT: [1, 2, 3, 21] });
});
it("reads pinned blobs and finds modified, shifted and non-commentable lines", async () => {
  expect(await read()).toMatchObject({
    patch: expect.stringContaining("+TWO"),
    files: {
      old: expect.stringContaining("two"),
      new: expect.stringContaining("TWO"),
    },
    anchor: { status: "current" },
  });
  expect((await read({ currentHeadSha: moved })).anchor).toEqual({
    status: "moved",
    movedTo: 3,
  });
  expect((await read({ currentHeadSha: changed })).anchor).toEqual({
    status: "changed",
    changedIn: changed,
  });
  expect((await read({ line: 8 })).anchor.status).toBe("not_in_diff");
  expect((await read({ baseSha: undefined })).patch).toContain("+TWO");
});
it("reads added files and omits oversized and binary blobs", async () => {
  expect(await read({ path: "added", line: 1 })).toMatchObject({
    files: { old: null, new: "new file\n" },
    commentable: { LEFT: [], RIGHT: [1] },
  });
  expect(await read({ path: "binary" })).toMatchObject({
    files: { old: null, new: null },
    anchor: { status: "unavailable" },
  });
  expect(await read({ path: "large" })).toMatchObject({
    files: { old: null, new: null },
    anchor: { status: "not_in_diff" },
  });
  expect(await read({ path: "over-cap", line: 1 })).toMatchObject({
    files: { old: null, new: null },
    patch: expect.stringContaining("+first"),
    commentable: { RIGHT: [1, 2, 3, 4] },
    anchor: { status: "current" },
  });
});
it("uses GitHub's merge base for explicit and remote-default bases", async () => {
  for (const tip of [diverged, undefined]) {
    const code = await read({ baseSha: tip });
    expect(code.files.old).toContain("one\ntwo");
    expect(code.patch).toContain("+TWO");
    expect(code.patch).not.toContain("upstream only");
  }
});
it("keeps renamed-file hunks separate and counts blank context lines", async () => {
  const code = await read({ path: "renamed", line: 15 });
  expect(code.patch).toContain("rename from source");
  expect(code.commentable.RIGHT).toEqual([
    7, 8, 9, 10, 11, 12, 13, 18, 19, 20, 21, 22, 23, 24,
  ]);
  expect(code.anchor.status).toBe("not_in_diff");
  expect((await read({ path: "steady" })).anchor.status).toBe("not_in_diff");
  expect((await read({ line: undefined, side: undefined })).anchor.status).toBe(
    "unavailable",
  );
});
it("uses full blob indexes in diffs and keeps reviewed code when currentHeadSha is unfetched", async () => {
  const code = await read();
  expect(code.patch).toMatch(/^index [a-f0-9]{40}\.\.[a-f0-9]{40}\b/m);

  const unfetchedHead = await read({ currentHeadSha: "ddddddd" });
  expect(unfetchedHead.error).toBeUndefined();
  expect(unfetchedHead.patch).toContain("+TWO");
  expect(unfetchedHead.files.new).toContain("TWO");
  expect(unfetchedHead.anchor).toEqual({
    status: "unavailable",
    message:
      "Cannot compare against ddddddd. Run git fetch origin pull/7/head.",
  });
});
it.each([
  { path: "../widget.ts" },
  { path: "/etc/hosts" },
  { path: "a\0b" },
  { headSha: "--help" },
  { currentHeadSha: "main..HEAD" },
  { baseSha: "ddddddd" },
  { path: "missing" },
])("returns unavailable for %o", async (args) => {
  expect((await read(args)).anchor.status).toBe("unavailable");
});
