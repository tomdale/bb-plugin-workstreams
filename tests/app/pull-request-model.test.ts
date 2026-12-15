import { describe, expect, it } from "vitest";
import {
  activeWatchForPullRequest,
  autoMergeLabel,
  checkSummary,
  comparePullRequests,
  failingCheckNames,
  hasLeftSidebar,
  popoverReason,
  prWatchExpiresLabel,
  prWatchStatus,
  primaryPullRequest,
  pullRequestCue,
  pullRequestShape,
  pullRequestTone,
  reReviewReason,
  reviewDecisionLabel,
  reviewRowValue,
  safeExternalUrl,
  staleNotice,
  statusHeading,
  statusReason,
  threadPullRequestBadge,
} from "../../src/app/pullRequests/model.ts";
import type { PrWatchSummary } from "../../src/server/contract.ts";
import {
  byThread,
  linkedPullRequests,
} from "../../src/app/pullRequests/store.ts";
import {
  NOW,
  check,
  link,
  minutesAgo,
  trackedPullRequest as pr,
} from "./pull-request-fixtures.ts";

describe("pull request order", () => {
  it("orders ready, failing, running, waiting, draft, then merged and closed", () => {
    const sorted = [
      pr({ number: 1, status: "closed", closedAt: minutesAgo(5) }),
      pr({ number: 2, status: "draft" }),
      pr({ number: 3, status: "merged", mergedAt: minutesAgo(30) }),
      pr({ number: 4, status: "waiting" }),
      pr({ number: 5, status: "running" }),
      pr({ number: 6, status: "failing" }),
      pr({ number: 7, status: "ready" }),
    ].sort(comparePullRequests);
    expect(sorted.map((p) => p.status)).toEqual([
      "ready",
      "failing",
      "running",
      "waiting",
      "draft",
      "closed",
      "merged",
    ]);
  });

  it("puts the higher number first within a status, and the latest settled first", () => {
    const sorted = [
      pr({ number: 10, status: "waiting" }),
      pr({ number: 12, status: "waiting" }),
      pr({ number: 3, status: "merged", mergedAt: minutesAgo(50) }),
      pr({ number: 4, status: "closed", closedAt: minutesAgo(10) }),
    ].sort(comparePullRequests);
    expect(sorted.map((p) => p.number)).toEqual([12, 10, 4, 3]);
  });
});

describe("status text and shapes", () => {
  it("formats the status heading with settlement age or concrete waiting blocker", () => {
    const merged = pr({
      status: "merged",
      mergedAt: minutesAgo(14),
      reason: "Merged by a maintainer",
      checks: [check("build", "passed")],
    });
    expect(statusHeading(merged, NOW)).toBe("Merged 14 minutes ago");
    expect(statusHeading(pr({ status: "failing" }), NOW)).toBe(
      "Checks failing",
    );
    expect(
      statusHeading(
        pr({
          status: "waiting",
          mergeable: "CONFLICTING",
          mergeStateStatus: "DIRTY",
          baseRefName: "main",
        }),
        NOW,
      ),
    ).toBe("Conflicts with main");
    expect(
      statusHeading(
        pr({ status: "waiting", reviewDecision: "CHANGES_REQUESTED" }),
        NOW,
      ),
    ).toBe("Changes requested");
    expect(
      statusHeading(
        pr({
          status: "waiting",
          mergeStateStatus: "BEHIND",
          baseRefName: "main",
        }),
        NOW,
      ),
    ).toBe("Behind main");
    expect(
      statusHeading(pr({ status: "waiting", reason: "Review required" }), NOW),
    ).toBe("Review required");
  });

  it("aligns pullRequestTone with conflicts and changes requested on waiting PRs", () => {
    expect(
      pullRequestTone(
        pr({
          status: "waiting",
          mergeable: "CONFLICTING",
          mergeStateStatus: "DIRTY",
        }),
      ),
    ).toBe("attention");
    expect(
      pullRequestTone(
        pr({ status: "waiting", reviewDecision: "CHANGES_REQUESTED" }),
      ),
    ).toBe("failing");
    expect(
      pullRequestTone(pr({ status: "merged", mergeable: "CONFLICTING" })),
    ).toBe("merged");
  });

  it("formats stale notices with cached age and omits raw error text", () => {
    expect(
      staleNotice({ error: null, lastSuccessAt: NOW - 60_000 }, NOW),
    ).toBeNull();
    expect(
      staleNotice(
        {
          error: "host plugin worker exited (0)",
          lastSuccessAt: NOW - 14 * 60_000,
        },
        NOW,
      ),
    ).toBe("Couldn’t refresh; status from 14 minutes ago.");
    expect(staleNotice({ error: "offline", lastSuccessAt: 0 }, NOW)).toBe(
      "Couldn’t refresh.",
    );
  });

  it("omits a reason that repeats the status heading while keeping distinct details", () => {
    expect(
      statusReason(
        { status: "merged", reason: "Merged" },
        "Merged 14 minutes ago",
      ),
    ).toBeNull();
    expect(
      statusReason(
        { status: "merged", reason: "Merged by a maintainer" },
        "Merged 14 minutes ago",
      ),
    ).toBe("Merged by a maintainer");
    expect(
      statusReason(
        { status: "ready", reason: "Ready to merge" },
        "Ready to merge",
      ),
    ).toBeNull();
    expect(
      statusReason({ status: "draft", reason: "Draft" }, "Draft"),
    ).toBeNull();
    expect(
      statusReason(
        { status: "closed", reason: "Closed without merging" },
        "Closed 5 minutes ago",
      ),
    ).toBe("Closed without merging");
    expect(
      statusReason(
        { status: "ready", reason: "Ready to merge" },
        "Your review was requested",
      ),
    ).toBe("Ready to merge");
  });

  it("maps statuses to GitHub's four shapes", () => {
    expect(
      (["ready", "failing", "running", "waiting"] as const).map(
        pullRequestShape,
      ),
    ).toEqual(["open", "open", "open", "open"]);
    expect(pullRequestShape("draft")).toBe("draft");
    expect(pullRequestShape("merged")).toBe("merged");
    expect(pullRequestShape("closed")).toBe("closed");
  });
});

describe("external addresses", () => {
  it("accepts http and https addresses", () => {
    expect(
      safeExternalUrl("https://github.example/tidewater/harbor/pull/4"),
    ).toBe("https://github.example/tidewater/harbor/pull/4");
    expect(safeExternalUrl("http://ci.example/run/1")).toBe(
      "http://ci.example/run/1",
    );
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<b>x</b>",
    "file:///etc/passwd",
    "vscode://open",
    "//ci.example/run",
    "/relative/path",
    "https://user:secret@ci.example/run",
    "not a url",
    "",
  ])("refuses %j", (value) => {
    expect(safeExternalUrl(value)).toBeNull();
  });

  it("refuses a missing address", () => {
    expect(safeExternalUrl(null)).toBeNull();
    expect(safeExternalUrl(undefined)).toBeNull();
  });
});

describe("checks and popover summaries", () => {
  it("lists non-zero check counts in priority order and caps failing check names", () => {
    expect(checkSummary([])).toBe("No checks");
    expect(checkSummary([check("a", "passed"), check("b", "passed")])).toBe(
      "2 passed",
    );
    expect(checkSummary([check("a", "passed"), check("b", "running")])).toBe(
      "1 running, 1 passed",
    );
    expect(
      checkSummary([
        check("a", "passed"),
        check("b", "running"),
        check("c", "failed"),
        check("d", "unknown"),
      ]),
    ).toBe("1 failing, 1 running, 1 pending, 1 passed");
    expect(
      failingCheckNames([
        check("build", "passed"),
        check("unit", "failed"),
        check("lint", "failed"),
        check("e2e", "failed"),
      ]),
    ).toEqual({ names: ["unit", "lint"], more: 1 });
  });

  it("formats auto-merge methods", () => {
    expect(autoMergeLabel(null)).toBeNull();
    expect(
      autoMergeLabel({ enabledAt: minutesAgo(1), mergeMethod: "SQUASH" }),
    ).toBe("Squash when ready");
    expect(
      autoMergeLabel({ enabledAt: minutesAgo(1), mergeMethod: "REBASE" }),
    ).toBe("Rebase when ready");
    expect(
      autoMergeLabel({ enabledAt: minutesAgo(1), mergeMethod: "MERGE" }),
    ).toBe("Merge when ready");
    expect(
      autoMergeLabel({ enabledAt: minutesAgo(1), mergeMethod: null }),
    ).toBe("Enabled");
  });

  it("omits reasons already stated by structured Checks, Review, or Conflicts rows", () => {
    expect(
      popoverReason(
        pr({
          status: "waiting",
          reason: "Review required",
          reviewDecision: "REVIEW_REQUIRED",
        }),
        "Waiting",
      ),
    ).toBeNull();
    expect(
      popoverReason(
        pr({
          status: "waiting",
          reason: "Merge conflicts",
          mergeable: "CONFLICTING",
        }),
        "Waiting",
      ),
    ).toBeNull();
    expect(
      popoverReason(
        pr({
          status: "failing",
          reason: "2 checks failing",
          checks: [check("a", "failed"), check("b", "failed")],
        }),
        "Checks failing",
      ),
    ).toBeNull();
    expect(
      popoverReason(
        pr({
          status: "waiting",
          reason: "Behind the base branch",
          reviewDecision: null,
        }),
        "Waiting",
      ),
    ).toBe("Behind the base branch");
  });
});

const owed = {
  viewerLogin: "reviewer",
  author: "octo",
  reviewRequests: ["Reviewer"],
};

describe("pull request accessible cue", () => {
  it("puts a re-review the viewer owes ahead of everything", () => {
    expect(
      pullRequestCue(
        pr({ ...owed, status: "failing", mergeStateStatus: "DIRTY" }),
      ),
    ).toBe("Re-review");
  });

  it("names conflicts on an open pull request, but not a settled one", () => {
    expect(pullRequestCue(pr({ mergeable: "CONFLICTING" }))).toBe("Conflicts");
    expect(
      pullRequestCue(pr({ status: "closed", mergeable: "CONFLICTING" })),
    ).toBe("Closed");
  });

  it("says a failed read before the status", () => {
    expect(pullRequestCue(pr({ status: "ready", error: "offline" }))).toBe(
      "Can’t refresh",
    );
  });

  it("gives each status its word, and none to a draft or a waiting one", () => {
    const words = (
      [
        "ready",
        "failing",
        "running",
        "merged",
        "closed",
        "draft",
        "waiting",
      ] as const
    ).map((status) =>
      pullRequestCue(
        pr({
          status,
          checks: status === "failing" ? [check("a", "failed")] : [],
        }),
      ),
    );
    expect(words).toEqual([
      "Ready",
      "1 failing",
      "Running",
      "Merged",
      "Closed",
      null,
      null,
    ]);
  });
});

describe("what the viewer owes", () => {
  it("says a requested review or a branch that moved on", () => {
    expect(reReviewReason(pr(owed))).toBe("Your review was requested");
    expect(
      reReviewReason(
        pr({
          viewerLogin: "reviewer",
          author: "octo",
          headRefOid: "head2",
          reviews: [
            {
              id: "r",
              author: "reviewer",
              state: "CHANGES_REQUESTED",
              submittedAt: minutesAgo(9),
              commitOid: "head1",
            },
          ],
        }),
      ),
    ).toBe("Updated since your review");
    expect(reReviewReason(pr())).toBeNull();
  });
});

describe("review words", () => {
  it("names GitHub's review decisions and short row values", () => {
    expect(
      ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", null].map(
        reviewDecisionLabel,
      ),
    ).toEqual(["Approved", "Changes requested", "Review required", null]);
    expect(
      ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", null].map(
        reviewRowValue,
      ),
    ).toEqual(["Approved", "Changes requested", "Required", null]);
  });
});

describe("a sidebar row's pull request badge", () => {
  it("stands for the most urgent of the thread's pull requests", () => {
    const items = [
      pr({ number: 1, status: "draft", links: [link("t1")] }),
      pr({ number: 2, status: "ready", links: [link("t1")] }),
      pr({ number: 3, status: "ready", links: [link("t2")] }),
    ];
    expect(primaryPullRequest(items.slice(0, 2))?.number).toBe(2);
    expect(threadPullRequestBadge(byThread(items).get("t1")!)).toEqual({
      number: 2,
      shape: "open",
      tone: "ready",
      more: 1,
      label: "Pull request 2, Ready, and 1 more",
    });
  });

  it("puts a re-review first and is null for a thread with none", () => {
    const items = [
      pr({ number: 1, status: "ready", links: [link("t1")] }),
      pr({ number: 2, status: "draft", links: [link("t1")], ...owed }),
    ];
    expect(threadPullRequestBadge(byThread(items).get("t1")!)).toMatchObject({
      number: 2,
      shape: "draft",
      tone: "attention",
    });
    expect(threadPullRequestBadge([])).toBeNull();
    expect(primaryPullRequest([])).toBeNull();
  });
});

describe("when a settled pull request leaves the sidebar", () => {
  it("leaves once its hour is up, and an open one never does", () => {
    expect(hasLeftSidebar({ status: "merged", expiresAt: NOW - 1 }, NOW)).toBe(
      true,
    );
    expect(hasLeftSidebar({ status: "closed", expiresAt: NOW }, NOW)).toBe(
      true,
    );
    expect(
      hasLeftSidebar({ status: "merged", expiresAt: NOW + 60_000 }, NOW),
    ).toBe(false);
    expect(hasLeftSidebar({ status: "merged", expiresAt: null }, NOW)).toBe(
      false,
    );
    expect(hasLeftSidebar({ status: "ready", expiresAt: NOW - 1 }, NOW)).toBe(
      false,
    );
  });
});

describe("the store's thread index", () => {
  it("lists each thread's pull requests in link order, once per snapshot", () => {
    const a = pr({
      number: 1,
      links: [link("t1", { position: 1 }), link("t2")],
    });
    const b = pr({ number: 2, links: [link("t1", { position: 0 })] });
    const items = [a, b];
    const index = byThread(items);
    expect(index.get("t1")!.map((p) => p.number)).toEqual([2, 1]);
    expect(index.get("t2")!.map((p) => p.number)).toEqual([1]);
    expect(index.get("t3")).toBeUndefined();
    // The same snapshot reuses its index; a new one builds its own.
    expect(byThread(items)).toBe(index);
    expect(byThread([...items])).not.toBe(index);
    expect(linkedPullRequests({ items }, "t9")).toEqual([]);
    expect(linkedPullRequests({ items }, null)).toEqual([]);
  });
});

function watchSummary(overrides: Partial<PrWatchSummary> = {}): PrWatchSummary {
  return {
    id: "watch_1",
    threadId: "t1",
    prId: "github.example/tidewater/harbor#46",
    url: "https://github.example/tidewater/harbor/pull/46",
    events: ["checks_settled", "review_submitted"],
    note: null,
    status: "active",
    expiresAt: NOW + 7 * 86_400_000,
    archiveOnTimeout: false,
    archiveOnClose: false,
    createdAt: NOW - 60_000,
    triggeredAt: null,
    triggerSummary: null,
    waitingForSpendCap: false,
    readError: null,
    pausesStatusCheck: false,
    ...overrides,
  };
}

describe("pull request watch status helpers", () => {
  it("matches only active watches for the same thread and PR id or URL", () => {
    const target = pr({ number: 46 });
    const otherThread = watchSummary({ threadId: "t2", prId: target.id });
    const ended = watchSummary({ status: "triggered", prId: target.id });
    const byUrl = watchSummary({
      id: "watch_url",
      prId: "legacy-id",
      url: target.url,
    });

    expect(
      activeWatchForPullRequest([otherThread, ended], "t1", target),
    ).toBeNull();
    expect(
      activeWatchForPullRequest([otherThread, ended, byUrl], "t1", target),
    ).toBe(byUrl);
    expect(activeWatchForPullRequest(undefined, "t1", target)).toBeNull();
  });

  it("describes active, spend-cap paused, and refresh-error watches in plain English", () => {
    const active = prWatchStatus(
      watchSummary({
        events: ["re_review_needed"],
        note: "Re-review if the author pushes fixes",
        archiveOnClose: true,
        archiveOnTimeout: true,
      }),
    );
    expect(active).toEqual({
      tone: "active",
      heading: "Watching pull request",
      notice: null,
      events: "Wakes thread on re-review needed",
      note: "Re-review if the author pushes fixes",
      autoArchive: "Archives thread on close or timeout",
      ariaLabel: "Watching",
    });
    expect(prWatchExpiresLabel(NOW + 7 * 86_400_000, NOW)).toBe(
      "Expires in 7d",
    );

    const paused = prWatchStatus(
      watchSummary({
        waitingForSpendCap: true,
        readError: "gh failed",
      }),
    );
    expect(paused).toMatchObject({
      tone: "warning",
      heading: "PR watch paused by spend cap",
      notice:
        "A watched event matched; this thread will wake when the spend cap lifts.",
      events: "Watching for completed checks, new reviews",
      ariaLabel: "PR watch paused by spend cap",
    });
    expect(prWatchExpiresLabel(NOW - 1000, NOW)).toBe("Expiring soon");

    const errored = prWatchStatus(
      watchSummary({
        readError: "host plugin worker exited (1)",
      }),
    );
    expect(errored).toEqual({
      tone: "error",
      heading: "PR watch couldn’t refresh",
      notice:
        "Couldn’t read this pull request from GitHub; retrying automatically.",
      events: "Watching for completed checks, new reviews",
      note: null,
      autoArchive: null,
      ariaLabel: "PR watch couldn’t refresh",
    });
    expect(prWatchExpiresLabel(null, NOW)).toBeNull();
  });
});
