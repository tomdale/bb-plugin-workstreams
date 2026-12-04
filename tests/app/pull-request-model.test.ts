import { describe, expect, it } from "vitest";
import {
  hasLeftSidebar,
  primaryPullRequest,
  pullRequestCue,
  reReviewReason,
  reviewDecisionLabel,
  reviewStateLabel,
  reviewedOlderCommit,
  reviewerName,
  threadPullRequestBadge,
  unresolvedThreadsNote,
  checkDuration,
  checkSummary,
  formatDuration,
  pullRequestShape,
  pullRequestSubPath,
  pullRequestsOf,
  removalNote,
  repositoryName,
  rowLabel,
  safeExternalUrl,
  sortChecks,
  sortPullRequests,
  statusDetail,
  statusHeading,
  statusWord,
} from "../../src/app/pullRequests/model.ts";
import { parsePullRequestTabParams } from "../../src/app/pullRequests/panel.ts";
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
  it("lists ready, failing, running, waiting, draft, then merged and closed", () => {
    const sorted = sortPullRequests([
      pr({ number: 1, status: "closed", closedAt: minutesAgo(5) }),
      pr({ number: 2, status: "draft" }),
      pr({ number: 3, status: "merged", mergedAt: minutesAgo(30) }),
      pr({ number: 4, status: "waiting" }),
      pr({ number: 5, status: "running" }),
      pr({ number: 6, status: "failing" }),
      pr({ number: 7, status: "ready" }),
    ]);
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
    const sorted = sortPullRequests([
      pr({ number: 10, status: "waiting" }),
      pr({ number: 12, status: "waiting" }),
      pr({ number: 3, status: "merged", mergedAt: minutesAgo(50) }),
      pr({ number: 4, status: "closed", closedAt: minutesAgo(10) }),
    ]);
    expect(sorted.map((p) => p.number)).toEqual([12, 10, 4, 3]);
  });

  it("does not reorder its input", () => {
    const input = [pr({ status: "draft" }), pr({ status: "ready" })];
    sortPullRequests(input);
    expect(input.map((p) => p.status)).toEqual(["draft", "ready"]);
  });
});

describe("status words", () => {
  it("names what each open pull request needs", () => {
    const word = (p: ReturnType<typeof pr>) => statusWord(p, NOW);
    expect(word(pr({ status: "ready" }))).toBe("Ready");
    expect(word(pr({ status: "running" }))).toBe("Running");
    expect(word(pr({ status: "waiting" }))).toBe("Waiting");
    expect(word(pr({ status: "draft" }))).toBe("Draft");
  });

  it("counts failing checks, and still says Failing without a failed check", () => {
    const failing = pr({
      status: "failing",
      checks: [
        check("test", "failed"),
        check("lint", "failed"),
        check("build", "passed"),
      ],
    });
    expect(statusWord(failing, NOW)).toBe("2 failing");
    expect(statusWord(pr({ status: "failing", checks: [] }), NOW)).toBe(
      "Failing",
    );
  });

  it("says when a settled pull request merged or closed", () => {
    expect(
      statusWord(pr({ status: "merged", mergedAt: minutesAgo(14) }), NOW),
    ).toBe("Merged 14m ago");
    expect(
      statusWord(pr({ status: "closed", closedAt: minutesAgo(41) }), NOW),
    ).toBe("Closed 41m ago");
    expect(
      statusWord(pr({ status: "merged", mergedAt: minutesAgo(0) }), NOW),
    ).toBe("Merged just now");
    expect(statusWord(pr({ status: "merged", mergedAt: null }), NOW)).toBe(
      "Merged",
    );
  });

  it("gives a row an accessible name with number, title, repository, and status", () => {
    const row = pr({
      number: 46,
      title: "Serve the dial",
      repository: "tidewater/harbor",
      status: "ready",
    });
    expect(rowLabel(row, NOW)).toBe(
      "Pull request 46, Serve the dial, harbor, Ready",
    );
    expect(rowLabel({ ...row, error: "gh is not signed in" }, NOW)).toBe(
      "Pull request 46, Serve the dial, harbor, Ready, can’t refresh",
    );
  });

  it("reads the view heading and detail as sentences", () => {
    const merged = pr({
      status: "merged",
      mergedAt: minutesAgo(14),
      reason: "Merged by a maintainer",
      checks: [check("build", "passed")],
      expiresAt: NOW + 46 * 60_000,
    });
    expect(statusHeading(merged, NOW)).toBe("Merged 14 minutes ago");
    expect(statusDetail(merged, NOW)).toBe(
      "Merged by a maintainer. 1 of 1 check passed. Leaves the sidebar in 46 minutes.",
    );
    expect(statusHeading(pr({ status: "failing" }), NOW)).toBe(
      "Checks failing",
    );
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

describe("removal time", () => {
  const closed = (expiresAt: number | null) =>
    pr({ status: "closed", closedAt: minutesAgo(5), expiresAt });

  it("says when a terminal pull request leaves the sidebar", () => {
    expect(removalNote(closed(NOW + 46 * 60_000), NOW)).toBe(
      "Leaves the sidebar in 46 minutes.",
    );
    expect(removalNote(closed(NOW + 60_000), NOW)).toBe(
      "Leaves the sidebar in 1 minute.",
    );
    expect(removalNote(closed(NOW + 90 * 60_000), NOW)).toBe(
      "Leaves the sidebar in 2 hours.",
    );
    // One that has already left keeps its view, which says nothing about it.
    expect(removalNote(closed(NOW - 1000), NOW)).toBeNull();
    expect(removalNote(closed(NOW), NOW)).toBeNull();
  });

  it("says nothing for an open pull request or an unset time", () => {
    expect(removalNote(pr({ expiresAt: NOW + 60_000 }), NOW)).toBeNull();
    expect(removalNote(closed(null), NOW)).toBeNull();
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

describe("routes", () => {
  it("encodes a pull request's id into the page's sub-path", () => {
    expect(pullRequestSubPath("github.example/tidewater/harbor#7")).toBe(
      "pull-request/github.example%2Ftidewater%2Fharbor%237",
    );
  });
});

describe("checks", () => {
  it("formats durations in seconds, minutes, and hours", () => {
    expect(formatDuration(43_000)).toBe("43s");
    expect(formatDuration(68_000)).toBe("1m 08s");
    expect(formatDuration(3_780_000)).toBe("1h 03m");
    expect(formatDuration(-5)).toBe("0s");
  });

  it("times a finished check, counts up a running one, and leaves others blank", () => {
    expect(
      checkDuration(
        check("test", "passed", {
          startedAt: minutesAgo(10),
          completedAt: new Date(NOW - 10 * 60_000 + 68_000).toISOString(),
        }),
        NOW,
      ),
    ).toBe("1m 08s");
    expect(
      checkDuration(
        check("test", "running", { startedAt: minutesAgo(2) }),
        NOW,
      ),
    ).toBe("2m 00s");
    expect(checkDuration(check("test", "unknown"), NOW)).toBeNull();
    expect(
      checkDuration(check("test", "passed", { startedAt: "soon" }), NOW),
    ).toBeNull();
  });

  it("lists failed checks first, then running, no result, and passed", () => {
    const sorted = sortChecks([
      check("a", "passed"),
      check("b", "unknown"),
      check("c", "running"),
      check("d", "failed"),
      check("e", "failed"),
    ]);
    expect(sorted.map((c) => c.name)).toEqual(["d", "e", "c", "b", "a"]);
  });

  it("summarizes how many passed", () => {
    expect(checkSummary([])).toBe("No checks");
    expect(checkSummary([check("a", "passed"), check("b", "running")])).toBe(
      "1 of 2 checks passed",
    );
  });
});

describe("grouping", () => {
  it("selects the pull requests a group's threads link, once each, sorted", () => {
    const items = [
      pr({ number: 1, links: [link("a")], status: "draft" }),
      pr({ number: 2, links: [link("b")], status: "ready" }),
      pr({ number: 3, links: [link("a"), link("c")], status: "ready" }),
    ];
    expect(pullRequestsOf(items, ["a", "c"], NOW).map((p) => p.number)).toEqual(
      [3, 1],
    );
    expect(pullRequestsOf(items, [], NOW)).toEqual([]);
  });

  it("leaves out a settled pull request once its hour is up", () => {
    const items = [
      pr({
        number: 1,
        status: "merged",
        mergedAt: minutesAgo(30),
        expiresAt: NOW + 30 * 60_000,
      }),
      pr({
        number: 2,
        status: "merged",
        mergedAt: minutesAgo(90),
        expiresAt: NOW - 30 * 60_000,
      }),
    ];
    expect(
      pullRequestsOf(items, ["thread_author"], NOW).map((p) => p.number),
    ).toEqual([1]);
  });

  it("names a repository without its owner", () => {
    expect(repositoryName("tidewater/harbor")).toBe("harbor");
    expect(repositoryName("solo")).toBe("solo");
  });
});

const owed = {
  viewerLogin: "reviewer",
  author: "octo",
  reviewRequests: ["Reviewer"],
};

describe("a thread chip's word", () => {
  it("puts a re-review the viewer owes ahead of everything", () => {
    expect(
      pullRequestCue(
        pr({ ...owed, status: "failing", mergeStateStatus: "DIRTY" }),
      ),
    ).toEqual({ text: "Re-review", tone: "attention" });
  });

  it("names conflicts on an open pull request, but not a settled one", () => {
    expect(pullRequestCue(pr({ mergeable: "CONFLICTING" }))).toEqual({
      text: "Conflicts",
      tone: "attention",
    });
    expect(
      pullRequestCue(pr({ status: "closed", mergeable: "CONFLICTING" })),
    ).toEqual({ text: "Closed", tone: "muted" });
  });

  it("says a failed read before the status", () => {
    expect(pullRequestCue(pr({ status: "ready", error: "offline" }))).toEqual({
      text: "Can’t refresh",
      tone: "attention",
    });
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
    ).map(
      (status) =>
        pullRequestCue(
          pr({
            status,
            checks: status === "failing" ? [check("a", "failed")] : [],
          }),
        )?.text ?? null,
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
  it("names GitHub's decisions and review states", () => {
    expect(
      ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", null].map(
        reviewDecisionLabel,
      ),
    ).toEqual(["Approved", "Changes requested", "Review required", null]);
    expect(
      [
        "APPROVED",
        "CHANGES_REQUESTED",
        "COMMENTED",
        "DISMISSED",
        "NEW_STATE",
      ].map(reviewStateLabel),
    ).toEqual([
      "Approved",
      "Changes requested",
      "Commented",
      "Dismissed",
      "New state",
    ]);
  });

  it("notes a review on a commit that is no longer the head", () => {
    const head = { headRefOid: "head2" };
    expect(reviewedOlderCommit({ commitOid: "head1" }, head)).toBe(true);
    expect(reviewedOlderCommit({ commitOid: "head2" }, head)).toBe(false);
    expect(reviewedOlderCommit({ commitOid: null }, head)).toBe(false);
    expect(
      reviewedOlderCommit({ commitOid: "head1" }, { headRefOid: "" }),
    ).toBe(false);
  });

  it("names teams and counts unresolved threads", () => {
    expect(reviewerName("team:harbor-core")).toBe("harbor-core team");
    expect(reviewerName("marina")).toBe("marina");
    expect(unresolvedThreadsNote({ unresolvedReviewThreads: 0 })).toBeNull();
    expect(unresolvedThreadsNote({ unresolvedReviewThreads: 1 })).toBe(
      "1 unresolved review thread",
    );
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
    expect(linkedPullRequests({ status: "ready", items }, "t9")).toEqual([]);
    expect(linkedPullRequests({ status: "ready", items }, null)).toEqual([]);
  });
});

describe("the Pull request tab's params", () => {
  it("reads a pull request id and refuses anything else", () => {
    expect(parsePullRequestTabParams({ id: "github.com/a/b#1" })).toEqual({
      id: "github.com/a/b#1",
    });
    expect(parsePullRequestTabParams({ id: "" })).toBeNull();
    expect(parsePullRequestTabParams(["x"])).toBeNull();
    expect(parsePullRequestTabParams(null)).toBeNull();
  });
});
