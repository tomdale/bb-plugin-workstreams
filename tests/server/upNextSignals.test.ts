import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeWorld } from "./fake-bb.ts";
import {
  UP_NEXT_PREDICATES,
  UP_NEXT_SIGNAL_MODEL,
  type StoredUpNextSignals,
  type UpNextSignalProbs,
} from "../../src/domain/upNextSignals.ts";
import { hostContract } from "../../src/server/inference/contract.ts";
import { gatewaySystemOne } from "../../src/server/inference/gateway.ts";
import { streamDeckSnapshot } from "../../src/server/streamDeck.ts";
import { DAY_MS } from "../../src/domain/project.ts";
import { DEFAULT_SNOOZE_PREFS } from "../../src/domain/snooze.ts";
import { parsePrefs } from "../../src/domain/prefs.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;

afterEach(async () => {
  vi.unstubAllGlobals();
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

  it("persists refused predicates as 0 and records refused keys in the trace without retrying", async () => {
    world = await fakeWorld({
      prefs: { advanced: { debugRecord: true } },
      classifySystemOne: async () => ({
        probabilities: { ...zeros, alreadyCompleted: 0.97 },
        refused: ["reviewingOthersWork"],
        usage: { input: 2_778, output: 0, cost: 0.0003778 },
      }),
    });
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const thread = world.addThread("t_refusal", {
      title: "Summarizing project design notes",
      status: "idle",
      latestAttentionAt: 10_000,
    });
    world.converse(thread.id, ["Summarize threads"], "Summary complete.");

    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread,
      lastAssistantText: "Summary complete.",
    });
    await settle(5_500);

    expect(world.systemOneCalls).toHaveLength(1);
    const snapshot = (await world.harness.behavior.callRpc("state", null)) as {
      upNextSignals: Record<string, StoredUpNextSignals>;
    };
    const stored = snapshot.upNextSignals[thread.id];
    expect(stored).toBeDefined();
    expect(stored!.probs.reviewingOthersWork).toBe(0);
    expect(stored!.probs.alreadyCompleted).toBe(0.97);

    const { trace } = (await world.harness.behavior.callRpc("trace", {
      id: stored!.traceId,
    })) as {
      trace: { status: string; outcome: { refused?: string[] } } | null;
    };
    expect(trace?.status).toBe("ok");
    expect(trace?.outcome.refused).toEqual(["reviewingOthersWork"]);

    const usage = (await world.harness.behavior.callRpc("usage", {
      range: "24h",
    })) as {
      bySource: {
        key: string;
        calls: number;
        failed: number;
        unmetered: number;
        inputTokens: number;
        cost: number;
      }[];
    };
    const row = usage.bySource.find((entry) => entry.key === "up-next-signals");
    expect(row).toMatchObject({
      calls: 1,
      failed: 0,
      unmetered: 0,
      inputTokens: 2_778,
      cost: 0.0003778,
    });

    // Periodic reconciles must not re-run a classified revision.
    await settle(5 * 60_000);
    expect(world.systemOneCalls).toHaveLength(1);
  });

  it("records reported usage and marks the trace invalid when System One returns parseError", async () => {
    world = await fakeWorld({
      prefs: { advanced: { debugRecord: true } },
      classifySystemOne: async () => ({
        probabilities: {},
        usage: { input: 2_778, output: 0, cost: 0.0003778 },
        parseError:
          "AI Gateway System One omitted answer for reviewingOthersWork.",
      }),
    });
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const thread = world.addThread("t_parse_err", {
      title: "Malformed System One answer",
      status: "idle",
      latestAttentionAt: 10_000,
    });
    world.converse(thread.id, ["Check status"], "Done.");

    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread,
      lastAssistantText: "Done.",
    });
    await settle(5_500);

    expect(world.systemOneCalls).toHaveLength(1);
    const snapshot = (await world.harness.behavior.callRpc("state", null)) as {
      upNextSignals: Record<string, StoredUpNextSignals>;
    };
    expect(snapshot.upNextSignals[thread.id]).toBeUndefined();

    const usage = (await world.harness.behavior.callRpc("usage", {
      range: "24h",
    })) as {
      bySource: {
        key: string;
        calls: number;
        failed: number;
        unmetered: number;
        inputTokens: number;
        cost: number;
      }[];
    };
    const row = usage.bySource.find((entry) => entry.key === "up-next-signals");
    expect(row).toMatchObject({
      calls: 1,
      failed: 1,
      unmetered: 0,
      inputTokens: 2_778,
      cost: 0.0003778,
    });

    const { traces } = (await world.harness.behavior.callRpc("traces", {
      kind: "up-next-signals",
      link: { kind: "thread", ref: thread.id },
    })) as {
      traces: { id: string; status: string; error: string | null }[];
    };
    expect(traces).toHaveLength(1);
    expect(traces[0]?.status).toBe("invalid");
    expect(traces[0]?.error).toContain(
      "omitted answer for reviewingOthersWork",
    );
  });

  it("caps retries per revision with exponential backoff and retries again on a new revision", async () => {
    let shouldFail = true;
    world = await fakeWorld({
      classifySystemOne: async () => {
        if (shouldFail) throw new Error("upstream 502");
        return {
          probabilities: colleagueProbs,
          usage: { input: 300, output: 0, cost: 0.0003 },
        };
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const now = Date.now();
    const thread = world.addThread("t_retry", {
      title: "Flaky System One thread",
      status: "idle",
      latestAttentionAt: now,
    });
    const bystander = world.addThread("t_bystander", {
      title: "Bystander",
      status: "active",
      latestAttentionAt: now,
    });
    world.converse(thread.id, ["Review PR"], "Drafted review.");
    const triggerCatchUp = async () => {
      await world!.harness.behavior.emitThreadEvent("thread.unarchived", {
        thread: bystander,
      });
      // Reconcile debounce (1.5s) + catchUp schedule delay (1s).
      await settle(3_000);
    };

    // Attempt 1 after initial 5s idle debounce.
    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread,
      lastAssistantText: "Drafted review.",
    });
    await settle(5_500);
    expect(world.systemOneCalls).toHaveLength(1);

    // Re-emitting idle or catching up within the 60s first backoff must not retry.
    await settle(30_000);
    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread,
      lastAssistantText: "Drafted review.",
    });
    await settle(5_500);
    await triggerCatchUp();
    expect(world.systemOneCalls).toHaveLength(1);

    // Past the 60s backoff, reconcile catchUp runs attempt 2.
    await settle(30_000);
    await triggerCatchUp();
    expect(world.systemOneCalls).toHaveLength(2);

    // Second backoff is 120s: 60s later reconcile catchUp must still skip it.
    await settle(60_000);
    await triggerCatchUp();
    expect(world.systemOneCalls).toHaveLength(2);

    // Past 120s from attempt 2, reconcile catchUp runs attempt 3 (the cap).
    await settle(65_000);
    await triggerCatchUp();
    expect(world.systemOneCalls).toHaveLength(3);

    // Further reconciles over 10+ minutes must never retry the same revision.
    for (let i = 0; i < 10; i++) {
      await settle(60_000);
      await triggerCatchUp();
    }
    expect(world.systemOneCalls).toHaveLength(3);

    // A new revision clears the cap and succeeds.
    shouldFail = false;
    thread.latestAttentionAt = Date.now();
    await world.harness.behavior.emitThreadEvent("thread.idle", {
      thread,
      lastAssistantText: "Updated review.",
    });
    await settle(5_500);
    expect(world.systemOneCalls).toHaveLength(4);

    const snapshot = (await world.harness.behavior.callRpc("state", null)) as {
      upNextSignals: Record<string, StoredUpNextSignals>;
    };
    expect(snapshot.upNextSignals[thread.id]?.probs.reviewingOthersWork).toBe(
      0.99,
    );
  });
});

describe("gatewaySystemOne", () => {
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  it("maps refused predicates to 0, keeps valid probabilities, and reports usage", async () => {
    const answers = Object.fromEntries(
      Object.keys(UP_NEXT_PREDICATES).map((key) => [
        key,
        key === "reviewingOthersWork"
          ? { type: "refusal" }
          : { type: "noul", noul: key === "alreadyCompleted" ? 0.97 : 0.1 },
      ]),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          answers,
          usage: { input_tokens: 2_778, output_tokens: 0 },
          provider_metadata: {
            gateway: { cost: "0.0002778", gatewayCost: "0.0003778" },
          },
        }),
      ),
    );

    const result = await gatewaySystemOne({
      model: UP_NEXT_SIGNAL_MODEL,
      state: { title: "Summarizing project design notes" },
      questions: UP_NEXT_PREDICATES,
      apiKey: "test-key",
    });

    expect(result.parseError).toBeUndefined();
    expect(result.refused).toEqual(["reviewingOthersWork"]);
    expect(result.probabilities.reviewingOthersWork).toBe(0);
    expect(result.probabilities.alreadyCompleted).toBe(0.97);
    expect(result.usage).toEqual({
      input: 2_778,
      output: 0,
      cost: 0.0003778,
    });
    expect(() =>
      hostContract.classifySystemOne.output.parse(result),
    ).not.toThrow();
  });

  it("preserves reported usage and returns parseError on malformed or missing answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          answers: {
            reviewingOthersWork: { type: "unknown_variant" },
          },
          usage: { input_tokens: 1_900, output_tokens: 0 },
          provider_metadata: {
            gateway: { gatewayCost: "0.00029" },
          },
        }),
      ),
    );

    const invalid = await gatewaySystemOne({
      model: UP_NEXT_SIGNAL_MODEL,
      state: { title: "Test" },
      questions: UP_NEXT_PREDICATES,
      apiKey: "test-key",
    });

    expect(invalid.probabilities).toEqual({});
    expect(invalid.parseError).toContain("reviewingOthersWork");
    expect(invalid.usage).toEqual({
      input: 1_900,
      output: 0,
      cost: 0.00029,
    });
    expect(() =>
      hostContract.classifySystemOne.output.parse(invalid),
    ).not.toThrow();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          answers: {},
          usage: { input_tokens: 1_500, output_tokens: 0 },
          provider_metadata: {
            gateway: { cost: "0.00015" },
          },
        }),
      ),
    );

    const omitted = await gatewaySystemOne({
      model: UP_NEXT_SIGNAL_MODEL,
      state: { title: "Test" },
      questions: UP_NEXT_PREDICATES,
      apiKey: "test-key",
    });

    expect(omitted.probabilities).toEqual({});
    expect(omitted.parseError).toContain("omitted answer");
    expect(omitted.usage).toEqual({
      input: 1_500,
      output: 0,
      cost: 0.00015,
    });
    expect(() =>
      hostContract.classifySystemOne.output.parse(omitted),
    ).not.toThrow();
  });
});
