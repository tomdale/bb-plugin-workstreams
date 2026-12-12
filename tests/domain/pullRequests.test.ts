import { describe, expect, it } from "vitest";
import {
  PULL_REQUEST_FAST_POLL_MS,
  PULL_REQUEST_QUIET_POLL_MS,
  PULL_REQUEST_RETRY_MAX_MS,
  PULL_REQUEST_TERMINAL_TTL_MS,
  derivePullRequestStatus,
  endedReviewThreadIds,
  hasMergeConflicts,
  isEndedReviewThread,
  needsReReview,
  parsePullRequestUrl,
  pullRequestSnapshotSchema,
  pullRequestsForThread,
  pullRequestPollDelayMs,
  pullRequestReadSchema,
  pullRequestRetryDelayMs,
  sameTrackedContent,
  sortTrackedPullRequests,
  terminalExpiry,
  trackedFromRead,
  trackedPullRequestSchema,
  viewerRole,
  type PullRequestCheck,
  type PullRequestRead,
  type PullRequestStatus,
  type PullRequestThreadLink,
  type TrackedPullRequest,
} from "../../src/domain/pullRequests.ts";
import { READ_DETAILS } from "./pull-request-read.ts";

const check = (
  name: string,
  state: PullRequestCheck["state"],
): PullRequestCheck => ({
  id: `id-${name}`,
  name,
  state,
  url: null,
  startedAt: null,
  completedAt: null,
});

const read = (overrides: Partial<PullRequestRead> = {}): PullRequestRead => ({
  number: 7,
  title: "Add shelf labels",
  body: "Adds labels.",
  state: "OPEN",
  isDraft: false,
  baseRefName: "main",
  headRefName: "labels",
  headRefOid: "abc123",
  additions: 10,
  deletions: 2,
  changedFiles: 3,
  mergedAt: null,
  closedAt: null,
  mergeStateStatus: "CLEAN",
  mergeable: "MERGEABLE",
  reviewDecision: null,
  ...READ_DETAILS,
  checks: [],
  ...overrides,
});

describe("parsePullRequestUrl", () => {
  it("canonicalizes a pull request URL, dropping tabs, queries, and fragments", () => {
    for (const input of [
      "https://github.com/acme/shelves/pull/12",
      "https://GitHub.com/acme/shelves/pull/12/",
      "https://github.com/acme/shelves/pull/12/files?w=1#diff-abc",
      " https://github.com/acme/shelves/pull/12#issuecomment-5 ",
    ]) {
      expect(parsePullRequestUrl(input)).toEqual({
        ok: true,
        target: {
          url: "https://github.com/acme/shelves/pull/12",
          hostname: "github.com",
          repository: "acme/shelves",
          number: 12,
        },
      });
    }
  });

  it("accepts an enterprise hostname", () => {
    const parsed = parsePullRequestUrl(
      "https://git.example.test/acme/shelves/pull/3",
    );
    expect(parsed).toMatchObject({
      ok: true,
      target: { hostname: "git.example.test" },
    });
  });

  it.each([
    ["http scheme", "http://github.com/acme/shelves/pull/1"],
    ["credentials", "https://user:pw@github.com/acme/shelves/pull/1"],
    ["a port", "https://github.com:8443/acme/shelves/pull/1"],
    ["an issue", "https://github.com/acme/shelves/issues/1"],
    ["a missing number", "https://github.com/acme/shelves/pull/"],
    ["a zero number", "https://github.com/acme/shelves/pull/0"],
    ["a leading zero", "https://github.com/acme/shelves/pull/01"],
    ["a huge number", "https://github.com/acme/shelves/pull/99999999999"],
    ["a non-numeric number", "https://github.com/acme/shelves/pull/1a"],
    ["an unknown tab", "https://github.com/acme/shelves/pull/1/rm"],
    ["extra path", "https://github.com/acme/shelves/pull/1/files/more"],
    ["a dot-dot owner", "https://github.com/../shelves/pull/1"],
    ["a doubled slash", "https://github.com/acme//pull/1"],
    ["shell text", "https://github.com/acme/shelves/pull/1;rm -rf"],
    ["a space", "https://github.com/acme/she lves/pull/1"],
    ["an IP address", "https://127.0.0.1/acme/shelves/pull/1"],
    ["a single-label host", "https://localhost/acme/shelves/pull/1"],
    ["not a URL", "acme/shelves#1"],
    ["empty", ""],
  ])("refuses %s", (_name, input) => {
    expect(parsePullRequestUrl(input).ok).toBe(false);
  });
});

describe("derivePullRequestStatus", () => {
  it("puts merged and closed before everything", () => {
    for (const [state, status] of [
      ["MERGED", "merged"],
      ["CLOSED", "closed"],
    ] as const)
      expect(
        derivePullRequestStatus(
          read({
            state,
            isDraft: true,
            checks: [check("lint", "failed"), check("test", "running")],
          }),
        ).status,
      ).toBe(status);
  });

  it("calls a draft a draft whatever its checks say", () => {
    expect(
      derivePullRequestStatus(
        read({ isDraft: true, checks: [check("lint", "failed")] }),
      ),
    ).toEqual({ status: "draft", reason: "Draft" });
  });

  it("ranks failing above running above CLEAN", () => {
    const checks = [check("lint", "failed"), check("test", "running")];
    expect(derivePullRequestStatus(read({ checks })).status).toBe("failing");
    expect(
      derivePullRequestStatus(
        read({ checks: [check("test", "running"), check("lint", "passed")] }),
      ).status,
    ).toBe("running");
    expect(
      derivePullRequestStatus(read({ checks: [check("lint", "passed")] }))
        .status,
    ).toBe("ready");
  });

  it("names the failing check, or counts several", () => {
    expect(
      derivePullRequestStatus(read({ checks: [check("lint", "failed")] }))
        .reason,
    ).toBe("lint failing");
    expect(
      derivePullRequestStatus(
        read({ checks: [check("a", "failed"), check("b", "failed")] }),
      ).reason,
    ).toBe("2 checks failing");
  });

  it("is ready when CLEAN even with no checks at all", () => {
    expect(derivePullRequestStatus(read({ checks: [] }))).toEqual({
      status: "ready",
      reason: "Ready to merge",
    });
  });

  it.each([
    [
      { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" },
      "Review required",
    ],
    [
      { mergeStateStatus: "BLOCKED", reviewDecision: "CHANGES_REQUESTED" },
      "Changes requested",
    ],
    [
      { mergeStateStatus: "BLOCKED", reviewDecision: null },
      "Blocked by required reviews or checks",
    ],
    [{ mergeStateStatus: "DIRTY" }, "Merge conflicts"],
    [{ mergeStateStatus: "BEHIND" }, "Behind the base branch"],
    [{ mergeStateStatus: "UNKNOWN" }, "Mergeability unavailable"],
    [{ mergeStateStatus: null }, "Mergeability unavailable"],
  ])("waits with a reason for %j", (facts, reason) => {
    expect(derivePullRequestStatus(read(facts))).toEqual({
      status: "waiting",
      reason,
    });
  });

  it("does not make an unrecognized check state block a CLEAN pull request", () => {
    expect(
      derivePullRequestStatus(read({ checks: [check("odd", "unknown")] }))
        .status,
    ).toBe("ready");
  });
});

describe("sortTrackedPullRequests", () => {
  it("orders ready, failing, running, waiting, draft, then ended", () => {
    const row = (status: PullRequestStatus, number: number) => ({
      id: `${status}${number}`,
      status,
      repository: "acme/shelves",
      number,
    });
    const sorted = sortTrackedPullRequests([
      row("closed", 1),
      row("draft", 2),
      row("merged", 3),
      row("waiting", 4),
      row("running", 5),
      row("failing", 6),
      row("ready", 7),
      row("ready", 2),
    ]);
    expect(sorted.map((r) => r.id)).toEqual([
      "ready2",
      "ready7",
      "failing6",
      "running5",
      "waiting4",
      "draft2",
      "closed1",
      "merged3",
    ]);
  });
});

describe("polling and expiry", () => {
  it("polls fast while checks run or mergeability is unknown, slowly when quiet", () => {
    expect(pullRequestPollDelayMs(read())).toBe(PULL_REQUEST_QUIET_POLL_MS);
    expect(
      pullRequestPollDelayMs(read({ checks: [check("t", "running")] })),
    ).toBe(PULL_REQUEST_FAST_POLL_MS);
    expect(pullRequestPollDelayMs(read({ mergeStateStatus: "UNKNOWN" }))).toBe(
      PULL_REQUEST_FAST_POLL_MS,
    );
    expect(pullRequestPollDelayMs(read({ mergeable: "UNKNOWN" }))).toBe(
      PULL_REQUEST_FAST_POLL_MS,
    );
    expect(pullRequestPollDelayMs(read({ isDraft: true }))).toBe(
      PULL_REQUEST_QUIET_POLL_MS,
    );
  });

  it("stops polling an ended pull request", () => {
    expect(pullRequestPollDelayMs(read({ state: "MERGED" }))).toBeNull();
    expect(pullRequestPollDelayMs(read({ state: "CLOSED" }))).toBeNull();
  });

  it("expires an hour after GitHub's own end time", () => {
    const mergedAt = "2026-03-01T10:00:00Z";
    expect(terminalExpiry(read({ state: "MERGED", mergedAt }), 0)).toBe(
      Date.parse(mergedAt) + PULL_REQUEST_TERMINAL_TTL_MS,
    );
    const closedAt = "2026-03-01T11:00:00Z";
    expect(terminalExpiry(read({ state: "CLOSED", closedAt }), 0)).toBe(
      Date.parse(closedAt) + PULL_REQUEST_TERMINAL_TTL_MS,
    );
    expect(terminalExpiry(read(), 0)).toBeNull();
  });

  it("backs off in doubling steps to a ceiling, or waits as long as GitHub asked", () => {
    expect(pullRequestRetryDelayMs(1, null)).toBe(PULL_REQUEST_FAST_POLL_MS);
    expect(pullRequestRetryDelayMs(2, null)).toBe(
      2 * PULL_REQUEST_FAST_POLL_MS,
    );
    expect(pullRequestRetryDelayMs(50, null)).toBe(PULL_REQUEST_RETRY_MAX_MS);
    expect(pullRequestRetryDelayMs(1, 5 * 60_000)).toBe(5 * 60_000);
  });
});

describe("rows", () => {
  const identity = {
    id: "pr_1",
    url: "https://github.com/acme/shelves/pull/7",
    hostname: "github.com",
    repository: "acme/shelves",
    number: 7,
    hostId: "host_1",
    links: [],
  };

  it("builds a row that matches the shared schema", () => {
    const row = trackedFromRead(
      identity,
      read({ checks: [check("a", "passed")] }),
      1000,
    );
    expect(trackedPullRequestSchema.parse(row)).toEqual(row);
    expect(row).toMatchObject({
      status: "ready",
      lastSuccessAt: 1000,
      error: null,
      expiresAt: null,
    });
  });

  it("limits a read's check list in its schema", () => {
    expect(
      pullRequestReadSchema.safeParse(
        read({
          checks: Array.from({ length: 5001 }, (_, i) =>
            check(`c${i}`, "passed"),
          ),
        }),
      ).success,
    ).toBe(false);
  });

  it("ignores the success time when comparing content", () => {
    const a = trackedFromRead(identity, read(), 1000);
    const b = trackedFromRead(identity, read(), 9000);
    expect(sameTrackedContent(a, b)).toBe(true);
    expect(sameTrackedContent(a, { ...b, error: "offline" })).toBe(false);
  });
});

describe("snapshots from before the detail fields", () => {
  it("decode with every new field at its default", () => {
    const legacy = {
      ...trackedFromRead(
        {
          id: "pr_1",
          url: "https://github.com/acme/shelves/pull/7",
          hostname: "github.com",
          repository: "acme/shelves",
          number: 7,
          hostId: "host_1",
          links: [],
        },
        read(),
        1000,
      ),
      workstreamId: "ws_old",
      threadId: "t_old",
    } as Record<string, unknown>;
    for (const key of [
      "author",
      "viewerLogin",
      "updatedAt",
      "headRefOid",
      "mergeable",
      "mergeStateStatus",
      "reviewDecision",
      "autoMerge",
      "commitsCount",
      "latestCommitAt",
      "reviews",
      "reviewRequests",
      "reviewThreadsTotal",
      "unresolvedReviewThreads",
      "reviewThreads",
      "commentsTotal",
      "comments",
      "links",
    ])
      delete legacy[key];
    const parsed = pullRequestSnapshotSchema.parse(legacy);
    expect(parsed).toMatchObject({
      author: null,
      viewerLogin: null,
      headRefOid: "",
      mergeable: null,
      autoMerge: null,
      commitsCount: 0,
      reviews: [],
      reviewRequests: [],
      reviewThreads: [],
      unresolvedReviewThreads: 0,
      comments: [],
      commentsTotal: 0,
    });
    expect(parsed).not.toHaveProperty("workstreamId");
    expect(parsed).not.toHaveProperty("threadId");
  });
});

const link = (
  threadId: string,
  overrides: Partial<PullRequestThreadLink> = {},
): PullRequestThreadLink => ({
  threadId,
  source: "explicit",
  role: null,
  position: 0,
  createdAt: 0,
  ...overrides,
});

const tracked = (
  overrides: Partial<TrackedPullRequest> = {},
): TrackedPullRequest => ({
  ...trackedFromRead(
    {
      id: `pr_${overrides.number ?? 7}`,
      url: `https://github.com/acme/shelves/pull/${overrides.number ?? 7}`,
      hostname: "github.com",
      repository: "acme/shelves",
      number: overrides.number ?? 7,
      hostId: "host_1",
      links: [link("t1")],
    },
    read(),
    1000,
  ),
  ...overrides,
});

const review = (
  author: string,
  state: string,
  commitOid: string,
  submittedAt = "2026-03-01T10:00:00Z",
) => ({
  id: `r-${author}-${submittedAt}`,
  author,
  state,
  submittedAt,
  commitOid,
});

describe("the viewer", () => {
  it("is the author when GitHub says the login wrote it", () => {
    expect(viewerRole(tracked({ author: "Octo", viewerLogin: "octo" }))).toBe(
      "author",
    );
  });

  it("is asked to review when GitHub has a request for the login", () => {
    expect(
      viewerRole(
        tracked({
          author: "someone",
          viewerLogin: "octo",
          reviewRequests: ["octo", "team:infra"],
          reviews: [review("octo", "COMMENTED", "abc123")],
        }),
      ),
    ).toBe("review-requested");
  });

  it("is a reviewer once the login has reviewed", () => {
    expect(
      viewerRole(
        tracked({
          author: "someone",
          viewerLogin: "octo",
          reviews: [review("octo", "APPROVED", "abc123")],
        }),
      ),
    ).toBe("reviewer");
  });

  it("falls back to the role a thread gave its link", () => {
    expect(
      viewerRole(tracked({ links: [link("t1", { role: "author" })] })),
    ).toBe("author");
    expect(
      viewerRole(
        tracked({
          author: "someone",
          viewerLogin: "octo",
          links: [link("t1", { role: "review" })],
        }),
      ),
    ).toBe("review-requested");
    // GitHub's author outranks a thread that says it wrote it.
    expect(
      viewerRole(
        tracked({
          author: "someone",
          viewerLogin: "octo",
          links: [link("t1", { role: "author" })],
        }),
      ),
    ).toBe("other");
    expect(
      viewerRole(tracked({ author: "someone", viewerLogin: "octo" })),
    ).toBe("other");
  });
});

describe("needsReReview", () => {
  const base = { author: "someone", viewerLogin: "octo", headRefOid: "new" };

  it("asks again when the viewer requested changes on an older head", () => {
    expect(
      needsReReview(
        tracked({
          ...base,
          reviews: [review("octo", "CHANGES_REQUESTED", "old")],
        }),
      ),
    ).toBe(true);
  });

  it("does not ask while the head is the commit the changes were requested on", () => {
    expect(
      needsReReview(
        tracked({
          ...base,
          reviews: [review("octo", "CHANGES_REQUESTED", "new")],
        }),
      ),
    ).toBe(false);
  });

  it("goes by the viewer's latest verdict", () => {
    expect(
      needsReReview(
        tracked({
          ...base,
          reviews: [
            review("octo", "CHANGES_REQUESTED", "old", "2026-03-01T10:00:00Z"),
            review("octo", "APPROVED", "older", "2026-03-02T10:00:00Z"),
          ],
        }),
      ),
    ).toBe(false);
    expect(
      needsReReview(
        tracked({
          ...base,
          reviews: [review("other", "CHANGES_REQUESTED", "old")],
        }),
      ),
    ).toBe(false);
  });

  it("asks when GitHub has a pending request for the viewer", () => {
    expect(needsReReview(tracked({ ...base, reviewRequests: ["OCTO"] }))).toBe(
      true,
    );
  });

  it("asks nothing without a viewer, or once the pull request ended", () => {
    expect(
      needsReReview(
        tracked({ ...base, viewerLogin: null, reviewRequests: ["octo"] }),
      ),
    ).toBe(false);
    expect(
      needsReReview(
        tracked({ ...base, status: "merged", reviewRequests: ["octo"] }),
      ),
    ).toBe(false);
  });
});

describe("hasMergeConflicts", () => {
  it("is true for CONFLICTING or DIRTY", () => {
    expect(
      hasMergeConflicts({ mergeable: "CONFLICTING", mergeStateStatus: null }),
    ).toBe(true);
    expect(
      hasMergeConflicts({ mergeable: "UNKNOWN", mergeStateStatus: "DIRTY" }),
    ).toBe(true);
    expect(
      hasMergeConflicts({ mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" }),
    ).toBe(false);
    expect(hasMergeConflicts({ mergeable: null, mergeStateStatus: null })).toBe(
      false,
    );
  });
});

describe("pull requests by thread", () => {
  const first = tracked({
    number: 1,
    status: "draft",
    links: [link("t1", { position: 1, createdAt: 20 }), link("t2")],
  });
  const second = tracked({
    number: 2,
    status: "ready",
    links: [link("t1", { position: 0, createdAt: 30 })],
  });
  const third = tracked({
    number: 3,
    status: "merged",
    expiresAt: 5_000,
    links: [link("t1", { position: 1, createdAt: 10 }), link("t3")],
  });

  it("lists one thread's pull requests by link position, then link time", () => {
    expect(
      pullRequestsForThread([first, second, third], "t1").map((p) => p.number),
    ).toEqual([2, 3, 1]);
    expect(
      pullRequestsForThread([first, second, third], "t2").map((p) => p.number),
    ).toEqual([1]);
    expect(pullRequestsForThread([first], "nobody")).toEqual([]);
  });

  it("identifies ended review-only threads without suppressing open, authored, or casual PR links", () => {
    const reviewerFacts = {
      author: "teammate",
      viewerLogin: "tom",
      reviews: [
        {
          id: "rev_1",
          author: "tom",
          state: "APPROVED",
          submittedAt: "2026-02-01T00:00:00Z",
          commitOid: "abc123",
        },
      ],
    };
    const requestedFacts = {
      author: "teammate",
      viewerLogin: "tom",
      reviewRequests: ["tom"],
    };
    const authoredFacts = { author: "tom", viewerLogin: "tom" };
    const otherFacts = { author: "teammate", viewerLogin: "tom" };

    const mergedReview = tracked({
      number: 10,
      status: "merged",
      ...reviewerFacts,
      links: [link("rev-merged", { role: "review" })],
    });
    const closedReview = tracked({
      number: 11,
      status: "closed",
      ...requestedFacts,
      links: [link("rev-closed", { source: "explicit", role: null })],
    });
    const openReview = tracked({
      number: 12,
      status: "ready",
      ...requestedFacts,
      links: [link("rev-open", { role: "review" })],
    });
    const mixedEndedAndOpen = tracked({
      number: 13,
      status: "merged",
      ...reviewerFacts,
      links: [link("rev-mixed", { role: "review" })],
    });
    const mixedCompanionOpen = tracked({
      number: 14,
      status: "running",
      ...otherFacts,
      links: [link("rev-mixed", { role: "related" })],
    });
    const mergedAuthoredByRole = tracked({
      number: 15,
      status: "merged",
      ...otherFacts,
      links: [link("auth-role", { role: "author" })],
    });
    const mergedAuthoredByViewer = tracked({
      number: 16,
      status: "merged",
      ...authoredFacts,
      links: [link("auth-viewer", { role: "review" })],
    });
    const casualPromptMention = tracked({
      number: 17,
      status: "merged",
      ...otherFacts,
      links: [link("casual-mention", { source: "prompt", role: null })],
    });
    const pendingReviewCardOnMerged = tracked({
      number: 18,
      status: "merged",
      ...otherFacts,
      links: [link("card-merged", { source: "explicit", role: null })],
    });

    expect(isEndedReviewThread([mergedReview], "rev-merged")).toBe(true);
    expect(isEndedReviewThread([closedReview], "rev-closed")).toBe(true);
    expect(isEndedReviewThread([openReview], "rev-open")).toBe(false);
    expect(
      isEndedReviewThread([mixedEndedAndOpen, mixedCompanionOpen], "rev-mixed"),
    ).toBe(false);
    expect(isEndedReviewThread([mergedAuthoredByRole], "auth-role")).toBe(
      false,
    );
    expect(isEndedReviewThread([mergedAuthoredByViewer], "auth-viewer")).toBe(
      false,
    );
    expect(isEndedReviewThread([casualPromptMention], "casual-mention")).toBe(
      false,
    );
    expect(
      isEndedReviewThread([pendingReviewCardOnMerged], "card-merged", false),
    ).toBe(false);
    expect(
      isEndedReviewThread([pendingReviewCardOnMerged], "card-merged", true),
    ).toBe(true);

    expect(
      endedReviewThreadIds(
        [
          mergedReview,
          closedReview,
          openReview,
          mixedEndedAndOpen,
          mixedCompanionOpen,
          mergedAuthoredByRole,
          mergedAuthoredByViewer,
          casualPromptMention,
          pendingReviewCardOnMerged,
        ],
        ["card-merged"],
      ),
    ).toEqual(["card-merged", "rev-closed", "rev-merged"]);
  });
});
