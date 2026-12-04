import { describe, it, expect } from "vitest";
import {
  PR_WATCH_EVENTS,
  capturePrWatchBaseline,
  evaluatePrWatch,
  prWatchSchema,
  type PrWatchEvent,
} from "../../src/domain/prWatch.ts";
import {
  trackedPullRequestSchema,
  trackedFromRead,
  pullRequestReadSchema,
  type TrackedPullRequest,
  type PullRequestCheck,
  type PullRequestComment,
} from "../../src/domain/pullRequests.ts";

const pr = (changes: Partial<TrackedPullRequest> = {}) =>
  trackedPullRequestSchema.parse({
    id: "labels",
    url: "https://github.com/acme/shelves/pull/7",
    hostname: "github.com",
    repository: "acme/shelves",
    number: 7,
    title: "Add labels",
    body: "",
    hostId: "local",
    status: "waiting",
    reason: "Review required",
    checks: [],
    headRefName: "labels",
    baseRefName: "main",
    headRefOid: "aa11",
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    lastSuccessAt: 1000,
    error: null,
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    links: [],
    viewerLogin: "reader",
    ...changes,
  });
const check = (
  name: string,
  state: PullRequestCheck["state"],
): PullRequestCheck => ({
  id: name,
  name,
  state,
  url: `https://ci.example.test/${name}`,
  startedAt: null,
  completedAt: null,
});
const review = {
  id: "r1",
  author: "reader",
  state: "CHANGES_REQUESTED",
  submittedAt: "2026-01-01T00:00Z",
  commitOid: "aa11",
};
const comment = (id: string, author: string): PullRequestComment => ({
  id,
  author,
  createdAt: null,
  updatedAt: null,
  body: `Details for ${id}`,
});
const thread = (...comments: PullRequestComment[]) => ({
  id: "t",
  isResolved: false,
  isOutdated: false,
  path: "labels.ts",
  line: 12,
  commentsCount: comments.length,
  comments,
});
const compare = (
  event: PrWatchEvent,
  before: Partial<TrackedPullRequest>,
  after: Partial<TrackedPullRequest>,
) =>
  evaluatePrWatch(
    {
      events: [event],
      baseline: capturePrWatchBaseline(pr(before)),
      note: "Review the label fix",
    },
    pr({ ...before, ...after }),
  );
const matches = (
  event: PrWatchEvent,
  before: Partial<TrackedPullRequest>,
  after: Partial<TrackedPullRequest>,
  detail?: string,
) => {
  const result = compare(event, before, after);
  expect(result.matched).toBe(true);
  if (!result.matched) throw Error(`Did not match ${event}`);
  if (event !== "any_change")
    expect(result.matches.map((m) => m.event)).toEqual([event]);
  if (detail) expect(result.wakeMessage).toContain(detail);
  return result;
};

describe("PR watch transitions", () => {
  it("settles checks that start after watch creation, using the last unmatched read", () => {
    const before = { checks: [check("build", "running")] };
    expect(compare("checks_settled", {}, before)).toEqual({ matched: false });
    matches("checks_settled", before, { checks: [check("build", "passed")] });
    expect(
      compare("checks_settled", { status: "running" }, { status: "waiting" }),
    ).toEqual({ matched: false });
  });
  it("settles completed runs that both started and finished between reads", () => {
    const after = {
      lastSuccessAt: 4000,
      checks: [
        {
          ...check("build", "passed"),
          startedAt: new Date(2000).toISOString(),
          completedAt: new Date(3000).toISOString(),
        },
      ],
    };
    matches("checks_settled", {}, after);
    expect(compare("checks_settled", after, after)).toEqual({ matched: false });
  });
  it("reports newly failed check names and provider URLs without waking on undraft", () => {
    const old = check("test", "failed"),
      next = check("lint", "failed");
    const result = matches(
      "checks_failed",
      { status: "failing", checks: [old] },
      { checks: [old, next] },
      "lint (https://ci.example.test/lint)",
    );
    expect(result.wakeMessage).not.toContain(old.url);
    expect(
      compare(
        "checks_failed",
        { status: "draft", checks: [old] },
        { status: "failing" },
      ),
    ).toEqual({ matched: false });
  });
  it.each([
    { completedAt: "2026-01-02T01:00:00Z" },
    { url: "https://ci.example.test/test/rerun" },
  ])("distinguishes a failed rerun of the same check with %j", (delta) => {
    const original = check("test", "failed");
    const rerun = { ...original, ...delta };
    matches(
      "checks_failed",
      { checks: [original] },
      { checks: [rerun] },
      "test",
    );
    expect(
      compare("checks_failed", { checks: [rerun] }, { checks: [rerun] }),
    ).toEqual({ matched: false });
  });
  it("passes only when running or failed checks turn green", () => {
    for (const state of ["running", "failed"] as const)
      matches(
        "checks_passed",
        { checks: [check("test", state)] },
        { checks: [check("test", "passed")] },
      );
    const previouslyPassed = {
      status: "waiting" as const,
      checks: [check("lint", "passed")],
    };
    expect(
      compare("checks_passed", previouslyPassed, { status: "ready" }),
    ).toEqual({ matched: false });
    expect(
      compare(
        "checks_passed",
        { checks: [check("lint", "running")] },
        { checks: [check("lint", "unknown")] },
      ),
    ).toEqual({ matched: false });
    expect(
      compare(
        "checks_passed",
        { checks: [check("lint", "failed")] },
        { checks: [check("build", "running")] },
      ),
    ).toEqual({ matched: false });
  });
  it.each(["checks_settled", "checks_passed"] as const)(
    "does not infer %s from missing checks or the previous head",
    (event) => {
      const before = { checks: [check("lint", "running")] };
      for (const after of [
        { checks: [] },
        { headRefOid: "bb22", checks: [] },
        { headRefOid: "bb22", checks: [check("lint", "passed")] },
      ]) {
        expect(compare(event, before, after)).toEqual({ matched: false });
      }
    },
  );
  const clean = { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" };
  const dirty = { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" };
  it("detects conflict and resolution transitions, but BEHIND alone is not a conflict", () => {
    matches(
      "merge_conflicts",
      clean,
      { ...clean, mergeable: "CONFLICTING" },
      "CONFLICTING",
    );
    matches(
      "merge_conflicts",
      clean,
      { ...clean, mergeStateStatus: "DIRTY" },
      "DIRTY",
    );
    expect(
      compare("merge_conflicts", clean, {
        ...clean,
        mergeStateStatus: "BEHIND",
      }),
    ).toEqual({ matched: false });
    matches("conflicts_resolved", dirty, clean, "CLEAN");
  });
  it.each([
    { mergeable: null },
    { mergeable: "UNKNOWN" },
    { mergeStateStatus: null },
    { mergeStateStatus: "UNKNOWN" },
  ])(
    "ignores %j and advances other fields without losing the last known conflict state",
    (unknown) => {
      for (const [start, end, event] of [
        [dirty, clean, "conflicts_resolved"],
        [clean, dirty, "merge_conflicts"],
      ] as const) {
        const baseline = capturePrWatchBaseline(pr(start));
        const watch = { events: [event], baseline, note: null };
        const intermediate = pr({ ...end, ...unknown, commitsCount: 4 });
        expect(evaluatePrWatch(watch, intermediate)).toEqual({
          matched: false,
        });
        const advanced = capturePrWatchBaseline(intermediate, baseline);
        expect(advanced).toMatchObject({ ...start, commitsCount: 4 });
        expect(
          evaluatePrWatch({ ...watch, baseline: advanced }, pr(start)),
        ).toEqual({ matched: false });
        expect(
          evaluatePrWatch({ ...watch, baseline: advanced }, pr(end)).matched,
        ).toBe(true);
      }
    },
  );
  it("reports the new head, and detects count growth when the head is unchanged", () => {
    matches("new_commits", {}, { headRefOid: "bb22" }, "bb22");
    matches(
      "new_commits",
      { commitsCount: 2 },
      { commitsCount: 3 },
      "3 commits",
    );
    expect(compare("new_commits", {}, { headRefOid: "" })).toEqual({
      matched: false,
    });
  });
  it("compares review identity, verdict, time and reviewed commit", () => {
    matches(
      "review_submitted",
      {},
      { reviews: [review] },
      "reader: CHANGES_REQUESTED",
    );
    for (const delta of [
      { state: "APPROVED" },
      { submittedAt: "2026-02-02T00:00Z" },
      { commitOid: "bb22" },
    ])
      matches(
        "review_submitted",
        { reviews: [review] },
        { reviews: [{ ...review, ...delta }] },
      );
  });
  it("compares requested reviewers case-insensitively", () => {
    matches(
      "review_requested",
      { reviewRequests: ["anna"] },
      { reviewRequests: ["Anna", "team:docs"] },
      "team:docs",
    );
    expect(
      compare(
        "review_requested",
        { reviewRequests: ["anna"] },
        { reviewRequests: ["Anna"] },
      ),
    ).toEqual({ matched: false });
  });
  it("detects total increases even when the comment bodies are unavailable", () => {
    matches("new_comments", {}, { commentsTotal: 1 });
    matches("new_comments", {}, { reviewThreadsTotal: 1 });
    matches(
      "new_comments",
      { reviewThreads: [thread()] },
      { reviewThreads: [{ ...thread(), commentsCount: 10 }] },
    );
  });
  it("reports conversation comments and inline replies by ID and excludes old text", () => {
    const first = comment("old", "reader"),
      second = comment("next", "author");
    matches(
      "new_comments",
      { comments: [first] },
      { comments: [second] },
      'author: "Details for next"',
    );
    const result = matches(
      "new_comments",
      { reviewThreads: [thread(first)] },
      { reviewThreads: [thread(first, second)] },
      'author at labels.ts:12: "Details for next"',
    );
    expect(result.wakeMessage).not.toContain("Details for old");
    expect(
      compare(
        "new_comments",
        { comments: [first, second] },
        { comments: [{ ...first, body: "edited" }] },
      ),
    ).toEqual({ matched: false });
  });
  it("wakes the reviewer after changes requested for a new head, a fresh review request, or an author's reply", () => {
    const before = { reviews: [review] };
    matches("re_review_needed", before, { headRefOid: "bb22" }, "bb22");
    matches(
      "re_review_needed",
      before,
      { reviewRequests: ["Reader"] },
      "reader",
    );
    matches(
      "re_review_needed",
      before,
      { reviews: [{ ...review, commitOid: "older" }] },
      "Review needed from reader",
    );
    const reply = comment("reply", "author"),
      own = comment("thanks", "READER");
    matches(
      "re_review_needed",
      before,
      { comments: [reply, own] },
      'author: "Details for reply"',
    );
    matches(
      "re_review_needed",
      before,
      { reviewThreads: [thread(reply, own)] },
      "labels.ts:12",
    );
    expect(
      compare("re_review_needed", before, {
        comments: [own],
        reviewThreads: [thread(own)],
      }),
    ).toEqual({ matched: false });
    expect(
      compare("re_review_needed", before, { reviewRequests: ["someone-else"] }),
    ).toEqual({ matched: false });
  });
  it("reports bot comments to new_comments without requesting re-review", () => {
    const bot = comment("coverage", "coverage[bot]");
    for (const after of [
      { comments: [bot] },
      { reviewThreads: [thread(bot)] },
    ]) {
      expect(compare("re_review_needed", { reviews: [review] }, after)).toEqual(
        { matched: false },
      );
      matches("new_comments", {}, after, "coverage[bot]");
    }
  });
  it("reports ready, closing, merging and both draft flips", () => {
    matches("ready_to_merge", {}, { status: "ready" });
    for (const status of ["closed", "merged"] as const)
      matches("state_changed", {}, { status }, status);
    for (const isDraft of [true, false])
      matches("state_changed", { isDraft: !isDraft }, { isDraft });
    expect(compare("state_changed", {}, { status: "ready" })).toEqual({
      matched: false,
    });
  });
  it("matches any meaningful event and gives the agent the PR, details, and watch note", () => {
    const result = matches(
      "any_change",
      {},
      { headRefOid: "bb22", reviews: [review] },
    );
    expect(result.matches.map((m) => m.event)).toEqual([
      "new_commits",
      "review_submitted",
      "re_review_needed",
    ]);
    for (const detail of [
      "any_change",
      "acme/shelves#7",
      pr().url,
      "bb22",
      "reader: CHANGES_REQUESTED",
      "Watch note: Review the label fix",
    ])
      expect(result.wakeMessage).toContain(detail);
    expect(
      compare(
        "any_change",
        {},
        {
          updatedAt: "2026-02-02T00:00Z",
          lastSuccessAt: 5000,
          title: "New title",
        },
      ),
    ).toEqual({ matched: false });
  });
  it.each(PR_WATCH_EVENTS)(
    "does not repeat %s on an unchanged snapshot",
    (event) => {
      const unchanged = {
        checks: [check("lint", "failed"), check("build", "running")],
        reviews: [review],
        reviewRequests: ["reader"],
        reviewThreads: [thread(comment("reply", "author"))],
        comments: [comment("one", "author")],
        mergeStateStatus: "DIRTY",
      };
      expect(compare(event, unchanged, unchanged)).toEqual({ matched: false });
    },
  );
  it("round-trips the watch and preserves the draft flag even for a closed PR", () => {
    const row = pr();
    const read = pullRequestReadSchema.parse({
      ...row,
      isDraft: true,
      state: "CLOSED",
    });
    const snapshot = trackedPullRequestSchema.parse(
      trackedFromRead(row, read, 100),
    );
    const baseline = capturePrWatchBaseline(snapshot);
    expect(baseline).toMatchObject({ isDraft: true, status: "closed" });
    expect(capturePrWatchBaseline(pr({ status: "draft" })).isDraft).toBe(true);
    const watch = {
      id: "watch",
      threadId: "thread",
      prId: row.id,
      url: row.url,
      events: ["state_changed"],
      note: null,
      baseline,
      status: "active",
      expiresAt: null,
      createdAt: 100,
      triggeredAt: null,
      triggerSummary: null,
    };
    expect(prWatchSchema.parse({ ...watch, status: "failed" }).status).toBe(
      "failed",
    );
    expect(prWatchSchema.parse(JSON.parse(JSON.stringify(watch)))).toEqual(
      watch,
    );
  });
});
