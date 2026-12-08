import { describe, expect, it } from "vitest";
import {
  clampRangeToHunk,
  formatLineRanges,
  hasSuggestionBlock,
  headsMatch,
  isTargetCommentableInHunks,
  parsePatchHunks,
  resolveCommentTarget,
} from "../../src/domain/prReviewAnchor.ts";
import type { PrReviewCode } from "../../src/server/prReview/contracts.ts";

const SINGLE_HUNK_PATCH = [
  "diff --git a/src/stream.ts b/src/stream.ts",
  "--- a/src/stream.ts",
  "+++ b/src/stream.ts",
  "@@ -83,3 +83,5 @@",
  " context 83",
  "+added 84",
  "+added 85",
  " context 86",
  " context 87",
].join("\n");

const TWO_HUNK_PATCH = [
  "diff --git a/src/widget.ts b/src/widget.ts",
  "--- a/src/widget.ts",
  "+++ b/src/widget.ts",
  "@@ -7,3 +7,4 @@",
  " line 7",
  "+line 8",
  " line 9",
  " line 10",
  "@@ -18,3 +19,3 @@",
  " line 19",
  "-old 19",
  "+new 20",
  " line 21",
].join("\n");

function codeFrom(patch: string): Pick<PrReviewCode, "patch" | "commentable"> {
  const hunks = parsePatchHunks(patch);
  return {
    patch,
    commentable: {
      LEFT: hunks.flatMap((h) => h.LEFT),
      RIGHT: hunks.flatMap((h) => h.RIGHT),
    },
  };
}

describe("pr review anchor validation", () => {
  it("parses hunks separately with row positions on both sides", () => {
    const hunks = parsePatchHunks(TWO_HUNK_PATCH);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]!.RIGHT).toEqual([7, 8, 9, 10]);
    expect(hunks[0]!.LEFT).toEqual([7, 8, 9]);
    expect(hunks[1]!.RIGHT).toEqual([19, 20, 21]);
    expect(hunks[1]!.LEFT).toEqual([18, 19, 20]);
  });

  it("formats line lists into compact ranges", () => {
    expect(formatLineRanges([7, 8, 9, 10, 19, 20, 21, 30])).toBe(
      "7–10, 19–21, 30",
    );
  });

  it("matches full and abbreviated commit SHAs regardless of case", () => {
    expect(headsMatch("abc1234", "ABC1234deadbeef")).toBe(true);
    expect(headsMatch("abc1234deadbeef", "abc1234")).toBe(true);
    expect(headsMatch("abc1234", "def5678")).toBe(false);
  });

  it("auto-clamps a minor off-by-a-few-lines range spill past a hunk boundary", () => {
    const code = codeFrom(SINGLE_HUNK_PATCH);
    const res = resolveCommentTarget(
      {
        target: {
          kind: "line",
          path: "src/stream.ts",
          side: "RIGHT",
          startLine: 86,
          line: 88,
        },
        body: "Record a presence boolean on this span.",
      },
      code,
    );
    expect(res).toEqual({
      status: "adjusted",
      target: {
        kind: "line",
        path: "src/stream.ts",
        side: "RIGHT",
        startLine: 86,
        line: 87,
      },
      reason: expect.stringMatching(/lines 86–88 to lines 86–87.*83–87/),
    });
  });

  it("collapses a range to a single line when only one boundary line overlaps within maxAutoTrim", () => {
    const code = codeFrom(SINGLE_HUNK_PATCH);
    const res = resolveCommentTarget(
      {
        target: {
          kind: "line",
          path: "src/stream.ts",
          side: "RIGHT",
          startLine: 87,
          line: 89,
        },
        body: "Clarify this closing expression.",
      },
      code,
    );
    expect(res).toEqual({
      status: "adjusted",
      target: {
        kind: "line",
        path: "src/stream.ts",
        side: "RIGHT",
        line: 87,
      },
      reason: expect.stringMatching(/lines 87–89 to line 87/),
    });
  });

  it("refuses to auto-clamp a range that carries a GitHub suggestion block", () => {
    const code = codeFrom(SINGLE_HUNK_PATCH);
    const body = "Tighten this:\n\n```suggestion\nconst x = 1;\n```";
    expect(hasSuggestionBlock(body)).toBe(true);
    const res = resolveCommentTarget(
      {
        target: {
          kind: "line",
          path: "src/stream.ts",
          side: "RIGHT",
          startLine: 86,
          line: 88,
        },
        body,
      },
      code,
    );
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.reason).toContain("suggestion block");
      expect(res.reason).toContain("83–87");
    }
  });

  it("rejects ranges that spill more than three lines outside the hunk", () => {
    const code = codeFrom(SINGLE_HUNK_PATCH);
    const res = resolveCommentTarget(
      {
        target: {
          kind: "line",
          path: "src/stream.ts",
          side: "RIGHT",
          startLine: 70,
          line: 84,
        },
        body: "Too far off to trim silently.",
      },
      code,
    );
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.reason).toContain("83–87");
    }
  });

  it("rejects single lines outside the diff and reports hunk ranges and nearest line", () => {
    const code = codeFrom(SINGLE_HUNK_PATCH);
    const res = resolveCommentTarget(
      {
        target: {
          kind: "line",
          path: "src/stream.ts",
          side: "RIGHT",
          line: 88,
        },
        body: "Off by one.",
      },
      code,
    );
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.reason).toContain("83–87");
      expect(res.reason).toContain("nearest: 87");
    }
  });

  it("rejects multi-line ranges spanning two separate diff hunks", () => {
    const hunks = parsePatchHunks(TWO_HUNK_PATCH);
    const target = {
      kind: "line" as const,
      path: "src/widget.ts",
      side: "RIGHT" as const,
      startLine: 9,
      line: 20,
    };
    expect(isTargetCommentableInHunks(target, hunks)).toBe(false);
    expect(clampRangeToHunk(target, hunks)).toBeNull();
    const res = resolveCommentTarget(
      { target, body: "Spans two hunks." },
      codeFrom(TWO_HUNK_PATCH),
    );
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.reason).toContain("multiple diff hunks");
      expect(res.reason).toContain("7–10");
      expect(res.reason).toContain("19–21");
    }
  });

  it("rejects file and line targets on files unchanged in the PR diff", () => {
    const unchanged = codeFrom("");
    expect(
      resolveCommentTarget(
        {
          target: { kind: "file", path: "src/untouched.ts" },
          body: "File note",
        },
        unchanged,
      ),
    ).toMatchObject({
      status: "conflict",
      reason: expect.stringContaining(
        "not changed in this pull request's diff",
      ),
    });
    expect(
      resolveCommentTarget(
        {
          target: {
            kind: "line",
            path: "src/untouched.ts",
            side: "RIGHT",
            line: 10,
          },
          body: "Line note",
        },
        unchanged,
      ),
    ).toMatchObject({
      status: "conflict",
      reason: expect.stringContaining("review_body"),
    });
  });

  it("allows file comments on 100% renames while rejecting line comments on them", () => {
    const renameOnly = codeFrom(
      "diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n",
    );
    expect(
      resolveCommentTarget(
        { target: { kind: "file", path: "new.ts" }, body: "Rename note" },
        renameOnly,
      ),
    ).toEqual({ status: "valid" });
    expect(
      resolveCommentTarget(
        {
          target: { kind: "line", path: "new.ts", side: "RIGHT", line: 1 },
          body: "Line note",
        },
        renameOnly,
      ),
    ).toMatchObject({ status: "conflict" });
  });

  it("skips validation cleanly when diff code could not be read", () => {
    expect(
      resolveCommentTarget(
        {
          target: { kind: "line", path: "src/a.ts", side: "RIGHT", line: 999 },
          body: "Offline check",
        },
        {
          patch: null,
          commentable: { LEFT: [], RIGHT: [] },
          error: "Timed out",
        },
      ),
    ).toEqual({ status: "skipped" });
  });
});
