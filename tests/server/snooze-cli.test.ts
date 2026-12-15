import { afterEach, describe, expect, it } from "vitest";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { RECAP_TOOL } from "../../src/domain/recap.ts";
import { projectWorkstreams } from "../../src/domain/project.ts";
import {
  MAX_SNOOZE_MS,
  isSnoozed,
  type ThreadSnooze,
} from "../../src/domain/snooze.ts";
import { selectUpNext } from "../../src/domain/upNext.ts";
import { fakeWorld } from "./fake-bb.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
const worlds: World[] = [];

afterEach(async () => {
  for (const w of worlds.splice(0)) await w.harness.lifecycle.dispose();
});

async function setup() {
  const w = await fakeWorld();
  worlds.push(w);
  const alpha = w.addSection("Alpha");
  w.addThread("t1", {
    title: "Review PR while OOO",
    sectionId: alpha.id,
    status: "idle",
    latestAttentionAt: 1_000,
  });
  w.addThread("t2", {
    title: "Follow up on build",
    sectionId: alpha.id,
    status: "idle",
    latestAttentionAt: 2_000,
  });
  w.addThread("t1_child", {
    title: "Child of t1",
    parentThreadId: "t1",
    sectionId: alpha.id,
    status: "idle",
    latestAttentionAt: 1_500,
  });
  w.addThread("t_archived", {
    title: "Old thread",
    sectionId: alpha.id,
    archivedAt: Date.now() - 60_000,
  });
  await w.harness.behavior.callRpc("refresh", null);
  const cli = (argv: string[], threadId?: string) =>
    w.harness.behavior.runCli(argv, threadId ? { threadId } : undefined);
  const snoozeState = async () =>
    (await w.harness.behavior.callRpc("state", null)) as {
      snoozes: Record<string, ThreadSnooze>;
      changes: { revisions: Record<string, number> };
    };
  const snoozes = async () => (await snoozeState()).snoozes;
  const snoozeRevision = async () =>
    (await snoozeState()).changes.revisions.snoozes ?? 0;
  const expectSnoozeSignalAfter = (
    sinceIndex: number,
    previousRevision: number,
  ) => {
    const signals = w.harness.inspection.realtimeSignals
      .slice(sinceIndex)
      .filter((signal) => signal.channel === "changed");
    expect(
      signals.some(
        (signal) =>
          ((
            signal.payload as {
              revisions?: Record<string, number>;
            }
          )?.revisions?.snoozes ?? 0) > previousRevision,
      ),
    ).toBe(true);
  };
  const finishTurnComplete = async (
    threadId: string,
    attentionAt: number,
    options: { emitIdle?: boolean } = {},
  ) => {
    await w.harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: {
          id: threadId,
          parentThreadId: w.threads.get(threadId)!.parentThreadId,
        },
      }),
    );
    w.turn(threadId);
    await w.harness.behavior.callAgentTool(
      RECAP_TOOL,
      {
        state: "complete",
        headline: "Finished turn",
        latest: ["Completed work"],
      },
      { threadId },
    );
    const idle = {
      ...w.threads.get(threadId)!,
      status: "idle" as const,
      latestAttentionAt: attentionAt,
    };
    w.threads.set(threadId, idle);
    if (options.emitIdle) {
      await w.harness.behavior.emitThreadEvent("thread.idle", {
        thread: idle,
        lastAssistantText: "Done.",
      } as never);
    }
    await w.harness.behavior.callRpc("refresh", null);
  };
  return {
    w,
    cli,
    snoozes,
    snoozeRevision,
    expectSnoozeSignalAfter,
    finishTurnComplete,
  };
}

describe("CLI thread snooze and unsnooze commands", () => {
  it("snoozes, updates thread show listedIn, moves out of Up Next and Alpha into Snoozed, emits snoozes slice signal, and unsnoozes", async () => {
    const { w, cli, snoozes, snoozeRevision, expectSnoozeSignalAfter } =
      await setup();
    const projectNow = async () => {
      const now = Date.now();
      const activeSnoozes = await snoozes();
      const threads = [...w.threads.values()].map((t) => ({
        id: t.id,
        title: t.title ?? t.id,
        status: t.status,
        isUnread: false,
        parentThreadId: t.parentThreadId,
        sectionId: t.sectionId,
        isHidden: t.visibility === "hidden",
        isArchived: t.archivedAt !== null,
        isPinned: false,
        hasPendingInteraction: false,
        latestAttentionAt: t.latestAttentionAt ?? t.updatedAt,
        createdAt: t.createdAt,
        busy: false,
      }));
      const projection = projectWorkstreams(threads, w.sections, {
        now,
        needsYou: () => true,
        snoozedUntil: (thread) => {
          const snooze = activeSnoozes[thread.id];
          return isSnoozed(snooze, now) ? snooze!.until : undefined;
        },
      });
      const upNext = selectUpNext(projection, {
        kindOf: () => "needs-input",
        now,
      });
      return { projection, upNext };
    };

    // Before snooze: t1 is listed in Alpha and Up Next.
    const showBeforeText = await cli(["thread", "show", "t1"]);
    expect(showBeforeText.stdout).toContain("Listed in:       Alpha");
    expect(
      JSON.parse((await cli(["thread", "show", "t1", "--json"])).stdout),
    ).toMatchObject({ listedIn: "Alpha", snooze: null });

    const beforeShow = JSON.parse(
      (await cli(["show", "Alpha", "--json"])).stdout,
    ) as { rows: { id: string }[] };
    expect(beforeShow.rows.map((row) => row.id)).toContain("t1");
    const beforeProj = await projectNow();
    expect(beforeProj.upNext.rows.map((row) => row.thread.id)).toContain("t1");
    expect(beforeProj.projection.snoozed).toEqual([]);

    const signalsBefore = w.harness.inspection.realtimeSignals.length;
    const revBefore = await snoozeRevision();
    const snoozeRes = await cli([
      "thread",
      "snooze",
      "t1",
      "--for",
      "3d",
      "--no-wake-on-events",
      "--reason",
      "Waiting for reviewer",
      "--json",
    ]);
    await Promise.resolve();
    expect(snoozeRes.exitCode).toBe(0);
    const snoozeJson = JSON.parse(snoozeRes.stdout) as {
      threadId: string;
      snoozed: boolean;
      preset: string | null;
      snooze: Record<string, unknown>;
    };
    expect(snoozeJson).toMatchObject({
      threadId: "t1",
      snoozed: true,
      preset: null,
      snooze: {
        wakeOnEvents: false,
        reason: "Waiting for reviewer",
      },
    });
    expect(snoozeJson.snooze).not.toHaveProperty("attentionAt");
    expect(snoozeJson.snooze).not.toHaveProperty("setDuringTurn");
    expect(snoozeJson.snooze).not.toHaveProperty("turnSince");
    expectSnoozeSignalAfter(signalsBefore, revBefore);

    // Snoozed thread (and its child subtree) leaves Alpha and Up Next and moves into Snoozed.
    const duringShow = JSON.parse(
      (await cli(["show", "Alpha", "--json"])).stdout,
    ) as { rows: { id: string }[] };
    expect(duringShow.rows.map((row) => row.id)).not.toContain("t1");
    expect(duringShow.rows.map((row) => row.id)).toContain("t2");
    const duringProj = await projectNow();
    expect(duringProj.upNext.rows.map((row) => row.thread.id)).not.toContain(
      "t1",
    );
    expect(duringProj.projection.snoozed.map((row) => row.thread.id)).toEqual([
      "t1",
      "t1_child",
    ]);

    // `thread show` reports Listed in: Snoozed and the active snooze in both text and JSON.
    const showText = await cli(["thread", "show", "t1"]);
    expect(showText.exitCode).toBe(0);
    expect(showText.stdout).toContain("Listed in:       Snoozed");
    expect(showText.stdout).toContain("Snoozed:");
    expect(showText.stdout).toContain("Waiting for reviewer");

    const showJson = JSON.parse(
      (await cli(["thread", "show", "t1", "--json"])).stdout,
    ) as {
      listedIn: string;
      snooze: { reason: string; wakeOnEvents: boolean } | null;
    };
    expect(showJson.listedIn).toBe("Snoozed");
    expect(showJson.snooze).toMatchObject({
      reason: "Waiting for reviewer",
      wakeOnEvents: false,
    });

    // Unsnoozing returns the thread to Alpha and Up Next and empties Snoozed.
    const signalsBeforeWake = w.harness.inspection.realtimeSignals.length;
    const revBeforeWake = await snoozeRevision();
    const wakeRes = await cli(["thread", "unsnooze", "@thread:t1", "--json"]);
    await Promise.resolve();
    expect(wakeRes.exitCode).toBe(0);
    expect(JSON.parse(wakeRes.stdout)).toEqual({
      threadId: "t1",
      woke: true,
      snoozed: false,
    });
    expectSnoozeSignalAfter(signalsBeforeWake, revBeforeWake);

    const showAfterText = await cli(["thread", "show", "t1"]);
    expect(showAfterText.stdout).toContain("Listed in:       Alpha");
    expect(showAfterText.stdout).not.toContain("Snoozed:");
    expect(
      JSON.parse((await cli(["thread", "show", "t1", "--json"])).stdout),
    ).toMatchObject({ listedIn: "Alpha", snooze: null });

    const afterShow = JSON.parse(
      (await cli(["show", "Alpha", "--json"])).stdout,
    ) as { rows: { id: string }[] };
    expect(afterShow.rows.map((row) => row.id)).toContain("t1");
    const afterProj = await projectNow();
    expect(afterProj.upNext.rows.map((row) => row.thread.id)).toContain("t1");
    expect(afterProj.projection.snoozed).toEqual([]);
  });

  it("defaults to current thread and preset, pins exact 9 AM date wake time, and supports ISO datetime, labels, and child subtrees", async () => {
    const { cli, snoozes } = await setup();

    const defaultRes = await cli(["thread", "snooze"], "t1");
    expect(defaultRes.exitCode).toBe(0);
    expect(defaultRes.stdout).toContain("Snoozed @thread:t1");
    expect((await snoozes()).t1?.until).not.toBeNull();
    expect((await snoozes()).t1?.events).toBeUndefined();

    const nextDate = new Date(Date.now() + 2 * 86_400_000);
    const yyyy = nextDate.getFullYear();
    const mm = String(nextDate.getMonth() + 1).padStart(2, "0");
    const dd = String(nextDate.getDate()).padStart(2, "0");
    const expectedLocalNineAm = new Date(
      yyyy,
      nextDate.getMonth(),
      nextDate.getDate(),
      9,
      0,
      0,
      0,
    ).getTime();
    const untilRes = await cli(
      [
        "thread",
        "snooze",
        "--until",
        `${yyyy}-${mm}-${dd}`,
        "--wake-on-events",
        "--json",
      ],
      "t1",
    );
    expect(untilRes.exitCode).toBe(0);
    expect(JSON.parse(untilRes.stdout)).toMatchObject({
      threadId: "t1",
      snoozed: true,
      snooze: {
        untilMs: expectedLocalNineAm,
        wakeOnEvents: true,
      },
    });

    const futureIso = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const isoRes = await cli(
      ["thread", "snooze", "@thread:t2", "--until", futureIso, "--json"],
      "t1",
    );
    expect(isoRes.exitCode).toBe(0);
    expect(JSON.parse(isoRes.stdout)).toMatchObject({
      threadId: "t2",
      snoozed: true,
      snooze: {
        until: futureIso,
        wakeOnEvents: false,
      },
    });

    const presetRes = await cli(
      ["thread", "snooze", "--preset", "1 hour", "--json"],
      "t1",
    );
    expect(presetRes.exitCode).toBe(0);
    expect(JSON.parse(presetRes.stdout)).toMatchObject({
      threadId: "t1",
      preset: "1h",
      snooze: { wakeOnEvents: true },
    });

    // Direct child thread snooze works too.
    const childRes = await cli([
      "thread",
      "snooze",
      "t1_child",
      "--preset",
      "Tomorrow morning",
      "--json",
    ]);
    expect(childRes.exitCode).toBe(0);
    expect(JSON.parse(childRes.stdout)).toMatchObject({
      threadId: "t1_child",
      snoozed: true,
    });

    const wakeRes = await cli(["thread", "unsnooze"], "t1");
    expect(wakeRes.exitCode).toBe(0);
    expect(wakeRes.stdout).toBe("Woke @thread:t1.");

    const alreadyAwake = await cli(["thread", "unsnooze"], "t1");
    expect(alreadyAwake.exitCode).toBe(0);
    expect(alreadyAwake.stdout).toBe("@thread:t1 is not snoozed.");
  });

  it("reports inherited parent snoozes in thread show and thread unsnooze, stopping at archived parents", async () => {
    const { w, cli } = await setup();
    w.addThread("t_arch_mid", {
      title: "Archived mid",
      parentThreadId: "t1",
      archivedAt: Date.now() - 30_000,
    });
    w.addThread("t_promoted_grandchild", {
      title: "Promoted grandchild",
      parentThreadId: "t_arch_mid",
      sectionId: w.sections[0]!.id,
      status: "idle",
      latestAttentionAt: 1_900,
    });
    await w.harness.behavior.callRpc("refresh", null);

    await cli([
      "thread",
      "snooze",
      "t1",
      "--preset",
      "Next week",
      "--reason",
      "Reviewer OOO",
    ]);

    const childShowText = await cli(["thread", "show", "t1_child"]);
    expect(childShowText.stdout).toContain("Listed in:       Snoozed");
    expect(childShowText.stdout).toContain("via @thread:t1");
    expect(childShowText.stdout).toContain("Reviewer OOO");

    const childShowJson = JSON.parse(
      (await cli(["thread", "show", "t1_child", "--json"])).stdout,
    ) as Record<string, unknown>;
    expect(childShowJson).toMatchObject({
      listedIn: "Snoozed",
      snoozeInheritedFrom: "t1",
      snooze: { reason: "Reviewer OOO" },
    });

    const childWake = await cli(["thread", "unsnooze", "t1_child"]);
    expect(childWake.exitCode).toBe(1);
    expect(childWake.stderr).toMatch(/snoozed via parent @thread:t1/);

    // Promoted grandchild under an archived parent does NOT inherit grandparent's snooze.
    const promotedShow = JSON.parse(
      (await cli(["thread", "show", "t_promoted_grandchild", "--json"])).stdout,
    ) as Record<string, unknown>;
    expect(promotedShow).toMatchObject({
      listedIn: "Alpha",
      snooze: null,
    });
  });

  it("preserves snooze reason through RPC snooze updates (Undo path) and marks expired snoozes unread on unsnooze", async () => {
    const { w, cli, snoozes } = await setup();
    const res = await cli([
      "thread",
      "snooze",
      "t1",
      "--preset",
      "Next week",
      "--reason",
      "Reviewer OOO",
      "--json",
    ]);
    const untilMs = (JSON.parse(res.stdout) as { snooze: { untilMs: number } })
      .snooze.untilMs;
    await w.harness.behavior.callRpc("snooze", {
      threadIds: ["t1"],
      until: untilMs + 60_000,
      events: false,
    });
    expect((await snoozes()).t1?.reason).toBeUndefined();
    await w.harness.behavior.callRpc("snooze", {
      threadIds: ["t1"],
      until: untilMs,
      events: false,
      reason: "Reviewer OOO",
    });
    expect((await snoozes()).t1?.reason).toBe("Reviewer OOO");

    // Expired snooze before sweep: unsnooze marks it unread and reports woke: false.
    await w.harness.behavior.callRpc("snooze", {
      threadIds: ["t2"],
      until: Date.now() + 25,
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    const expiredWake = await cli(["thread", "unsnooze", "t2", "--json"]);
    expect(expiredWake.exitCode).toBe(0);
    expect(JSON.parse(expiredWake.stdout)).toEqual({
      threadId: "t2",
      woke: false,
      snoozed: false,
    });
    expect((await snoozes()).t2).toBeUndefined();
    expect(w.markedUnread).toContain("t2");
  });

  it("keeps self-snoozed thread asleep across its own thread.idle completion, then wakes on a later turn", async () => {
    const { w, cli, snoozes, finishTurnComplete } = await setup();
    w.threads.set("t1", {
      ...w.threads.get("t1")!,
      status: "active",
      latestAttentionAt: 1_000,
    });
    await w.harness.behavior.callRpc("refresh", null);

    const res = await cli(
      ["thread", "snooze", "--on-update", "--reason", "Waiting on PR review"],
      "t1",
    );
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("until there's an update");
    expect((await snoozes()).t1).not.toHaveProperty("setDuringTurn");
    expect((await snoozes()).t1).not.toHaveProperty("turnSince");

    const firstTurnDoneAt = Date.now() + 10;
    await finishTurnComplete("t1", firstTurnDoneAt, { emitIdle: true });
    expect((await snoozes()).t1).toBeDefined();
    expect(w.markedUnread).not.toContain("t1");

    w.threads.set("t1", { ...w.threads.get("t1")!, status: "active" });
    await finishTurnComplete("t1", firstTurnDoneAt + 5_000, { emitIdle: true });
    expect((await snoozes()).t1).toBeUndefined();
    expect(w.markedUnread).toContain("t1");
  });

  it("keeps self-snoozed thread asleep via inventory reconciliation fallback when thread.idle is missed", async () => {
    const { w, cli, snoozes, finishTurnComplete } = await setup();
    w.threads.set("t1", {
      ...w.threads.get("t1")!,
      status: "active",
      latestAttentionAt: 1_000,
    });
    await w.harness.behavior.callRpc("refresh", null);

    expect(
      (await cli(["thread", "snooze", "--on-update"], "t1")).exitCode,
    ).toBe(0);
    const firstTurnDoneAt = Date.now() + 10;
    await finishTurnComplete("t1", firstTurnDoneAt, { emitIdle: false });
    expect((await snoozes()).t1).toBeDefined();

    w.threads.set("t1", { ...w.threads.get("t1")!, status: "active" });
    await finishTurnComplete("t1", firstTurnDoneAt + 5_000, {
      emitIdle: false,
    });
    expect((await snoozes()).t1).toBeUndefined();
    expect(w.markedUnread).toContain("t1");
  });

  it("clears self-turn suppression on thread.failed and ignores stale pre-snooze error inventory", async () => {
    const { w, cli, snoozes, finishTurnComplete } = await setup();
    await w.harness.behavior.callRpc("setSnoozePrefs", {
      patch: { events: { failed: false } },
    });

    // 1. Observed failure during self-snoozing turn clears suppression so retry completion wakes.
    w.threads.set("t1", {
      ...w.threads.get("t1")!,
      status: "active",
      latestAttentionAt: 1_000,
    });
    await w.harness.behavior.callRpc("refresh", null);
    expect(
      (await cli(["thread", "snooze", "--on-update"], "t1")).exitCode,
    ).toBe(0);
    const failedAt = Date.now() + 5;
    const errored = {
      ...w.threads.get("t1")!,
      status: "error" as const,
      latestAttentionAt: failedAt,
    };
    w.threads.set("t1", errored);
    await w.harness.behavior.emitThreadEvent("thread.failed", {
      thread: errored,
      error: "transient overload",
    });
    await w.harness.behavior.callRpc("refresh", null);
    expect((await snoozes()).t1).toBeDefined();

    w.threads.set("t1", { ...w.threads.get("t1")!, status: "active" });
    await finishTurnComplete("t1", failedAt + 5_000, { emitIdle: true });
    expect((await snoozes()).t1).toBeUndefined();
    expect(w.markedUnread).toContain("t1");

    // 2. Stale pre-snooze error inventory must not clear suppression for a running retry.
    w.threads.set("t2", {
      ...w.threads.get("t2")!,
      status: "error",
      latestAttentionAt: 2_000,
    });
    await w.harness.behavior.callRpc("refresh", null);
    w.threads.set("t2", {
      ...w.threads.get("t2")!,
      status: "active",
      latestAttentionAt: 2_000,
    });
    expect(
      (await cli(["thread", "snooze", "--on-update"], "t2")).exitCode,
    ).toBe(0);
    const retryDoneAt = Date.now() + 10;
    await finishTurnComplete("t2", retryDoneAt, { emitIdle: true });
    expect((await snoozes()).t2).toBeDefined();
    expect(w.markedUnread).not.toContain("t2");

    w.threads.set("t2", { ...w.threads.get("t2")!, status: "active" });
    await finishTurnComplete("t2", retryDoneAt + 5_000, { emitIdle: true });
    expect((await snoozes()).t2).toBeUndefined();
    expect(w.markedUnread).toContain("t2");
  });

  it("validates missing thread, archived threads, invalid units, conflicts, and bounds with exact errors and unchanged state", async () => {
    const { cli, snoozes } = await setup();
    const tooFar = new Date(
      Date.now() + MAX_SNOOZE_MS + 86_400_000,
    ).toISOString();
    const inPast = new Date(Date.now() - 60_000).toISOString();

    const cases: [string[], RegExp][] = [
      [["thread", "snooze"], /No thread specified/],
      [["thread", "unsnooze"], /No thread specified/],
      [
        ["thread", "snooze", "t_archived"],
        /Only active threads can be snoozed/,
      ],
      [["thread", "snooze", "t_missing"], /Unknown thread/],
      [
        ["thread", "snooze", "t1", "--for", "2constructor"],
        /Could not parse duration/,
      ],
      [
        ["thread", "snooze", "t1", "--until", inPast],
        /Pick a time in the future/,
      ],
      [
        ["thread", "snooze", "t1", "--until", tooFar],
        /Pick a time in the next year/,
      ],
      [
        ["thread", "snooze", "t1", "--preset", "nonexistent"],
        /Unknown snooze preset/,
      ],
      [
        ["thread", "snooze", "t1", "--for", "1h", "--on-update"],
        /cannot be combined/,
      ],
      [
        ["thread", "snooze", "t1", "--wake-on-events", "--no-wake-on-events"],
        /cannot be combined/,
      ],
      [
        ["thread", "snooze", "t1", "--on-update", "--no-wake-on-events"],
        /must wake on events/,
      ],
      [
        ["thread", "snooze", "t1", "--for", "400d"],
        /Pick a time in the next year/,
      ],
    ];

    for (const [argv, expected] of cases) {
      const res = await cli(argv);
      expect(res.exitCode).toBe(1);
      expect(res.stderr).toMatch(expected);
    }
    expect(await snoozes()).toEqual({});
  });
});
