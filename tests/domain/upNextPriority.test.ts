import { describe, expect, it } from "vitest";
import { DAY_MS, projectWorkstreams } from "../../src/domain/project.ts";
import {
  buildUpNextPriorityRows,
  computeUpNextPriority,
  describeUpNextCategory,
} from "../../src/domain/upNextPriority.ts";
import {
  deriveProtectionTier,
  UP_NEXT_SIGNAL_MODEL,
  type StoredUpNextSignals,
  type UpNextSignalProbs,
} from "../../src/domain/upNextSignals.ts";
import { agedKind } from "../../src/domain/upNext.ts";
import { thread } from "./fixtures.ts";

const MIN = 60_000;
const base = 100 * DAY_MS;

const zeros: UpNextSignalProbs = {
  reviewingOthersWork: 0,
  replyOwedToPerson: 0,
  undeliveredHandoff: 0,
  activelyBroken: 0,
  quickActionRemaining: 0,
  midTaskUnblock: 0,
  alreadyCompleted: 0,
  exploratoryOrIterative: 0,
};

const makeSignals = (
  overrides: Partial<UpNextSignalProbs>,
  meta: Partial<StoredUpNextSignals> = {},
): StoredUpNextSignals => ({
  probs: { ...zeros, ...overrides },
  revision: base,
  at: base + 1_000,
  model: UP_NEXT_SIGNAL_MODEL,
  traceId: "tr_sig",
  ...meta,
});

const makeThread = (
  overrides: Partial<{
    latestAttentionAt: number;
    isUnread: boolean;
    isPinned: boolean;
    status: string;
    hasPendingInteraction: boolean;
  }> = {},
) => ({
  latestAttentionAt: base,
  isUnread: true,
  isPinned: false,
  status: "idle",
  hasPendingInteraction: false,
  ...overrides,
});

describe("computeUpNextPriority", () => {
  it("ranks an unposted colleague PR review far above a fresh already-completed lookup", () => {
    const now = base + 35 * MIN;
    const review = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      signals: makeSignals({
        reviewingOthersWork: 1,
        replyOwedToPerson: 0.9,
        undeliveredHandoff: 0.96,
        quickActionRemaining: 0.95,
      }),
      now,
    });
    const completedLookup = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: now - 1 * MIN }),
      kind: "other",
      signals: makeSignals(
        { alreadyCompleted: 1, exploratoryOrIterative: 0.95 },
        { revision: now - 1 * MIN },
      ),
      now,
    });

    expect(review.protection).toBe("colleague-waiting");
    expect(review.escalated).toBe(true);
    expect(review.score).toBeGreaterThan(80);
    expect(completedLookup.score).toBe(0);
    expect(review.raw).toBeGreaterThan(completedLookup.raw);
    expect(review.factors.map((f) => f.id)).toContain("reviewingOthersWork");
    expect(review.factors.map((f) => f.id)).toContain("waitingAge");
    expect(completedLookup.factors.map((f) => f.id)).toContain(
      "alreadyCompleted",
    );
  });

  it("keeps recency strictly newest-first for identical normal threads", () => {
    const now = base + 20 * MIN;
    const newer = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: now - 2 * MIN }),
      kind: "other",
      now,
    });
    const older = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: now - 10 * MIN }),
      kind: "other",
      now,
    });
    expect(newer.raw).toBeGreaterThan(older.raw);
    expect(newer.signalsStatus).toBe("missing");
  });

  it("lets waiting age overtake recency among escalated colleague reviews so longer-waiting colleagues lead", () => {
    const now = base + 65 * MIN;
    const probs = {
      reviewingOthersWork: 1,
      replyOwedToPerson: 0.9,
      undeliveredHandoff: 0.95,
      quickActionRemaining: 0.95,
    };
    const waitingLonger = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }), // 65m ago (50m past grace)
      kind: "other",
      signals: makeSignals(probs, { revision: base }),
      now,
    });
    const waitingLess = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base + 45 * MIN }), // 20m ago (5m past grace)
      kind: "other",
      signals: makeSignals(probs, { revision: base + 45 * MIN }),
      now,
    });
    expect(waitingLonger.raw).toBeGreaterThan(waitingLess.raw);
  });

  it("applies deterministic boosts for pending cards, status urgency, review steps, and pins, and ignores dismissed or stale signals", () => {
    const now = base + 5 * MIN;
    const pinnedPending = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        hasPendingInteraction: true,
        isPinned: true,
      }),
      kind: "needs-input",
      now,
    });
    expect(pinnedPending.factors.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        "pendingInteraction",
        "statusUrgency",
        "pinned",
        "recency",
      ]),
    );

    // Quiet read pinned reference threads stay in the Pinned card without
    // getting a pin boost over newer read threads in Up Next.
    const quietPinned = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        isUnread: false,
        isPinned: true,
      }),
      kind: "other",
      now,
    });
    expect(quietPinned.factors.some((f) => f.id === "pinned")).toBe(false);

    const dismissed = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      signals: makeSignals(
        {
          reviewingOthersWork: 1,
          replyOwedToPerson: 0.9,
          quickActionRemaining: 0.95,
        },
        { dismissedRevision: base },
      ),
      now,
    });
    expect(dismissed.signalsStatus).toBe("dismissed");
    expect(dismissed.protection).toBe("normal");
    expect(dismissed.factors.some((f) => f.id === "reviewingOthersWork")).toBe(
      false,
    );

    const stale = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base + 10_000 }),
      kind: "other",
      signals: makeSignals({ reviewingOthersWork: 1 }, { revision: base }),
      now,
    });
    expect(stale.signalsStatus).toBe("stale");
  });

  it("applies gentle age decay only to unprotected threads older than 24h", () => {
    const now = base + 4 * DAY_MS;
    const agedNormal = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      now,
    });
    expect(agedNormal.factors.some((f) => f.id === "staleDecay")).toBe(true);
    expect(
      agedNormal.factors.find((f) => f.id === "staleDecay")!.points,
    ).toBeLessThan(0);
  });
});

describe("describeUpNextCategory", () => {
  it("names exclusions, escalated tiers, grace countdowns, and standard categories", () => {
    expect(
      describeUpNextCategory({
        status: "active",
        hasPendingInteraction: false,
        isUnread: false,
        kind: "other",
        protection: "normal",
        escalated: false,
        unreadFirst: true,
        fresh: false,
        freshWithinMs: 0,
        latestAttentionAt: base,
        now: base + 1 * MIN,
      }),
    ).toBe("Excluded · Running");

    expect(
      describeUpNextCategory({
        status: "idle",
        hasPendingInteraction: false,
        isUnread: false,
        kind: "other",
        protection: "colleague-waiting",
        escalated: false,
        unreadFirst: true,
        fresh: false,
        freshWithinMs: 0,
        latestAttentionAt: base,
        now: base + 10 * MIN,
      }),
    ).toBe("Read · colleague-waiting (5m to escalate)");

    expect(
      describeUpNextCategory({
        status: "idle",
        hasPendingInteraction: false,
        isUnread: false,
        kind: "other",
        protection: "colleague-waiting",
        escalated: true,
        unreadFirst: true,
        fresh: true,
        freshWithinMs: 60 * MIN,
        latestAttentionAt: base,
        now: base + 20 * MIN,
      }),
    ).toBe("Recent · Escalated · colleague-waiting");
  });
});

describe("buildUpNextPriorityRows", () => {
  it("tags live Up Next placement, excludes archived/child threads, and switches between Up Next order and Score order", () => {
    const now = base + 25 * MIN;
    const sections = [{ id: "sec_a", name: "GitHub" }];
    const review = thread("t_rev", {
      sectionId: "sec_a",
      isUnread: false,
      latestAttentionAt: base, // 25m ago, escalated colleague-waiting
    });
    const freshLookup = thread("t_look", {
      sectionId: "sec_a",
      isUnread: true,
      latestAttentionAt: now - 1 * MIN,
    });
    const running = thread("t_run", {
      sectionId: "sec_a",
      status: "active",
      isUnread: false,
      latestAttentionAt: now - 2 * MIN,
    });
    const archived = thread("t_arch", {
      sectionId: "sec_a",
      isArchived: true,
      latestAttentionAt: now,
    });
    const child = thread("t_child", {
      sectionId: "sec_a",
      parentThreadId: "t_rev",
      latestAttentionAt: now,
    });

    const threads = [review, freshLookup, running, archived, child];
    const signals: Record<string, StoredUpNextSignals> = {
      t_rev: makeSignals({
        reviewingOthersWork: 1,
        replyOwedToPerson: 0.9,
        undeliveredHandoff: 0.96,
        quickActionRemaining: 0.95,
      }),
      t_look: makeSignals(
        { alreadyCompleted: 1, exploratoryOrIterative: 0.95 },
        { revision: now - 1 * MIN },
      ),
    };
    const projection = projectWorkstreams(threads, sections, { now });
    const kindOf = () => "other" as const;
    const upNextOptions = {
      kindOf,
      protectionOf: (item: (typeof threads)[number]) =>
        deriveProtectionTier(signals[item.id], item, now),
      priorityOf: (item: (typeof threads)[number]) =>
        computeUpNextPriority({
          thread: item,
          kind: agedKind(item, kindOf(), now),
          signals: signals[item.id],
          protectWaiting: true,
          now,
        }).raw,
      now,
      shown: 1,
    };

    const byUpNext = buildUpNextPriorityRows({
      threads,
      projection,
      upNextOptions,
      analysis: {},
      upNextSignals: signals,
      recaps: {},
      snoozes: {},
      protectWaiting: true,
      unreadFirst: true,
      freshWithinMs: 0,
      sort: "up-next",
    });

    expect(
      byUpNext.rows.map((r) => [r.thread.id, r.placement, r.rank]),
    ).toEqual([
      ["t_rev", "up-next", 1],
      ["t_look", "more", 2],
      ["t_run", "excluded", null],
    ]);
    expect(byUpNext.protectedCount).toBe(1);
    expect(byUpNext.shownCount).toBe(1);
    expect(byUpNext.moreCount).toBe(1);

    // In score order, running (no negative dampers, recency +15) outscores the
    // damped completed lookup (raw < 0) even though running is excluded from Up Next.
    const byScore = buildUpNextPriorityRows({
      threads,
      projection,
      upNextOptions,
      analysis: {},
      upNextSignals: signals,
      recaps: {},
      snoozes: {},
      protectWaiting: true,
      unreadFirst: true,
      freshWithinMs: 0,
      sort: "score",
    });
    expect(byScore.rows.map((r) => r.thread.id)).toEqual([
      "t_rev",
      "t_run",
      "t_look",
    ]);
  });
});
