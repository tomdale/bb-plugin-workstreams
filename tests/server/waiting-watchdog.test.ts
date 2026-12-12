import { afterEach, describe, expect, it, vi } from "vitest";
import {
  makeMessageDispatchHookContext,
  makePluginAgentConfigurationContext,
} from "@get-bb/plugin-sdk/testing";
import type { PullRequestRead } from "../../src/domain/pullRequests.ts";
import { RECAP_TOOL } from "../../src/domain/recap.ts";
import { MAX_WATCHDOG_EXTENSIONS } from "../../src/domain/waitingWatchdog.ts";
import { openDatabase } from "../../src/server/db.ts";
import plugin from "../../src/server/index.ts";
import { PullRequestStore } from "../../src/server/pullRequests/store.ts";
import { fakeWorld, type FakeCompletion } from "./fake-bb.ts";
import { READ_DETAILS, TRACKED_DETAILS } from "../domain/pull-request-read.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
const worlds: World[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.harness.lifecycle.dispose();
  vi.useRealTimers();
});

async function setup(
  options: {
    complete?: FakeCompletion;
    readPullRequests?: NonNullable<
      Parameters<typeof fakeWorld>[0]
    >["readPullRequests"];
  } = {},
) {
  const w = await fakeWorld({
    complete: options.complete,
    readPullRequests: options.readPullRequests,
  });
  worlds.push(w);
  w.addThread("t1", {
    status: "idle",
    queuedMessageCount: 0,
    createdAt: Date.now(),
  });
  await w.harness.behavior.resolveAgentConfiguration(
    makePluginAgentConfigurationContext({
      thread: { id: "t1", parentThreadId: null },
    }),
  );
  const thread = () => w.threads.get("t1")!;
  const hook = () =>
    w.harness.inspection.registrations.hooks["message.dispatch"]!;
  const idle = () =>
    w.harness.behavior.emitThreadEvent("thread.idle", {
      thread: thread(),
      lastAssistantText: "Done.",
    });
  const report = (input: Record<string, unknown>) =>
    w.harness.behavior.callAgentTool(RECAP_TOOL, input, { threadId: "t1" });
  const card = () =>
    w.harness.behavior.callRpc("recap_get", { threadId: "t1" }) as Promise<{
      recap: { id: string; state: string; headline: string } | null;
      waitingCancelled: boolean;
    }>;
  const nudges = () =>
    w.sent.filter(
      (send) =>
        (send.pluginSubmission as { data?: { waitingRecapId?: string } })?.data
          ?.waitingRecapId,
    );
  const usageRows = () =>
    openDatabase(w.bb)
      .prepare("SELECT source, status, thread_id FROM ws_usage ORDER BY rowid")
      .all() as { source: string; status: string; thread_id: string | null }[];
  return { w, thread, hook, idle, report, card, nudges, usageRows };
}

function stubThreadEvents(w: World, eventsByThread: Record<string, unknown[]>) {
  w.harness.sdk.stub("threads.events.list", async (rawArgs: unknown) => {
    const args = rawArgs as {
      threadId: string;
      types?: string[];
      order?: string;
      limit?: string;
    };
    const custom = eventsByThread[args.threadId];
    if (!custom) {
      const type = args.types?.[0];
      if (type === "turn/started" || type === "turn/completed") {
        return [
          {
            id: `e-${args.threadId}`,
            threadId: args.threadId,
            seq: type === "turn/started" ? 11 : 12,
            scope: { kind: "turn", turnId: `${args.threadId}-t1` },
            type,
            data: type === "turn/started" ? {} : { status: "completed" },
            createdAt: Date.now(),
          },
        ] as never;
      }
      return [] as never;
    }
    let filtered = custom as { type: string; seq?: number }[];
    if (args.types?.length) {
      const allowed = new Set(args.types);
      filtered = filtered.filter((ev) => allowed.has(ev.type));
    }
    const ordered = args.order === "desc" ? [...filtered].reverse() : filtered;
    const limit = args.limit ? Number(args.limit) : ordered.length;
    return ordered.slice(0, limit) as never;
  });
}

describe("server-side waiting watchdog", () => {
  it("keeps the parent asleep when awaited subagents are healthy and survives reload", async () => {
    let judgeCalls = 0;
    const s = await setup({
      complete: ({ prompt }) => {
        if (prompt.includes("<awaited_agents>")) {
          judgeCalls += 1;
          return JSON.stringify({
            verdict: "healthy",
            reason: "Worker is running test suite normally.",
            nextCheckSeconds: 20,
          });
        }
        return JSON.stringify({
          recap: "Waiting.",
          state: "waiting",
          ask: null,
          title: null,
        });
      },
    });
    vi.useFakeTimers();
    const now = Date.now();
    s.w.addThread("worker1", {
      status: "active",
      createdAt: now - 30_000,
      updatedAt: now - 5_000,
    });
    stubThreadEvents(s.w, {
      worker1: [
        {
          id: "w1",
          threadId: "worker1",
          seq: 1,
          scope: { kind: "turn", turnId: "worker1-t1" },
          type: "turn/started",
          createdAt: now - 30_000,
          data: {},
        },
        {
          id: "w2",
          threadId: "worker1",
          seq: 2,
          scope: { kind: "turn", turnId: "worker1-t1" },
          type: "item/completed",
          createdAt: now - 5_000,
          data: {
            item: {
              type: "commandExecution",
              id: "c1",
              command: "npm run typecheck",
              exitCode: 0,
            },
          },
        },
      ],
    });

    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for worker verification",
      timeout: 10,
      waitingAgents: [{ threadId: "worker1", task: "Run verification suite" }],
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(judgeCalls).toBe(1);
    expect(s.nudges()).toHaveLength(0);
    expect(
      s.usageRows().filter((r) => r.source === "waiting-watchdog"),
    ).toHaveLength(1);
    expect(
      s.usageRows().filter((r) => r.source === "waiting-check"),
    ).toHaveLength(0);

    // Reload preserves waiting_next_at (+20s) without immediately firing.
    await s.w.harness.lifecycle.reload(plugin);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.nudges()).toHaveLength(0);
  });

  it("wakes the parent with diagnosis when the judge flags a stuck subagent", async () => {
    const s = await setup({
      complete: ({ prompt }) => {
        if (prompt.includes("<awaited_agents>")) {
          return JSON.stringify({
            verdict: "needs_parent",
            reason: 'Worker has been running "find ~" for 240s.',
            nextCheckSeconds: null,
          });
        }
        return JSON.stringify({
          recap: "Waiting.",
          state: "waiting",
          ask: null,
          title: null,
        });
      },
    });
    vi.useFakeTimers();
    const now = Date.now();
    s.w.addThread("worker1", {
      status: "active",
      createdAt: now - 250_000,
      updatedAt: now - 2_000,
    });
    stubThreadEvents(s.w, {
      worker1: [
        {
          id: "w1",
          threadId: "worker1",
          seq: 1,
          scope: { kind: "turn", turnId: "worker1-t1" },
          type: "turn/started",
          createdAt: now - 250_000,
          data: {},
        },
        {
          id: "w2",
          threadId: "worker1",
          seq: 2,
          scope: { kind: "turn", turnId: "worker1-t1" },
          type: "item/started",
          createdAt: now - 240_000,
          data: {
            item: { type: "commandExecution", id: "cmd1", command: "find ~" },
          },
        },
        {
          id: "w3",
          threadId: "worker1",
          seq: 3,
          scope: { kind: "turn", turnId: "worker1-t1" },
          type: "item/commandExecution/outputDelta",
          createdAt: now - 2_000,
          data: { itemId: "cmd1", delta: "/home/dev/cache/..." },
        },
      ],
    });

    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for repo scan",
      timeout: 10,
      waitingAgents: [{ threadId: "worker1", task: "Scan repo files" }],
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.nudges()).toHaveLength(1);
    const input = s.nudges()[0]!.input as { text: string }[];
    expect(input[0]!.text).toContain(
      'Worker has been running "find ~" for 240s.',
    );
    expect(s.usageRows()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: "waiting-watchdog", status: "ok" }),
        expect.objectContaining({ source: "waiting-check", status: "ok" }),
      ]),
    );
  });

  it("wakes immediately on silent hang without calling the judge model", async () => {
    let judgeCalls = 0;
    const s = await setup({
      complete: ({ prompt }) => {
        if (prompt.includes("<awaited_agents>")) judgeCalls += 1;
        return JSON.stringify({
          verdict: "healthy",
          reason: "ok",
          nextCheckSeconds: 60,
        });
      },
    });
    vi.useFakeTimers();
    const now = Date.now();
    s.w.addThread("worker1", {
      status: "active",
      createdAt: now - 300_000,
      updatedAt: now - 200_000,
    });
    stubThreadEvents(s.w, {
      worker1: [
        {
          id: "w1",
          threadId: "worker1",
          seq: 1,
          scope: { kind: "turn", turnId: "worker1-t1" },
          type: "turn/started",
          createdAt: now - 200_000,
          data: {},
        },
      ],
    });

    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for worker",
      timeout: 10,
      waitingAgents: [{ threadId: "worker1", task: "Run script" }],
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(judgeCalls).toBe(0);
    expect(s.nudges()).toHaveLength(1);
    const input = s.nudges()[0]!.input as { text: string }[];
    expect(input[0]!.text).toContain("emitted no events for");
  });

  it("wakes after hitting the maximum silent extension ceiling", async () => {
    const s = await setup();
    vi.useFakeTimers();
    s.w.addThread("worker1", { status: "active", updatedAt: Date.now() });
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for long worker",
      timeout: 10,
      waitingAgents: [{ threadId: "worker1", task: "Long build" }],
    });
    openDatabase(s.w.bb)
      .prepare(
        "UPDATE ws_agent_recap SET waiting_checks = ? WHERE thread_id = 't1'",
      )
      .run(MAX_WATCHDOG_EXTENSIONS);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.nudges()).toHaveLength(1);
    const input = s.nudges()[0]!.input as { text: string }[];
    expect(input[0]!.text).toContain(
      `checked ${MAX_WATCHDOG_EXTENSIONS} times`,
    );
  });

  it("defers tracked PR CI waits while running and wakes immediately when checks fail", async () => {
    let prState: PullRequestRead = {
      number: 42,
      title: "Fix queue retry",
      body: "",
      state: "OPEN",
      isDraft: false,
      baseRefName: "main",
      headRefName: "fix-queue-retry",
      headRefOid: "abc123",
      additions: 10,
      deletions: 2,
      changedFiles: 1,
      mergedAt: null,
      closedAt: null,
      mergeStateStatus: "BLOCKED",
      mergeable: "MERGEABLE",
      reviewDecision: "APPROVED",
      ...READ_DETAILS,
      checks: [
        {
          id: "c1",
          name: "unit-tests",
          state: "running",
          url: null,
          startedAt: null,
          completedAt: null,
        },
      ],
    };

    const s = await setup({
      readPullRequests: ({ urls }) =>
        urls.map((url) => ({
          outcome: "found",
          url,
          pullRequest: prState,
        })),
    });
    vi.useFakeTimers();
    const db = openDatabase(s.w.bb);
    // Insert a tracked pull request for t1.
    const store = new PullRequestStore(db);
    store.put(
      {
        item: {
          id: "pr_42",
          url: "https://github.com/acme/web/pull/42",
          hostname: "github.com",
          repository: "acme/web",
          number: 42,
          title: "Fix queue retry",
          body: "",
          ...TRACKED_DETAILS,
          links: [],
          hostId: "host_1",
          status: "running",
          reason: "1 check running",
          checks: prState.checks,
          headRefName: "fix-queue-retry",
          baseRefName: "main",
          additions: 10,
          deletions: 2,
          changedFiles: 1,
          lastSuccessAt: Date.now(),
          error: null,
          expiresAt: null,
          closedAt: null,
          mergedAt: null,
        },
        nextPollAt: Date.now() + 30_000,
        failures: 0,
      },
      Date.now(),
    );
    store.link(
      "pr_42",
      { threadId: "t1", source: "explicit", role: null },
      Date.now(),
    );
    s.w.harness.sdk.stub("hosts.get", async () => ({
      id: "host_1",
      name: "local",
      status: "connected",
      lifecycle: { phase: "active" },
    }));

    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks for PR #42",
      timeout: 10,
    });

    // At 10s, PR checks are still running -> parent stays asleep!
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.nudges()).toHaveLength(0);

    // Next poll sees a check failure -> wakes parent immediately via onPullRequestChanged.
    prState = {
      ...prState,
      checks: [
        {
          id: "c1",
          name: "unit-tests",
          state: "failed",
          url: null,
          startedAt: null,
          completedAt: null,
        },
      ],
    };
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.nudges()).toHaveLength(1);
    const input = s.nudges()[0]!.input as { text: string }[];
    expect(input[0]!.text).toContain("acme/web#42 checks failed");
    expect(input[0]!.text).toContain("unit-tests");
  });

  it("wakes immediately without polling GitHub when a matched PR is already merged", async () => {
    const readPullRequests = vi.fn(() => []);
    const s = await setup({ readPullRequests });
    vi.useFakeTimers();
    const db = openDatabase(s.w.bb);
    const store = new PullRequestStore(db);
    store.put(
      {
        item: {
          id: "pr_99",
          url: "https://github.com/acme/web/pull/99",
          hostname: "github.com",
          repository: "acme/web",
          number: 99,
          title: "Already merged fix",
          body: "",
          ...TRACKED_DETAILS,
          links: [],
          hostId: "host_1",
          status: "merged",
          reason: "Merged",
          checks: [],
          headRefName: "merged-fix",
          baseRefName: "main",
          additions: 1,
          deletions: 0,
          changedFiles: 1,
          lastSuccessAt: Date.now(),
          error: null,
          expiresAt: Date.now() + 60 * 60_000,
          closedAt: null,
          mergedAt: new Date(Date.now()).toISOString(),
        },
        nextPollAt: null,
        failures: 0,
      },
      Date.now(),
    );
    store.link(
      "pr_99",
      { threadId: "t1", source: "explicit", role: null },
      Date.now(),
    );

    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks for PR #99",
      timeout: 10,
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(readPullRequests).not.toHaveBeenCalled();
    expect(s.nudges()).toHaveLength(1);
    const input = s.nudges()[0]!.input as { text: string }[];
    expect(input[0]!.text).toContain("acme/web#99 is now merged");
  });
});

describe("recap lifecycle bug fixes", () => {
  it("preserves the recap across /compact without sending anything", async () => {
    const s = await setup();
    s.w.turn("t1");
    await s.report({
      state: "complete",
      headline: "Finished audit",
      latest: ["Wrote summary."],
    });
    const before = (await s.card()).recap!;

    // User runs /compact -> onDispatch preserves recap.
    await s.hook()(
      makeMessageDispatchHookContext({
        thread: s.thread(),
        input: { text: "/compact" },
      }),
    );
    expect((await s.card()).recap?.id).toBe(before.id);

    // Compaction turn completes with thread/compacted and no agent output.
    s.w.turn("t1");
    stubThreadEvents(s.w, {
      t1: [
        {
          id: "e1",
          threadId: "t1",
          seq: 21,
          scope: { kind: "turn", turnId: "t1-t2" },
          type: "turn/started",
          createdAt: Date.now(),
          data: {},
        },
        {
          id: "e2",
          threadId: "t1",
          seq: 22,
          scope: { kind: "turn", turnId: "t1-t2" },
          type: "item/started",
          createdAt: Date.now(),
          data: { item: { type: "contextCompaction", id: "cmp1" } },
        },
        {
          id: "e3",
          threadId: "t1",
          seq: 23,
          scope: { kind: "turn", turnId: "t1-t2" },
          type: "thread/compacted",
          createdAt: Date.now(),
          data: {},
        },
        {
          id: "e4",
          threadId: "t1",
          seq: 24,
          scope: { kind: "turn", turnId: "t1-t2" },
          type: "turn/completed",
          createdAt: Date.now(),
          data: { status: "completed" },
        },
      ],
    });
    await s.idle();
    expect(s.w.sent).toHaveLength(0);
    expect((await s.card()).recap?.id).toBe(before.id);
  });

  it("cancels waiting timers when the turn is manually interrupted", async () => {
    const s = await setup();
    vi.useFakeTimers();
    s.w.turn("t1", "interrupted");
    await s.report({
      state: "waiting",
      headline: "Waiting for review worker",
      timeout: 10,
    });
    await s.idle();

    expect(await s.card()).toMatchObject({ waitingCancelled: true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.nudges()).toHaveLength(0);
  });
});

describe("waiting status check delivery", () => {
  it("retries a status check whose send failed after 5 seconds", async () => {
    const s = await setup();
    vi.useFakeTimers();
    let failing = 1;
    const sends: unknown[] = [];
    s.w.harness.sdk.stub("threads.send", async (args: unknown) => {
      sends.push(args);
      if (failing-- > 0) throw new Error("BB rejected the send");
      return {};
    });
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for the nightly benchmark",
      timeout: 10,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sends).toHaveLength(1);
    // The failed send no longer holds the check: it runs again shortly.
    await vi.advanceTimersByTimeAsync(4_000);
    expect(sends).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sends).toHaveLength(2);
    expect((await s.card()).waitingCancelled).toBe(false);
    expect(
      s.usageRows().filter((row) => row.source === "waiting-check"),
    ).toMatchObject([{ status: "failed" }, { status: "ok" }]);
  });

  it("doubles the delay between retries and cancels the wait two minutes in", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const at: number[] = [];
    s.w.harness.sdk.stub("threads.send", async () => {
      at.push(Date.now());
      throw new Error("BB rejected the send");
    });
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for the nightly benchmark",
      timeout: 10,
    });
    await vi.advanceTimersByTimeAsync(10_000 + 120_000);
    // Retries 5, 10, 20, and 40 seconds apart; the next would pass two minutes.
    expect(at.slice(1).map((t, i) => Math.round((t - at[i]!) / 1000))).toEqual([
      5, 10, 20, 40,
    ]);
    expect((await s.card()).waitingCancelled).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(at).toHaveLength(5);
  });

  it("measures the two minutes from the first failure, however long sends take", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const at: number[] = [];
    s.w.harness.sdk.stub("threads.send", async () => {
      at.push(Date.now());
      // Only the first refusal is immediate.
      if (at.length > 1) await new Promise((done) => setTimeout(done, 25_000));
      throw new Error("BB rejected the send");
    });
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for the nightly benchmark",
      timeout: 10,
    });
    await vi.advanceTimersByTimeAsync(10_000 + 5 * 60_000);
    const first = at[0]!;
    expect(at.every((t) => t - first <= 120_000)).toBe(true);
    expect(at.length).toBeGreaterThan(1);
    expect((await s.card()).waitingCancelled).toBe(true);
  });

  it("looks again when a retry comes due while the thread is briefly unavailable", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const sends: unknown[] = [];
    s.w.harness.sdk.stub("threads.send", async (args: unknown) => {
      sends.push(args);
      if (sends.length === 1) {
        // Something unrelated is queued, and stays a few seconds past the retry.
        setTimeout(() => {
          s.w.threads.set("t1", { ...s.thread(), queuedMessageCount: 1 });
        }, 1_000);
        setTimeout(() => {
          s.w.threads.set("t1", { ...s.thread(), queuedMessageCount: 0 });
        }, 8_000);
        throw new Error("BB rejected the send");
      }
      return {};
    });
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for the nightly benchmark",
      timeout: 10,
    });
    await vi.advanceTimersByTimeAsync(10_000 + 30_000);
    expect(sends).toHaveLength(2);
    expect((await s.card()).waitingCancelled).toBe(false);
  });

  it("looks again when the thread cannot be read as a retry comes due", async () => {
    const s = await setup();
    vi.useFakeTimers();
    let unreadable = false;
    const sends: unknown[] = [];
    s.w.harness.sdk.stub("threads.send", async (args: unknown) => {
      sends.push(args);
      if (sends.length === 1) {
        setTimeout(() => {
          unreadable = true;
        }, 1_000);
        setTimeout(() => {
          unreadable = false;
        }, 8_000);
        throw new Error("BB rejected the send");
      }
      return {};
    });
    s.w.harness.sdk.stub(
      "threads.get",
      async ({ threadId }: { threadId: string }) => {
        if (unreadable) throw new Error("BB is unreachable");
        return s.w.threads.get(threadId)!;
      },
    );
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for the nightly benchmark",
      timeout: 10,
    });
    await vi.advanceTimersByTimeAsync(10_000 + 30_000);
    expect(sends).toHaveLength(2);
  });

  it("leaves a status check another plugin refused after this plugin's hook passed it", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const sends: unknown[] = [];
    s.w.harness.sdk.stub(
      "threads.send",
      async (args: {
        pluginSubmission?: unknown;
        input: { text: string }[];
      }) => {
        sends.push(args);
        const text = args.input[0]!.text;
        // BB runs every plugin's hook before deciding; a later one refuses.
        expect(
          await s.hook()(
            makeMessageDispatchHookContext({
              thread: s.thread(),
              initiator: "system",
              senderThreadId: null,
              experimental_submission: args.pluginSubmission as never,
              input: {
                text,
                blocks: [
                  {
                    type: "text",
                    text,
                    visibility: "agent-only",
                    mentions: [],
                  },
                ],
              },
            }),
          ),
        ).toMatchObject({ action: "proceed" });
        throw new Error("Another plugin refused the message");
      },
    );
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for the nightly benchmark",
      timeout: 10,
    });
    await vi.advanceTimersByTimeAsync(10_000 + 5 * 60_000);
    expect(sends).toHaveLength(1);
    expect((await s.card()).recap).toBeNull();
  });
});

describe("pull request changes and the waiting watchdog", () => {
  const running = {
    id: "c1",
    name: "unit-tests",
    state: "running" as const,
    url: null,
    startedAt: null,
    completedAt: null,
  };
  const read = (
    number: number,
    overrides: Partial<PullRequestRead> = {},
  ): PullRequestRead => ({
    number,
    title: `Change ${number}`,
    body: "",
    state: "OPEN",
    isDraft: false,
    baseRefName: "main",
    headRefName: `change-${number}`,
    headRefOid: "abc123",
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    mergedAt: null,
    closedAt: null,
    mergeStateStatus: "BLOCKED",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    ...READ_DETAILS,
    checks: [running],
    ...overrides,
  });
  async function twoPullRequests() {
    const reads = new Map<number, PullRequestRead>([
      [42, read(42, { isDraft: true })],
      [7, read(7)],
    ]);
    const s = await setup({
      readPullRequests: ({ urls }) =>
        urls.map((url) => ({
          outcome: "found" as const,
          url,
          pullRequest: reads.get(Number(url.split("/").at(-1)))!,
        })),
    });
    s.w.harness.sdk.stub("hosts.get", async () => ({
      id: "host_1",
      name: "local",
      status: "connected",
      lifecycle: { phase: "active" },
    }));
    for (const number of [42, 7])
      await s.w.harness.behavior.runCli(
        ["pr", "track", `https://github.com/acme/web/pull/${number}`],
        { threadId: "t1" },
      );
    /** Changes what GitHub answers and reads it again, as tracking it again does. */
    const refresh = (number: number, next: Partial<PullRequestRead>) => {
      reads.set(number, { ...reads.get(number)!, ...next });
      return s.w.harness.behavior.runCli(
        ["pr", "track", `https://github.com/acme/web/pull/${number}`],
        { threadId: "t1" },
      );
    };
    /** Changes what GitHub answers without reading it yet. */
    const stage = (number: number, next: Partial<PullRequestRead>) => {
      reads.set(number, { ...reads.get(number)!, ...next });
    };
    return { s, refresh, stage };
  }

  it("keeps a draft whose CI is still running asleep, whatever else changes", async () => {
    const { s, refresh } = await twoPullRequests();
    vi.useFakeTimers();
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks for PR #42",
      timeout: 600,
    });
    // Another pull request changes, and the draft is read again unchanged.
    await refresh(7, { headRefOid: "def456" });
    await refresh(42, { title: "Retitled draft" });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.nudges()).toHaveLength(0);
    // At the timeout the draft's CI is still running: the parent sleeps on.
    await vi.advanceTimersByTimeAsync(600_000);
    expect(s.nudges()).toHaveLength(0);
    await refresh(42, { checks: [{ ...running, state: "failed" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.nudges()).toHaveLength(1);
    expect((s.nudges()[0]!.input as { text: string }[])[0]!.text).toContain(
      "acme/web#42 checks failed",
    );
  });

  it("does not wake early for a change to a pull request the recap does not wait on", async () => {
    const { s, refresh } = await twoPullRequests();
    vi.useFakeTimers();
    // The awaited pull request has already settled, so nothing but the
    // changed pull request's identity keeps the recap asleep.
    await refresh(42, {
      isDraft: false,
      checks: [{ ...running, state: "passed" }],
    });
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks for PR #42",
      timeout: 600,
    });
    await refresh(7, { checks: [{ ...running, state: "failed" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.nudges()).toHaveLength(0);
  });

  it("wakes for one of a thread's open pull requests merging during a CI wait", async () => {
    const { s, refresh } = await twoPullRequests();
    vi.useFakeTimers();
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting on CI",
      timeout: 600,
    });
    await refresh(7, {
      state: "MERGED",
      mergedAt: new Date().toISOString(),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.nudges()).toHaveLength(1);
    expect((s.nudges()[0]!.input as { text: string }[])[0]!.text).toContain(
      "acme/web#7 is now merged",
    );
  });

  it("leaves a watched pull request's change to its watch, sending one wake", async () => {
    const { s, refresh } = await twoPullRequests();
    vi.useFakeTimers();
    s.w.turn("t1");
    await s.w.harness.behavior.runCli(
      [
        "pr",
        "watch",
        "https://github.com/acme/web/pull/42",
        "--on",
        "checks_failed",
      ],
      { threadId: "t1" },
    );
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks for PR #42 and #7",
      timeout: 600,
    });
    await refresh(42, { checks: [{ ...running, state: "failed" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.w.sent).toHaveLength(1);
    expect(s.nudges()).toHaveLength(0);
  });

  it("sends one wake when the timer's own refresh trips a watch", async () => {
    const { s, stage } = await twoPullRequests();
    vi.useFakeTimers();
    s.w.turn("t1");
    await s.w.harness.behavior.runCli(
      [
        "pr",
        "watch",
        "https://github.com/acme/web/pull/42",
        "--on",
        "checks_failed",
      ],
      { threadId: "t1" },
    );
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks for PR #42 and #7",
      timeout: 10,
    });
    stage(42, { isDraft: false, checks: [{ ...running, state: "failed" }] });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.w.sent).toHaveLength(1);
    expect(s.nudges()).toHaveLength(0);
  });

  it("wakes for an unwatched pull request merging even when only watched ones stay open", async () => {
    const { s, refresh } = await twoPullRequests();
    vi.useFakeTimers();
    s.w.turn("t1");
    await s.w.harness.behavior.runCli(
      [
        "pr",
        "watch",
        "https://github.com/acme/web/pull/42",
        "--on",
        "checks_failed",
      ],
      { threadId: "t1" },
    );
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks",
      timeout: 600,
    });
    await refresh(7, { state: "MERGED", mergedAt: new Date().toISOString() });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.nudges()).toHaveLength(1);
    expect((s.nudges()[0]!.input as { text: string }[])[0]!.text).toContain(
      "acme/web#7 is now merged",
    );
  });

  it("waits out a refused wake's backoff however many pull request changes arrive", async () => {
    const { s, refresh } = await twoPullRequests();
    vi.useFakeTimers();
    let refuse = true;
    const sends: unknown[] = [];
    s.w.harness.sdk.stub("threads.send", async (args: unknown) => {
      sends.push(args);
      if (refuse) {
        refuse = false;
        throw new Error("BB rejected the send");
      }
      return {};
    });
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks for PR #42",
      timeout: 600,
    });
    await refresh(42, { checks: [{ ...running, state: "failed" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(sends).toHaveLength(1);
    await refresh(42, {
      checks: [
        { ...running, state: "failed" },
        { ...running, id: "c2", name: "lint", state: "failed" },
      ],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(sends).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(sends).toHaveLength(2);
  });
  it("retries a refused wake for an unwatched merge though only watched pull requests stay open", async () => {
    const { s, refresh } = await twoPullRequests();
    vi.useFakeTimers();
    let refuse = true;
    const sends: unknown[] = [];
    s.w.harness.sdk.stub("threads.send", async (args: unknown) => {
      sends.push(args);
      if (refuse) {
        refuse = false;
        throw new Error("BB rejected the send");
      }
      return {};
    });
    s.w.turn("t1");
    await s.w.harness.behavior.runCli(
      [
        "pr",
        "watch",
        "https://github.com/acme/web/pull/42",
        "--on",
        "checks_failed",
      ],
      { threadId: "t1" },
    );
    await s.report({
      state: "waiting",
      headline: "Waiting on CI checks",
      timeout: 600,
    });
    await refresh(7, { state: "MERGED", mergedAt: new Date().toISOString() });
    await vi.advanceTimersByTimeAsync(0);
    expect(sends).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(65_000);
    expect(sends).toHaveLength(2);
    expect(
      (sends[1] as { input: { text: string }[] }).input[0]!.text,
    ).toContain("acme/web#7 is now merged");
  });
});

describe("a refused status check", () => {
  /**
   * Sends run this plugin's hook (it passes), then another plugin refuses.
   * After the refusal, `threads.get` behaves as `after` says: it fails, or it
   * never answers until the plugin stops.
   */
  const passThenRefuse = (
    s: Awaited<ReturnType<typeof setup>>,
    after: "fail" | "hang" | "ok" = "ok",
    options: { hook: boolean } = { hook: true },
  ) => {
    const sends: { pluginSubmission: unknown; input: { text: string }[] }[] =
      [];
    let mode: "ok" | "fail" | "hang" = "ok";
    s.w.harness.sdk.stub(
      "threads.send",
      async (args: {
        pluginSubmission: unknown;
        input: { text: string }[];
      }) => {
        sends.push(args);
        if (options.hook) await attempt(args);
        mode = after;
        throw new Error("Another plugin refused the message");
      },
    );
    s.w.harness.sdk.stub(
      "threads.get",
      async ({
        threadId,
        signal,
      }: {
        threadId: string;
        signal?: AbortSignal;
      }) => {
        if (mode === "fail") throw new Error("BB is unreachable");
        if (mode === "hang")
          await new Promise((_, reject) =>
            signal?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            ),
          );
        return s.w.threads.get(threadId)!;
      },
    );
    const attempt = (sent: {
      pluginSubmission: unknown;
      input: { text: string }[];
    }) => {
      const text = sent.input[0]!.text;
      return s.hook()(
        makeMessageDispatchHookContext({
          thread: s.thread(),
          initiator: "system",
          senderThreadId: null,
          experimental_submission: sent.pluginSubmission as never,
          input: {
            text,
            blocks: [
              { type: "text", text, visibility: "agent-only", mentions: [] },
            ],
          },
        }),
      );
    };
    return {
      sends,
      attempt,
      reachable: () => {
        mode = "ok";
      },
    };
  };
  const report = async (s: Awaited<ReturnType<typeof setup>>) => {
    s.w.turn("t1");
    await s.report({
      state: "waiting",
      headline: "Waiting for the nightly benchmark",
      timeout: 10,
    });
  };

  it("cancels the wait visibly when the thread cannot be read after a refusal", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const bb = passThenRefuse(s, "fail", { hook: false });
    await report(s);
    await vi.advanceTimersByTimeAsync(10_000 + 3 * 60_000);
    bb.reachable();
    expect(await s.card()).toMatchObject({
      recap: { state: "waiting" },
      waitingCancelled: true,
    });
  });

  it("refuses a later attempt once the thread has moved to another turn", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const bb = passThenRefuse(s, "hang");
    await report(s);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bb.sends).toHaveLength(1);
    // BB held the message and tries again: nothing changed, so it passes.
    expect(await bb.attempt(bb.sends[0]!)).toMatchObject({ action: "proceed" });
    // A turn started without this plugin's hook (BB's Send now, say).
    s.w.turn("t1");
    expect(await bb.attempt(bb.sends[0]!)).toMatchObject({ action: "reject" });
  });

  it("retries after a restart a check refused before this plugin's hook saw it", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const bb = passThenRefuse(s, "fail", { hook: false });
    await report(s);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bb.sends).toHaveLength(1);
    bb.reachable();
    await s.w.harness.lifecycle.reload(plugin);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(s.nudges()).toHaveLength(1);
  });

  it("looks again when the thread goes idle after a queue hid whether the check was queued", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const bb = passThenRefuse(s);
    await report(s);
    // Something else is queued when the refusal is checked.
    s.w.harness.sdk.stub(
      "threads.send",
      async (args: {
        pluginSubmission: unknown;
        input: { text: string }[];
      }) => {
        bb.sends.push(args);
        if (bb.sends.length > 1) return {};
        s.w.threads.set("t1", { ...s.thread(), queuedMessageCount: 1 });
        throw new Error("Another plugin refused the message");
      },
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bb.sends).toHaveLength(1);
    s.w.threads.set("t1", { ...s.thread(), queuedMessageCount: 0 });
    await s.idle();
    await vi.advanceTimersByTimeAsync(61_000);
    const checks = bb.sends.filter(
      (send) =>
        (send.pluginSubmission as { data?: { waitingRecapId?: string } })?.data
          ?.waitingRecapId,
    );
    expect(checks).toHaveLength(2);
  });

  it("does not wake the parent when a settled worker belongs to an open or ready subagent batch", async () => {
    let judgePrompts: string[] = [];
    const s = await setup({
      complete: ({ prompt }) => {
        if (prompt.includes("<awaited_agents>")) {
          judgePrompts.push(prompt);
          return JSON.stringify({
            verdict: "healthy",
            reason: "Remaining batch member is actively working.",
            nextCheckSeconds: 30,
          });
        }
        return JSON.stringify({
          recap: "Waiting.",
          state: "waiting",
          ask: null,
          title: null,
        });
      },
    });
    vi.useFakeTimers();
    const now = Date.now();
    // worker1 is already archived (finished first in an open batch); worker2 is still active
    s.w.addThread("worker1", {
      status: "idle",
      archivedAt: now - 25_000,
      createdAt: now - 60_000,
      updatedAt: now - 25_000,
    });
    s.w.addThread("worker2", {
      status: "active",
      createdAt: now - 60_000,
      updatedAt: now - 5_000,
    });
    stubThreadEvents(s.w, {
      worker1: [],
      worker2: [
        {
          id: "w2-1",
          threadId: "worker2",
          seq: 1,
          scope: { kind: "turn", turnId: "worker2-t1" },
          type: "turn/started",
          createdAt: now - 60_000,
          data: {},
        },
        {
          id: "w2-2",
          threadId: "worker2",
          seq: 2,
          scope: { kind: "turn", turnId: "worker2-t1" },
          type: "item/completed",
          createdAt: now - 5_000,
          data: {
            item: {
              type: "toolCall",
              id: "tc-1",
              tool: "read",
              status: "completed",
            },
          },
        },
      ],
    });
    let batchState: "open" | "ready" = "open";
    s.w.harness.sdk.stub("plugins.callRpc", async () => ({
      runs: [
        {
          threadId: "worker1",
          status: "completed",
          control: "agent",
          batchId: "batch-1",
        },
        {
          threadId: "worker2",
          status: batchState === "ready" ? "completed" : "running",
          control: "agent",
          batchId: "batch-1",
        },
      ],
      batches: [{ id: "batch-1", state: batchState }],
    }));

    await s.report({
      state: "waiting",
      headline: "Waiting for review batch",
      timeout: 10,
      waitingAgents: [
        { threadId: "worker1", task: "Security review" },
        { threadId: "worker2", task: "Perf review" },
      ],
    });
    await s.idle();
    await vi.advanceTimersByTimeAsync(11_000);

    // Must stay asleep; worker1 is excluded from the LLM judge prompt
    expect(s.nudges()).toHaveLength(0);
    expect(judgePrompts).toHaveLength(1);
    expect(judgePrompts[0]).toContain("worker2");
    expect(judgePrompts[0]).not.toContain("worker1");

    // Once both finish and batch is `ready`, watchdog defers for the idle grace instead of waking early
    batchState = "ready";
    s.w.addThread("worker2", {
      status: "idle",
      archivedAt: Date.now() - 20_000,
      createdAt: now - 60_000,
      updatedAt: Date.now() - 20_000,
    });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(s.nudges()).toHaveLength(0);
  });

  it("expands open batches to newly started queued members and skips detached members present only in batch.members", async () => {
    const s = await setup();
    vi.useFakeTimers();
    const now = Date.now();
    // worker1 was detached (omitted from `runs`, present in `batch.members` with control: "user") and is idle;
    // worker2 started later from the queue (not in initial waitingAgents) and is now waiting on user input!
    s.w.addThread("worker1", {
      status: "idle",
      createdAt: now - 60_000,
      updatedAt: now - 30_000,
    });
    s.w.addThread("worker2", {
      status: "active",
      createdAt: now - 20_000,
      updatedAt: now - 5_000,
    });
    stubThreadEvents(s.w, {
      worker1: [],
      worker2: [
        {
          id: "w2-int",
          threadId: "worker2",
          seq: 1,
          scope: { kind: "turn", turnId: "worker2-t1" },
          type: "system/interaction/lifecycle",
          createdAt: now - 5_000,
          data: { interaction: { status: "pending" } },
        },
      ],
    });
    s.w.harness.sdk.stub("plugins.callRpc", async () => ({
      runs: [],
      batches: [
        {
          id: "batch-expanded",
          title: "Queued batch",
          state: "open",
          members: [
            {
              id: "m1",
              threadId: "worker1",
              status: "running",
              control: "user",
            },
            {
              id: "m2",
              threadId: "worker2",
              status: "running",
              control: "agent",
            },
          ],
        },
      ],
    }));

    // Initial waitingAgents only knew worker1 (worker2 was queued with threadId: null at recap time)
    await s.report({
      state: "waiting",
      headline: "Waiting for queued batch",
      timeout: 10,
      waitingAgents: [{ threadId: "worker1", task: "First member" }],
    });
    await s.idle();
    await vi.advanceTimersByTimeAsync(11_000);

    // Watchdog must expand the open batch to worker2 and wake the parent because worker2 needs user input!
    expect(s.nudges()).toHaveLength(1);
    expect(JSON.stringify(s.nudges()[0]!.input)).toContain("worker2");
  });
});
