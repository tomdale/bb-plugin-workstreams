import { describe, expect, it } from "vitest";
import {
  buildUnifiedDiff,
  computeLineDiff,
  computeWordDiff,
} from "../../src/domain/prDiff.ts";

describe("prDiff", () => {
  it("computes line diffs and unified patches with context", () => {
    const before = "Line 1\nLine 2\nLine 3\nLine 4";
    const after = "Line 1\nLine 2 edited\nLine 3\nLine 4\nLine 5";

    const lines = computeLineDiff(before, after);
    expect(lines).toEqual([
      { kind: "context", text: "Line 1" },
      { kind: "remove", text: "Line 2" },
      { kind: "add", text: "Line 2 edited" },
      { kind: "context", text: "Line 3" },
      { kind: "context", text: "Line 4" },
      { kind: "add", text: "Line 5" },
    ]);

    const patch = buildUnifiedDiff(before, after, "PR #42");
    expect(patch).toContain("diff --git a/PR #42 b/PR #42");
    expect(patch).toContain("-Line 2");
    expect(patch).toContain("+Line 2 edited");
    expect(patch).toContain("+Line 5");
    expect(buildUnifiedDiff(before, before)).toBeNull();
  });

  it("computes merged word diffs for single-line titles", () => {
    const spans = computeWordDiff(
      "Fix heading transition on thread switch",
      "Settle heading transition on detached open",
    );
    expect(spans).toEqual([
      { kind: "remove", text: "Fix" },
      { kind: "add", text: "Settle" },
      { kind: "context", text: " heading transition on " },
      { kind: "remove", text: "thread" },
      { kind: "add", text: "detached" },
      { kind: "context", text: " " },
      { kind: "remove", text: "switch" },
      { kind: "add", text: "open" },
    ]);
  });
});
