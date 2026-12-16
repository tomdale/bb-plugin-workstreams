import { describe, expect, it } from "vitest";
import { DAY_MS, projectWorkstreams } from "../../src/domain/project.ts";
import {
  buildUpNextPriorityRows,
  computeUpNextPriority,
  describeUpNextCategory,
  explainUpNextEscalation,
  summarizeUpNextPriority,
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
  it("ranks an unposted colleague PR review far above a fresh already-completed lookup without clamping either", () => {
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
    expect(review.score).toBeGreaterThan(60);
    expect(review.raw).toBeLessThan(100);
    expect(completedLookup.score).toBeGreaterThan(0);
    expect(completedLookup.score).toBeLessThan(30);
    expect(review.raw - completedLookup.raw).toBeGreaterThan(40);
    expect(review.factors.map((f) => f.id)).toContain("reviewingOthersWork");
    expect(review.factors.map((f) => f.id)).toContain("waitingAge");
    expect(completedLookup.factors.map((f) => f.id)).toContain(
      "alreadyCompleted",
    );
  });

  it("keeps realistic colleague PR reviews with pending cards inside 0-100 without ceiling clamping", () => {
    const now = base + 14 * 60 * MIN;
    const pendingReview = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        hasPendingInteraction: true,
      }),
      kind: "needs-input",
      signals: makeSignals({
        reviewingOthersWork: 1,
        replyOwedToPerson: 0.94,
        undeliveredHandoff: 0.89,
        quickActionRemaining: 0.94,
      }),
      now,
    });
    expect(pendingReview.raw).toBeGreaterThan(85);
    expect(pendingReview.raw).toBeLessThan(100);
    expect(pendingReview.score).toBeLessThan(100);
    // Pending card already implies needs-input; do not double-count statusUrgency.
    expect(pendingReview.factors.map((f) => f.id)).toContain(
      "pendingInteraction",
    );
    expect(pendingReview.factors.map((f) => f.id)).not.toContain(
      "statusUrgency",
    );
  });

  it("ranks direct personal asks and quick unblocks ahead of general unrequested PR review cards", () => {
    const now = base + 20 * MIN;
    const generalPrCard = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        hasPendingInteraction: true,
      }),
      kind: "needs-input",
      pendingKind: "pull-request-review",
      signals: makeSignals({
        reviewingOthersWork: 1,
        replyOwedToPerson: 0.14,
        undeliveredHandoff: 0.96,
        quickActionRemaining: 0.95,
      }),
      now,
    });
    const directDm = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      signals: makeSignals({
        replyOwedToPerson: 0.94,
        undeliveredHandoff: 0.11,
        quickActionRemaining: 0.93,
      }),
      now,
    });
    const quickQuestion = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: now - 5 * MIN,
        hasPendingInteraction: true,
      }),
      kind: "needs-input",
      pendingKind: "question",
      signals: makeSignals(
        { midTaskUnblock: 0.95, quickActionRemaining: 0.9 },
        { revision: now - 5 * MIN },
      ),
      now,
    });
    const personalPrCard = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        hasPendingInteraction: true,
      }),
      kind: "needs-input",
      pendingKind: "pull-request-review",
      signals: makeSignals({
        reviewingOthersWork: 1,
        replyOwedToPerson: 0.92,
        undeliveredHandoff: 0.96,
        quickActionRemaining: 0.95,
      }),
      now,
    });

    expect(generalPrCard.protection).toBe("normal");
    expect(generalPrCard.deferredReviewCard).toBe(true);
    expect(directDm.protection).toBe("colleague-waiting");
    expect(directDm.escalated).toBe(true);
    expect(quickQuestion.deferredReviewCard).toBe(false);
    expect(personalPrCard.protection).toBe("colleague-waiting");
    expect(personalPrCard.deferredReviewCard).toBe(false);

    expect(personalPrCard.raw).toBeGreaterThan(quickQuestion.raw);
    expect(quickQuestion.raw).toBeGreaterThan(generalPrCard.raw);
    expect(directDm.raw).toBeGreaterThan(generalPrCard.raw);

    // General PR review whose turn-end analysis says needs-input without an
    // open card also defers instead of taking +10 Needs input.
    const generalPrNeedsInput = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        hasPendingInteraction: false,
      }),
      kind: "needs-input",
      signals: makeSignals({
        reviewingOthersWork: 1,
        replyOwedToPerson: 0.14,
        undeliveredHandoff: 0.96,
        quickActionRemaining: 0.95,
      }),
      now,
    });
    expect(generalPrNeedsInput.deferredReviewCard).toBe(true);
    expect(
      generalPrNeedsInput.factors.some((f) => f.id === "statusUrgency"),
    ).toBe(false);
    expect(directDm.raw).toBeGreaterThan(generalPrNeedsInput.raw);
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

  it("lets waiting age monotonically overtake recency across hours for escalated colleague reviews", () => {
    const now = base + 14 * 60 * MIN;
    const probs = {
      reviewingOthersWork: 1,
      replyOwedToPerson: 0.9,
      undeliveredHandoff: 0.95,
      quickActionRemaining: 0.95,
    };
    const atAge = (ageMin: number) =>
      computeUpNextPriority({
        thread: makeThread({ latestAttentionAt: now - ageMin * MIN }),
        kind: "other",
        signals: makeSignals(probs, { revision: now - ageMin * MIN }),
        now,
      });
    const wait20m = atAge(20);
    const wait65m = atAge(65);
    const wait4h = atAge(240);
    const wait14h = atAge(840);
    expect(wait65m.raw).toBeGreaterThan(wait20m.raw);
    expect(wait4h.raw).toBeGreaterThan(wait65m.raw);
    expect(wait14h.raw).toBeGreaterThan(wait4h.raw);
  });

  it("applies deterministic boosts for pending cards, status urgency, review steps, and pins, and ignores dismissed or stale signals", () => {
    const now = base + 5 * MIN;
    const pinnedBlockedPending = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        hasPendingInteraction: true,
        isPinned: true,
      }),
      kind: "blocked",
      now,
    });
    expect(pinnedBlockedPending.factors.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        "pendingInteraction",
        "statusUrgency",
        "pinned",
        "recency",
      ]),
    );

    const needsInputNoCard = computeUpNextPriority({
      thread: makeThread({
        latestAttentionAt: base,
        hasPendingInteraction: false,
      }),
      kind: "needs-input",
      now,
    });
    expect(needsInputNoCard.factors.map((f) => f.id)).toContain(
      "statusUrgency",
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

  it("keeps completed threads smooth across the 7-day signal expiry boundary and decays monotonically past 7d", () => {
    const probs = { alreadyCompleted: 1, exploratoryOrIterative: 0.98 };
    const beforeExpiry = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      signals: makeSignals(probs, { revision: base }),
      now: base + 6.9 * DAY_MS,
    });
    const afterExpiry = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      signals: makeSignals(probs, { revision: base }),
      now: base + 7.1 * DAY_MS,
    });
    const monthOld = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      signals: makeSignals(probs, { revision: base }),
      now: base + 30 * DAY_MS,
    });

    expect(beforeExpiry.signalsStatus).toBe("current");
    expect(afterExpiry.signalsStatus).toBe("expired");
    expect(afterExpiry.raw).toBeLessThan(beforeExpiry.raw);
    expect(monthOld.raw).toBeLessThan(afterExpiry.raw);
    expect(monthOld.raw).toBeGreaterThan(0);
  });

  it("gates review steps to fresh unread or unfinished threads", () => {
    const recap = {
      id: "rc_1",
      turnId: "turn_1",
      at: base,
      state: "complete" as const,
      headline: "Done",
      latest: [],
      review: ["Check the preview"],
      next: [],
      links: [],
      unblock: [],
    };
    const freshUnread = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base, isUnread: true }),
      kind: "other",
      recap,
      now: base + 2 * DAY_MS,
    });
    const readMissingSignals = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base, isUnread: false }),
      kind: "other",
      recap,
      now: base + 4 * DAY_MS,
    });
    const staleUnread = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base, isUnread: true }),
      kind: "other",
      recap,
      now: base + 10 * DAY_MS,
    });

    expect(freshUnread.factors.some((f) => f.id === "reviewSteps")).toBe(true);
    expect(readMissingSignals.factors.some((f) => f.id === "reviewSteps")).toBe(
      false,
    );
    expect(staleUnread.factors.some((f) => f.id === "reviewSteps")).toBe(false);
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
  it("names exclusions, escalated tiers, escalation countdowns, and standard categories", () => {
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

    expect(
      describeUpNextCategory({
        status: "idle",
        hasPendingInteraction: true,
        deferredReviewCard: true,
        isUnread: true,
        kind: "needs-input",
        protection: "normal",
        escalated: false,
        unreadFirst: true,
        fresh: false,
        freshWithinMs: 0,
        latestAttentionAt: base,
        now: base + 20 * MIN,
      }),
    ).toBe("Unread · Review card");

    expect(
      describeUpNextCategory({
        status: "idle",
        hasPendingInteraction: false,
        deferredReviewCard: true,
        isUnread: true,
        kind: "needs-input",
        protection: "normal",
        escalated: false,
        unreadFirst: true,
        fresh: false,
        freshWithinMs: 0,
        latestAttentionAt: base,
        now: base + 20 * MIN,
      }),
    ).toBe("Unread · General review");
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
    expect(byUpNext.escalatedCount).toBe(1);
    expect(byUpNext.shownCount).toBe(1);
    expect(byUpNext.moreCount).toBe(1);

    const revRow = byUpNext.rows[0]!;
    expect(revRow.escalation).not.toBeNull();
    expect(revRow.escalation?.escalated).toBe(true);
    expect(revRow.escalation?.origin).toContain("replyOwedToPerson");
    expect(revRow.escalation?.timing).toContain(
      "10m past the 15m escalation delay",
    );
    expect(revRow.escalation?.counterfactual?.placement).toBe("trimmed");
    expect(revRow.escalation?.counterfactual?.deltaLabel).toBe(
      "↑ from Trimmed",
    );
    expect(
      revRow.escalation?.impacts.some((line) =>
        line.includes("Promoted into the Escalated tier"),
      ),
    ).toBe(true);
    expect(
      revRow.escalation?.impacts.some((line) =>
        line.includes("even after BB marked it read"),
      ),
    ).toBe(true);
    expect(byUpNext.rows[1]!.escalation).toBeNull();

    // In score order, running (fresh recency, no dampers) outscores the
    // damped completed lookup even though running is excluded from Up Next.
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

  it("labels unfocused idle threads as outside focus while keeping focused running threads as running", () => {
    const now = base + 5 * MIN;
    const threads = [
      thread("t_focus_idle", {
        sectionId: "sec_focus",
        latestAttentionAt: base,
      }),
      thread("t_focus_run", {
        sectionId: "sec_focus",
        status: "active",
        latestAttentionAt: base + MIN,
      }),
      thread("t_other_idle", {
        sectionId: "sec_other",
        hasPendingInteraction: true,
        latestAttentionAt: base + 2 * MIN,
      }),
    ];
    const projection = projectWorkstreams(
      threads,
      [
        { id: "sec_focus", name: "Focused" },
        { id: "sec_other", name: "Other" },
      ],
      { now },
    );
    const result = buildUpNextPriorityRows({
      threads,
      projection,
      upNextOptions: { kindOf: () => "other", now, shown: 5 },
      focused: new Set(["sec_focus"]),
      analysis: {},
      recaps: {},
      snoozes: {},
      protectWaiting: true,
      unreadFirst: true,
      freshWithinMs: 0,
    });
    expect(result.focused).toBe(true);
    const byId = new Map(result.rows.map((row) => [row.thread.id, row]));
    expect(byId.get("t_focus_idle")?.placement).toBe("up-next");
    expect(byId.get("t_focus_run")?.category).toBe("Excluded · Running");
    expect(byId.get("t_other_idle")?.category).toBe("Excluded · Outside focus");
  });
});

describe("explainUpNextEscalation", () => {
  it("returns null for normal threads and explains origin, timing, and impacts before and after escalation", () => {
    const normalPriority = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base }),
      kind: "other",
      now: base + 5 * MIN,
    });
    expect(
      explainUpNextEscalation({
        priority: normalPriority,
        signals: undefined,
        isUnread: true,
        hasPendingInteraction: false,
        latestAttentionAt: base,
        now: base + 5 * MIN,
      }),
    ).toBeNull();

    const handoffSignals = makeSignals({
      undeliveredHandoff: 0.94,
      quickActionRemaining: 0.91,
    });
    const pendingPriority = computeUpNextPriority({
      thread: makeThread({ latestAttentionAt: base, isUnread: false }),
      kind: "other",
      signals: handoffSignals,
      now: base + 10 * MIN,
    });
    const pendingEscalation = explainUpNextEscalation({
      priority: pendingPriority,
      signals: handoffSignals,
      isUnread: false,
      hasPendingInteraction: false,
      latestAttentionAt: base,
      now: base + 10 * MIN,
      shownLimit: 5,
    });
    expect(pendingEscalation?.tier).toBe("staged-handoff");
    expect(pendingEscalation?.escalated).toBe(false);
    expect(pendingEscalation?.origin).toContain(
      "undeliveredHandoff (0.94 >= 0.70)",
    );
    expect(pendingEscalation?.timing).toContain("escalates after 30m");
    expect(pendingEscalation?.timing).toContain("20m remaining");
    expect(
      pendingEscalation?.impacts.some((line) => line.includes("2-row floor")),
    ).toBe(true);
  });
});

describe("summarizeUpNextPriority", () => {
  it("summarizes escalated threads in plain English with grouped higher/lower signals and no jargon", () => {
    const now = base + 35 * MIN;
    const thread = makeThread({ latestAttentionAt: base });
    const priority = computeUpNextPriority({
      thread,
      kind: "other",
      signals: makeSignals({
        replyOwedToPerson: 0.92,
        quickActionRemaining: 0.88,
        exploratoryOrIterative: 0.05,
      }),
      now,
    });
    const summary = summarizeUpNextPriority({
      thread,
      kind: "other",
      priority,
      unreadFirst: true,
      now,
    });

    expect(summary.headline).toBe(
      "Colleague waiting on a reply (35m). Promoted near the top.",
    );
    expect(summary.placementNote).toContain("after 15m");
    expect(summary.headline.toLowerCase()).not.toContain("grace");
    expect(summary.headline.toLowerCase()).not.toContain("protected");
    expect(summary.placementNote.toLowerCase()).not.toContain("grace");
    expect(summary.placementNote.toLowerCase()).not.toContain("protected");

    expect(summary.higher.find((f) => f.id === "replyOwedToPerson")).toEqual({
      id: "replyOwedToPerson",
      label: "Reply owed to colleague",
      strength: 3,
    });
    expect(summary.higher.find((f) => f.id === "recency")).toEqual({
      id: "recency",
      label: "Recent activity",
      strength: 2,
    });
    // Sub-0.5 exploratory noise (-0.15) is excluded from the summary.
    expect(summary.lower).toEqual([]);
    // Internal machinery is preserved solely in the debug payload.
    expect(summary.debug).toEqual({
      score: priority.score,
      label: "Escalated (colleague-waiting)",
      signalsStatus: "current",
    });
  });

  it("explains rotated overlooked threads, 19h-old read filler without fake recency boosts, open cards, and deferred reviews", () => {
    const now = base + 10 * MIN;
    const waitingHandoffThread = makeThread({
      latestAttentionAt: base,
      isUnread: false,
    });
    const waitingHandoffPriority = computeUpNextPriority({
      thread: waitingHandoffThread,
      kind: "other",
      signals: makeSignals({
        undeliveredHandoff: 0.94,
        quickActionRemaining: 0.91,
      }),
      now,
    });
    const handoffSummary = summarizeUpNextPriority({
      thread: waitingHandoffThread,
      kind: "other",
      priority: waitingHandoffPriority,
      unreadFirst: true,
      now,
    });
    expect(handoffSummary.headline).toBe("Ready to send. Moves higher in 20m.");
    expect(handoffSummary.headline.toLowerCase()).not.toContain("protected");
    expect(handoffSummary.headline.toLowerCase()).not.toContain("grace");
    expect(handoffSummary.debug.label).toBe("Protected (staged-handoff)");

    const pendingThread = makeThread({
      latestAttentionAt: base,
      hasPendingInteraction: true,
    });
    const pendingPriority = computeUpNextPriority({
      thread: pendingThread,
      kind: "needs-input",
      pendingKind: "pull-request-approval",
      now,
    });
    const pendingSummary = summarizeUpNextPriority({
      thread: pendingThread,
      kind: "needs-input",
      priority: pendingPriority,
      pendingKind: "pull-request-approval",
      unreadFirst: true,
      now,
    });
    expect(pendingSummary.headline).toBe(
      "Waiting on your open PR approval card.",
    );

    const generalReviewThread = makeThread({
      latestAttentionAt: base,
      hasPendingInteraction: true,
    });
    const generalReviewPriority = computeUpNextPriority({
      thread: generalReviewThread,
      kind: "needs-input",
      pendingKind: "pull-request-review",
      signals: makeSignals({ reviewingOthersWork: 0.95 }),
      now,
    });
    const generalReviewSummary = summarizeUpNextPriority({
      thread: generalReviewThread,
      kind: "needs-input",
      priority: generalReviewPriority,
      pendingKind: "pull-request-review",
      unreadFirst: true,
      now,
    });
    expect(generalReviewSummary.headline).toBe(
      "General PR review with an open card, kept below direct asks.",
    );
    expect(generalReviewSummary.lower).toContainEqual({
      id: "generalPrReview",
      label: "Not requested directly",
    });

    const recentNormal = makeThread({ latestAttentionAt: base });
    const recentPriority = computeUpNextPriority({
      thread: recentNormal,
      kind: "blocked",
      now,
    });
    expect(
      summarizeUpNextPriority({
        thread: recentNormal,
        kind: "blocked",
        priority: recentPriority,
        unreadFirst: true,
        freshWithinMs: 6 * 60 * MIN,
        freshWindowLabel: "6h",
        now,
      }).headline,
    ).toBe("Blocked on you inside your 6h recent window.");

    // 19h-old read exploratory thread with unreadFirst=false: never shows
    // "Turn finished 19h ago." or a fake positive recency boost.
    const nineteenHoursLater = base + 19 * 60 * MIN;
    const oldReadThread = makeThread({
      latestAttentionAt: base,
      isUnread: false,
    });
    const oldReadPriority = computeUpNextPriority({
      thread: oldReadThread,
      kind: "other",
      signals: makeSignals({
        alreadyCompleted: 0.88,
        exploratoryOrIterative: 0.76,
      }),
      now: nineteenHoursLater,
    });
    const oldReadFiller = summarizeUpNextPriority({
      thread: oldReadThread,
      kind: "other",
      priority: oldReadPriority,
      unreadFirst: false,
      now: nineteenHoursLater,
    });
    expect(oldReadFiller.headline).toBe(
      "Filling an open slot because nothing more urgent needed it.",
    );
    expect(oldReadFiller.placementNote).toContain("Show read threads");
    expect(oldReadFiller.higher).toEqual([]);
    expect(oldReadFiller.lower).toEqual([
      { id: "alreadyCompleted", label: "Work looks complete" },
      { id: "exploratoryOrIterative", label: "Exploratory thread" },
    ]);

    // Same 19h-old thread when rotated into the last Up Next slot.
    const rotatedSummary = summarizeUpNextPriority({
      thread: {
        ...oldReadThread,
        lastReadAt: base,
        createdAt: base - 60 * MIN,
      },
      kind: "other",
      priority: oldReadPriority,
      unreadFirst: false,
      rotatedOverlooked: true,
      now: nineteenHoursLater,
    });
    expect(rotatedSummary.headline).toBe(
      "Not opened in 19h. Rotated into the last slot.",
    );
    expect(rotatedSummary.placementNote).toContain("cycles the last row");
    expect(rotatedSummary.higher).toEqual([]);
    expect(rotatedSummary.debug.label).toBe("Rotated slot");

    // 3-day-old read filler includes age under Ranked lower by.
    const agedNow = base + 3 * DAY_MS;
    const agedReadPriority = computeUpNextPriority({
      thread: oldReadThread,
      kind: "other",
      signals: makeSignals({
        alreadyCompleted: 0.88,
        exploratoryOrIterative: 0.76,
      }),
      now: agedNow,
    });
    const agedSummary = summarizeUpNextPriority({
      thread: oldReadThread,
      kind: "other",
      priority: agedReadPriority,
      unreadFirst: true,
      now: agedNow,
    });
    expect(agedSummary.headline).toBe(
      "Filling an open slot because nothing more urgent needed it.",
    );
    expect(agedSummary.higher).toEqual([]);
    expect(agedSummary.lower).toEqual([
      { id: "alreadyCompleted", label: "Work looks complete" },
      { id: "staleDecay", label: "3 days old" },
      { id: "exploratoryOrIterative", label: "Exploratory thread" },
    ]);
  });
});
