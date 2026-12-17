import { describe, expect, it } from "vitest";
import { parsePatch } from "../../../src/app/kits/code/index.ts";
import { patchShowsRange } from "../../../src/app/prReview/FindingCode.tsx";
import type { TrackedPullRequest } from "../../../src/domain/pullRequests.ts";
import {
  approveBlockedReason,
  buildDiscussResponse,
  buildSubmitResponse,
  decisionSummary,
  dispositionBreakdown,
  draftsFor,
  findTrackedPullRequest,
  githubBlobUrl,
  historyCountLine,
  historyDisposition,
  insertSuggestion,
  isTargetOutsideDiff,
  moveAnchor,
  nearestCommentable,
  openReviewLabel,
  partlyConfirmedBlocking,
  pendingReviewView,
  refutedBlocking,
  reviewCounts,
  serverDraft,
  splitSuggestions,
  stripInlineMarkdown,
  submitBlockedReason,
  submitCommentCount,
  submitLabel,
  suggestedInDiffTarget,
  toDecisionInput,
  unverifiedBlocking,
} from "../../../src/app/prReview/pr-review-state.ts";
import { CODE, finding, session } from "./fixtures.ts";

describe("pr review state", () => {
  it("drops a saved decision made before the agent revised the finding", () => {
    const f = finding("a", { addedAt: 5000, revision: 2, previousBody: "old" });
    const s = session([f], {
      decisions: { a: { findingId: "a", decision: "post", updatedAt: 1000 } },
    });
    expect(serverDraft(s, f).decision).toBe("undecided");
  });

  it("pins a saved decision to the revision it was made against", () => {
    const f = finding("a", {
      revision: 2,
      addedAt: 9000,
      reply: "It is set by the router.",
    });
    const current = session([f], {
      decisions: {
        a: {
          findingId: "a",
          decision: "discuss",
          feedback: "And for cron jobs?",
          revision: 2,
          updatedAt: 9500,
        },
      },
    });
    expect(serverDraft(current, f)).toMatchObject({
      decision: "discuss",
      feedback: "And for cron jobs?",
    });
    const older = session([f], {
      decisions: {
        a: { findingId: "a", decision: "post", revision: 1, updatedAt: 9999 },
      },
    });
    expect(serverDraft(older, f).decision).toBe("undecided");
  });

  it("keeps a restored withdrawn finding restored across reads", () => {
    const f = finding("a", { withdrawn: true, withdrawnReason: "Not real" });
    const draft = { ...serverDraft(session([f]), f), restored: true };
    expect(serverDraft(session([f]), f).decision).toBe("skip");
    const saved = toDecisionInput("a", { ...draft, decision: "undecided" }, f);
    expect(saved).toMatchObject({ revision: 1, restored: true });
    const reread = serverDraft(session([f], { decisions: { a: saved } }), f);
    expect(reread).toMatchObject({ decision: "undecided", restored: true });
  });

  it("blocks approving an empty comment or a line outside the diff", () => {
    const f = finding("a");
    const draft = serverDraft(session([f]), f);
    expect(approveBlockedReason(draft, CODE)).toBeNull();
    expect(
      approveBlockedReason(
        { ...draft, comment: { ...draft.comment, body: "  \n" } },
        CODE,
      ),
    ).toMatch(/Write a comment/);
    const offDiff = {
      ...draft,
      comment: {
        ...draft.comment,
        target: { ...f.comment.target, line: 2 } as typeof f.comment.target,
      },
    };
    expect(isTargetOutsideDiff(offDiff.comment.target, CODE)).toBe(true);
    expect(approveBlockedReason(offDiff, CODE)).toMatch(/line in the diff/);
    expect(approveBlockedReason(offDiff, null)).toBeNull();
    expect(
      isTargetOutsideDiff(offDiff.comment.target, {
        ...CODE,
        anchor: { status: "unavailable" },
      }),
    ).toBe(false);
    expect(nearestCommentable(2, [5, 6, 7])).toBe(5);

    // Multi-line range spanning two separate hunks is outside a single hunk.
    const twoHunkCode = {
      ...CODE,
      patch: "@@ -5,2 +5,2 @@\n a\n+b\n@@ -20,2 +20,2 @@\n c\n+d",
      commentable: { LEFT: [5, 20], RIGHT: [5, 6, 20, 21] },
    };
    expect(
      isTargetOutsideDiff(
        {
          kind: "line",
          path: CODE.path,
          side: "RIGHT",
          startLine: 6,
          line: 20,
        },
        twoHunkCode,
      ),
    ).toBe(true);

    // File comment on an unchanged file is outside the diff.
    expect(
      isTargetOutsideDiff(
        { kind: "file", path: CODE.path },
        { ...CODE, patch: "", commentable: { LEFT: [], RIGHT: [] } },
      ),
    ).toBe(true);

    // Partial-overlap range suggests the clamped range instead of collapsing to one line.
    expect(
      suggestedInDiffTarget(
        {
          kind: "line",
          path: CODE.path,
          side: "RIGHT",
          startLine: 6,
          line: 9,
        },
        CODE,
      ),
    ).toEqual({
      kind: "line",
      path: CODE.path,
      side: "RIGHT",
      startLine: 6,
      line: 8,
    });
  });

  it("steps anchors across commentable lines only", () => {
    const target = {
      kind: "line" as const,
      path: "p",
      side: "RIGHT" as const,
      line: 6,
    };
    expect(moveAnchor(target, [2, 6, 9], "down").line).toBe(9);
    expect(moveAnchor(target, [2, 6, 9], "up").line).toBe(2);
    const range = moveAnchor(target, [2, 6, 9], "extendUp");
    expect(range).toMatchObject({ line: 6, startLine: 2 });
    expect(moveAnchor(range, [2, 6, 9], "down")).toMatchObject({
      startLine: 6,
      line: 9,
    });
    expect(moveAnchor(target, [6], "down")).toBe(target);
  });

  it("builds and splits suggestion blocks", () => {
    const { body, caret } = insertSuggestion("Fix this.", ["const a = 1;"]);
    expect(body).toBe("Fix this.\n\n```suggestion\nconst a = 1;\n```\n");
    expect(body.slice(caret)).toMatch(/^const a/);
    expect(splitSuggestions(body)).toEqual([
      { kind: "markdown", text: "Fix this.\n\n" },
      { kind: "suggestion", text: "const a = 1;" },
    ]);
  });

  it("fences suggestions past backtick runs and reads CRLF bodies", () => {
    const { body, caret } = insertSuggestion("", ['const md = "```js";']);
    expect(body).toBe('````suggestion\nconst md = "```js";\n````\n');
    expect(body.slice(caret)).toMatch(/^const md/);
    expect(splitSuggestions(body)).toEqual([
      { kind: "suggestion", text: 'const md = "```js";' },
    ]);
    expect(
      splitSuggestions("Fix.\r\n\r\n```suggestion\r\nconst a = 1;\r\n```\r\n"),
    ).toEqual([
      { kind: "markdown", text: "Fix.\n\n" },
      { kind: "suggestion", text: "const a = 1;" },
    ]);
  });

  it("strips inline Markdown for one-line previews", () => {
    expect(
      stripInlineMarkdown(
        "Use `context.tenantId` in **every** *cache* key, see [docs](https://x.dev).",
      ),
    ).toBe("Use context.tenantId in every cache key, see docs.");
    expect(stripInlineMarkdown("Keep `a*b*c` and snake_case_name")).toBe(
      "Keep a*b*c and snake_case_name",
    );
  });

  it("reads hunk lines that look like file headers as content", () => {
    const patch = [
      "diff --git a/q.sql b/q.sql",
      "--- a/q.sql",
      "+++ b/q.sql",
      "@@ -1,3 +1,3 @@",
      " SELECT 1;",
      "--- old note",
      "+++ new note",
      " SELECT 2;",
    ].join("\n");
    expect(parsePatch(patch).map((line) => [line.kind, line.text])).toEqual([
      ["hunk", "@@ -1,3 +1,3 @@"],
      ["context", "SELECT 1;"],
      ["remove", "-- old note"],
      ["add", "++ new note"],
      ["context", "SELECT 2;"],
    ]);
    expect(patchShowsRange(patch, "RIGHT", { start: 2, end: 3 })).toBe(true);
    expect(patchShowsRange(patch, "RIGHT", { start: 3, end: 4 })).toBe(false);
  });

  it("percent-encodes GitHub blob links at the head SHA", () => {
    expect(
      githubBlobUrl(session([]).pullRequest, "docs/my file#1.md", 9, 4),
    ).toBe(
      "https://github.com/kestrel-dev/flag-router/blob/3f9c2e1aa0/docs/my%20file%231.md#L4-L9",
    );
  });

  it("links an Enterprise pull request's files on its own host", () => {
    const { pullRequest } = session([]);
    expect(
      githubBlobUrl(
        {
          ...pullRequest,
          url: "https://ghe.corp/kestrel-dev/flag-router/pull/42",
        },
        "src/a.ts",
        3,
      ),
    ).toBe(
      "https://ghe.corp/kestrel-dev/flag-router/blob/3f9c2e1aa0/src/a.ts#L3",
    );
  });

  it("counts the pending review's comments a submit publishes, and approved ones it already holds once", () => {
    const at = (
      line: number,
      body = "The cache key needs the tenant.",
      side: "LEFT" | "RIGHT" | "BOTH" | null = "RIGHT",
    ) => ({
      id: `${line}-${body}-${side}`,
      path: "src/router/resolve.ts",
      body,
      subjectType: "LINE" as const,
      line,
      startLine: null,
      side,
    });
    const s = session([finding("a"), finding("b"), finding("c")], {
      decisions: {
        a: { findingId: "a", decision: "post", updatedAt: 2000 },
        b: { findingId: "b", decision: "post", updatedAt: 2000 },
        c: { findingId: "c", decision: "skip", updatedAt: 2000 },
      },
      existingPendingReview: {
        id: 4,
        commentCount: 4,
        body: "",
        // a's comment at its own line; the same words on another line and on
        // the other side; and c's comment, which c skips.
        comments: [
          at(6),
          at(60),
          at(6, undefined, "LEFT"),
          at(6, "Third", "BOTH"),
        ],
      },
    });
    const drafts = draftsFor({}, s);
    drafts.b = {
      ...drafts.b!,
      comment: { ...drafts.b!.comment, body: "Another note." },
    };
    drafts.c = {
      ...drafts.c!,
      comment: { ...drafts.c!.comment, body: "Third" },
    };
    const counts = reviewCounts(s, drafts);
    expect(counts).toMatchObject({ inline: 2, alreadyPending: 1 });
    expect(pendingReviewView(s, drafts)).toMatchObject({
      complete: true,
      approvedInDraft: new Set(["a"]),
      skippedInDraft: new Set(["c"]),
      matchedDrafts: new Set([0, 3]),
    });
    expect(submitCommentCount("COMMENT", counts, s)).toBe(5);
    expect(submitCommentCount("PENDING", counts, s)).toBe(1);
    expect(
      submitBlockedReason("COMMENT", { ...counts, posted: 0 }, "", s),
    ).toBeNull();
  });

  it("does not submit into a pending review it could not read in full", () => {
    const s = session([finding("a")], {
      existingPendingReview: { id: 4, commentCount: 2 },
    });
    const counts = reviewCounts(s, draftsFor({}, s));
    for (const event of ["COMMENT", "APPROVE", "PENDING"] as const)
      expect(submitBlockedReason(event, counts, "Summary", s)).toContain(
        "couldn't read all of your pending review",
      );
  });

  it("classifies unverified, partly confirmed, and refuted blocking comments", () => {
    const unverified = finding("u", {
      assessment: {
        ...finding("u").assessment,
        verification: { method: "static", finderModel: "m" },
      },
    });
    const confirmed = finding("c");
    const partly = finding("p", {
      assessment: {
        ...finding("p").assessment,
        verification: {
          method: "static",
          finderModel: "m",
          verifierModel: "v",
          verifierOutcome: "partly_confirmed",
        },
      },
    });
    const refuted = finding("r", {
      assessment: {
        ...finding("r").assessment,
        verification: {
          method: "static",
          finderModel: "m",
          verifierModel: "v",
          verifierOutcome: "refuted",
        },
      },
    });
    const s = session([unverified, confirmed, partly, refuted], {
      decisions: {
        u: { findingId: "u", decision: "post", updatedAt: 2000 },
        c: { findingId: "c", decision: "post", updatedAt: 2000 },
        p: { findingId: "p", decision: "post", updatedAt: 2000 },
        r: { findingId: "r", decision: "post", updatedAt: 2000 },
      },
    });
    const drafts = draftsFor({}, s);
    expect(unverifiedBlocking(s, drafts).map((x) => x.id)).toEqual(["u"]);
    expect(partlyConfirmedBlocking(s, drafts).map((x) => x.id)).toEqual(["p"]);
    expect(refutedBlocking(s, drafts).map((x) => x.id)).toEqual(["r"]);
  });

  it("names the exact effect and builds responses", () => {
    expect(submitLabel("REQUEST_CHANGES", 4)).toBe(
      "Request changes with 4 comments",
    );
    expect(submitLabel("PENDING", 1)).toBe("Save 1 comment as pending");
    const s = session([finding("a"), finding("b")], {
      decisions: {
        a: { findingId: "a", decision: "post", updatedAt: 2000 },
        b: {
          findingId: "b",
          decision: "discuss",
          feedback: "Why?",
          updatedAt: 2000,
        },
      },
    });
    const drafts = draftsFor({}, s);
    expect(
      buildSubmitResponse(s, drafts, {
        event: "COMMENT",
        summary: "x",
      }).findings.map((f) => f.decision),
    ).toEqual(["post", "skip"]);
    expect(
      buildSubmitResponse(
        { ...s, existingPendingReview: { id: 7, commentCount: 2 } },
        drafts,
        { event: "COMMENT", summary: "", pendingReviewStrategy: "separate" },
      ).review?.pendingReviewStrategy,
    ).toBe("append");
    const discuss = buildDiscussResponse(s, drafts);
    expect(discuss.outcome).toBe("discuss");
    expect(discuss.findings[1]).toMatchObject({
      decision: "discuss",
      feedback: "Why?",
    });
  });

  it("writes receipt lines", () => {
    const record = {
      kind: "pull-request-review" as const,
      status: "submitted" as const,
      session: "s1",
      pullRequest: session([]).pullRequest,
      review: {
        event: "REQUEST_CHANGES" as const,
        body: "",
        commitId: "3f9c2e1aa0",
      },
      findings: [
        {
          id: "a",
          title: "A",
          disposition: "blocking" as const,
          decision: "post" as const,
          edited: false,
        },
        {
          id: "b",
          title: "B",
          disposition: "blocking" as const,
          decision: "skip" as const,
          edited: false,
        },
      ],
    };
    expect(historyDisposition(record)).toBe("Requested changes");
    expect(historyCountLine(record)).toBe(
      "1 comment posted at 3f9c2e1. 1 finding skipped.",
    );
  });

  it("summarizes dispositions, decisions, and CTA labels for the collapsed card", () => {
    const s = session([
      finding("a", { disposition: "blocking" }),
      finding("b", { disposition: "non_blocking" }),
      finding("c", { disposition: "question" }),
    ]);
    expect(dispositionBreakdown(s.findings).map((item) => item.label)).toEqual([
      "1 blocking",
      "1 non-blocking",
      "1 question",
    ]);

    const undecided = reviewCounts(s, draftsFor({}, s));
    expect(decisionSummary(undecided)).toBeNull();
    expect(openReviewLabel(undecided, false)).toBe("Review 3 findings");

    const partial = reviewCounts(
      s,
      draftsFor(
        {},
        {
          ...s,
          decisions: {
            a: { findingId: "a", decision: "post", updatedAt: 2000 },
            b: { findingId: "b", decision: "skip", updatedAt: 2000 },
          },
        },
      ),
    );
    expect(decisionSummary(partial)).toBe("1 approved, 1 skipped, 1 undecided");
    expect(openReviewLabel(partial, false)).toBe("Continue review");

    const done = reviewCounts(
      s,
      draftsFor(
        {},
        {
          ...s,
          decisions: {
            a: { findingId: "a", decision: "post", updatedAt: 2000 },
            b: { findingId: "b", decision: "skip", updatedAt: 2000 },
            c: { findingId: "c", decision: "post", updatedAt: 2000 },
          },
        },
      ),
    );
    expect(decisionSummary(done)).toBe("2 approved, 1 skipped");
    expect(openReviewLabel(done, false)).toBe("Review & submit");
    expect(openReviewLabel(reviewCounts(session([]), {}), false)).toBe(
      "Review & submit",
    );
    expect(openReviewLabel(reviewCounts(session([]), {}), true)).toBe(
      "Open review",
    );
  });

  it("matches tracked pull requests case-insensitively and respects custom hostnames", () => {
    const items = [
      {
        id: "gh-42",
        hostname: "github.com",
        repository: "Kestrel-Dev/flag-router",
        number: 42,
      },
      {
        id: "ghe-42",
        hostname: "git.internal.example",
        repository: "kestrel-dev/flag-router",
        number: 42,
      },
    ] as unknown as TrackedPullRequest[];
    expect(
      findTrackedPullRequest(items, {
        repository: "kestrel-dev/flag-router",
        number: 42,
        headSha: "abcdef1",
      })?.id,
    ).toBe("gh-42");
    expect(
      findTrackedPullRequest(items, {
        repository: "kestrel-dev/flag-router",
        number: 42,
        headSha: "abcdef1",
        url: "https://git.internal.example/kestrel-dev/flag-router/pull/42",
      })?.id,
    ).toBe("ghe-42");
    expect(
      findTrackedPullRequest(items, {
        repository: "other/repo",
        number: 42,
        headSha: "abcdef1",
      }),
    ).toBeNull();
  });
});
