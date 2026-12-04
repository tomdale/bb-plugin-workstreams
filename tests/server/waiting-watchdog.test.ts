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
  const reminders = () =>
    w.sent.filter(
      (send) =>
        (send.pluginSubmission as { data?: { recapReminder?: unknown } })?.data
          ?.recapReminder,
    );
  const usageRows = () =>
    openDatabase(w.bb)
      .prepare("SELECT source, status, thread_id FROM ws_usage ORDER BY rowid")
      .all() as { source: string; status: string; thread_id: string | null }[];
  return { w, thread, hook, idle, report, card, nudges, reminders, usageRows };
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

    // Next poll sees a check failure -> wakes parent immediately via onPullRequestsChanged!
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
    await s.w.harness.behavior.callRpc("pullRequestRefresh", {
      id: "pr_42",
    });
    await vi.advanceTimersByTimeAsync(0);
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

describe("recap reminder bug fixes", () => {
  it("preserves the recap across /compact and sends no reminder on compaction-only turns", async () => {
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
    expect(s.reminders()).toHaveLength(0);
    expect((await s.card()).recap?.id).toBe(before.id);
  });

  it("skips recap reminders when the turn ended after update_environment_directory", async () => {
    const s = await setup();
    s.w.turn("t1");
    stubThreadEvents(s.w, {
      t1: [
        {
          id: "e1",
          threadId: "t1",
          seq: 11,
          scope: { kind: "turn", turnId: "t1-t1" },
          type: "turn/started",
          createdAt: Date.now(),
          data: {},
        },
        {
          id: "e2",
          threadId: "t1",
          seq: 12,
          scope: { kind: "turn", turnId: "t1-t1" },
          type: "system/operation",
          createdAt: Date.now(),
          data: {
            operation: "environment_directory_update",
            status: "completed",
          },
        },
        {
          id: "e3",
          threadId: "t1",
          seq: 13,
          scope: { kind: "turn", turnId: "t1-t1" },
          type: "item/completed",
          createdAt: Date.now(),
          data: {
            item: {
              type: "agentMessage",
              id: "m1",
              text: "Moved environment directory.",
            },
          },
        },
        {
          id: "e4",
          threadId: "t1",
          seq: 14,
          scope: { kind: "turn", turnId: "t1-t1" },
          type: "turn/completed",
          createdAt: Date.now(),
          data: { status: "completed" },
        },
      ],
    });

    await s.idle();
    expect(s.reminders()).toHaveLength(0);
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
