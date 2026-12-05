import { describe, expect, it, vi } from "vitest";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { DAY_MS } from "../../src/domain/project.ts";
import {
  UP_NEXT_ESCALATION_MS,
  UP_NEXT_SIGNAL_MODEL,
  type StoredUpNextSignals,
} from "../../src/domain/upNextSignals.ts";
import { ProjectionStore } from "../../src/app/sharedProjection.ts";
import { rowDetail } from "../../src/app/sidebar/presentation.ts";
import { dismissUpNextProtectionThreadAction } from "../../src/app/thread/threadActions.ts";

const base = 100 * DAY_MS;

function makeThread(
  overrides: Partial<PluginSidebarThread> = {},
): PluginSidebarThread {
  return {
    id: "t_rev",
    title: "Reviewing secret scrubbing",
    displayTitle: "Reviewing secret scrubbing",
    status: "idle",
    indicator: "none",
    isUnread: false,
    isArchived: false,
    isHidden: false,
    isPinned: false,
    hasPendingInteraction: false,
    sectionId: "sec_a",
    parentThreadId: null,
    latestAttentionAt: base,
    updatedAt: base,
    createdAt: base,
    projectId: "p1",
    environmentId: null,
    ...overrides,
  } as PluginSidebarThread;
}

const colleagueSignal: StoredUpNextSignals = {
  probs: {
    reviewingOthersWork: 1,
    replyOwedToPerson: 0.9,
    undeliveredHandoff: 0.97,
    activelyBroken: 0,
    quickActionRemaining: 0.96,
    midTaskUnblock: 0,
    alreadyCompleted: 0,
    exploratoryOrIterative: 0,
  },
  revision: base,
  at: base + 1_000,
  model: UP_NEXT_SIGNAL_MODEL,
  traceId: "tr_1",
};

describe("Up Next handoff protection UI helpers", () => {
  it("shows a concise protection reason on a read protected Up Next row", () => {
    const readThread = makeThread({ isUnread: false });
    expect(
      rowDetail(readThread, { kind: "none" }, null, "colleague-waiting"),
    ).toBe("Waiting on your review");
    expect(
      rowDetail(readThread, { kind: "none" }, null, "staged-handoff"),
    ).toBe("Ready to send");

    // Unread rows keep their normal recap/ask detail.
    const unreadThread = makeThread({ isUnread: true });
    expect(
      rowDetail(
        unreadThread,
        {
          kind: "current",
          reported: true,
          analysis: {
            recap: "Drafted Request Changes review",
            state: "complete",
            ask: null,
            title: null,
            revision: base,
            at: base,
            model: "agent",
          },
        },
        null,
        "colleague-waiting",
      ),
    ).toBe("Drafted Request Changes review");
  });

  it("offers Dismiss from Up Next only when protection is enabled and active", () => {
    const thread = makeThread();
    const dismiss = vi.fn(async () => undefined);
    const listed = new Map([[thread.id, thread]]);
    const signals = { [thread.id]: colleagueSignal };

    const action = dismissUpNextProtectionThreadAction(
      thread,
      { protectWaiting: true, signals, listed, dismiss },
      base + 60_000,
    );
    expect(action?.label).toBe("Dismiss from Up Next");
    action?.run?.({} as never);
    expect(dismiss).toHaveBeenCalledWith(thread.id, base);

    // Hidden when feature toggle is off or already dismissed for this revision.
    expect(
      dismissUpNextProtectionThreadAction(
        thread,
        { protectWaiting: false, signals, listed, dismiss },
        base + 60_000,
      ),
    ).toBeNull();
    expect(
      dismissUpNextProtectionThreadAction(
        thread,
        {
          protectWaiting: true,
          signals: {
            [thread.id]: { ...colleagueSignal, dismissedRevision: base },
          },
          listed,
          dismiss,
        },
        base + 60_000,
      ),
    ).toBeNull();
  });

  it("schedules the shared projection deadline at the 15m escalation boundary", () => {
    vi.useFakeTimers();
    try {
      const now = base + 5 * 60_000;
      vi.setSystemTime(now);
      const store = new ProjectionStore();
      const thread = makeThread();
      const derived = store.read({
        threads: [thread],
        sections: [{ id: "sec_a", name: "GitHub" }],
        analysis: {},
        upNextSignals: { [thread.id]: colleagueSignal },
        protectWaiting: true,
        recaps: {},
        order: { workstreams: [], threads: {}, focused: [] },
        snoozes: {},
      });
      expect(derived.deadline).toBe(
        base + UP_NEXT_ESCALATION_MS["colleague-waiting"],
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
