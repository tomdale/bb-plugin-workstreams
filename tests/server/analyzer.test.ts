import { afterEach, describe, expect, it, vi } from "vitest";
import {
  makeThreadResponse,
  makePluginAgentConfigurationContext,
} from "@get-bb/plugin-sdk/testing";
import { fakeWorld, type FakeCompletion } from "./fake-bb.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { openDatabase } from "../../src/server/db.ts";
import { RECAP_TOOL } from "../../src/domain/recap.ts";
import { Analyzer } from "../../src/server/analyzer.ts";
import type { InventoryThread } from "../../src/server/inventory.ts";
import { createTestPluginHost } from "./test-host.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await world?.harness.lifecycle.dispose();
  world = null;
});

async function setup(complete?: FakeCompletion) {
  world = await fakeWorld({
    complete: (call) => {
      if (complete) return complete(call);
      return JSON.stringify({
        recap: "Fixed the bug; tests pass.",
        state: "review",
        ask: null,
      });
    },
  });
  return world;
}

type Analysis = {
  recap: string;
  title: string | null;
  goal: string | null;
  state: string;
  revision: number;
  at: number;
  traceId?: string | null;
  reported?: boolean;
  next?: { title: string; message: string; description?: string }[];
  nextDismissed?: boolean;
};
const state = async (w: World) =>
  (await w.harness.behavior.callRpc("state", null)) as {
    analysis: Record<string, Analysis>;
  };
const idle = (w: World, id: string, lastAssistantText = "Done.") =>
  w.harness.behavior.emitThreadEvent("thread.idle", {
    thread: w.threads.get(id)!,
    lastAssistantText,
  });
const settle = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  // Let the queued run's awaits finish.
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const analyses = (w: World) =>
  w.completions.filter((c) =>
    c.prompt.includes("You describe one agent thread"),
  );

describe("idle analysis", () => {
  it("preserves the independent goal through recaps and housekeeping and updates changed intent", async () => {
    let goal: unknown =
      "Make review code easier to navigate without changing its behavior.";
    const w = await setup(() =>
      JSON.stringify({
        recap: "Working",
        state: "needs-input",
        goal,
        title: { verb: "Refactoring", subject: "review code" },
      }),
    );
    w.addThread("t1", { status: "idle", latestAttentionAt: 10 });
    w.converse("t1", ["Refactor the review code without changing behavior"]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    const original = goal;
    expect((await state(w)).analysis.t1?.goal).toBe(original);

    await w.harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "t1", parentThreadId: null },
      }),
    );
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 20 });
    w.turn("t1");
    await w.harness.behavior.callAgentTool(
      RECAP_TOOL,
      {
        state: "complete",
        headline: "Changed directories",
        latest: ["Fixed local links"],
      },
      { threadId: "t1" },
    );
    const asked = analyses(w).length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1");
    await settle(6_000);
    expect(analyses(w)).toHaveLength(asked);
    expect((await state(w)).analysis.t1?.goal).toBe(original);

    for (goal of [null, {}, " ", "x".repeat(241)]) {
      w.converse("t1", ["Where are the files?"]);
      await w.harness.behavior.runCli(["analyze", "t1"]);
      expect(analyses(w).at(-1)?.prompt).toContain(String(original));
      expect((await state(w)).analysis.t1?.goal).toBe(original);
    }
    goal =
      "Help PR authors see open findings without losing resolved feedback.";
    w.converse("t1", [
      "Let's design a review comment with open findings and resolved history",
    ]);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    expect((await state(w)).analysis.t1?.goal).toBe(goal);
  });

  it("backfills a current analysis's missing goal without needing a new request or changing its title", async () => {
    let title = "Fixing stale builds";
    const w = await setup(() =>
      JSON.stringify({
        recap: "Done",
        state: "complete",
        goal: "Keep builds fresh without manual cache clearing.",
        title: title,
      }),
    );
    w.addThread("t1", { status: "idle", latestAttentionAt: 10 });
    w.converse("t1", ["Fix stale builds"]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    const db = w.bb.storage.database();
    const previous = (await state(w)).analysis.t1!;
    title = "Changing directories";
    const { goal: _goal, ...old } = previous;
    db.prepare("UPDATE ws_analysis SET result = ? WHERE thread_id = 't1'").run(
      JSON.stringify(old),
    );
    const asked = analyses(w).length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await w.harness.behavior.runCli(["analyze"]);
    await settle(0);
    expect(analyses(w).length).toBeGreaterThan(asked);
    expect((await state(w)).analysis.t1?.goal).toBe(
      "Keep builds fresh without manual cache clearing.",
    );
    expect(analyses(w).at(-1)?.prompt).not.toContain('"title": {');
    expect((await state(w)).analysis.t1?.title).toBe("Fixing stale builds");
    expect(w.threads.get("t1")!.title).toBe("Fixing stale builds");
    const after = analyses(w).length;
    await w.harness.behavior.runCli(["analyze"]);
    await settle(0);
    expect(analyses(w)).toHaveLength(after);
  });

  it("supplies preceding substantive requests when the latest follow-ups are procedural", async () => {
    const w = await setup();
    w.addThread("t1", { status: "idle", latestAttentionAt: 10 });
    w.converse("t1", [
      "Monitor the deployment",
      "Investigate recurring scheduler schema errors",
      "Explain the schema migration",
      "Where is the code?",
      "Remove change-specific README details",
    ]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    const prompt = analyses(w).at(-1)!.prompt;
    expect(prompt).toContain("Investigate recurring scheduler schema errors");
    expect(prompt).toContain("Explain the schema migration");
    expect(
      prompt.indexOf("Investigate recurring scheduler schema errors"),
    ).toBeLessThan(prompt.indexOf("Remove change-specific README details"));
    expect(prompt).toContain("names the overall work, not the latest step");
  });
  it("analyzes a thread a few seconds after its turn completes", async () => {
    const w = await setup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    w.addThread("t1", { latestAttentionAt: 500 });
    w.converse("t1", ["Fix the bug"]);
    await w.harness.behavior.callRpc("refresh", null);
    await idle(w, "t1", "Fixed; tests pass.");
    await settle(1_000);
    expect(analyses(w)).toHaveLength(0);
    await settle(5_000);
    expect(analyses(w)).toHaveLength(1);
    expect(analyses(w)[0]!.prompt).toContain("Fixed; tests pass.");
    expect(analyses(w)[0]!.model).toBe("openai/gpt-6.2-sol");
    const { analysis } = await state(w);
    expect(analysis.t1).toMatchObject({ state: "complete", revision: 500 });
  });

  it("drops a scheduled run when a new turn starts first", async () => {
    const w = await setup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    w.addThread("t1");
    await idle(w, "t1");
    await w.harness.behavior.emitThreadEvent("thread.active", {
      thread: w.threads.get("t1")!,
    });
    await settle(10_000);
    expect(analyses(w)).toHaveLength(0);
  });

  it("settles a thread's title and workstream after a new request", async () => {
    let workstreamId = "";
    const w = await setup(() =>
      JSON.stringify({
        recap: "Building the viewer.",
        state: "needs-input",
        title: "Markdown viewer themes",
        workstreamId: workstreamId,
        proposed: null,
      }),
    );
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    workstreamId = workstreamStore.create("Viewer", "Markdown viewer").id;
    w.addThread("t1", { latestAttentionAt: 10, status: "idle" });
    w.converse("t1", ["Add themes to the markdown viewer"]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    // One call describes the turn and chooses the workstream by its short ID.
    expect(w.completions).toHaveLength(1);
    expect(analyses(w).at(-1)!.prompt).toContain("[viewer] Viewer");
    expect(analyses(w).at(-1)!.prompt).not.toContain(workstreamId);
    expect(workstreamStore.assignment("t1")).toMatchObject({
      workstreamId: workstreamId,
      provenance: "automatic",
    });
    expect((await state(w)).analysis.t1?.title).toBe("Markdown viewer themes");
  });

  it("asks nothing when the agent reported a turn with no new request", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const w = await setup(() =>
      JSON.stringify({
        recap: "Working.",
        state: "needs-input",
        title: "Markdown viewer themes",
      }),
    );
    w.addThread("t1", { latestAttentionAt: 10, status: "idle" });
    w.converse("t1", ["Add themes to the markdown viewer"]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    const asked = analyses(w).length;
    const initialAt = (await state(w)).analysis.t1?.at;
    expect(initialAt).toBe(1_000_000);

    // The agent reports a later turn that you sent nothing new for.
    now += 15 * 60_000;
    await w.harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "t1", parentThreadId: null },
      }),
    );
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 20 });
    w.turn("t1");
    await w.harness.behavior.callAgentTool(
      RECAP_TOOL,
      {
        state: "complete",
        headline: "Shipped themes",
        latest: ["Added themes"],
      },
      { threadId: "t1" },
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1");
    await settle(6_000);
    expect(analyses(w)).toHaveLength(asked);
    const { analysis } = await state(w);
    expect(analysis.t1).toMatchObject({
      revision: 20,
      state: "complete",
      reported: true,
      title: "Markdown viewer themes",
      at: initialAt,
      traceId: null,
    });
  });

  it("asks only for status after a turn with no new request and no report", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Waiting on CI.",
        state: "blocked",
        title: "Markdown viewer themes",
      }),
    );
    w.addThread("t1", { latestAttentionAt: 10, status: "idle" });
    w.converse("t1", ["Add themes to the markdown viewer"]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 20 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1");
    await settle(6_000);
    const last = analyses(w).at(-1)!.prompt;
    expect(last).not.toContain('"title"');
    expect(last).not.toContain('"subjectId"');
    expect((await state(w)).analysis.t1).toMatchObject({
      revision: 20,
      state: "blocked",
    });
  });

  it("never asks for the workstream of a thread whose workstream you set", async () => {
    const w = await setup();
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const mine = workstreamStore.create("Mine", "");
    w.addThread("t1", { latestAttentionAt: 10, status: "idle" });
    workstreamStore.assign("t1", mine.id, { provenance: "manual" });
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    expect(analyses(w).at(-1)!.prompt).not.toContain('"subjectId"');
    expect(workstreamStore.assignment("t1").provenance).toBe("manual");
  });

  it("gives a child thread a status and title, never a workstream of its own", async () => {
    const w = await setup();
    w.addThread("parent", { status: "idle" });
    w.addThread("child", { parentThreadId: "parent", status: "idle" });
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "child"]);
    expect(analyses(w).at(-1)!.prompt).not.toContain('"subjectId"');
    for (const c of w.completions) expect(c.prompt).not.toContain("proj_");
  });

  it("carries the settled title forward when an analysis gives none", async () => {
    const w = await setup(() => {
      return JSON.stringify({
        recap: "Still making progress",
        state: "needs-input",
        title: "Make onboarding easier to complete",
      });
    });
    w.addThread("t1", { latestAttentionAt: 10 });
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    expect((await state(w)).analysis.t1?.title).toBe(
      "Make onboarding easier to complete",
    );

    const w2 = await setup(() =>
      JSON.stringify({ recap: "Side question answered", state: "complete" }),
    );
    w2.addThread("t2", { latestAttentionAt: 10 });
    await w2.harness.behavior.callRpc("refresh", null);
    // Seed a prior result to model an existing settled title.
    w2.bb.storage
      .database()
      .prepare(
        "INSERT INTO ws_analysis (thread_id, revision, at, result) VALUES (?, ?, ?, ?)",
      )
      .run(
        "t2",
        9,
        1,
        JSON.stringify({
          recap: "prior",
          state: "needs-input",
          ask: null,
          subject: null,
          title: "Make onboarding easier to complete",
          drift: null,
          driftSectionId: null,
          revision: 9,
          at: 1,
          model: "test",
        }),
      );
    await w2.harness.behavior.runCli(["analyze", "t2"]);
    expect((await state(w2)).analysis.t2?.title).toBe(
      "Make onboarding easier to complete",
    );
  });

  it("reads a stored result and backfills its missing outcome", async () => {
    const w = await setup();
    w.addThread("t1", { latestAttentionAt: 10 });
    await w.harness.behavior.callRpc("refresh", null);
    const stored = {
      recap: "Fixed the parser.",
      state: "complete",
      ask: null,
      subject: "Alpha",
      title: "Make onboarding easier to complete",
      drift: null,
      driftSectionId: null,
      revision: 10,
      at: 1,
      model: "test",
    };
    w.bb.storage
      .database()
      .prepare(
        "INSERT INTO ws_analysis (thread_id, revision, at, result) VALUES ('t1', 10, 1, ?)",
      )
      .run(JSON.stringify(stored));
    const { analysis } = await state(w);
    expect(analysis.t1).toMatchObject({
      recap: "Fixed the parser.",
      state: "complete",
      title: "Make onboarding easier to complete",
    });
    // A current result without an independent outcome is backfilled even
    // when the thread's workstream is already settled.
    new WorkstreamStore(openDatabase(w.bb)).assign("t1", null, {
      provenance: "manual",
    });
    await expect(w.harness.behavior.runCli(["analyze"])).resolves.toMatchObject(
      {
        stdout: expect.stringContaining("Queued 1 thread"),
      },
    );
  });

  it("prints the title and independent goal when asked to analyze one thread", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Working.",
        state: "needs-input",
        title: "Improving onboarding",
        goal: "Help new users complete onboarding without needing support.",
      }),
    );
    w.addThread("t1", { latestAttentionAt: 10 });
    await w.harness.behavior.callRpc("refresh", null);
    const { stdout } = await w.harness.behavior.runCli(["analyze", "t1"]);
    expect(stdout).toContain("Title: Improving onboarding");
    expect(stdout).toContain(
      "Goal: Help new users complete onboarding without needing support.",
    );
  });

  it("never writes a stored title from before the cap as a title", async () => {
    // Older results kept titles of up to 80 characters; a title stays short.
    const legacy =
      "Make onboarding easier to complete for people who are new here";
    expect(legacy.length).toBeGreaterThan(60);
    const w = await setup(() =>
      JSON.stringify({ recap: "Working.", state: "needs-input", title: null }),
    );
    w.addThread("t1", { title: null, latestAttentionAt: 10 });
    await w.harness.behavior.callRpc("refresh", null);
    w.bb.storage
      .database()
      .prepare(
        "INSERT INTO ws_analysis (thread_id, revision, at, result) VALUES (?, ?, ?, ?)",
      )
      .run(
        "t1",
        9,
        1,
        JSON.stringify({
          recap: "prior",
          state: "needs-input",
          ask: null,
          subject: null,
          title: legacy,
          drift: null,
          driftSectionId: null,
          revision: 9,
          at: 1,
          model: "test",
        }),
      );
    await w.harness.behavior.runCli(["analyze", "t1"]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await state(w)).analysis.t1?.title).toBe(legacy);
    expect(w.threads.get("t1")?.title).toBeNull();
  });

  it("keeps at most four runs in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    const release: (() => void)[] = [];
    const w = await setup(async ({ prompt }) => {
      // Each run's workstream choice runs beside its turn-end call.
      if (!prompt.includes("You describe one agent thread"))
        return JSON.stringify({ workstream: null, propose: null });
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => release.push(resolve));
      inFlight--;
      return JSON.stringify({
        recap: "ok",
        state: "complete",
        title: "A lasting objective",
      });
    });
    for (let i = 0; i < 7; i++) w.addThread(`t${i}`, { latestAttentionAt: 10 });
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze"]);
    for (let i = 0; i < 50 && release.length < 4; i++)
      await new Promise((r) => setTimeout(r, 5));
    expect(peak).toBe(4);
    for (;;) {
      if (release.length === 0 && inFlight === 0) break;
      release.shift()?.();
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(Object.keys((await state(w)).analysis)).toHaveLength(7);
    expect(peak).toBe(4);
  });

  it("catches up only threads whose latest turn wasn't analyzed", async () => {
    const w = await setup();
    w.addThread("t1", { latestAttentionAt: 10 });
    w.addThread("busy", { latestAttentionAt: 10, status: "active" });
    await w.harness.behavior.callRpc("refresh", null);
    const first = await w.harness.behavior.runCli(["analyze"]);
    expect(first.stdout).toContain("Queued 1 thread");
    await vi.waitFor(() => expect(analyses(w)).toHaveLength(1));
    const again = await w.harness.behavior.runCli(["analyze"]);
    expect(again.stdout).toContain("Queued 0 threads");
  });

  it("purges results for deleted threads", async () => {
    const w = await setup();
    w.addThread("t1");
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    expect((await state(w)).analysis.t1).toBeDefined();
    await w.harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "t1" }),
    });
    expect((await state(w)).analysis.t1).toBeUndefined();
  });

  it("reports a failed call without storing a result", async () => {
    const w = await setup(() => "not json");
    w.addThread("t1");
    const result = await w.harness.behavior.runCli(["analyze", "t1"]);
    expect(result.exitCode).not.toBe(0);
    expect((await state(w)).analysis.t1).toBeUndefined();
  });

  it("runs again when a turn completes while its run is in flight", async () => {
    const release: (() => void)[] = [];
    const w = await setup(async ({ prompt }) => {
      if (!prompt.includes("You describe one agent thread")) {
        return JSON.stringify({ workstreamId: null, proposed: null });
      }
      await new Promise<void>((resolve) => release.push(resolve));
      return JSON.stringify({
        recap: prompt.includes("second") ? "second" : "first",
        state: "complete",
      });
    });
    w.addThread("t1", { latestAttentionAt: 1 });
    w.converse("t1", ["go"], "first");
    await w.harness.behavior.callRpc("refresh", null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1", "first");
    await settle(6_000);
    expect(release).toHaveLength(1);
    // The next turn finishes while the first run is still waiting on the model.
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 2 });
    await idle(w, "t1", "second");
    await settle(6_000);
    release.shift()!();
    await settle(100);
    expect(release).toHaveLength(1);
    release.shift()!();
    await settle(100);
    expect((await state(w)).analysis.t1).toMatchObject({
      recap: "second",
      revision: 2,
    });
  });

  it("backs off after a failure and retries once the thread has a new turn", async () => {
    let fail = true;
    const w = await setup(() =>
      fail ? "not json" : JSON.stringify({ recap: "ok", state: "complete" }),
    );
    w.addThread("t1", { latestAttentionAt: 10 });
    await w.harness.behavior.callRpc("refresh", null);
    const queue = async () =>
      (await w.harness.behavior.runCli(["analyze"])).stdout;
    expect(await queue()).toContain("Queued 1 thread");
    await vi.waitFor(() => expect(analyses(w)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(await queue()).toContain("Queued 0 threads");
    fail = false;
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 11 });
    await w.harness.behavior.callRpc("refresh", null);
    expect(await queue()).toContain("Queued 1 thread");
    await vi.waitFor(async () =>
      expect((await state(w)).analysis.t1?.revision).toBe(11),
    );
  });

  it("doesn't write back a thread deleted while its run was in flight", async () => {
    const release: (() => void)[] = [];
    const w = await setup(async ({ prompt }) => {
      if (!prompt.includes("You describe one agent thread")) {
        return JSON.stringify({ workstreamId: null, proposed: null });
      }
      await new Promise<void>((resolve) => release.push(resolve));
      return JSON.stringify({ recap: "late", state: "complete" });
    });
    w.addThread("t1");
    await w.harness.behavior.callRpc("refresh", null);
    const run = w.harness.behavior.runCli(["analyze", "t1"]);
    await vi.waitFor(() => expect(release).toHaveLength(1));
    await w.harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "t1" }),
    });
    release.shift()!();
    await run;
    const row = w.bb.storage
      .database()
      .prepare("SELECT 1 FROM ws_analysis WHERE thread_id = 't1'")
      .get();
    expect(row).toBeUndefined();
  });
});

describe("fallback next actions", () => {
  it("synthesizes, sends, and dismisses fallback next actions when no recap or card exists", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Proposed Batch 1 with 29 archive candidates.",
        state: "needs-input",
        ask: "Archive the Batch 1 threads?",
        next: [
          {
            title: "Archive 28 clear threads",
            message: "Archive the 28 clear threads and leave PR #42 open",
            description: "Skips the unfinished CLI review thread",
          },
          {
            title: "Archive all 29 threads",
            message: "Archive all 29 Batch 1 threads",
            description: null,
          },
        ],
      }),
    );
    w.addThread("t1", { latestAttentionAt: 100, status: "idle" });
    w.converse("t1", ["Clean up old BB threads"]);
    await w.harness.behavior.callRpc("refresh", null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1", "Here are 29 Batch 1 threads to archive.");
    await settle(6_000);

    expect(analyses(w).at(-1)!.prompt).toContain("- next:");
    const stored = (await state(w)).analysis.t1;
    expect(stored).toMatchObject({
      revision: 100,
      state: "needs-input",
      reported: false,
      next: [
        {
          title: "Archive 28 clear threads",
          message: "Archive the 28 clear threads and leave PR #42 open",
          description: "Skips the unfinished CLI review thread",
        },
        {
          title: "Archive all 29 threads",
          message: "Archive all 29 Batch 1 threads",
        },
      ],
    });
    expect(stored?.nextDismissed).toBeUndefined();

    // Sends an offered action and rejects unknown or stale ones.
    await w.harness.behavior.callRpc("analysis_send_next", {
      threadId: "t1",
      revision: 100,
      action: "Archive all 29 Batch 1 threads",
    });
    expect(w.sent).toEqual([
      {
        threadId: "t1",
        mode: "queue-if-active",
        input: [
          {
            type: "text",
            text: "Archive all 29 Batch 1 threads",
            mentions: [],
          },
        ],
      },
    ]);
    await expect(
      w.harness.behavior.callRpc("analysis_send_next", {
        threadId: "t1",
        revision: 100,
        action: "Unlisted action",
      }),
    ).rejects.toThrow(/no longer offered/);
    await expect(
      w.harness.behavior.callRpc("analysis_send_next", {
        threadId: "t1",
        revision: 99,
        action: "Archive all 29 Batch 1 threads",
      }),
    ).rejects.toThrow(/no longer current/);

    // Dismissing hides the fallback for this revision and resets on a new turn.
    await w.harness.behavior.callRpc("analysis_dismiss_next", {
      threadId: "t1",
      revision: 100,
    });
    expect((await state(w)).analysis.t1?.nextDismissed).toBe(true);

    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 200 });
    await idle(w, "t1", "Archived Batch 1; ready for Batch 2.");
    await settle(6_000);
    expect((await state(w)).analysis.t1?.revision).toBe(200);
    expect((await state(w)).analysis.t1?.nextDismissed).toBeUndefined();
  });

  it("skips fallback next-action synthesis when recap is disabled in Settings", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Proposed Batch 1.",
        state: "needs-input",
        ask: "Proceed?",
        next: [{ title: "Proceed", message: "Proceed", description: null }],
      }),
    );
    await w.harness.behavior.callRpc("setRecapPrefs", {
      patch: { required: false },
    });
    w.addThread("t1", { latestAttentionAt: 100, status: "idle" });
    w.converse("t1", ["Clean up old BB threads"]);
    await w.harness.behavior.callRpc("refresh", null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1", "Here are 29 Batch 1 threads.");
    await settle(6_000);

    expect(analyses(w).at(-1)!.prompt).not.toContain("- next:");
    expect((await state(w)).analysis.t1?.next).toBeUndefined();
  });

  it("skips fallback next-action synthesis when a pending interaction or card is open", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Waiting for answer.",
        state: "needs-input",
        ask: "Which option?",
      }),
    );
    w.addThread("t1", {
      latestAttentionAt: 100,
      status: "idle",
    });
    (
      w.threads.get("t1") as unknown as { hasPendingInteraction: boolean }
    ).hasPendingInteraction = true;
    w.converse("t1", ["Pick an approach"]);
    await w.harness.behavior.callRpc("refresh", null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1", "Please pick between A and B.");
    await settle(6_000);

    expect(analyses(w).at(-1)!.prompt).not.toContain("- next:");
    expect((await state(w)).analysis.t1?.next).toBeUndefined();
  });

  it("clears stale fallback next actions when a subsequent turn reports WorkstreamsRecap", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Proposed Batch 1.",
        state: "needs-input",
        ask: "Archive Batch 1?",
        next: [
          {
            title: "Archive Batch 1",
            message: "Archive Batch 1",
            description: null,
          },
        ],
      }),
    );
    w.addThread("t1", { latestAttentionAt: 100, status: "idle" });
    w.converse("t1", ["Clean up old BB threads"]);
    await w.harness.behavior.callRpc("refresh", null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1", "Ready to archive Batch 1.");
    await settle(6_000);
    expect((await state(w)).analysis.t1?.next).toHaveLength(1);

    // Next turn has no new request, and the agent reports WorkstreamsRecap.
    await w.harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "t1", parentThreadId: null },
      }),
    );
    w.turn("t1");
    await w.harness.behavior.callAgentTool(
      RECAP_TOOL,
      {
        state: "complete",
        headline: "Archived Batch 1",
        latest: ["Archived 28 threads"],
      },
      { threadId: "t1" },
    );
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 200 });
    await idle(w, "t1", "Done.");
    await settle(6_000);

    const updated = (await state(w)).analysis.t1;
    expect(updated).toMatchObject({
      revision: 200,
      reported: true,
      state: "complete",
    });
    expect(updated?.next).toBeUndefined();
  });

  it("ignores interactive card answers in the request window and skips re-settling reported approvals", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Managing queue.",
        state: "complete",
        goal: "Coordinate Lumen's security queue.",
        digest: "This thread manages Lumen's security queue.",
        title: { verb: "Managing", subject: "security queue" },
      }),
    );
    w.addThread("t1", { latestAttentionAt: 10, status: "idle" });
    w.converse("t1", [
      "Full manager takeover of Lumen's security queue",
      "Prep the PR card for audit-log-export",
    ]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    const asked = analyses(w).length;

    // A PR card approval and question-card answers arrive without a fresh user intent.
    w.converse("t1", [
      "Full manager takeover of Lumen's security queue",
      "Prep the PR card for audit-log-export",
      "Answered RequestPullRequestApproval (card c1)\n\nApproved: create lumen/api",
      "Answered AskUserQuestion (card c2)\n\n- Format: Bold repo name",
    ]);
    await w.harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "t1", parentThreadId: null },
      }),
    );
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 20 });
    w.turn("t1");
    await w.harness.behavior.callAgentTool(
      RECAP_TOOL,
      {
        state: "complete",
        headline: "Opened lumen/api#4120",
        latest: ["Tracked PR as author"],
      },
      { threadId: "t1" },
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await idle(w, "t1");
    await settle(6_000);
    expect(analyses(w)).toHaveLength(asked);

    // When a real follow-up request arrives, card answers do not appear in <conversation>.
    w.converse("t1", [
      "Full manager takeover of Lumen's security queue",
      "Prep the PR card for audit-log-export",
      "Answered RequestPullRequestApproval (card c1)\n\nApproved: create lumen/api",
      "Answered AskUserQuestion (card c2)\n\n- Format: Bold repo name",
      "Check status on the rest of the queue",
    ]);
    w.threads.set("t1", { ...w.threads.get("t1")!, latestAttentionAt: 30 });
    await w.harness.behavior.runCli(["analyze", "t1"]);
    const latestPrompt = analyses(w).at(-1)?.prompt ?? "";
    expect(latestPrompt).toContain("Check status on the rest of the queue");
    expect(latestPrompt).not.toContain("Answered RequestPullRequestApproval");
    expect(latestPrompt).not.toContain("Answered AskUserQuestion");
  });

  it("includes active visible child threads in full-mode turn-end prompts", async () => {
    const w = await setup(() =>
      JSON.stringify({
        recap: "Coordinating queue.",
        state: "complete",
        goal: "Coordinate Lumen's security queue.",
        digest: "This thread coordinates Lumen's security queue.",
        title: { verb: "Managing", subject: "security queue" },
      }),
    );
    w.addThread("parent", { latestAttentionAt: 10, status: "idle" });
    w.addThread("child-active", {
      parentThreadId: "parent",
      title: "Restricting automation access",
      status: "idle",
    });
    w.addThread("child-archived", {
      parentThreadId: "parent",
      title: "Old archived child",
      archivedAt: 100,
      status: "idle",
    });
    w.addThread("child-hidden", {
      parentThreadId: "parent",
      title: "Hidden subagent worker",
      visibility: "hidden",
      status: "idle",
    });
    w.converse("parent", ["Manage Lumen's security queue"]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "parent"]);

    const prompt = analyses(w).at(-1)?.prompt ?? "";
    expect(prompt).toContain("<child_threads>");
    expect(prompt).toContain("- Restricting automation access");
    expect(prompt).not.toContain("Old archived child");
    expect(prompt).not.toContain("Hidden subagent worker");
  });
});

describe("analysis catch-up", () => {
  it("reads only the stored results of the idle threads it is given", async () => {
    const host = createTestPluginHost({ pluginId: "catch-up-scope" });
    try {
      const db = openDatabase(host.bb);
      const insert = db.prepare(
        "INSERT INTO ws_analysis (thread_id, revision, result, at) VALUES (?, ?, ?, 0)",
      );
      // Archived history: never parsed by catch-up.
      for (let i = 0; i < 20; i++)
        insert.run(`archived-${i}`, 5, JSON.stringify({ goal: "Old" }));
      insert.run("current", 5, JSON.stringify({ goal: "Now" }));
      insert.run("stale", 1, JSON.stringify({ goal: "Then" }));
      const analyzer = new Analyzer({
        sdk: () => host.bb.sdk,
        db,
        inference: null as never,
        model: async () => null as never,
        onChange: () => {},
        log: () => {},
      });
      analyzer.dispose();
      const thread = (id: string, status = "idle") =>
        ({
          id,
          status,
          latestAttentionAt: 5,
          parentThreadId: null,
        }) as InventoryThread;
      const parse = vi.spyOn(JSON, "parse");
      const queued = analyzer.catchUp([
        thread("current"),
        thread("stale"),
        thread("busy", "active"),
      ]);
      const parsed = parse.mock.calls.length;
      parse.mockRestore();
      expect(queued).toBe(1);
      expect(parsed).toBe(2);
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });
});
