import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capturePrWatchBaseline } from "../../src/domain/prWatch.ts";
import {
  trackedPullRequestSchema,
  type TrackedPullRequest,
} from "../../src/domain/pullRequests.ts";
import { loadPrefs } from "../../src/server/prefs.ts";
import { DEFAULT_SNOOZE_PREFS } from "../../src/domain/snooze.ts";
import { pullRequestDebugSnapshotSchema } from "../../src/domain/pullRequestDebug.ts";
import { GitHubContextFetcher } from "../../src/server/githubContext/fetcher.ts";
import { PrReviewSessionStore } from "../../src/server/prReview/session-store.ts";
import { PrWatchService } from "../../src/server/prWatch/service.ts";
import { PrWatchStore } from "../../src/server/prWatch/store.ts";
import { collectPullRequestDebugSnapshot } from "../../src/server/pullRequests/debug.ts";
import { PullRequestStore } from "../../src/server/pullRequests/store.ts";
import { PullRequestTracker } from "../../src/server/pullRequests/tracker.ts";
import { QuestionStore } from "../../src/server/questions/store.ts";
import { AgentRecaps } from "../../src/server/recap.ts";
import { ThreadSnoozes } from "../../src/server/snooze.ts";
import { SnoozeWaker } from "../../src/server/snoozeWake.ts";
import { fakeUsageGate } from "./fake-usage-gate.ts";
import { createInitializedTestPluginHost } from "./test-host.ts";

let host: Awaited<ReturnType<typeof createInitializedTestPluginHost>>;
const cleanups: (() => void | Promise<void>)[] = [];

beforeEach(async () => {
  host = await createInitializedTestPluginHost({ pluginId: "workstreams" });
});

afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn();
  await host.harness.lifecycle.dispose();
});

const makePr = (
  overrides: Partial<TrackedPullRequest> = {},
): TrackedPullRequest =>
  trackedPullRequestSchema.parse({
    id: "pr_1",
    url: "https://github.com/org/app/pull/101",
    hostname: "github.com",
    repository: "org/app",
    number: 101,
    title: "Add PR debug diagnostics",
    body: "",
    hostId: "host_mac",
    status: "waiting",
    reason: "Review required",
    checks: [],
    headRefName: "tomdale/pr-debug",
    baseRefName: "main",
    headRefOid: "112233445566",
    additions: 120,
    deletions: 10,
    changedFiles: 5,
    lastSuccessAt: 10_000,
    error: null,
    expiresAt: null,
    closedAt: null,
    mergedAt: null,
    mergeable: "MERGEABLE",
    mergeStateStatus: "BLOCKED",
    links: [],
    ...overrides,
  });

describe("collectPullRequestDebugSnapshot", () => {
  it("collects every PR integration lifecycle into a schema-valid snapshot", async () => {
    const now = 20_000;
    const db = host.bb.storage.database();
    const prStore = new PullRequestStore(db);
    const pr1 = makePr();
    const pr2 = makePr({
      id: "pr_2",
      url: "https://github.com/org/app/pull/102",
      number: 102,
      title: "Archived thread PR",
      hostId: "host_offline",
      status: "waiting",
      error: "host_offline is not connected",
    });
    prStore.put({ item: pr1, nextPollAt: now + 60_000, failures: 0 }, 10_000);
    prStore.link(
      pr1.id,
      { threadId: "thr_active", source: "explicit", role: "author" },
      10_000,
    );
    prStore.put({ item: pr2, nextPollAt: now + 30_000, failures: 2 }, 10_000);
    prStore.link(
      pr2.id,
      { threadId: "thr_archived", source: "prompt", role: null },
      10_000,
    );

    const watchStore = new PrWatchStore(db);
    const pr1WithLinks = prStore.get(pr1.id)!.item;
    const activeWatch = watchStore.create({
      threadId: "thr_active",
      prId: pr1.id,
      url: pr1.url,
      events: ["checks_settled", "review_submitted"],
      note: "Respond to feedback",
      baseline: capturePrWatchBaseline(pr1WithLinks),
      expiresAt: now + 3_600_000,
      archiveOnTimeout: true,
      archiveOnClose: true,
      createdAt: 15_000,
    });
    watchStore.remember(activeWatch.id, {
      summary: "org/app#101: review_submitted",
      wakeMessage: "PR watch fired",
    });
    watchStore.markDeferred(activeWatch.id);

    const pastWatch = watchStore.create({
      threadId: "thr_past",
      prId: pr1.id,
      url: pr1.url,
      events: ["state_changed"],
      note: null,
      baseline: capturePrWatchBaseline(pr1WithLinks),
      expiresAt: now + 3_600_000,
      archiveOnTimeout: false,
      archiveOnClose: false,
      createdAt: 12_000,
    });
    watchStore.claimWake(pastWatch.id, {
      summary: "org/app#101: state_changed",
      terminal: true,
      now: 18_000,
    });
    watchStore.supersedeWakes("thr_past", 19_000);

    const tracker = new PullRequestTracker({
      store: prStore,
      now: () => now,
      machine: async () => ({ ok: true, name: "Mac" }),
      read: async () => [],
      isThreadActive: (threadId) => threadId !== "thr_archived",
      pollOverrideMs: (pr) => (pr.id === pr1.id ? 60_000 : null),
      changed: () => {},
      log: () => {},
    });
    cleanups.push(() => tracker.dispose());

    const watches = new PrWatchService({
      store: watchStore,
      tracker,
      hostOf: async () => "host_mac",
      bb: host.bb,
      usage: fakeUsageGate(),
      now: () => now,
      changed: () => {},
      log: () => {},
    });
    cleanups.push(() => watches.dispose());

    const reviewSessions = new PrReviewSessionStore(db, () => {});
    const added = reviewSessions.addFinding({
      threadId: "thr_review",
      pullRequest: {
        repository: "org/app",
        number: 101,
        headSha: "112233445566",
        title: "Add PR debug diagnostics",
        url: pr1.url,
      },
      expectedCount: 2,
      finding: {
        id: "f1",
        title: "Missing guard",
        disposition: "blocking",
        origin: "introduced",
        orientation: {
          path: "src/index.ts",
          side: "RIGHT",
          line: 12,
          context: "Checks input before use.",
        },
        explanation: { steps: [{ text: "Null reaches call." }] },
        assessment: {
          impact: "Throws at runtime.",
          verification: { method: "static", finderModel: "gpt-test" },
        },
        comment: {
          target: {
            kind: "line",
            path: "src/index.ts",
            side: "RIGHT",
            line: 12,
          },
          body: "Guard against null.",
        },
      },
    });
    reviewSessions.prepareForApproval({
      threadId: "thr_review",
      session: added.session,
      pullRequest: {
        repository: "org/app",
        number: 101,
        headSha: "112233445566",
        title: "Add PR debug diagnostics",
        url: pr1.url,
      },
      summary: "One blocking issue.",
      proposedEvent: "REQUEST_CHANGES",
      currentHeadSha: "deadbeef9999",
      reviewer: { id: "u1", login: "octocat" },
      existingPendingReview: null,
      latestSubmittedReview: null,
    });

    const questions = new QuestionStore(db, host.bb, undefined, reviewSessions);
    questions.open(
      "thr_approval",
      {
        kind: "pull-request-approval",
        pullRequests: [
          {
            id: "pr0",
            action: "create",
            repository: "org/app",
            head: "tomdale/pr-debug",
            base: "main",
            title: "Add PR debug UI",
            body: "Body",
            draft: false,
            pushed: true,
          },
        ],
      },
      "turn_1",
    );

    const githubContext = new GitHubContextFetcher({
      host: async () => "host_mac",
      read: async () => [
        {
          outcome: "found",
          url: pr1.url,
          item: {
            kind: "pull-request",
            url: pr1.url,
            repository: "org/app",
            number: 101,
            title: "Add PR debug diagnostics",
            body: "",
            state: "OPEN",
            isDraft: false,
            labels: [],
          },
        },
      ],
      now: () => now,
    });
    cleanups.push(() => githubContext.dispose());
    await githubContext.fetchForText(`Check ${pr1.url}`);

    const snoozes = new ThreadSnoozes(db);
    snoozes.set({
      thr_snoozed: {
        until: null,
        events: true,
        attentionAt: 10_000,
        at: 11_000,
      },
    });
    snoozes.setPullRequest("thr_snoozed", "checks-failed");
    const waker = new SnoozeWaker({
      db,
      snoozes,
      prefs: () => DEFAULT_SNOOZE_PREFS,
      threads: () => [],
      inventoryAt: () => 15_000,
      workOf: () => () => null,
      pullRequest: async () => null,
      wake: async () => {},
      now: () => now,
    });

    const recaps = new AgentRecaps({
      bb: host.bb,
      db,
      prefs: () => ({
        required: true,
        reminders: true,
        layout: "full",
      }),
      usage: fakeUsageGate(),
      pullRequests: () => tracker.list(),
      onChange: () => {},
    });
    cleanups.push(() => recaps.dispose());
    db.prepare(
      `INSERT INTO ws_agent_recap (thread_id, recap, waiting_next_at, waiting_cancelled, waiting_checks, waiting_send_failures)
       VALUES (?, ?, ?, 0, 1, 0)`,
    ).run(
      "thr_active",
      JSON.stringify({
        id: "recap_1",
        turnId: "turn_w",
        at: 14_000,
        state: "waiting",
        headline: "Waiting for PR checks",
        latest: [],
        review: [],
        links: [],
        next: [],
        waitingAgents: [],
        timeout: 300,
      }),
      now + 120_000,
    );

    const snapshot = await collectPullRequestDebugSnapshot({
      now: () => now,
      prefs: () => loadPrefs(db),
      snoozePrefs: () => DEFAULT_SNOOZE_PREFS,
      spendPaused: () => true,
      hosts: async () => [
        {
          id: "host_mac",
          name: "Mac Studio",
          status: "connected",
          lifecycle: { phase: "active" },
        },
      ],
      tracker,
      watches,
      reviewSessions,
      questions,
      githubContext,
      waker,
      recaps,
    });

    const parsed = pullRequestDebugSnapshotSchema.parse(snapshot);
    expect(parsed.runtime.spendPaused).toBe(true);
    expect(parsed.runtime.watchDeferredCount).toBe(1);
    expect(parsed.hosts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          hostId: "host_mac",
          name: "Mac Studio",
          availableForReads: true,
          trackedPrCount: 1,
          activePolledPrCount: 1,
        }),
        expect.objectContaining({
          hostId: "host_offline",
          availableForReads: false,
          trackedPrCount: 1,
          activePolledPrCount: 0,
        }),
      ]),
    );

    const tracked1 = parsed.tracked.find((r) => r.item.id === pr1.id)!;
    expect(tracked1.pollState).toBe("polling");
    expect(tracked1.pollCadence).toBe("60s watch");
    expect(tracked1.activeWatchCount).toBe(1);
    expect(tracked1.links[0]?.threadActive).toBe(true);

    const tracked2 = parsed.tracked.find((r) => r.item.id === pr2.id)!;
    expect(tracked2.pollState).toBe("paused-archived");
    expect(tracked2.links[0]?.threadActive).toBe(false);

    expect(parsed.watches).toHaveLength(2);
    expect(parsed.watches[0]).toMatchObject({
      id: activeWatch.id,
      status: "active",
      hasPendingWake: true,
      waitingForSpendCap: true,
    });
    expect(parsed.watches[1]).toMatchObject({
      id: pastWatch.id,
      status: "triggered",
      supersededAt: 19_000,
    });

    expect(parsed.reviewSessions).toHaveLength(1);
    expect(parsed.reviewSessions[0]).toMatchObject({
      session: added.session,
      status: "awaiting_review",
      headMoved: true,
      currentHeadSha: "deadbeef9999",
      orphaned: true,
      findingsTotal: 1,
      dispositions: { blocking: 1, nonBlocking: 0, question: 0 },
    });

    expect(parsed.approvalCards).toHaveLength(1);
    expect(parsed.approvalCards[0]).toMatchObject({
      threadId: "thr_approval",
      status: "pending",
      recoverable: true,
    });

    expect(parsed.githubContextCache).toHaveLength(1);
    expect(parsed.githubContextCache[0]).toMatchObject({
      url: pr1.url,
      outcome: "found",
      repository: "org/app",
      number: 101,
    });

    expect(parsed.snoozePrChecks).toEqual([
      expect.objectContaining({
        threadId: "thr_snoozed",
        lastAttention: "checks-failed",
        recorded: true,
      }),
    ]);

    expect(parsed.waitingRecapCoverage).toEqual([
      expect.objectContaining({
        threadId: "thr_active",
        recapId: "recap_1",
        linkedPrIds: [pr1.id],
        activeWatchIds: [activeWatch.id],
      }),
    ]);
  });
});
