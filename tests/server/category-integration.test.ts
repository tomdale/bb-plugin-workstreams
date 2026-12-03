import { afterEach, expect, it, vi } from "vitest";
import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import { fakeWorld } from "./fake-bb.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { openDatabase } from "../../src/server/db.ts";
import type { WorkstreamState } from "../../src/domain/workstreams.ts";

const worlds: Awaited<ReturnType<typeof fakeWorld>>[] = [];
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.harness.lifecycle.dispose();
});

it("snoozes and archives prune categories without changing assignments or native sections", async () => {
  const calls: string[] = [];
  const world = await fakeWorld({
    complete: ({ prompt }) => {
      if (!prompt.includes("Organize the current collection")) return "{}";
      calls.push(prompt);
      const ids = [...prompt.matchAll(/^- \[(r\d+)\]/gm)].map(
        (match) => match[1]!,
      );
      return JSON.stringify({
        keep: false,
        reason: "Separates interface work and storage work.",
        categories: [
          { id: null, name: "Interface", threadIds: ids.slice(0, 3) },
          { id: null, name: "Storage", threadIds: ids.slice(3) },
        ],
      });
    },
  });
  worlds.push(world);
  const workstreamStore = new WorkstreamStore(openDatabase(world.bb));
  const workstream = workstreamStore.create("Vertex");
  for (let i = 0; i < 6; i++) {
    world.addThread(`t${i}`, { title: `Vertex work ${i}` });
    workstreamStore.assign(`t${i}`, workstream.id, { provenance: "manual" });
  }
  world.converse("t0", [
    "Build Vertex billing exports",
    "continue",
    "Investigate storage indexes instead of billing exports",
  ]);
  const state = async () =>
    (await world.harness.behavior.callRpc("state", null)) as {
      tree: WorkstreamState;
      changes: { revisions: Record<string, number> };
      analysis: Record<string, unknown>;
      recaps: Record<string, unknown>;
      dismissedRecaps: string[];
    };
  await world.harness.behavior.callRpc("organizeStatus", { action: "rebuild" });
  await vi.waitFor(async () => {
    expect(
      (await state()).tree.categories?.[workstream.id]?.categories,
    ).toHaveLength(2);
  });
  expect(calls[0]).toContain(
    "Latest request: Investigate storage indexes instead of billing exports",
  );
  expect(calls[0]).toContain("Earlier request: Build Vertex billing exports");
  const sections = [...world.threads.values()].map(
    (thread) => thread.sectionId,
  );
  expect(new Set(sections).size).toBe(1);
  for (let i = 0; i < 6; i++)
    expect(workstreamStore.assignment(`t${i}`)).toMatchObject({
      workstreamId: workstream.id,
      provenance: "manual",
    });
  // A dispatched follow-up alone does not recategorize until turn-end analysis
  // settles a changed goal.
  const dispatch = world.harness.registrations.hooks["message.dispatch"]!;
  await dispatch(
    makeMessageDispatchHookContext({
      thread: world.threads.get("t0")!,
      origin: null,
      input: {
        text: "Now investigate permission inheritance instead of storage indexes",
      },
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(calls).toHaveLength(1);

  const db = world.bb.storage.database();
  db.prepare(
    "INSERT OR REPLACE INTO ws_analysis(thread_id, revision, at, result) VALUES ('t0', 2, 2, ?)",
  ).run(
    JSON.stringify({
      revision: 2,
      at: 2,
      state: "complete",
      recap: "Pivoted",
      ask: null,
      goal: "Implement permission inheritance instead of storage indexes.",
      model: "fake",
    }),
  );
  await world.harness.behavior.callRpc("organizeStatus", { action: "rebuild" });
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]).toContain(
    "Desired outcome: Implement permission inheritance instead of storage indexes.",
  );

  // Keeping the same settled goal does not trigger another classification.
  await world.harness.behavior.callRpc("organizeStatus", { action: "rebuild" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(calls).toHaveLength(2);

  await world.harness.behavior.callRpc("snooze", {
    threadIds: ["t5"],
    until: null,
  });
  await world.harness.behavior.callRpc("organizeStatus", { action: "rebuild" });
  // A departure leaves the categories without asking the model again.
  await vi.waitFor(async () =>
    expect(
      (await state()).tree.categories?.[workstream.id]?.categories.flatMap(
        (category) => category.threadIds,
      ),
    ).not.toContain("t5"),
  );
  expect(calls).toHaveLength(2);
  db.prepare(
    "INSERT OR REPLACE INTO ws_analysis(thread_id, revision, at, result) VALUES ('t4', 1, 1, ?)",
  ).run(
    JSON.stringify({
      revision: 1,
      at: 1,
      state: "complete",
      recap: "Filed",
      ask: null,
      model: "fake",
    }),
  );
  db.prepare(
    "INSERT OR REPLACE INTO ws_agent_recap(thread_id, enrolled, dismissed, recap) VALUES ('t4', 1, 1, ?)",
  ).run(
    JSON.stringify({
      id: "report",
      turnId: "turn",
      at: 1,
      state: "complete",
      headline: "Filed",
      review: [],
      links: [],
    }),
  );
  const beforeArchive = await state();
  expect(
    beforeArchive.tree.categories?.[workstream.id]?.categories.flatMap(
      (c) => c.threadIds,
    ),
  ).toContain("t4");
  expect(beforeArchive.analysis.t4).toBeDefined();
  expect(beforeArchive.recaps.t4).toBeDefined();
  expect(beforeArchive.dismissedRecaps).toContain("report");
  const archived = { ...world.threads.get("t4")!, archivedAt: Date.now() };
  world.threads.set("t4", archived);
  await world.harness.behavior.emitThreadEvent("thread.archived", {
    thread: archived,
  } as never);
  const first = await state();
  expect(first.tree.assignments.t4).toBeUndefined();
  expect(first.analysis.t4).toBeUndefined();
  expect(first.recaps.t4).toBeUndefined();
  expect(first.dismissedRecaps).not.toContain("report");
  expect(
    db
      .prepare("SELECT enrolled FROM ws_agent_recap WHERE thread_id = 't4'")
      .get(),
  ).toEqual({ enrolled: 0 });
  expect(first.changes.revisions.analysis).toBe(
    beforeArchive.changes.revisions.analysis! + 1,
  );
  await vi.waitFor(async () =>
    expect(
      (await state()).tree.categories?.[workstream.id]?.categories.flatMap(
        (c) => c.threadIds,
      ),
    ).not.toContain("t4"),
  );
  const reconciled = await state();
  for (const slice of ["analysis", "recaps", "order"])
    expect(reconciled.changes.revisions[slice]).toBe(
      first.changes.revisions[slice],
    );
  expect(workstreamStore.assignment("t4").workstreamId).toBe(workstream.id);
  expect(calls).toHaveLength(2);
  await world.harness.behavior.callRpc("snooze", {
    threadIds: ["t3"],
    until: null,
  });
  await world.harness.behavior.callRpc("organizeStatus", { action: "rebuild" });
  await vi.waitFor(async () =>
    expect((await state()).tree.categories?.[workstream.id]).toBeUndefined(),
  );
  expect(calls).toHaveLength(2);
  expect([...world.threads.values()].map((thread) => thread.sectionId)).toEqual(
    sections,
  );
});
