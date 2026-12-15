// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThreadInfoDebugSection } from "../../src/app/debug/ThreadContextDebug.tsx";
import { WorkstreamsPage } from "../../src/app/page/Page.tsx";
import type { PullRequestDebugSnapshot } from "../../src/domain/pullRequestDebug.ts";
import { capturePrWatchBaseline } from "../../src/domain/prWatch.ts";
import { trackedPullRequestSchema } from "../../src/domain/pullRequests.ts";
import { emptyState, section, sidebarThread } from "./fixtures.ts";

afterEach(cleanup);

function makeDebugSnapshot(now: number): PullRequestDebugSnapshot {
  const pr1 = trackedPullRequestSchema.parse({
    id: "pr_1",
    url: "https://github.com/acme/web/pull/42",
    hostname: "github.com",
    repository: "acme/web",
    number: 42,
    title: "Add GitHub debug view",
    body: "",
    hostId: "host_mac",
    status: "failing",
    reason: "unit-tests failing",
    checks: [
      {
        id: "chk_1",
        name: "unit-tests",
        state: "failed",
        url: "https://github.com/acme/web/actions/runs/1",
        startedAt: null,
        completedAt: null,
      },
    ],
    headRefName: "tomdale/pr-debug",
    baseRefName: "main",
    headRefOid: "abcdef123456",
    additions: 240,
    deletions: 12,
    changedFiles: 8,
    lastSuccessAt: now - 12_000,
    error: null,
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    author: "tomdale",
    viewerLogin: "tomdale",
    mergeable: "MERGEABLE",
    mergeStateStatus: "BLOCKED",
    reviewDecision: "REVIEW_REQUIRED",
    commitsCount: 3,
    links: [
      {
        threadId: "thr_1",
        source: "explicit",
        role: "author",
        position: 0,
        createdAt: now - 60_000,
      },
    ],
  });

  return {
    capturedAt: now,
    settings: {
      showSidebarBadges: true,
      watchByDefault: true,
      snoozeEvents: {
        changesRequested: true,
        checksFailed: true,
        readyToMerge: false,
      },
    },
    runtime: {
      trackerStarting: false,
      trackerTicking: false,
      trackerNotBefore: now - 60_000,
      trackerNextTimerAt: now + 24_000,
      trackerInFlightUrls: [],
      watchNextExpiryAt: now + 3_600_000,
      watchDeliveringCount: 0,
      watchDeferredCount: 1,
      spendPaused: true,
      githubContextInFlightUrls: [],
    },
    hosts: [
      {
        hostId: "host_mac",
        name: "Mac Studio",
        status: "connected",
        lifecyclePhase: "active",
        availableForReads: true,
        trackedPrCount: 1,
        activePolledPrCount: 1,
        ghMissingUntil: null,
      },
    ],
    tracked: [
      {
        item: pr1,
        nextPollAt: now + 24_000,
        failures: 0,
        pollState: "polling",
        pollCadence: "60s watch",
        inFlight: false,
        activeWatchCount: 1,
        hasLeftSidebar: false,
        links: [
          {
            threadId: "thr_1",
            source: "explicit",
            role: "author",
            position: 0,
            createdAt: now - 60_000,
            threadActive: true,
          },
        ],
      },
    ],
    watches: [
      {
        id: "watch_1",
        threadId: "thr_1",
        prId: "pr_1",
        url: pr1.url,
        repository: "acme/web",
        number: 42,
        status: "active",
        events: ["checks_settled", "review_submitted"],
        note: "Fix failures",
        createdAt: now - 120_000,
        expiresAt: now + 3_600_000,
        archiveOnTimeout: true,
        archiveOnClose: true,
        triggeredAt: null,
        triggerSummary: null,
        supersededAt: null,
        hasPendingWake: true,
        pendingWakeSummary: "acme/web#42: checks_settled",
        waitingForSpendCap: true,
        pausesStatusCheck: true,
        readError: null,
        baseline: capturePrWatchBaseline(pr1),
      },
    ],
    reviewSessions: [
      {
        session: "sess_1",
        threadId: "thr_1",
        status: "awaiting_review",
        pullRequest: {
          repository: "acme/web",
          number: 42,
          headSha: "abcdef123456",
          baseSha: "001122334455",
          title: "Add GitHub debug view",
          url: pr1.url,
        },
        currentHeadSha: "999999888888",
        headMoved: true,
        reviewerLogin: "tomdale",
        proposedEvent: "REQUEST_CHANGES",
        envelopeEvent: "REQUEST_CHANGES",
        pendingReviewStrategy: "append",
        expectedCount: 2,
        findingsTotal: 2,
        dispositions: { blocking: 1, nonBlocking: 1, question: 0 },
        decisions: { post: 1, skip: 0, discuss: 0, undecided: 1 },
        existingPendingReview: { id: 9, commentCount: 1, url: pr1.url },
        priorReview: null,
        submissionError: null,
        approval: null,
        hidden: false,
        orphaned: false,
        updatedAt: now - 30_000,
      },
    ],
    approvalCards: [
      {
        id: "card_1",
        threadId: "thr_1",
        turnId: "turn_1",
        status: "pending",
        outcome: null,
        recoverable: true,
        hidden: false,
        createdAt: now - 45_000,
        decision: null,
        feedback: null,
        pullRequests: [
          {
            action: "create",
            repository: "acme/web",
            number: null,
            head: "tomdale/pr-debug",
            base: "main",
            title: "Add GitHub debug view",
            draft: false,
            pushed: true,
            url: null,
            editedFields: [],
          },
        ],
      },
    ],
    githubContextCache: [
      {
        url: pr1.url,
        kind: "pull-request",
        repository: "acme/web",
        number: 42,
        outcome: "found",
        title: "Add GitHub debug view",
        state: "OPEN",
        isDraft: false,
        failure: null,
        message: null,
        expiresAt: now + 300_000,
      },
    ],
    snoozePrChecks: [
      {
        threadId: "thr_1",
        snoozedAt: now - 300_000,
        until: null,
        lastAttention: "checks-failed",
        recorded: true,
        lastCheckedAt: now - 60_000,
        nextCheckAt: now + 240_000,
      },
    ],
    waitingRecapCoverage: [
      {
        threadId: "thr_1",
        recapId: "recap_1",
        headline: "Waiting on CI",
        watchesCover: true,
        waitingNextAt: now + 180_000,
        waitingCancelled: false,
        waitingChecks: 0,
        waitingSendFailures: 0,
        linkedPrIds: ["pr_1"],
        activeWatchIds: ["watch_1"],
      },
    ],
  };
}

it("renders all four GitHub debug sections, expands details, and runs refresh/watch actions", async () => {
  const now = Date.now();
  const snapshot = makeDebugSnapshot(now);
  const refreshPr = vi.fn(async () => ({ item: snapshot.tracked[0]!.item }));
  const checkWatch = vi.fn(async () => ({ watch: null }));
  const cancelWatch = vi.fn(async () => ({ cancelled: true }));

  const slot = renderSlot(
    { component: WorkstreamsPage },
    { subPath: "github" },
    {
      sidebarThreads: {
        status: "ready",
        threads: [sidebarThread("thr_1", { title: "Building GitHub debug" })],
        sections: [section("sec_1", "Workstreams")],
      },
      rpc: {
        prefs: () => ({
          prefs: {
            sidebar: { showUpNext: true, showRecent: true, recentLimit: 5 },
            advanced: { hostId: "", debugUi: true, debugActivity: true },
          },
        }),
        state: () => emptyState(),
        usageStatus: () => ({ level: "ok", flags: 0 }),
        pullRequestDebug: () => snapshot,
        pullRequestDebugRefresh: refreshPr,
        pullRequestWatchCheckNow: checkWatch,
        pullRequestWatchCancel: cancelWatch,
      },
    },
  );

  await waitFor(() => {
    expect(
      slot.baseElement.querySelector("[data-ws-github-pr-row='pr_1']"),
    ).not.toBeNull();
  });

  expect(
    slot.getByRole("heading", { name: "GitHub & pull requests" }),
  ).toBeTruthy();
  expect(slot.getByText("Spend cap pausing wakes")).toBeTruthy();

  // Expand tracked PR details and trigger manual refresh.
  const prRow = slot.baseElement.querySelector(
    "[data-ws-github-pr-row='pr_1']",
  ) as HTMLElement;
  fireEvent.click(
    within(prRow).getByRole("button", {
      name: /Show details for acme\/web#42/,
    }),
  );
  expect(prRow.textContent).toContain("Polling lifecycle");
  expect(prRow.textContent).toContain("unit-tests");
  expect(prRow.textContent).toContain("Explicit track");
  fireEvent.click(
    within(prRow).getByRole("button", { name: "Refresh acme/web#42" }),
  );
  await waitFor(() => expect(refreshPr).toHaveBeenCalledWith({ id: "pr_1" }));

  // Switch to Watches tab, expand baseline, and trigger Check now + Cancel.
  fireEvent.click(slot.getByRole("tab", { name: /Watches/ }));
  const watchRow = slot.baseElement.querySelector(
    "[data-ws-github-watch-row='watch_1']",
  ) as HTMLElement;
  expect(watchRow.textContent).toContain("Deferred (spend cap)");
  expect(watchRow.textContent).toContain("Archives thread on close or timeout");
  fireEvent.click(
    within(watchRow).getByRole("button", {
      name: /Show details for watch on acme\/web#42/,
    }),
  );
  expect(watchRow.textContent).toContain("Diff baseline");
  expect(watchRow.textContent).toContain("Fix failures");
  expect(watchRow.textContent).toContain(
    "On close or timeout (when no active watches remain)",
  );
  fireEvent.click(
    within(watchRow).getByRole("button", {
      name: "Check watch on acme/web#42 now",
    }),
  );
  await waitFor(() =>
    expect(checkWatch).toHaveBeenCalledWith({ id: "watch_1" }),
  );
  fireEvent.click(
    within(watchRow).getByRole("button", {
      name: "Cancel watch on acme/web#42",
    }),
  );
  await waitFor(() =>
    expect(cancelWatch).toHaveBeenCalledWith({ id: "watch_1" }),
  );

  // Switch to Review & approval tab.
  fireEvent.click(slot.getByRole("tab", { name: /Review & approval/ }));
  const reviewRow = slot.baseElement.querySelector(
    "[data-ws-github-review-row='sess_1']",
  ) as HTMLElement;
  expect(reviewRow.textContent).toContain("Awaiting review");
  expect(reviewRow.textContent).toContain("Head moved");
  const approvalRow = slot.baseElement.querySelector(
    "[data-ws-github-approval-row='card_1']",
  ) as HTMLElement;
  expect(approvalRow.textContent).toContain("Pending");
  expect(approvalRow.textContent).toContain("Add GitHub debug view");

  // Switch to Context & pollers tab.
  fireEvent.click(slot.getByRole("tab", { name: /Context & pollers/ }));
  expect(
    slot.baseElement.querySelector("[data-ws-github-host-row='host_mac']")
      ?.textContent,
  ).toContain("Mac Studio");
  expect(
    slot.baseElement.querySelector(
      "[data-ws-github-cache-row='https://github.com/acme/web/pull/42']",
    )?.textContent,
  ).toContain("Found");
  expect(
    slot.baseElement.querySelector("[data-ws-github-waiting-row='thr_1']")
      ?.textContent,
  ).toContain("Covered by watches");
  expect(
    slot.baseElement.querySelector("[data-ws-github-snooze-row='thr_1']")
      ?.textContent,
  ).toContain("checks-failed");

  slot.lifecycle.unmount();
});

it("shows per-thread PR diagnostics in ThreadInfoDebugSection with a link to GitHub debug", async () => {
  const now = Date.now();
  const snapshot = makeDebugSnapshot(now);
  const pr = snapshot.tracked[0]!.item;

  const slot = renderSlot(
    { component: ThreadInfoDebugSection },
    { threadId: "thr_1", projectId: "proj_1", environment: null },
    {
      sidebarThreads: {
        status: "ready",
        threads: [sidebarThread("thr_1", { title: "Building GitHub debug" })],
        sections: [section("sec_1", "Workstreams")],
      },
      rpc: {
        prefs: () => ({
          prefs: {
            advanced: { hostId: "", debugUi: true, debugThreadInfo: true },
          },
        }),
        state: () => ({
          ...emptyState(),
          pullRequestWatches: [
            {
              id: "watch_1",
              threadId: "thr_1",
              prId: "pr_1",
              url: pr.url,
              events: ["checks_settled"],
              note: null,
              status: "active",
              expiresAt: now + 3_600_000,
              archiveOnTimeout: true,
              archiveOnClose: false,
              createdAt: now - 60_000,
              triggeredAt: null,
              triggerSummary: null,
              waitingForSpendCap: false,
              readError: null,
              pausesStatusCheck: true,
            },
          ],
        }),
        pullRequests: () => ({ items: [pr] }),
        threadActivity: () => ({ entries: [], traces: [] }),
      },
    },
  );

  fireEvent.click(
    await slot.findByRole("button", { name: "Workstreams debug" }),
  );
  const prToggle = await slot.findByRole("button", { name: /Pull requests/ });
  expect(prToggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(prToggle);
  const block = slot.baseElement.querySelector(
    "[data-ws-context-debug-entry='Pull requests']",
  ) as HTMLElement;
  expect(block.textContent).toContain("acme/web#42");
  expect(block.textContent).toContain("Checks failing");
  expect(block.textContent).toContain("1 failing");
  expect(block.textContent).toContain("Review required");
  expect(block.textContent).toContain("Just now");
  expect(block.textContent).toContain("Tracked explicitly");
  expect(block.textContent).toContain("Author");
  expect(block.textContent).toContain("Active");
  expect(block.textContent).toContain("Expires in 1h");
  expect(block.textContent).toContain("Wakes on completed checks");
  expect(block.textContent).toContain("Pauses Waiting recap timer");
  expect(block.textContent).toContain("Archives thread on timeout");
  expect(block.textContent).not.toContain("checks_settled");

  fireEvent.click(
    within(block).getByRole("button", { name: "Open GitHub debug" }),
  );
  expect(slot.inspection.navigateCalls).toContainEqual(
    expect.objectContaining({
      method: "toPluginPanel",
      path: "home",
      options: { subPath: "github" },
    }),
  );

  slot.lifecycle.unmount();
});

it("explains read errors, missing watches, unset roles, deferred watches, and orphan watches in per-thread PR diagnostics", async () => {
  const now = Date.now();
  const erroredPr = trackedPullRequestSchema.parse({
    id: "pr_err",
    url: "https://github.com/acme/web/pull/99",
    hostname: "github.com",
    repository: "acme/web",
    number: 99,
    title: "Fix retry logic",
    body: "",
    hostId: "host_mac",
    status: "running",
    reason: "2 checks running",
    checks: [],
    headRefName: "fix-retry",
    baseRefName: "main",
    headRefOid: "111122223333",
    additions: 10,
    deletions: 4,
    changedFiles: 2,
    lastSuccessAt: now - 5 * 60_000,
    error: "HTTP 403 rate limit exceeded",
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    author: "teammate",
    viewerLogin: "tomdale",
    reviewRequests: ["tomdale"],
    unavailable: ["reviewThreads", "comments"],
    links: [
      {
        threadId: "thr_1",
        source: "prompt",
        role: null,
        position: 0,
        createdAt: now - 10 * 60_000,
      },
    ],
  });

  const mergedPr = trackedPullRequestSchema.parse({
    id: "pr_merged",
    url: "https://github.com/acme/web/pull/88",
    hostname: "github.com",
    repository: "acme/web",
    number: 88,
    title: "Shipped cleanup",
    body: "",
    hostId: "host_mac",
    status: "merged",
    reason: "Merged",
    checks: [],
    headRefName: "cleanup",
    baseRefName: "main",
    headRefOid: "444455556666",
    additions: 5,
    deletions: 20,
    changedFiles: 1,
    lastSuccessAt: now - 2 * 60_000,
    error: null,
    expiresAt: now + 30 * 60_000,
    closedAt: null,
    mergedAt: new Date(now - 30 * 60_000).toISOString(),
    links: [
      {
        threadId: "thr_1",
        source: "approval",
        role: "review",
        position: 1,
        createdAt: now - 40 * 60_000,
      },
    ],
  });

  const slot = renderSlot(
    { component: ThreadInfoDebugSection },
    { threadId: "thr_1", projectId: "proj_1", environment: null },
    {
      sidebarThreads: {
        status: "ready",
        threads: [sidebarThread("thr_1", { title: "Reviewing retries" })],
        sections: [section("sec_1", "Workstreams")],
      },
      rpc: {
        prefs: () => ({
          prefs: {
            advanced: { hostId: "", debugUi: true, debugThreadInfo: true },
          },
        }),
        state: () => ({
          ...emptyState(),
          pullRequestWatches: [
            {
              id: "watch_orphan",
              threadId: "thr_1",
              prId: "pr_other",
              url: "https://github.com/acme/other/pull/7",
              events: ["re_review_needed", "state_changed"],
              note: "Verify follow-up commits",
              status: "active",
              expiresAt: now + 2 * 3_600_000,
              archiveOnTimeout: false,
              archiveOnClose: false,
              createdAt: now - 60_000,
              triggeredAt: null,
              triggerSummary: null,
              waitingForSpendCap: true,
              readError: null,
              pausesStatusCheck: false,
            },
          ],
        }),
        pullRequests: () => ({ items: [erroredPr, mergedPr] }),
        threadActivity: () => ({ entries: [], traces: [] }),
      },
    },
  );

  fireEvent.click(
    await slot.findByRole("button", { name: "Workstreams debug" }),
  );
  const prToggle = await slot.findByRole("button", { name: /Pull requests/ });
  expect(prToggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(prToggle);
  const erroredItem = slot.baseElement.querySelector(
    "[data-ws-context-debug-pr='pr_err']",
  ) as HTMLElement;
  expect(erroredItem.textContent).toContain("Checks running");
  expect(erroredItem.textContent).toContain("2 checks running");
  expect(erroredItem.textContent).toContain("Your review was requested");
  expect(erroredItem.textContent).toContain("Read failed");
  expect(erroredItem.textContent).toContain("HTTP 403 rate limit exceeded");
  expect(erroredItem.textContent).toContain("Last synced 5 minutes ago");
  expect(erroredItem.textContent).toContain(
    "Unavailable: review threads, comments",
  );
  expect(erroredItem.textContent).toContain("Mentioned in prompt");
  expect(erroredItem.textContent).toContain("Not set");
  expect(erroredItem.textContent).toContain("GitHub role: review requested");
  expect(erroredItem.textContent).toContain("None");

  const mergedItem = slot.baseElement.querySelector(
    "[data-ws-context-debug-pr='pr_merged']",
  ) as HTMLElement;
  expect(mergedItem.textContent).toContain("Merged 30 minutes ago");
  expect(mergedItem.textContent).toContain("Leaves sidebar in 30m");
  expect(mergedItem.textContent).toContain("From approval card");
  expect(mergedItem.textContent).toContain("Review");
  expect(mergedItem.textContent).not.toContain("Watch");

  const orphanItem = slot.baseElement.querySelector(
    "[data-ws-context-debug-watch='watch_orphan']",
  ) as HTMLElement;
  expect(orphanItem.textContent).toContain("acme/other#7");
  expect(orphanItem.textContent).toContain("Not linked to this thread");
  expect(orphanItem.textContent).toContain("Wake deferred by spend cap");
  expect(orphanItem.textContent).toContain(
    "Wakes on re-review needed, PR state changes",
  );
  expect(orphanItem.textContent).toContain("On wake: Verify follow-up commits");

  slot.lifecycle.unmount();
});
