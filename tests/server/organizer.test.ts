import { afterEach, describe, expect, it, vi } from "vitest";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { RECAP_TOOL } from "../../src/domain/recap.ts";
import { fakeWorld } from "./fake-bb.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { openDatabase } from "../../src/server/db.ts";
import type { OrganizerState } from "../../src/server/contract.ts";
import { AgentRecaps } from "../../src/server/recap.ts";
import { WorkstreamService } from "../../src/server/service.ts";
import { Organizer } from "../../src/server/organizer.ts";
import { Journal } from "../../src/server/journal.ts";
import type { Analyzer } from "../../src/server/analyzer.ts";
import { createTestPluginHost } from "./test-host.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;

afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

const getOrg = async (w: World): Promise<OrganizerState> => {
  const result = (await w.harness.behavior.callRpc("organizeStatus", null)) as {
    state: OrganizerState;
  };
  return result.state;
};

const rebuildOrg = async (w: World): Promise<OrganizerState> => {
  const result = (await w.harness.behavior.callRpc("organizeStatus", {
    action: "rebuild",
  })) as { state: OrganizerState };
  return result.state;
};

describe("automatic update coordinator lifecycle", () => {
  it("initial populate: the turn-end analysis settles each thread's workstream, and organizing moves it", async () => {
    let lanternId = "";
    world = await fakeWorld({
      complete: () =>
        JSON.stringify({
          recap: "working",
          state: "needs-input",
          title: "Lantern work",
          workstreamId: lanternId,
          proposed: null,
        }),
    });
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    lanternId = workstreamStore.create("Lantern", "Product").id;
    w.addThread("t1", { title: "Lantern core fix", sectionId: null });
    w.addThread("t2", { title: "Lantern styling", sectionId: null });
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.runCli(["analyze", "t1"]);
    await w.harness.behavior.runCli(["analyze", "t2"]);

    const state = await rebuildOrg(w);
    expect(state.status).toBe("idle");
    expect(state.counts.activeThreads).toBe(2);
    expect(state.groups.map((g) => g.name)).toEqual(["Lantern"]);
    const section = w.sections.find((s) => s.name === "Lantern")!;
    expect(w.threads.get("t1")?.sectionId).toBe(section.id);
    expect(w.threads.get("t2")?.sectionId).toBe(section.id);
  });

  it("organizing never calls a model", async () => {
    const calls: string[] = [];
    world = await fakeWorld({
      complete: ({ prompt }) => {
        calls.push(prompt);
        return JSON.stringify({ recap: "r", state: "complete" });
      },
    });
    const w = world;
    w.addThread("t1", { title: "No topic yet" });
    await rebuildOrg(w);
    await rebuildOrg(w);
    expect(calls).toHaveLength(0);
  });
  it("new thread: a thread created from another starts with its workstream", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    w.addThread("t1", { title: "Lantern task 1" });
    workstreamStore.assign("t1", lantern.id, { provenance: "automatic" });
    await rebuildOrg(w);

    // A fork of t1 inherits its workstream as soon as it exists.
    const t2 = w.addThread("t2", {
      title: "Lantern task 2",
      sourceThreadId: "t1",
    });
    await w.harness.behavior.emitThreadEvent("thread.created", { thread: t2 });
    expect(workstreamStore.assignment("t2")).toMatchObject({
      workstreamId: lantern.id,
      provenance: "inherited",
    });
    const state = await rebuildOrg(w);
    expect(state.counts.activeThreads).toBe(2);
    const section = w.sections.find((s) => s.name === "Lantern")!;
    expect(w.threads.get("t2")?.sectionId).toBe(section.id);
  });
  it("correct identity: a manual workstream is authoritative and moves the thread", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    const compass = workstreamStore.create("Compass", "Product");

    w.addThread("t1", { title: "Ambiguous task" });
    // Initially assign to Lantern
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: lantern.id,
    });
    let state = await rebuildOrg(w);
    const lanternSec = w.sections.find((s) => s.name === "Lantern")!;
    expect(w.threads.get("t1")?.sectionId).toBe(lanternSec.id);

    // Manually reassign to Compass
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: compass.id,
    });
    state = await rebuildOrg(w);
    const compassSec = w.sections.find((s) => s.name === "Compass")!;
    expect(w.threads.get("t1")?.sectionId).toBe(compassSec.id);
    expect(state.groups.find((g) => g.name === "Compass")).toBeDefined();
  });

  it("archive: removes the emptied section on the next pass", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");

    w.addThread("t1", { title: "Lantern task" });
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: lantern.id,
    });
    await rebuildOrg(w);
    expect(w.sections.some((s) => s.name === "Lantern")).toBe(true);

    // Archive the thread
    const t1 = w.threads.get("t1")!;
    t1.archivedAt = Date.now();
    await w.harness.behavior.emitThreadEvent("thread.archived", { thread: t1 });

    const state = await rebuildOrg(w);
    expect(state.counts.activeThreads).toBe(0);
    expect(state.groups).toHaveLength(0);
    // Nothing is left to move into it, so the empty section is removed.
    expect(w.sections.some((s) => s.name === "Lantern")).toBe(false);
    expect(w.threads.get("t1")?.archivedAt).not.toBeNull();
  });

  it("done and return-to-active: completion updates status counts without changing visible load", async () => {
    world = await fakeWorld();
    const w = world;
    const db = openDatabase(w.bb);
    const workstreamStore = new WorkstreamStore(db);
    const lantern = workstreamStore.create("Lantern", "Product");
    const shelves = workstreamStore.create("Shelves", "Feature", lantern.id);

    // 4 tasks on Shelves
    for (let i = 1; i <= 4; i++) {
      w.addThread(`t${i}`, { title: `Shelves task ${i}` });
      await w.harness.behavior.callRpc("threadMove", {
        threadId: `t${i}`,
        workstreamId: shelves.id,
      });
    }

    let state = await rebuildOrg(w);
    expect(state.counts.activeThreads).toBe(4);
    expect(state.counts.completedThreads).toBe(0);

    // Mark 3 tasks done in analysis table
    const now = Date.now();
    for (let i = 1; i <= 3; i++) {
      const thread = w.threads.get(`t${i}`)!;
      thread.status = "idle";
      thread.updatedAt = now;
      thread.latestAttentionAt = now;
      db.prepare(
        "INSERT OR REPLACE INTO ws_analysis (thread_id, revision, at, result) VALUES (?, ?, ?, ?)",
      ).run(
        `t${i}`,
        now,
        now,
        JSON.stringify({
          revision: now,
          recap: "Finished",
          state: "complete",
          ask: null,
          subject: "Shelves",
          drift: null,
          title: null,
          model: "fake",
          traceId: null,
        }),
      );
    }

    // Now active count is 1, completed count is 3
    state = await rebuildOrg(w);
    expect(state.counts.activeThreads).toBe(1);
    expect(state.counts.completedThreads).toBe(3);
    // Four visible threads in one workstream stay in one section,
    // regardless of completion state.
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0]!.name).toBe("Lantern › Shelves");
    expect(state.groups[0]!.completedCount).toBe(3);
    expect(state.groups[0]!.activeCount).toBe(1);

    // Return to active: t1 receives a new message
    const thread1 = w.threads.get("t1")!;
    thread1.status = "active";
    thread1.updatedAt = now + 1000;
    thread1.latestAttentionAt = now + 1000;
    // revision now outranks assessment revision
    state = await rebuildOrg(w);
    expect(state.counts.activeThreads).toBe(2);
    expect(state.counts.completedThreads).toBe(2);
  });

  it("reparent: derived groups follow workstream moves", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const p1 = workstreamStore.create("ProductOne", "Product 1");
    const p2 = workstreamStore.create("ProductTwo", "Product 2");
    const feat = workstreamStore.create("FeatureX", "Feature", p1.id);

    w.addThread("t1", { title: "Feature X task" });
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: feat.id,
    });
    // ProductOne is a group holding FeatureX, so the thread lists under
    // the workstream's name prefixed by the group's name.
    let state = await rebuildOrg(w);
    expect(state.groups[0]!.name).toBe("ProductOne › FeatureX");

    // Reparent feat to p2
    await w.harness.behavior.callRpc("workstreamMove", {
      workstreamId: feat.id,
      parentId: p2.id,
    });
    state = await rebuildOrg(w);
    expect(state.groups[0]!.name).toBe("ProductTwo › FeatureX");
    const p2Sec = w.sections.find((s) => s.name === "ProductTwo › FeatureX")!;
    expect(w.threads.get("t1")?.sectionId).toBe(p2Sec.id);
  });

  it("merge: merges a workstream and updates each thread's derived workstream", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const oldProd = workstreamStore.create("OldProduct", "Old");
    const newProd = workstreamStore.create("NewProduct", "New");

    w.addThread("t1", { title: "Task 1" });
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: oldProd.id,
    });
    let state = await rebuildOrg(w);
    expect(state.groups[0]!.name).toBe("OldProduct");

    // Merge oldProd into newProd
    await w.harness.behavior.callRpc("workstreamMerge", {
      sourceWorkstreamId: oldProd.id,
      targetWorkstreamId: newProd.id,
    });
    state = await rebuildOrg(w);
    expect(state.groups[0]!.name).toBe("NewProduct");
    const newSec = w.sections.find((s) => s.name === "NewProduct")!;
    expect(w.threads.get("t1")?.sectionId).toBe(newSec.id);
  });

  it("no child inflation: child worker threads do not increment active counts", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");

    w.addThread("parent1", { title: "Parent task" });
    w.addThread("child1", {
      title: "Child worker 1",
      parentThreadId: "parent1",
    });
    w.addThread("child2", {
      title: "Child worker 2",
      parentThreadId: "parent1",
    });

    await w.harness.behavior.callRpc("threadMove", {
      threadId: "parent1",
      workstreamId: lantern.id,
    });

    const state = await rebuildOrg(w);
    // Only 1 top-level thread counted!
    expect(state.counts.totalThreads).toBe(1);
    expect(state.counts.activeThreads).toBe(1);
    expect(state.groups[0]!.totalCount).toBe(1);
  });

  it("retention on contraction: visible completed tasks remain navigable under the top-level workstream", async () => {
    world = await fakeWorld();
    const w = world;
    const db = openDatabase(w.bb);
    const workstreamStore = new WorkstreamStore(db);
    const lantern = workstreamStore.create("Lantern", "Product");

    // All tasks completed
    const now = Date.now();
    for (let i = 1; i <= 3; i++) {
      w.addThread(`t${i}`, { title: `Task ${i}` });
      await w.harness.behavior.callRpc("threadMove", {
        threadId: `t${i}`,
        workstreamId: lantern.id,
      });
      const thread = w.threads.get(`t${i}`)!;
      thread.status = "idle";
      thread.updatedAt = now;
      thread.latestAttentionAt = now;
      db.prepare(
        "INSERT OR REPLACE INTO ws_analysis (thread_id, revision, at, result) VALUES (?, ?, ?, ?)",
      ).run(
        `t${i}`,
        now,
        now,
        JSON.stringify({
          revision: now,
          recap: "Done",
          state: "complete",
          ask: null,
          subject: "Lantern",
          drift: null,
          title: null,
          model: "fake",
          traceId: null,
        }),
      );
    }

    const state = await rebuildOrg(w);
    expect(state.counts.activeThreads).toBe(0);
    expect(state.counts.completedThreads).toBe(3);
    // The top-level workstream is retained so all 3 completed tasks remain
    // navigable!
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0]!.name).toBe("Lantern");
    expect(state.groups[0]!.completedCount).toBe(3);
    const sec = w.sections.find((s) => s.name === "Lantern")!;
    expect(w.threads.get("t1")?.sectionId).toBe(sec.id);
  });

  it("no-workstream navigation: tasks with no workstream remain navigable in Other and are reported", async () => {
    world = await fakeWorld();
    const w = world;
    w.addThread("u1", { title: "Completely unresolved task" });

    const state = await rebuildOrg(w);
    expect(state.counts.noWorkstreamThreads).toBe(1);
    expect(state.noWorkstream).toHaveLength(1);
    expect(state.noWorkstream[0]!.id).toBe("u1");
    expect(state.noWorkstream[0]!.reason).toContain("no workstream");
    expect(w.threads.get("u1")?.sectionId).toBeNull();
  });

  it("stable group IDs: section ID is preserved when derived identity persists", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");

    w.addThread("t1", { title: "Task 1" });
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: lantern.id,
    });

    await rebuildOrg(w);
    const sec1 = w.sections.find((s) => s.name === "Lantern")!.id;

    // Trigger second pass with new thread in same product
    w.addThread("t2", { title: "Task 2" });
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t2",
      workstreamId: lantern.id,
    });
    const state2 = await rebuildOrg(w);
    const sec2 = w.sections.find((s) => s.name === "Lantern")!.id;

    // Reused same section ID!
    expect(sec2).toBe(sec1);
    expect(state2.groups[0]!.sectionId).toBe(sec1);
  });

  it("no repeated model updates for unchanged snapshot", async () => {
    let classifyCalls = 0;
    world = await fakeWorld({
      complete: ({ prompt }) => {
        if (prompt.includes("Classify the most specific")) {
          classifyCalls++;
          return JSON.stringify({ workstreamId: null, proposed: null });
        }
        return JSON.stringify({
          recap: "ok",
          state: "needs-input",
          subject: null,
        });
      },
    });

    const w = world;
    w.addThread("t1", { title: "Unchanging task" });

    await rebuildOrg(w);
    const initialCalls = classifyCalls;

    // Triggering when snapshot is unchanged makes 0 additional classify calls
    await getOrg(w);
    expect(classifyCalls).toBe(initialCalls);
  });

  it("no loops from derived writes", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");

    w.addThread("t1", { title: "Task 1" });
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: lantern.id,
    });

    await rebuildOrg(w);
    // Running refresh (reconcile) should detect NO external changes
    const refreshed = (await w.harness.behavior.callRpc("refresh", null)) as {
      changed: boolean;
    };
    expect(refreshed.changed).toBe(false);
  });

  it("multi-product partitions: derives groups across multiple products simultaneously without unknown identity errors", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const prodA = workstreamStore.create("ProductAlpha", "Product A");
    const featA = workstreamStore.create(
      "FeatureA",
      "Feature under A",
      prodA.id,
    );
    const otherA = workstreamStore.create("OtherA", "Other under A", prodA.id);
    const prodB = workstreamStore.create("ProductBeta", "Product B");
    const featB = workstreamStore.create(
      "FeatureB",
      "Feature under B",
      prodB.id,
    );

    // Add threads for Product A and Product B
    w.addThread("t-a1", { title: "Task A1" });
    w.addThread("t-a2", { title: "Task A2" });
    w.addThread("t-b1", { title: "Task B1" });
    w.addThread("t-b2", { title: "Task B2" });

    workstreamStore.assign("t-a1", featA.id, { provenance: "manual" });
    workstreamStore.assign("t-a2", otherA.id, { provenance: "manual" });
    workstreamStore.assign("t-b1", featB.id, { provenance: "manual" });
    workstreamStore.assign("t-b2", featB.id, { provenance: "manual" });

    const state = await rebuildOrg(w);
    expect(state.status).toBe("idle");
    expect(state.error).toBeNull();
    const groupNames = state.groups.map((g) => g.name);
    expect(groupNames.sort()).toEqual([
      "ProductAlpha › FeatureA",
      "ProductAlpha › OtherA",
      "ProductBeta › FeatureB",
    ]);
  });

  it("a manual No workstream choice stays: analysis never gives that thread one", async () => {
    world = await fakeWorld({
      complete: () =>
        JSON.stringify({
          recap: "ok",
          state: "needs-input",
          title: "Task",
          workstreamId: prodId,
          proposed: null,
        }),
    });
    let prodId = "";
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    prodId = workstreamStore.create("ProductA", "Product").id;
    w.addThread("t1", { title: "Task 1", status: "idle" });
    w.converse("t1", ["Do the thing"]);
    await w.harness.behavior.callRpc("refresh", null);
    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: null,
    });
    await w.harness.behavior.runCli(["analyze", "t1"]);
    expect(workstreamStore.assignment("t1")).toMatchObject({
      status: "none",
      provenance: "manual",
    });
  });
  it("section cleanup: rebound section is not deleted during cleanup", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const prodA = workstreamStore.create("Alpha", "Product Alpha");
    const prodB = workstreamStore.create("Beta", "Product Beta");

    // Existing section named Beta already bound to Alpha
    const sec = w.addSection("Beta");
    workstreamStore.bindSection(sec.id, prodA.id);

    // Thread t1 assigned to Beta
    w.addThread("t1", { title: "Beta task" });
    workstreamStore.assign("t1", prodB.id, { provenance: "manual" });

    const state = await rebuildOrg(w);
    expect(state.status).toBe("idle");
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0]!.name).toBe("Beta");

    // Section must NOT have been deleted
    expect(w.sections.some((s) => s.id === sec.id)).toBe(true);
    expect(w.threads.get("t1")?.sectionId).toBe(sec.id);
  });

  it("completed retention: completed root/sibling tasks retain navigation when active tasks expand to child features", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const prod = workstreamStore.create("Lantern", "Product");
    const f1 = workstreamStore.create("Core", "Core feature", prod.id);
    const f2 = workstreamStore.create("UI", "UI feature", prod.id);
    const f3 = workstreamStore.create("Docs", "Docs feature", prod.id);

    // 4 active tasks in Core, 4 active tasks in UI (above the threshold)
    for (let i = 1; i <= 4; i++) {
      w.addThread(`core-${i}`, { title: `Core task ${i}` });
      workstreamStore.assign(`core-${i}`, f1.id, { provenance: "manual" });
      w.addThread(`ui-${i}`, { title: `UI task ${i}` });
      workstreamStore.assign(`ui-${i}`, f2.id, { provenance: "manual" });
    }

    // 1 completed task on Core, 1 completed task on Docs (f3)
    w.addThread("done-thread", { title: "Lantern initial setup" });
    workstreamStore.assign("done-thread", f1.id, { provenance: "manual" });
    w.turn("done-thread", "completed");
    await w.harness.behavior.emitThreadEvent("thread.idle", {
      thread: w.threads.get("done-thread")!,
      lastAssistantText: "Done.",
    });

    w.addThread("done-docs", { title: "Docs task" });
    workstreamStore.assign("done-docs", f3.id, { provenance: "manual" });
    w.turn("done-docs", "completed");
    await w.harness.behavior.emitThreadEvent("thread.idle", {
      thread: w.threads.get("done-docs")!,
      lastAssistantText: "Done.",
    });

    const state = await rebuildOrg(w);
    expect(state.status).toBe("idle");

    // Completed tasks must NOT be in No workstream
    expect(
      state.noWorkstream.filter((u) => u.id === "done-thread"),
    ).toHaveLength(0);
    expect(state.noWorkstream.filter((u) => u.id === "done-docs")).toHaveLength(
      0,
    );

    // Completed tasks must be in native sections, not Other!
    const doneThread = w.threads.get("done-thread");
    const doneDocsThread = w.threads.get("done-docs");
    expect(doneThread?.sectionId).not.toBeNull();
    expect(doneDocsThread?.sectionId).not.toBeNull();

    // Each completed thread keeps its own workstream.
    const coreGroup = state.groups.find((g) => g.name === "Lantern › Core");
    expect(coreGroup?.threads.some((r) => r.id === "done-thread")).toBe(true);
    const docsGroup = state.groups.find((g) => g.name === "Lantern › Docs");
    expect(docsGroup?.threads.some((r) => r.id === "done-docs")).toBe(true);
  });

  it("section safety: adopted external user-created section is not deleted when empty", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const prod = workstreamStore.create("Docs", "Docs Product");

    // User created native section named Docs in BB before Workstreams ran
    const userSec = w.addSection("Docs");
    openDatabase(w.bb)
      .prepare(
        "INSERT INTO ws_section (section_id, created_by) VALUES (?, 'user') ON CONFLICT(section_id) DO UPDATE SET created_by = 'user'",
      )
      .run(userSec.id);

    // Active task in Docs adopts the user section
    w.addThread("t1", { title: "Docs task" });
    workstreamStore.assign("t1", prod.id, { provenance: "manual" });

    const state1 = await rebuildOrg(w);
    expect(state1.groups[0]!.sectionId).toBe(userSec.id);

    // Task archives, leaving Docs empty
    const t1 = w.threads.get("t1")!;
    t1.archivedAt = Date.now();
    await w.harness.behavior.emitThreadEvent("thread.archived", { thread: t1 });
    const state2 = await rebuildOrg(w);
    expect(state2.groups).toHaveLength(0);

    // External user section must NOT be deleted from BB!
    expect(w.sections.some((s) => s.id === userSec.id)).toBe(true);
  });

  it("concurrent rebuild: rebuild during active run is not swallowed and executes fresh pass", async () => {
    world = await fakeWorld();
    const w = world;
    w.addThread("t1", { title: "Task 1" });
    await rebuildOrg(w);
    const [res1, res2] = await Promise.all([rebuildOrg(w), rebuildOrg(w)]);
    expect(res1.status).toBe("idle");
    expect(res2.status).toBe("idle");
  });
  it("partial mutations state truth: partial native mutations are reflected in state on sync failure", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const prodA = workstreamStore.create("Alpha", "Product Alpha");
    const prodB = workstreamStore.create("Beta", "Product Beta");

    w.addThread("t-alpha", { title: "Alpha task" });
    w.addThread("t-beta", { title: "Beta task" });
    workstreamStore.assign("t-alpha", prodA.id, { provenance: "manual" });
    workstreamStore.assign("t-beta", prodB.id, { provenance: "manual" });

    // Inject SDK failure on thread update for t-beta
    let failBeta = true;
    w.harness.sdk.stub(
      "threads.update",
      async (args: { threadId: string; sectionId: string | null }) => {
        if (failBeta && args.threadId === "t-beta") {
          throw new Error("SDK thread update failed for t-beta");
        }
        const t = w.threads.get(args.threadId);
        if (t) t.sectionId = args.sectionId;
        return t as never;
      },
    );

    const failedState = await rebuildOrg(w);
    expect(failedState.status).toBe("failed");
    expect(failedState.error).toContain("SDK thread update failed for t-beta");

    // State truth: t-alpha was updated and has its section, groups reflect derived state
    expect(failedState.groups.length).toBeGreaterThan(0);
    const alphaGroup = failedState.groups.find((g) => g.name === "Alpha");
    expect(alphaGroup).toBeDefined();
    expect(alphaGroup?.sectionId).not.toBeNull();
  });

  it("event lifecycle: workstream changes trigger the organizer without a rebuild", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    const compass = workstreamStore.create("Compass", "Navigation product");
    const t1 = w.addThread("t1", {
      title: "Lantern core fix",
      sectionId: null,
    });
    await w.harness.behavior.emitThreadEvent("thread.created", { thread: t1 });

    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: lantern.id,
    });
    await vi.waitFor(
      () => {
        const section = w.sections.find((s) => s.name === "Lantern");
        expect(section).toBeDefined();
        expect(w.threads.get("t1")?.sectionId).toBe(section!.id);
      },
      { timeout: 2000 },
    );

    await w.harness.behavior.callRpc("threadMove", {
      threadId: "t1",
      workstreamId: compass.id,
    });
    await vi.waitFor(
      () => {
        const section = w.sections.find((s) => s.name === "Compass");
        expect(section).toBeDefined();
        expect(w.threads.get("t1")?.sectionId).toBe(section!.id);
      },
      { timeout: 2000 },
    );
  });
});

describe("organizer pass cost", () => {
  /** Tree reads and recap scans in one forced pass with nothing to move. */
  const passReads = async (roots: number) => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    for (let i = 0; i < roots; i++) {
      w.addThread(`t${i}`, { title: `Lantern task ${i}` });
      workstreamStore.assign(`t${i}`, lantern.id, { provenance: "manual" });
    }
    await rebuildOrg(w);
    const list = vi.spyOn(WorkstreamStore.prototype, "list");
    const assignment = vi.spyOn(WorkstreamStore.prototype, "assignment");
    const recaps = vi.spyOn(AgentRecaps.prototype, "all");
    try {
      await rebuildOrg(w);
      return {
        lists: list.mock.calls.length,
        assignments: assignment.mock.calls.length,
        recapScans: recaps.mock.calls.length,
      };
    } finally {
      vi.restoreAllMocks();
      await w.harness.lifecycle.dispose();
      world = null;
    }
  };

  it("reads the workstream tree a fixed number of times, however many threads there are", async () => {
    const few = await passReads(2);
    // Below six threads, so no category assessment adds reads of its own.
    const many = await passReads(5);
    expect(many.lists).toBe(few.lists);
    expect(many).toMatchObject({ assignments: 0, recapScans: 0 });
  });

  it("drops a plan whose workstreams changed while it waited on BB, then applies the new one", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    const compass = workstreamStore.create("Compass", "Navigation");
    w.addThread("t1", { title: "Task" });
    workstreamStore.assign("t1", lantern.id, { provenance: "manual" });
    let moved = false;
    const created: string[] = [];
    w.harness.sdk.stub("threadSections.create", async ({ name }) => {
      created.push(name);
      // The user picks another workstream while BB creates the section.
      if (!moved) {
        moved = true;
        workstreamStore.assign("t1", compass.id, { provenance: "manual" });
      }
      return w.addSection(name) as never;
    });
    await rebuildOrg(w);
    await vi.waitFor(() => {
      const section = w.sections.find((s) => s.name === "Compass");
      expect(section).toBeDefined();
      expect(w.threads.get("t1")?.sectionId).toBe(section!.id);
    });
    expect(created).toEqual(["Lantern", "Compass"]);
  });
});

describe("organizer triggers", () => {
  it("runs a pass for a top-level thread's turn, not for a hidden thread's or a child's", async () => {
    world = await fakeWorld();
    const w = world;
    const parent = w.addThread("parent", { title: "Parent" });
    const child = w.addThread("child", { parentThreadId: "parent" });
    const orphan = w.addThread("orphan", { parentThreadId: "archived" });
    const hidden = w.addThread("worker", { visibility: "hidden" });
    await w.harness.behavior.callRpc("refresh", null);
    await rebuildOrg(w);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
    // Let the passes that project learning's first sweep schedules finish.
    await settle();
    const reconcile = vi.spyOn(WorkstreamService.prototype, "reconcile");
    const passesAfter = async (thread: typeof parent) => {
      reconcile.mockClear();
      await w.harness.behavior.emitThreadEvent("thread.active", { thread });
      await settle();
      return reconcile.mock.calls.length;
    };
    expect(await passesAfter(hidden)).toBe(0);
    expect(await passesAfter(child)).toBe(0);
    expect(await passesAfter(parent)).toBeGreaterThan(0);
    // Its parent isn't visible, so the organizer treats it as top-level.
    expect(await passesAfter(orphan)).toBeGreaterThan(0);
  });

  it("plans from a reconcile that just finished unless another trigger came first", async () => {
    let listings = 0;
    const host = createTestPluginHost({
      pluginId: "organizer-inventory",
      sdk: {
        threads: {
          list: async () => {
            listings++;
            return [];
          },
        },
        threadSections: { list: async () => [] },
      } as never,
    });
    try {
      const db = openDatabase(host.bb);
      const journal = new Journal(db);
      const service = new WorkstreamService(
        () => host.bb.sdk,
        db,
        journal,
        () => {},
      );
      const organizer = new Organizer({
        sdk: () => host.bb.sdk,
        db,
        service,
        workstreamStore: new WorkstreamStore(db),
        analyzer: { forThreads: () => ({}) } as unknown as Analyzer,
        hasActiveMembers: async () => false,
        onChange: () => {},
      });
      await organizer.run();
      const pass = async (fresh: boolean, interrupted: boolean) => {
        const since = organizer.revision();
        await service.reconcile();
        if (interrupted) organizer.trigger(60_000);
        organizer.trigger(60_000, fresh ? since : undefined);
        listings = 0;
        await organizer.run();
        return listings;
      };
      expect(await pass(true, false)).toBe(0);
      expect(await pass(false, false)).toBe(1);
      expect(await pass(true, true)).toBe(1);
      organizer.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });
});

type Entry = {
  action: string;
  source: string;
  status: string;
  rationale: string;
  detail: string | null;
  undo: unknown;
  threads: { id: string; name: string }[];
  workstreams: { id: string; name: string }[];
};

const organizerEntries = async (w: World): Promise<Entry[]> => {
  const { entries } = (await w.harness.behavior.callRpc("journal", null)) as {
    entries: Entry[];
  };
  return entries.filter(
    (e) =>
      e.source === "workstreams" &&
      e.action !== "categories-updated" &&
      e.action !== "title-updated",
  );
};

/** The thread's agent reports `state` for its latest turn. */
async function report(w: World, threadId: string, state: string) {
  await w.harness.behavior.resolveAgentConfiguration(
    makePluginAgentConfigurationContext({
      thread: { id: threadId, parentThreadId: null },
    }),
  );
  w.turn(threadId);
  await w.harness.behavior.callAgentTool(
    RECAP_TOOL,
    { state, headline: "Shipped the fix", latest: ["Fixed it"] },
    { threadId },
  );
}

describe("organizer status and Activity", () => {
  it("counts a thread whose agent reported it complete as completed", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    w.addThread("t1", { status: "idle", latestAttentionAt: 500 });
    w.addThread("t2", { status: "idle", latestAttentionAt: 500 });
    workstreamStore.assign("t1", lantern.id, { provenance: "manual" });
    workstreamStore.assign("t2", lantern.id, { provenance: "manual" });
    await w.harness.behavior.callRpc("refresh", null);

    await report(w, "t1", "complete");
    const state = await rebuildOrg(w);

    expect(state.counts.completedThreads).toBe(1);
    expect(state.counts.activeThreads).toBe(1);
    const member = state.groups[0]!.threads.find((r) => r.id === "t1");
    expect(member?.completed).toBe(true);
  });

  it("records each pass's section changes as one automatic entry", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    w.addThread("t1", { title: "Lantern core fix", sectionId: null });
    workstreamStore.assign("t1", lantern.id, { provenance: "manual" });

    await rebuildOrg(w);
    const section = w.sections.find((s) => s.name === "Lantern")!;
    const [entry, ...rest] = await organizerEntries(w);
    expect(rest).toHaveLength(0);
    expect(entry).toMatchObject({
      status: "applied",
      rationale: "1 thread moved, 1 workstream created",
      threads: [{ id: "t1", name: "Lantern core fix" }],
      workstreams: [{ id: section.id, name: "Lantern" }],
      undo: null,
    });
    expect(entry!.detail).toContain(
      "Moved “Lantern core fix” from Other to Lantern",
    );

    // A pass that changes nothing records nothing.
    await rebuildOrg(w);
    expect(await organizerEntries(w)).toHaveLength(1);
  });

  it("moves a thread back after a move made outside Workstreams, and says so", async () => {
    world = await fakeWorld();
    const w = world;
    const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
    const lantern = workstreamStore.create("Lantern", "Product");
    w.addThread("t1", { title: "Lantern core fix", sectionId: null });
    workstreamStore.assign("t1", lantern.id, { provenance: "manual" });
    await rebuildOrg(w);
    const home = w.sections.find((s) => s.name === "Lantern")!;

    const elsewhere = w.addSection("Elsewhere");
    w.threads.set("t1", { ...w.threads.get("t1")!, sectionId: elsewhere.id });
    await rebuildOrg(w);

    expect(w.threads.get("t1")?.sectionId).toBe(home.id);
    const [latest] = await organizerEntries(w);
    expect(latest!.detail).toContain(
      "Moved “Lantern core fix” from Elsewhere to Lantern",
    );
  });
});
