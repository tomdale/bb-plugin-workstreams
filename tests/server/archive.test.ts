import { afterEach, expect, it, vi } from "vitest";
import {
  makeMessageDispatchHookContext,
  makePluginAgentConfigurationContext,
} from "@get-bb/plugin-sdk/testing";
import {
  ARCHIVE_REFRESH_CHANNEL,
  archiveChannel,
} from "../../src/domain/changes.ts";
import { analysisArchiveId, RECAP_TOOL } from "../../src/domain/recap.ts";
import { fakeWorld } from "./fake-bb.ts";

const worlds: Awaited<ReturnType<typeof fakeWorld>>[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.harness.lifecycle.dispose();
});
type World = Awaited<ReturnType<typeof fakeWorld>>;

/** Reports `state` from the thread's agent for its latest turn. */
async function report(w: World, threadId: string, state = "complete") {
  await w.harness.behavior.resolveAgentConfiguration(
    makePluginAgentConfigurationContext({
      thread: { id: threadId, parentThreadId: null },
    }),
  );
  w.turn(threadId);
  await w.harness.behavior.callAgentTool(
    RECAP_TOOL,
    {
      state,
      headline: "Answering a question",
      latest: state === "waiting" ? [] : ["Answered it"],
      ...(state === "review" ? { review: "Read the answer" } : {}),
      ...(state === "waiting"
        ? { headline: "Workers are running", timeout: 60 }
        : {}),
    },
    { threadId },
  );
}

async function world(state = "complete") {
  const w = await fakeWorld();
  worlds.push(w);
  w.addThread("t1", { status: "idle", latestAttentionAt: 500 });
  await w.harness.behavior.callRpc("refresh", null);
  await report(w, "t1", state);
  return w;
}
const recapId = async (w: World) =>
  (
    (await w.harness.behavior.callRpc("recap_get", { threadId: "t1" })) as {
      recap: { id: string };
    }
  ).recap.id;
const suggestions = async (w: World) => {
  const { recapId: id } = (await w.harness.behavior.callRpc("archiveStatus", {
    threadId: "t1",
  })) as { recapId: string | null };
  return id === null ? {} : { t1: id };
};
const archive = async (w: World, id?: string) =>
  w.harness.behavior.callRpc("archive", {
    threadId: "t1",
    recapId: id ?? (await recapId(w)),
  });

it("offers Archive on a complete recap, but never archives without a click", async () => {
  const w = await world();
  expect(await suggestions(w)).toEqual({ t1: await recapId(w) });
  expect(w.threads.get("t1")!.archivedAt).toBeNull();
  await archive(w);
  expect(w.threads.get("t1")!.archivedAt).not.toBeNull();
});

it("never offers or accepts Archive while waiting, even when BB is idle", async () => {
  const w = await world("waiting");
  expect(await suggestions(w)).toEqual({});
  await expect(archive(w)).rejects.toThrow(/work|current/);
  expect(w.threads.get("t1")!.archivedAt).toBeNull();
});

it("lets the user accept a reviewed result by archiving", async () => {
  const w = await world("review");
  expect(await suggestions(w)).toEqual({ t1: await recapId(w) });
  await archive(w);
  expect(w.threads.get("t1")!.archivedAt).not.toBeNull();
});

it("offers nothing without a recap for the latest turn, or for a stale one", async () => {
  const w = await world();
  const id = await recapId(w);
  await w.harness.inspection.registrations.hooks["message.dispatch"]!(
    makeMessageDispatchHookContext({ thread: w.threads.get("t1")! }),
  );
  expect(await suggestions(w)).toEqual({});
  await expect(archive(w, id)).rejects.toThrow(/current/);
  expect(w.threads.get("t1")!.archivedAt).toBeNull();
});

it.each([
  { status: "active" },
  { queuedWork: "waiting" },
  { queuedWork: "failed" },
  { hasPendingInteraction: true },
  { runtime: { displayStatus: "starting" } },
  { activity: { activeBackgroundAgentCount: 1 } },
])("rejects a suggestion when live work changes: %j", async (patch) => {
  const w = await world();
  w.threads.set("t1", { ...w.threads.get("t1")!, ...patch } as never);
  expect(await suggestions(w)).toEqual({});
  await expect(archive(w)).rejects.toThrow(/work|current/);
  expect(w.threads.get("t1")!.archivedAt).toBeNull();
});

it.each([
  {
    extensionStates: { "provider-codex/goal": { status: "paused" } },
    pendingTodos: null,
  },
  {
    extensionStates: { "provider-codex/goal": { status: "active" } },
    pendingTodos: null,
  },
  { extensionStates: { "provider-codex/goal": {} }, pendingTodos: null },
  { extensionStates: {}, pendingTodos: { items: [{ status: "pending" }] } },
  { extensionStates: {}, pendingTodos: { items: [{ status: "in_progress" }] } },
])("blocks unfinished structured work: %j", async (timeline) => {
  const w = await world("review");
  w.harness.inspection.sdk.stub("threads.timeline", async () => timeline);
  expect(await suggestions(w)).toEqual({});
});

it("does not archive children or lifecycle dependents with unfinished work", async () => {
  const w = await world();
  w.addThread("child", { parentThreadId: "t1", status: "idle" });
  expect(await suggestions(w)).toEqual({});
  w.threads.delete("child");
  w.addThread("worker", {
    visibility: "hidden",
    lifecycleOwnerThreadId: "t1",
    status: "active",
  });
  expect(await suggestions(w)).toEqual({});
});

it("accepts children that their agents reported complete", async () => {
  const w = await world();
  w.addThread("child", { parentThreadId: "t1", status: "idle" });
  expect(await suggestions(w)).toEqual({});
  await report(w, "child");
  expect(await suggestions(w)).toEqual({ t1: await recapId(w) });
});

it("suppresses suggestions when outstanding work cannot be read", async () => {
  const w = await world();
  w.harness.inspection.sdk.stub("threads.timeline", async () => {
    throw new Error("offline");
  });
  expect(await suggestions(w)).toEqual({});
  await expect(
    w.harness.behavior.callRpc("state", null),
  ).resolves.toBeDefined();
});

it("requires completion evidence for idle hidden lifecycle dependents", async () => {
  const w = await world();
  w.addThread("hidden", {
    visibility: "hidden",
    lifecycleOwnerThreadId: "t1",
    status: "idle",
  });
  expect(await suggestions(w)).toEqual({});
});

it("rejects work introduced during archive validation", async () => {
  const w = await world();
  let reads = 0;
  w.harness.inspection.sdk.stub("threads.timeline", async () => {
    if (++reads === 1)
      w.addThread("new-child", { parentThreadId: "t1", status: "active" });
    return { extensionStates: {}, pendingTodos: null };
  });
  await expect(archive(w)).rejects.toThrow(/current/);
  expect(w.threads.get("t1")!.archivedAt).toBeNull();
});

it("accepts completed structured tasks and goals", async () => {
  const w = await world();
  const timeline = vi.fn(async () => ({
    extensionStates: { "provider-codex/goal": { status: "complete" } },
    pendingTodos: { items: [{ status: "completed" }] },
  }));
  w.harness.inspection.sdk.stub("threads.timeline", timeline);
  expect(await suggestions(w)).toEqual({ t1: await recapId(w) });
  expect(timeline).toHaveBeenCalledWith({
    threadId: "t1",
    segmentLimit: "1",
    deferContent: "true",
  });
});

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

it("signals archive eligibility when a hidden lifecycle dependent archives, without touching changed", async () => {
  const w = await world();
  const worker = w.addThread("worker", {
    visibility: "hidden",
    lifecycleOwnerThreadId: "t1",
    status: "active",
  });
  expect(await suggestions(w)).toEqual({});
  await tick();

  const beforeIdle = w.harness.inspection.realtimeSignals.length;
  const idleWorker = { ...worker, status: "idle" as const };
  w.threads.set("worker", idleWorker);
  await w.harness.behavior.emitThreadEvent("thread.idle", {
    thread: idleWorker,
    lastAssistantText: null,
  } as never);
  await tick();
  // An unarchived hidden dependent still blocks Archive, so idle stays silent.
  expect(
    w.harness.inspection.realtimeSignals
      .slice(beforeIdle)
      .filter((s) => s.channel === archiveChannel("t1")),
  ).toEqual([]);

  const beforeArchive = w.harness.inspection.realtimeSignals.length;
  const archivedWorker = { ...idleWorker, archivedAt: Date.now() };
  w.threads.set("worker", archivedWorker);
  await w.harness.behavior.emitThreadEvent("thread.archived", {
    thread: archivedWorker,
  } as never);
  await tick();
  const after = w.harness.inspection.realtimeSignals.slice(beforeArchive);
  expect(after.filter((s) => s.channel === archiveChannel("t1"))).toHaveLength(
    1,
  );
  expect(after.filter((s) => s.channel === "changed")).toEqual([]);
  expect(await suggestions(w)).toEqual({ t1: await recapId(w) });
});

it("signals ancestors across nested dependents when children or grandchildren settle", async () => {
  const w = await world();
  const child = w.addThread("child", {
    parentThreadId: "t1",
    status: "active",
  });
  const grand = w.addThread("grand", {
    visibility: "hidden",
    lifecycleOwnerThreadId: "child",
    status: "active",
  });
  expect(await suggestions(w)).toEqual({});
  await tick();

  // Archiving a hidden grandchild notifies the root ancestor through child.
  const beforeGrand = w.harness.inspection.realtimeSignals.length;
  const archivedGrand = { ...grand, archivedAt: Date.now() };
  w.threads.set("grand", archivedGrand);
  await w.harness.behavior.emitThreadEvent("thread.archived", {
    thread: archivedGrand,
  } as never);
  await tick();
  expect(
    w.harness.inspection.realtimeSignals
      .slice(beforeGrand)
      .filter((s) => s.channel === archiveChannel("t1")),
  ).toHaveLength(1);

  // Child reporting a complete recap notifies its parent.
  const beforeReport = w.harness.inspection.realtimeSignals.length;
  await report(w, "child");
  await tick();
  expect(
    w.harness.inspection.realtimeSignals
      .slice(beforeReport)
      .filter((s) => s.channel === archiveChannel("t1")),
  ).toHaveLength(1);

  // Child transitioning to idle notifies its parent, which is now eligible.
  const beforeIdle = w.harness.inspection.realtimeSignals.length;
  const idleChild = { ...child, status: "idle" as const };
  w.threads.set("child", idleChild);
  await w.harness.behavior.emitThreadEvent("thread.idle", {
    thread: idleChild,
    lastAssistantText: null,
  } as never);
  await tick();
  expect(
    w.harness.inspection.realtimeSignals
      .slice(beforeIdle)
      .filter((s) => s.channel === archiveChannel("t1")),
  ).toHaveLength(1);
  expect(await suggestions(w)).toEqual({ t1: await recapId(w) });
});

it("coalesces bursty dependent settles and skips threads without an offerable recap", async () => {
  const w = await world();
  w.addThread("waiting-parent", { status: "idle", latestAttentionAt: 500 });
  await report(w, "waiting-parent", "waiting");
  const w1 = w.addThread("w1", {
    visibility: "hidden",
    lifecycleOwnerThreadId: "t1",
    status: "active",
  });
  const w2 = w.addThread("w2", {
    visibility: "hidden",
    lifecycleOwnerThreadId: "t1",
    status: "active",
  });
  const w3 = w.addThread("w3", {
    visibility: "hidden",
    lifecycleOwnerThreadId: "waiting-parent",
    status: "active",
  });
  await tick();

  const before = w.harness.inspection.realtimeSignals.length;
  await Promise.all(
    [w1, w2, w3].map((worker) => {
      const archived = { ...worker, archivedAt: Date.now() };
      w.threads.set(worker.id, archived);
      return w.harness.behavior.emitThreadEvent("thread.archived", {
        thread: archived,
      } as never);
    }),
  );
  await tick();
  const signals = w.harness.inspection.realtimeSignals.slice(before);
  expect(
    signals.filter((s) => s.channel === archiveChannel("t1")),
  ).toHaveLength(1);
  expect(
    signals.filter((s) => s.channel === archiveChannel("waiting-parent")),
  ).toEqual([]);
});

it("broadcasts archive refresh once when the plugin server starts", async () => {
  const w = await world();
  expect(
    w.harness.inspection.realtimeSignals.filter(
      (s) => s.channel === ARCHIVE_REFRESH_CHANNEL,
    ),
  ).toHaveLength(1);
});

it("offers Archive on an inferred complete turn only when archive eligibility is confirmed", async () => {
  const w = await fakeWorld({
    complete: () =>
      JSON.stringify({
        recap: "Answered the question.",
        state: "complete",
        ask: null,
        next: [],
      }),
  });
  worlds.push(w);
  w.addThread("t1", { status: "idle", latestAttentionAt: 500 });
  w.converse("t1", ["Explain how archive works"]);
  await w.harness.behavior.callRpc("refresh", null);
  await w.harness.behavior.runCli(["analyze", "t1"]);

  const targetId = analysisArchiveId(500);
  expect(await suggestions(w)).toEqual({ t1: targetId });

  // An active child blocks eligibility on inferred complete turns too.
  w.addThread("child", {
    parentThreadId: "t1",
    status: "active",
    latestAttentionAt: 510,
  });
  expect(await suggestions(w)).toEqual({});
  await expect(archive(w, targetId)).rejects.toThrow(/work|current/);

  // Removing the active child restores eligibility and allows archiving.
  w.threads.delete("child");
  expect(await suggestions(w)).toEqual({ t1: targetId });
  await archive(w, targetId);
  expect(w.threads.get("t1")!.archivedAt).not.toBeNull();
});

it("never offers Archive on inferred needs-input turns or when recap is disabled", async () => {
  const w = await fakeWorld({
    complete: () =>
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
  });
  worlds.push(w);
  w.addThread("t1", { status: "idle", latestAttentionAt: 500 });
  w.converse("t1", ["Clean up old threads"]);
  await w.harness.behavior.callRpc("refresh", null);
  await w.harness.behavior.runCli(["analyze", "t1"]);
  expect(await suggestions(w)).toEqual({});

  // Even for an inferred complete turn, disabling recap in Settings hides Archive.
  const w2 = await fakeWorld({
    complete: () =>
      JSON.stringify({
        recap: "Done.",
        state: "complete",
        ask: null,
      }),
  });
  worlds.push(w2);
  await w2.harness.behavior.callRpc("setRecapPrefs", {
    patch: { required: false },
  });
  w2.addThread("t1", { status: "idle", latestAttentionAt: 500 });
  w2.converse("t1", ["Quick question"]);
  await w2.harness.behavior.callRpc("refresh", null);
  await w2.harness.behavior.runCli(["analyze", "t1"]);
  expect(await suggestions(w2)).toEqual({});
});
