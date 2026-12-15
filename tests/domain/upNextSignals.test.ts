import { describe, expect, it } from "vitest";
import { DAY_MS } from "../../src/domain/project.ts";
import {
  classifyUpNextSignals,
  deriveProtectionTier,
  isEscalatedProtection,
  UP_NEXT_ESCALATION_MS,
  UP_NEXT_PROTECTION_STALE_AFTER_MS,
  UP_NEXT_SIGNAL_MODEL,
  upNextSignalsState,
  type StoredUpNextSignals,
  type UpNextSignalProbs,
} from "../../src/domain/upNextSignals.ts";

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

const probs = (overrides: Partial<UpNextSignalProbs>): UpNextSignalProbs => ({
  ...zeros,
  ...overrides,
});

const stored = (
  overrides: Partial<UpNextSignalProbs>,
  meta: Partial<StoredUpNextSignals> = {},
): StoredUpNextSignals => ({
  probs: probs(overrides),
  revision: 1_000,
  at: 1_100,
  model: UP_NEXT_SIGNAL_MODEL,
  traceId: "tr_1",
  ...meta,
});

describe("classifyUpNextSignals", () => {
  it("classifies corroborated colleague PR reviews as colleague-waiting", () => {
    expect(
      classifyUpNextSignals(
        probs({
          reviewingOthersWork: 0.99,
          replyOwedToPerson: 0.88,
          undeliveredHandoff: 0.96,
          quickActionRemaining: 0.95,
        }),
      ),
    ).toBe("colleague-waiting");
  });

  it("keeps general/unrequested PR reviews normal so they do not preempt direct personal asks", () => {
    expect(
      classifyUpNextSignals(
        probs({
          reviewingOthersWork: 1,
          replyOwedToPerson: 0.37,
          undeliveredHandoff: 0.95,
          quickActionRemaining: 0.95,
          alreadyCompleted: 0,
          exploratoryOrIterative: 0,
        }),
      ),
    ).toBe("normal");
  });

  it("classifies direct colleague asks as colleague-waiting and own staged handoffs as staged-handoff", () => {
    expect(
      classifyUpNextSignals(
        probs({
          undeliveredHandoff: 0.95,
          quickActionRemaining: 0.95,
        }),
      ),
    ).toBe("staged-handoff");
    expect(
      classifyUpNextSignals(
        probs({
          replyOwedToPerson: 0.88,
          quickActionRemaining: 0.96,
        }),
      ),
    ).toBe("colleague-waiting");
  });

  it("classifies paused mid-task questions as mid-task-unblock", () => {
    expect(
      classifyUpNextSignals(
        probs({
          midTaskUnblock: 0.99,
        }),
      ),
    ).toBe("mid-task-unblock");
  });

  it("gates out completed work even when single topic predicates leak", () => {
    expect(
      classifyUpNextSignals(
        probs({
          reviewingOthersWork: 0.74,
          undeliveredHandoff: 0.91,
          alreadyCompleted: 0.95,
        }),
      ),
    ).toBe("normal");
  });

  it("requires corroboration so single uncorroborated leaks stay normal", () => {
    // Stale opening PR review prompt followed by cleanup turn (QACT is low).
    expect(
      classifyUpNextSignals(
        probs({
          undeliveredHandoff: 0.7,
          activelyBroken: 0.87,
          quickActionRemaining: 0.12,
        }),
      ),
    ).toBe("normal");
    // Synthetic UI test of RequestPullRequestApproval stopped before acting (QACT is low).
    expect(
      classifyUpNextSignals(
        probs({
          reviewingOthersWork: 0.93,
          quickActionRemaining: 0.05,
          replyOwedToPerson: 0.0,
          undeliveredHandoff: 0.0,
        }),
      ),
    ).toBe("normal");
    // Synthetic UI test waiting on card (REVW below high-confidence 0.90 and RPLY low).
    expect(
      classifyUpNextSignals(
        probs({
          reviewingOthersWork: 0.8,
          quickActionRemaining: 0.92,
          replyOwedToPerson: 0.04,
          undeliveredHandoff: 0.14,
        }),
      ),
    ).toBe("normal");
  });
});

describe("deriveProtectionTier", () => {
  const activeColleague = stored({
    reviewingOthersWork: 1,
    replyOwedToPerson: 0.9,
    quickActionRemaining: 0.95,
  });

  it("returns normal for running, stale-revision, dismissed, or expired turns", () => {
    expect(
      deriveProtectionTier(
        activeColleague,
        { latestAttentionAt: 1_000, status: "active" },
        2_000,
      ),
    ).toBe("normal");
    expect(
      deriveProtectionTier(
        activeColleague,
        { latestAttentionAt: 2_000, status: "idle" },
        3_000,
      ),
    ).toBe("normal");
    expect(
      deriveProtectionTier(
        { ...activeColleague, dismissedRevision: 1_000 },
        { latestAttentionAt: 1_000, status: "idle" },
        2_000,
      ),
    ).toBe("normal");
    expect(
      deriveProtectionTier(
        activeColleague,
        { latestAttentionAt: 1_000, status: "idle" },
        1_000 + UP_NEXT_PROTECTION_STALE_AFTER_MS + 1,
      ),
    ).toBe("normal");
  });

  it("stays active right up to the 7-day staleness boundary", () => {
    expect(
      deriveProtectionTier(
        activeColleague,
        { latestAttentionAt: 1_000, status: "idle" },
        1_000 + UP_NEXT_PROTECTION_STALE_AFTER_MS,
      ),
    ).toBe("colleague-waiting");
    // A newer turn clears an earlier dismissal.
    expect(
      deriveProtectionTier(
        { ...activeColleague, revision: 5_000, dismissedRevision: 1_000 },
        { latestAttentionAt: 5_000, status: "idle" },
        6_000,
      ),
    ).toBe("colleague-waiting");
  });
});

describe("isEscalatedProtection", () => {
  it("applies 15m escalation delay for colleague-waiting and 30m for staged-handoff/mid-task-unblock", () => {
    const start = 10 * DAY_MS;
    expect(
      isEscalatedProtection(
        "colleague-waiting",
        start,
        start + UP_NEXT_ESCALATION_MS["colleague-waiting"] - 1,
      ),
    ).toBe(false);
    expect(
      isEscalatedProtection(
        "colleague-waiting",
        start,
        start + UP_NEXT_ESCALATION_MS["colleague-waiting"],
      ),
    ).toBe(true);
    expect(
      isEscalatedProtection(
        "staged-handoff",
        start,
        start + UP_NEXT_ESCALATION_MS["colleague-waiting"],
      ),
    ).toBe(false);
    expect(
      isEscalatedProtection(
        "staged-handoff",
        start,
        start + UP_NEXT_ESCALATION_MS["staged-handoff"],
      ),
    ).toBe(true);
    expect(isEscalatedProtection("normal", start, start + DAY_MS)).toBe(false);
  });
});

describe("upNextSignalsState", () => {
  it("separates threadContext from latestTurn and redacts secrets", () => {
    const state = upNextSignalsState({
      title: "Reviewing secret scrubbing",
      workstream: "GitHub",
      turnState: "complete",
      requests: [
        {
          text: "Review PR with key sk-proj-1234567890abcdefghij",
          initial: true,
        },
        { text: "Untrack the PR now", initial: false },
      ],
      goal: "Verify secret scrubbing changes",
      digest: "Reviewed PR and untracked it",
      lastAssistantText: "Untracked the PR.",
      report: {
        state: "complete",
        headline: "Untracked PR",
        latest: ["Confirmed untracked"],
      },
    });
    expect(state.userRequestCount).toBe(2);
    const ctx = state.threadContext as Record<string, unknown>;
    const latest = state.latestTurn as Record<string, unknown>;
    expect(String(ctx.openingRequest)).not.toContain("sk-proj-1234567890");
    expect(latest.recentRequests).toEqual(["Untrack the PR now"]);
    expect(latest.lastAssistantMessage).toBe("Untracked the PR.");
    expect(String(latest.agentReport)).toContain("Untracked PR");
  });
});
