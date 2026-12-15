import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readReviewTriageCodeOnHost } from "../../../src/server/reviewTriage/code.ts";

const tempDirs: string[] = [];

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "ws-triage-code-"));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], {
    cwd: dir,
  });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  writeFileSync(
    join(dir, "app.ts"),
    "export const a = 1;\nexport const b = 2;\n",
  );
  execFileSync("git", ["add", "app.ts"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("readReviewTriageCodeOnHost", () => {
  it("reads uncommitted working-tree diffs and files without a headSha", async () => {
    const dir = makeRepo();
    writeFileSync(
      join(dir, "app.ts"),
      "export const a = 1;\nexport const b = 99;\n",
    );
    const code = await readReviewTriageCodeOnHost({
      workspacePath: dir,
      path: "app.ts",
      line: 2,
      side: "RIGHT",
    });
    expect(code.error).toBeUndefined();
    expect(code.files.old).toContain("export const b = 2;");
    expect(code.files.new).toContain("export const b = 99;");
    expect(code.patch).toContain("+export const b = 99;");
    expect(code.commentable.RIGHT).toContain(2);
  });

  it("rejects path traversal attempts", async () => {
    const dir = makeRepo();
    const code = await readReviewTriageCodeOnHost({
      workspacePath: dir,
      path: "../outside.ts",
    });
    expect(code.error).toMatch(/repository-relative/i);
    expect(code.files.new).toBeNull();
  });
});
