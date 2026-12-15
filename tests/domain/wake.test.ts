import { describe, expect, it } from "vitest";
import {
  DEFAULT_WAKE_EVENTS,
  ERROR_SETTLE_MS,
  STALL_THRESHOLD_MS,
  failedAfter,
  isStalled,
  pullRequestEvent,
  turnOutcome,
  wakeEvent,
  wakesOnEvents,
  type WakeThread,
} from "../../src/domain/wake.ts";

const AT = 10_000;
const thread = (overrides: Partial<WakeThread> = {}): WakeThread => ({
  id: "t",
  status: "idle",
  hasPendingInteraction: false,
  latestAttentionAt: AT - 1,
  queued: false,
  busy: false,
  work: null,
  ...overrides,
});
const snooze = { until: null, attentionAt: AT - 1, at: AT };

describe("wakesOnEvents", () => {
  it("is always on for On update, and opt-in for a timed snooze", () => {
    expect(wakesOnEvents({ ...snooze, until: null })).toBe(true);
    expect(wakesOnEvents({ ...snooze, until: AT + 1 })).toBe(false);
    expect(wakesOnEvents({ ...snooze, until: AT + 1, events: true })).toBe(
      true,
    );
  });
});

describe("turnOutcome", () => {
  it("names a turn that ended after the snooze by how it ended", () => {
    const ended = { latestAttentionAt: AT + 5 };
    expect(turnOutcome(thread({ ...ended, work: "needs-input" }), AT)).toBe(
      "needs-input",
    );
    expect(turnOutcome(thread({ ...ended, work: "complete" }), AT)).toBe(
      "complete",
    );
  });

  it("raises a blocked turn's own event", () => {
    const ended = { latestAttentionAt: AT + 5 };
    expect(turnOutcome(thread({ ...ended, work: "blocked" }), AT)).toBe(
      "blocked",
    );
  });

  it("ignores turns still waiting, unknown, running, or from before", () => {
    const ended = { latestAttentionAt: AT + 5 };
    expect(turnOutcome(thread({ ...ended, work: "waiting" }), AT)).toBe(null);
    expect(turnOutcome(thread({ ...ended, work: null }), AT)).toBe(null);
    expect(
      turnOutcome(thread({ ...ended, status: "active", work: "complete" }), AT),
    ).toBe(null);
    expect(turnOutcome(thread({ work: "complete" }), AT)).toBe(null);
  });
});

describe("failedAfter", () => {
  const failed = thread({ status: "error", failedAt: AT + 1 });

  it("waits out the retry delay, then counts a failure after the snooze", () => {
    expect(failedAfter(failed, AT, AT + 1 + ERROR_SETTLE_MS - 1)).toBe(false);
    expect(failedAfter(failed, AT, AT + 1 + ERROR_SETTLE_MS)).toBe(true);
  });

  it("stays asleep while a retry is queued, or for an older failure", () => {
    const now = AT + 10 * ERROR_SETTLE_MS;
    expect(failedAfter({ ...failed, queued: true }, AT, now)).toBe(false);
    expect(failedAfter({ ...failed, failedAt: AT - 1 }, AT, now)).toBe(false);
  });

  it("reads attention when the server didn't see the failure", () => {
    const unseen = thread({ status: "error", latestAttentionAt: AT + 1 });
    expect(failedAfter(unseen, AT, AT + 2)).toBe(true);
    expect(failedAfter({ ...unseen, latestAttentionAt: AT }, AT, AT + 2)).toBe(
      false,
    );
  });
});

describe("isStalled", () => {
  const parent = thread({ id: "parent", work: "waiting" });
  const failedChild = thread({
    id: "d",
    status: "error",
    failedAt: AT + 1,
  });

  it("holds when a child thread failed after the snooze and nothing moves", () => {
    expect(isStalled(parent, [failedChild], AT)).toBe(true);
  });

  it("doesn't hold while anything runs, queues, or asks the user", () => {
    for (const change of [
      { status: "active" },
      { busy: true },
      { queued: true },
      { hasPendingInteraction: true },
    ] as const) {
      expect(isStalled({ ...parent, ...change }, [failedChild], AT)).toBe(
        false,
      );
      expect(
        isStalled(parent, [failedChild, thread({ id: "e", ...change })], AT),
      ).toBe(false);
    }
  });

  it("doesn't hold when the parent thread's turn already wakes it, or the failure is old", () => {
    expect(isStalled({ ...parent, work: "complete" }, [failedChild], AT)).toBe(
      false,
    );
    expect(isStalled(parent, [{ ...failedChild, failedAt: AT - 1 }], AT)).toBe(
      false,
    );
    expect(isStalled(parent, [thread({ id: "d" })], AT)).toBe(false);
  });
});

describe("pullRequestEvent", () => {
  it("wakes only on a change into feedback or a merge-ready state", () => {
    expect(pullRequestEvent("checks_pending", "checks_failed")).toBe(
      "checks-failed",
    );
    expect(pullRequestEvent("none", "changes_requested")).toBe(
      "changes-requested",
    );
    expect(pullRequestEvent(null, "ready_to_merge")).toBe("ready-to-merge");
    expect(pullRequestEvent("checks_failed", "checks_failed")).toBe(null);
    expect(pullRequestEvent("checks_failed", "checks_pending")).toBe(null);
    expect(pullRequestEvent("ready_to_merge", "merged")).toBe(null);
    expect(pullRequestEvent("none", "conflicts")).toBe(null);
    expect(pullRequestEvent("none", null)).toBe(null);
  });
});

describe("wakeEvent", () => {
  const facts = { snooze, thread: thread(), children: [], now: AT + 1 };

  it("names the first enabled event, in settings order", () => {
    const completed = thread({ latestAttentionAt: AT + 1, work: "complete" });
    expect(
      wakeEvent({ ...facts, thread: completed }, DEFAULT_WAKE_EVENTS),
    ).toBe("complete");
    expect(
      wakeEvent(
        { ...facts, thread: completed },
        { ...DEFAULT_WAKE_EVENTS, complete: false },
      ),
    ).toBe(null);
  });

  it("wakes for a child thread that needs the user, but not one that's done", () => {
    const child = (work: WakeThread["work"]) =>
      thread({ id: "d", latestAttentionAt: AT + 1, work });
    expect(
      wakeEvent(
        { ...facts, children: [child("blocked")] },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe("child-needs-input");
    expect(
      wakeEvent(
        { ...facts, children: [child("needs-input")] },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe("child-needs-input");
    expect(
      wakeEvent(
        { ...facts, children: [child("complete")] },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe(null);
  });

  it("wakes on lasting conditions only once they began after the snooze and outlast the threshold", () => {
    const later = AT + STALL_THRESHOLD_MS;
    expect(
      wakeEvent({ ...facts, sendFailedSince: AT + 1 }, DEFAULT_WAKE_EVENTS),
    ).toBe("send-failed");
    expect(
      wakeEvent({ ...facts, sendFailedSince: -Infinity }, DEFAULT_WAKE_EVENTS),
    ).toBe(null);
    expect(
      wakeEvent(
        { ...facts, hostWaitingSince: AT, now: later - 1 },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe(null);
    expect(
      wakeEvent(
        { ...facts, hostWaitingSince: AT, now: later },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe("host-stalled");
    expect(
      wakeEvent(
        { ...facts, hostWaitingSince: AT - 1, now: later },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe(null);
    expect(
      wakeEvent(
        { ...facts, stalledSince: AT + 1, now: AT + 1 + STALL_THRESHOLD_MS },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe("child-stalled");
  });

  it("skips the snoozing turn outcome while setDuringTurn or turnSince holds", () => {
    const completed = thread({ latestAttentionAt: AT + 50, work: "complete" });
    expect(
      wakeEvent(
        {
          ...facts,
          snooze: { ...snooze, setDuringTurn: true },
          thread: completed,
        },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe(null);
    expect(
      wakeEvent(
        {
          ...facts,
          snooze: { ...snooze, turnSince: AT + 50 },
          thread: completed,
        },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe(null);
    expect(
      wakeEvent(
        {
          ...facts,
          snooze: { ...snooze, turnSince: AT + 50 },
          thread: thread({ latestAttentionAt: AT + 51, work: "complete" }),
        },
        DEFAULT_WAKE_EVENTS,
      ),
    ).toBe("complete");
  });
});
