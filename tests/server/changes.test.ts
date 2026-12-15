import { afterEach, describe, expect, it, vi } from "vitest";
import { ChangeFeed } from "../../src/server/changes.ts";
import type { ChangedSignal } from "../../src/domain/changes.ts";
import { openDatabase } from "../../src/server/db.ts";
import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { WorkstreamService } from "../../src/server/service.ts";
import { Journal } from "../../src/server/journal.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { createTestPluginHost } from "./test-host.ts";
import { fakeWorld } from "./fake-bb.ts";

const worlds: Awaited<ReturnType<typeof fakeWorld>>[] = [];
const hosts: ReturnType<typeof createTestPluginHost>[] = [];
afterEach(async () => {
  await Promise.all(
    [...worlds.splice(0), ...hosts.splice(0)].map((w) =>
      w.harness.lifecycle.dispose(),
    ),
  );
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("change feed", () => {
  it("publishes one signal per tick for any number of writes", async () => {
    const published: ChangedSignal[] = [];
    const feed = new ChangeFeed((signal) => published.push(signal));
    feed.notify({ slices: ["recaps"], threadIds: ["a"] });
    feed.notify({ slices: ["recaps"], threadIds: ["b"] });
    feed.notify({ slices: ["analysis"], threadIds: ["a"] });
    // A read in the same tick already sees the new revisions.
    expect(feed.stamp().revisions).toMatchObject({ recaps: 2, analysis: 1 });
    expect(published).toHaveLength(0);
    await tick();
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      revisions: { recaps: 2, analysis: 1, tree: 0, order: 0 },
      threadIds: ["a", "b"],
    });
  });

  it("marks every slice and thread when a write names no scope", async () => {
    const published: ChangedSignal[] = [];
    const feed = new ChangeFeed((signal) => published.push(signal));
    feed.notify({ slices: ["order"], threadIds: [] });
    feed.notify();
    await tick();
    expect(published).toHaveLength(1);
    expect(published[0]!.threadIds).toBeUndefined();
    expect(Object.values(published[0]!.revisions)).not.toContain(0);
    // The next tick starts with no threads named.
    feed.notify({ slices: ["order"], threadIds: [] });
    await tick();
    expect(published[1]!.threadIds).toEqual([]);
  });

  it("stops publishing once disposed", async () => {
    const published: ChangedSignal[] = [];
    const feed = new ChangeFeed((signal) => published.push(signal));
    feed.notify();
    feed.dispose();
    await tick();
    expect(published).toHaveLength(0);
  });
});

describe("client snapshot scope", () => {
  it("lists visible assignments exactly as the full read lists them", () => {
    const host = createTestPluginHost({ pluginId: "visible-assignments" });
    hosts.push(host);
    const db = openDatabase(host.bb);
    const workstreamStore = new WorkstreamStore(db);
    const workstream = workstreamStore.create("Billing", "Invoices");
    const seen = db.prepare(
      "INSERT INTO ws_seen_thread(thread_id, section_id, parent_thread_id, title) VALUES (?, NULL, ?, ?)",
    );
    seen.run("parent", null, "Parent");
    seen.run("child", "parent", "Child");
    // A child whose archived parent is no longer seen inherits its workstream.
    seen.run("orphan", "archived-parent", "Orphan");
    seen.run("other", null, "Other");
    workstreamStore.assign("parent", workstream.id, { provenance: "manual" });
    workstreamStore.assign("archived-parent", workstream.id, {
      provenance: "automatic",
    });
    workstreamStore.assign("archived", workstream.id, {
      provenance: "automatic",
    });
    const all = workstreamStore.assignments();
    const visible = workstreamStore.visibleAssignments();
    expect(Object.keys(visible).sort()).toEqual([
      "child",
      "orphan",
      "other",
      "parent",
    ]);
    for (const [id, assignment] of Object.entries(visible))
      expect(assignment).toEqual(all[id]);
    expect(visible.orphan).toMatchObject({
      workstreamId: workstream.id,
      inheritedFrom: "archived-parent",
    });
  });

  it("seeks each visible thread's analysis, recap and dismissal instead of scanning history", async () => {
    const w = await fakeWorld();
    worlds.push(w);
    const db = w.bb.storage.database();
    const prepare = vi.spyOn(db, "prepare");
    let queries: string[];
    try {
      await w.harness.behavior.callRpc("stateSlices", {
        slices: ["analysis", "recaps"],
      });
      queries = prepare.mock.calls.map(([sql]) => sql);
    } finally {
      prepare.mockRestore();
    }
    expect(queries).toHaveLength(3);
    for (const sql of queries) {
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as {
        detail: string;
      }[];
      expect(plan.map((row) => row.detail)).toEqual([
        expect.stringMatching(/^SCAN t\b/),
        expect.stringMatching(/^SEARCH [ar] USING INDEX .* \(thread_id=\?\)/),
      ]);
    }
  });

  it("looks up a thread's pending question through the pending/sending index", async () => {
    const w = await fakeWorld();
    worlds.push(w);
    const db = w.bb.storage.database();
    const prepare = vi.spyOn(db, "prepare");
    let query: string | undefined;
    try {
      const thread = w.addThread("unasked");
      await w.harness.behavior.emitThreadEvent("thread.active", { thread });
      query = prepare.mock.calls
        .map(([sql]) => sql)
        .find((sql) => sql.includes("FROM ws_question WHERE thread_id"));
    } finally {
      prepare.mockRestore();
    }
    expect(query).toBeDefined();
    expect(db.prepare(`EXPLAIN QUERY PLAN ${query}`).all("unasked")).toEqual([
      expect.objectContaining({
        detail: expect.stringContaining(
          "SEARCH ws_question USING INDEX ws_question_pending",
        ),
      }),
    ]);
  });

  it("reads one slice without the others, with the revisions it reflects", async () => {
    const w = await fakeWorld();
    worlds.push(w);
    const full = (await w.harness.behavior.callRpc("state", null)) as Record<
      string,
      unknown
    >;
    expect(full).not.toHaveProperty("organizeStatus");
    expect(full.changes).toMatchObject({ epoch: expect.any(String) });
    const slice = (await w.harness.behavior.callRpc("stateSlices", {
      slices: ["snoozes", "suggestions"],
    })) as Record<string, unknown>;
    expect(Object.keys(slice).sort()).toEqual([
      "changes",
      "pendingSuggestions",
      "snoozePrefs",
      "snoozes",
    ]);
  });

  it("names the slice and thread a snooze or recap write changed", async () => {
    const w = await fakeWorld();
    worlds.push(w);
    w.addThread("t1", { status: "idle" });
    await w.harness.behavior.callRpc("refresh", null);
    await tick();
    const before = w.harness.inspection.realtimeSignals.length;
    await w.harness.behavior.callRpc("snooze", {
      threadIds: ["t1"],
      until: Date.now() + 60_000,
    });
    await tick();
    const signals = w.harness.inspection.realtimeSignals
      .slice(before)
      .filter((signal) => signal.channel === "changed");
    expect(signals).toHaveLength(1);
    expect(signals[0]!.payload).toMatchObject({ threadIds: [] });
  });

  it("signals when a thread leaves the snapshot, though nothing was journaled", async () => {
    const w = await fakeWorld();
    worlds.push(w);
    w.addThread("t1", { status: "idle" });
    await w.harness.behavior.callRpc("refresh", null);
    await tick();
    const before = (await w.harness.behavior.callRpc("state", null)) as {
      changes: { revisions: Record<string, number> };
      tree: { assignments: Record<string, unknown> };
    };
    expect(before.tree.assignments.t1).toBeDefined();
    w.threads.set("t1", { ...w.threads.get("t1")!, archivedAt: Date.now() });
    const { changed } = (await w.harness.behavior.callRpc("refresh", null)) as {
      changed: boolean;
    };
    expect(changed).toBe(false);
    const after = (await w.harness.behavior.callRpc("state", null)) as {
      changes: { revisions: Record<string, number> };
      tree: { assignments: Record<string, unknown> };
    };
    expect(after.tree.assignments.t1).toBeUndefined();
    expect(after.changes.revisions.tree).toBeGreaterThan(
      before.changes.revisions.tree!,
    );
  });

  it("ignores hidden threads' lifecycle events, which never reach the snapshot", async () => {
    const w = await fakeWorld();
    worlds.push(w);
    w.addThread("t1", { status: "idle" });
    await w.harness.behavior.callRpc("refresh", null);
    await tick();
    const before = w.harness.inspection.realtimeSignals.length;
    const worker = w.addThread("worker", { visibility: "hidden" });
    for (const event of ["thread.created", "thread.archived"] as const)
      await w.harness.behavior.emitThreadEvent(event, {
        thread: { ...worker, archivedAt: Date.now() },
      } as never);
    await tick();
    expect(
      w.harness.inspection.realtimeSignals
        .slice(before)
        .filter((signal) => signal.channel === "changed"),
    ).toEqual([]);
  });

  it("does not restore an archived thread from an in-flight inventory read", async () => {
    const thread = makeThreadResponse({ id: "leaving" });
    let finish!: () => void;
    const listing = vi.fn(
      () =>
        new Promise<(typeof thread)[]>((resolve) => {
          finish = () => resolve([thread]);
        }),
    );
    const host = createTestPluginHost({
      sdk: {
        threads: { list: listing },
        threadSections: { list: async () => [] },
      } as never,
    });
    hosts.push(host);
    const db = openDatabase(host.bb);
    const changed = vi.fn();
    const service = new WorkstreamService(
      () => host.bb.sdk,
      db,
      new Journal(db),
      changed,
    );
    service.seeThread(thread.id, null, null);
    const reconcile = service.reconcile();
    await vi.waitFor(() => expect(listing).toHaveBeenCalledOnce());
    service.archived(thread.id);
    finish();
    await reconcile;
    expect(service.threads()).toEqual([]);
    expect(new WorkstreamStore(db).visibleAssignments()).toEqual({});
    expect(changed).not.toHaveBeenCalled();
  });

  it("names only the slices a visible thread's archive can change", async () => {
    const w = await fakeWorld();
    worlds.push(w);
    w.addThread("t1", { status: "idle" });
    await w.harness.behavior.callRpc("refresh", null);
    await tick();
    const read = async () =>
      (
        (await w.harness.behavior.callRpc("state", null)) as {
          changes: { revisions: Record<string, number> };
        }
      ).changes.revisions;
    const before = await read();
    const signals = w.harness.inspection.realtimeSignals.length;
    await w.harness.behavior.emitThreadEvent("thread.archived", {
      thread: { ...w.threads.get("t1")!, archivedAt: Date.now() },
    } as never);
    await tick();
    const after = await read();
    for (const slice of ["analysis", "recaps", "tree"])
      expect(after[slice]).toBeGreaterThan(before[slice]!);
    for (const slice of ["order", "snoozes", "suggestions"])
      expect(after[slice]).toBe(before[slice]);
    const changed = w.harness.inspection.realtimeSignals
      .slice(signals)
      .filter((signal) => signal.channel === "changed");
    expect(changed[0]?.payload).toMatchObject({ threadIds: ["t1"] });
  });
});
