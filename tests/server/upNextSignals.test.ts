import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeWorld } from "./fake-bb.ts";
import {
  UP_NEXT_SIGNAL_MODEL,
  type StoredUpNextSignals,
  type UpNextSignalProbs,
} from "../../src/domain/upNextSignals.ts";
import { streamDeckSnapshot } from "../../src/server/streamDeck.ts";
import { DAY_MS } from "../../src/domain/project.ts";
import { DEFAULT_SNOOZE_PREFS } from "../../src/domain/snooze.ts";
import { parsePrefs } from "../../src/domain/prefs.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;

afterEach(async () => {
  vi.useRealTimers();
  await world?.harness.lifecycle.dispose();
  world = null;
});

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

const colleagueProbs: UpNextSignalProbs = {
  ...zeros,
  reviewingOthersWork: 0.99,
  replyOwedToPerson: 0.9,
  undeliveredHandoff: 0.96,
  quickActionRemaining: 0.95,
};

const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("UpNextSignalsRunner", () => {
  it("evaluates finished turns via System One, records usage and trace, and supports per-revision dismiss", async () => {
    world = await fakeWorld({
      classifySystemOne: async () => ({
        probabilities: colleagueProbs,
        usage: { input: 420, output: 0, cost: 0.00035 },
      }),
    });
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const thread = world.addThread("t_rev", {
      title: "Reviewing secret scrubbing",
      status: "idle",
      latestAttentionAt: 10_000,
    });
    world.converse(
      thread.id,
      ["Review teammate PR #42 for secret scrubbing"],
      "Drafted Request Changes review; awaiting your confirmation to post.",
    );

    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread,
      lastAssistantText:
        "Drafted Request Changes review; awaiting your confirmation to post.",
    });
    await settle(5_500);

    expect(world.systemOneCalls).toHaveLength(1);
    const snapshot = (await world.harness.behavior.callRpc("state", null)) as {
      upNextSignals: Record<string, StoredUpNextSignals>;
    };
    const stored = snapshot.upNextSignals[thread.id];
    expect(stored).toBeDefined();
    expect(stored!.model).toBe(UP_NEXT_SIGNAL_MODEL);
    expect(stored!.revision).toBe(10_000);
    expect(stored!.probs.reviewingOthersWork).toBe(0.99);
    expect(stored!.traceId).toBeTruthy();

    // Usage row recorded under source "up-next-signals".
    const usage = (await world.harness.behavior.callRpc("usage", {
      range: "24h",
    })) as {
      bySource: { key: string; calls: number }[];
    };
    expect(
      usage.bySource.some(
        (row) => row.key === "up-next-signals" && row.calls === 1,
      ),
    ).toBe(true);

    // Dismissing marks dismissedRevision and persists across state reads.
    const dismissed = (await world.harness.behavior.callRpc(
      "dismissUpNextProtection",
      { threadId: thread.id, revision: 10_000 },
    )) as { ok: boolean };
    expect(dismissed.ok).toBe(true);
    const afterDismiss = (await world.harness.behavior.callRpc(
      "state",
      null,
    )) as {
      upNextSignals: Record<string, StoredUpNextSignals>;
    };
    expect(afterDismiss.upNextSignals[thread.id]?.dismissedRevision).toBe(
      10_000,
    );
  });

  it("defers on a reached spend cap without storing signals and resumes when lifted", async () => {
    world = await fakeWorld({
      prefs: {
        usage: {
          hourCallsCap: 1,
          hourSpendCap: null,
          daySpendCap: null,
        },
      },
      classifySystemOne: async () => ({
        probabilities: colleagueProbs,
        usage: { input: 300, output: 0, cost: 0.0003 },
      }),
    });
    vi.useFakeTimers({ shouldAdvanceTime: false });
    // Exhaust the 1-call cap with a first thread's turn-end + signals, or set cap=1 and burn via start.
    const t1 = world.addThread("t_cap1", {
      title: "First thread",
      status: "idle",
      latestAttentionAt: 10_000,
    });
    world.converse(t1.id, ["First task"], "Finished first task.");
    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread: t1,
      lastAssistantText: "Finished first task.",
    });
    await settle(5_500);

    // Now the 1-call cap is reached; a second thread must not spend until resumed.
    const callsBefore = world.systemOneCalls.length;
    const t2 = world.addThread("t_cap2", {
      title: "Reviewing teammate PR",
      status: "idle",
      latestAttentionAt: 20_000,
    });
    world.converse(t2.id, ["Review teammate PR"], "Drafted review.");
    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread: t2,
      lastAssistantText: "Drafted review.",
    });
    await settle(5_500);

    expect(world.systemOneCalls.length).toBe(callsBefore);
    const cappedState = (await world.harness.behavior.callRpc(
      "state",
      null,
    )) as {
      upNextSignals: Record<string, StoredUpNextSignals>;
    };
    expect(cappedState.upNextSignals[t2.id]).toBeUndefined();

    // Resuming usage lifts the cap and runs deferred System One classification.
    await world.harness.behavior.callRpc("usageResume", null);
    await settle(1_000);
    const resumedState = (await world.harness.behavior.callRpc(
      "state",
      null,
    )) as {
      upNextSignals: Record<string, StoredUpNextSignals>;
    };
    expect(resumedState.upNextSignals[t2.id]?.probs.reviewingOthersWork).toBe(
      0.99,
    );
  });

  it("shares protected Up Next ranking with Stream Deck snapshots", () => {
    const base = 100 * DAY_MS;
    const MIN = 60_000;
    const now = base + 20 * MIN;
    const snap = streamDeckSnapshot({
      threads: [
        {
          id: "t_rev",
          title: "Reviewing secret scrubbing",
          ownTitle: "Reviewing secret scrubbing",
          status: "idle",
          isUnread: false,
          isArchived: false,
          isHidden: false,
          isPinned: false,
          hasPendingInteraction: false,
          sectionId: "sec_1",
          parentThreadId: null,
          sourceThreadId: null,
          latestAttentionAt: base,
          createdAt: base,
          projectId: "p1",
          environmentId: null,
          runtimeStatus: "idle",
          queuedWork: "none",
          busy: false,
        },
        {
          id: "t_new",
          title: "Unifying thread actions",
          ownTitle: "Unifying thread actions",
          status: "idle",
          isUnread: true,
          isArchived: false,
          isHidden: false,
          isPinned: false,
          hasPendingInteraction: false,
          sectionId: "sec_1",
          parentThreadId: null,
          sourceThreadId: null,
          latestAttentionAt: base + 18 * MIN,
          createdAt: base,
          projectId: "p1",
          environmentId: null,
          runtimeStatus: "idle",
          queuedWork: "none",
          busy: false,
        },
      ],
      sections: [{ id: "sec_1", name: "GitHub" }],
      analysis: {},
      upNextSignals: {
        t_rev: {
          probs: colleagueProbs,
          revision: base,
          at: base + 5_000,
          model: UP_NEXT_SIGNAL_MODEL,
          traceId: "tr_1",
        },
      },
      recaps: {},
      order: { workstreams: [], threads: {}, focused: [] },
      snoozes: {},
      upNext: parsePrefs({}).upNext,
      groups: {},
      colors: {},
      now,
    });
    expect(snap.rows.map((item) => item.id)).toEqual(["t_rev", "t_new"]);
    expect(DEFAULT_SNOOZE_PREFS.default).toBeTruthy();
  });
});
