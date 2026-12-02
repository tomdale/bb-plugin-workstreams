import { afterEach, describe, expect, it } from "vitest";
import { fakeWorld } from "./fake-bb.ts";
import { openDatabase } from "../../src/server/db.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

async function setup(options: { onPrompt?: (prompt: string) => void } = {}) {
  let shelvesId = "";
  world = await fakeWorld({
    prefs: { advanced: { debugRecord: true } },
    complete: ({ prompt }) => {
      options.onPrompt?.(prompt);
      return JSON.stringify({
        recap: "Working on it",
        state: "needs-input",
        title: "Parent shelves task",
        workstreamId: shelvesId,
        proposed: null,
      });
    },
  });
  const w = world;
  const section = w.addSection("Storage");
  const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
  const storage = workstreamStore.create("Storage", "Storage product", null, [
    "Warehouse",
  ]);
  const shelves = workstreamStore.create(
    "Shelves",
    "Shelves feature",
    storage.id,
    ["Racks"],
  );
  shelvesId = shelves.id;
  workstreamStore.bindSection(section.id, storage.id);
  const thread = w.addThread("t_parent", {
    sectionId: section.id,
    title: "Parent shelves task",
  });
  const childThread = w.addThread("t_child", {
    parentThreadId: thread.id,
    title: "Child review subtask",
  });
  workstreamStore.assign(thread.id, shelves.id, {
    provenance: "automatic",
    evidence: "ev_1",
  });
  await w.harness.behavior.callRpc("refresh", null);
  return {
    w,
    section,
    workstreamStore: workstreamStore,
    storage,
    shelves,
    parentThread: thread,
    childThread,
  };
}

describe("CLI workstream commands", () => {
  it("tree prints sorted lexical complete list and supports --json", async () => {
    const { w, storage, shelves } = await setup();

    // Human output
    const listRes = await w.harness.behavior.runCli(["tree"]);
    expect(listRes.exitCode).toBe(0);
    expect(listRes.stdout).toContain("Storage");
    expect(listRes.stdout).toContain("Storage › Shelves");
    expect(listRes.stdout).toContain(storage.id);
    expect(listRes.stdout).toContain(shelves.id);
    expect(listRes.stdout).toContain("[aliases: Warehouse]");
    expect(listRes.stdout).toContain("[aliases: Racks]");

    // JSON output
    const jsonRes = await w.harness.behavior.runCli(["tree", "--json"]);
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout);
    expect(parsed.workstreams).toHaveLength(2);
    expect(
      parsed.workstreams.map((e: { name: string }) => e.name).sort(),
    ).toEqual(["Shelves", "Storage"]);
  });

  it("describe displays full details by name, alias, or ID and supports --json", async () => {
    const { w, storage, shelves, parentThread: thread } = await setup();

    // Show by exact name
    const showName = await w.harness.behavior.runCli(["describe", "Shelves"]);
    expect(showName.exitCode).toBe(0);
    expect(showName.stdout).toContain("Workstream: Storage › Shelves");
    expect(showName.stdout).toContain(`ID:              ${shelves.id}`);
    expect(showName.stdout).toContain("Aliases:         Racks");
    expect(showName.stdout).toContain("Threads:         2");

    // Show by alias
    const showAlias = await w.harness.behavior.runCli([
      "describe",
      "Warehouse",
    ]);
    expect(showAlias.exitCode).toBe(0);
    expect(showAlias.stdout).toContain(`ID:              ${storage.id}`);

    // Show by ID with --json
    const showJson = await w.harness.behavior.runCli([
      "describe",
      shelves.id,
      "--json",
    ]);
    expect(showJson.exitCode).toBe(0);
    const parsed = JSON.parse(showJson.stdout);
    expect(parsed.workstream.id).toBe(shelves.id);
    expect(parsed.path).toBe("Storage › Shelves");
    expect(parsed.threads).toContain(thread.id);

    // Unknown workstream throws clean error
    const showUnknown = await w.harness.behavior.runCli([
      "describe",
      "NonExistent",
    ]);
    expect(showUnknown.exitCode).not.toBe(0);
  });

  it("create creates a new workstream with a group and aliases", async () => {
    const { w, workstreamStore: workstreamStore } = await setup();

    const createRes = await w.harness.behavior.runCli([
      "create",
      "Bins",
      "--description",
      "Storage bins",
      "--group",
      "Storage",
      "--aliases",
      "Containers,Tubs",
    ]);
    expect(createRes.exitCode).toBe(0);
    expect(createRes.stdout).toContain('Created workstream "Bins"');

    const created = workstreamStore.list().find((e) => e.name === "Bins")!;
    expect(created).toBeDefined();
    expect(created.description).toBe("Storage bins");
    expect(created.aliases.sort()).toEqual(["Containers", "Tubs"]);
    const storage = workstreamStore.list().find((e) => e.name === "Storage")!;
    expect(created.parentId).toBe(storage.id);
  });

  it("edit updates name, description, and aliases atomically", async () => {
    const { w, workstreamStore: workstreamStore, shelves } = await setup();

    const editRes = await w.harness.behavior.runCli([
      "edit",
      shelves.id,
      "--name",
      "Custom Shelving",
      "--description",
      "Heavy duty shelving",
      "--aliases",
      "Industrial Racks",
    ]);
    expect(editRes.exitCode).toBe(0);

    const updated = workstreamStore.getById(shelves.id)!;
    expect(updated.name).toBe("Custom Shelving");
    expect(updated.description).toBe("Heavy duty shelving");
    expect(updated.aliases).toEqual(["Industrial Racks"]);
  });

  it("move moves a workstream under a new parent or to the top", async () => {
    const { w, workstreamStore: workstreamStore, shelves } = await setup();

    // Move shelves to the top
    const toRoot = await w.harness.behavior.runCli([
      "move",
      shelves.id,
      "--to",
      "top",
    ]);
    expect(toRoot.exitCode).toBe(0);
    expect(workstreamStore.getById(shelves.id)!.parentId).toBeNull();

    // Reparent back to Storage by name
    const toStorage = await w.harness.behavior.runCli([
      "move",
      shelves.id,
      "--to",
      "Storage",
    ]);
    expect(toStorage.exitCode).toBe(0);
    const storage = workstreamStore.list().find((e) => e.name === "Storage")!;
    expect(workstreamStore.getById(shelves.id)!.parentId).toBe(storage.id);
  });

  it("merge merges source into target and preserves assignments", async () => {
    const {
      w,
      workstreamStore: workstreamStore,
      shelves,
      parentThread: thread,
    } = await setup();
    const other = workstreamStore.create("Legacy Shelves", "Old", null, [
      "OldRacks",
    ]);

    const mergeRes = await w.harness.behavior.runCli([
      "merge",
      other.id,
      shelves.id,
    ]);
    expect(mergeRes.exitCode).toBe(0);
    expect(mergeRes.stdout).toContain('Merged "Legacy Shelves" into "Shelves"');

    expect(workstreamStore.getById(other.id)).toBeNull();
    expect(workstreamStore.getById(shelves.id)!.aliases).toContain("OldRacks");
    expect(workstreamStore.assignment(thread.id).workstreamId).toBe(shelves.id);
  });

  it("edit failure on alias conflict is atomic and rolls back name changes", async () => {
    const { w, workstreamStore: workstreamStore, shelves } = await setup();

    // Storage already has alias "Warehouse" in top-level scope.
    // Shelves is a child of Storage. Let's create a workstream with an alias
    // in Shelves' scope.
    workstreamStore.create("Drawers", "Drawers feature", shelves.parentId, [
      "Cabinets",
    ]);

    // Attempting to edit Shelves with a name change AND a conflicting alias with Drawers ("Cabinets")
    const failRes = await w.harness.behavior.runCli([
      "edit",
      shelves.id,
      "--name",
      "Modular Shelving",
      "--aliases",
      "Cabinets",
    ]);
    expect(failRes.exitCode).not.toBe(0);

    // Assert atomic rollback: Shelves must NOT have been renamed to "Modular Shelving"!
    const current = workstreamStore.getById(shelves.id)!;
    expect(current.name).toBe("Shelves");
    expect(current.aliases).toEqual(["Racks"]);
  });

  it("workstream mutations notify realtime views", async () => {
    const { w, shelves, storage } = await setup();

    const count0 = w.harness.inspection.realtimeSignals.length;

    // workstream create
    const createRes = await w.harness.behavior.runCli([
      "create",
      "Pallets",
      "--description",
      "Wood pallets",
    ]);
    expect(createRes.exitCode).toBe(0);
    expect(w.harness.inspection.realtimeSignals.length).toBeGreaterThan(count0);
    expect(w.harness.inspection.realtimeSignals.at(-1)?.channel).toBe(
      "changed",
    );

    const count1 = w.harness.inspection.realtimeSignals.length;

    // workstream edit
    const editRes = await w.harness.behavior.runCli([
      "edit",
      shelves.id,
      "--description",
      "Updated description",
    ]);
    expect(editRes.exitCode).toBe(0);
    expect(w.harness.inspection.realtimeSignals.length).toBeGreaterThan(count1);
    expect(w.harness.inspection.realtimeSignals.at(-1)?.channel).toBe(
      "changed",
    );

    const count2 = w.harness.inspection.realtimeSignals.length;

    // workstream move
    const reparentRes = await w.harness.behavior.runCli([
      "move",
      shelves.id,
      "--to",
      "top",
    ]);
    expect(reparentRes.exitCode).toBe(0);
    expect(w.harness.inspection.realtimeSignals.length).toBeGreaterThan(count2);
    expect(w.harness.inspection.realtimeSignals.at(-1)?.channel).toBe(
      "changed",
    );

    const count3 = w.harness.inspection.realtimeSignals.length;

    // workstream merge
    const mergeRes = await w.harness.behavior.runCli([
      "merge",
      shelves.id,
      storage.id,
    ]);
    expect(mergeRes.exitCode).toBe(0);
    expect(w.harness.inspection.realtimeSignals.length).toBeGreaterThan(count3);
    expect(w.harness.inspection.realtimeSignals.at(-1)?.channel).toBe(
      "changed",
    );
  });
});

describe("CLI thread workstream commands", () => {
  it("thread show displays thread workstream, status, provenance, and parent inheritance", async () => {
    const { w, parentThread, childThread, shelves } = await setup();

    // Parent thread show
    const rootRes = await w.harness.behavior.runCli([
      "thread",
      "show",
      parentThread.id,
    ]);
    expect(rootRes.exitCode).toBe(0);
    expect(rootRes.stdout).toContain(
      `Thread:          Parent shelves task (@thread:${parentThread.id})`,
    );
    expect(rootRes.stdout).toContain("Listed in:       Storage");
    expect(rootRes.stdout).toContain("Workstream:      Storage › Shelves");
    expect(rootRes.stdout).toContain(
      "Source:          chosen automatically from its requests",
    );

    // Child thread inherits its parent's workstream
    const childRes = await w.harness.behavior.runCli([
      "thread",
      "show",
      childThread.id,
    ]);
    expect(childRes.exitCode).toBe(0);
    expect(childRes.stdout).toContain(
      "Source:          follows its parent thread's workstream",
    );
    expect(childRes.stdout).toContain(
      "Parent source:   chosen automatically from its requests",
    );
    expect(childRes.stdout).toContain(
      `Follows parent:  @thread:${parentThread.id}`,
    );

    // JSON format
    const jsonRes = await w.harness.behavior.runCli([
      "thread",
      "show",
      parentThread.id,
      "--json",
    ]);
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout);
    expect(parsed.threadId).toBe(parentThread.id);
    expect(parsed.assignment.workstreamId).toBe(shelves.id);
  });

  it("thread move manually sets the parent's workstream when called on a child thread", async () => {
    const {
      w,
      workstreamStore: workstreamStore,
      childThread,
      parentThread,
      storage,
    } = await setup();
    const docks = workstreamStore.create("Docks", "Docks feature", storage.id);

    // Assign via child thread -> must mutate parent task!
    const assignRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      childThread.id,
      docks.id,
    ]);
    expect(assignRes.exitCode).toBe(0);
    expect(assignRes.stdout).toContain(
      `Moved @thread:${childThread.id} to "Docks" (Storage › Docks).`,
    );

    const threadAssignment = workstreamStore.assignment(parentThread.id);
    expect(threadAssignment.workstreamId).toBe(docks.id);
    expect(threadAssignment.provenance).toBe("manual");

    const childAssign = workstreamStore.assignment(childThread.id);
    expect(childAssign.workstreamId).toBe(docks.id);
    expect(childAssign.inheritedFrom).toBe(parentThread.id);
  });

  it("thread clear clears the thread's workstream to none and mutates the parent", async () => {
    const {
      w,
      workstreamStore: workstreamStore,
      childThread,
      parentThread,
    } = await setup();

    const clearRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      childThread.id,
      "none",
    ]);
    expect(clearRes.exitCode).toBe(0);
    expect(clearRes.stdout).toContain("to No workstream");

    const threadAssignment = workstreamStore.assignment(parentThread.id);
    expect(threadAssignment.status).toBe("none");
    expect(threadAssignment.workstreamId).toBeNull();
  });

  it("thread reclassify re-runs classification against the workstream tree", async () => {
    const {
      w,
      workstreamStore: workstreamStore,
      parentThread,
      shelves,
    } = await setup();
    workstreamStore.clear(parentThread.id);

    const reclassifyRes = await w.harness.behavior.runCli([
      "thread",
      "automatic",
      parentThread.id,
    ]);
    expect(reclassifyRes.exitCode).toBe(0);
    expect(reclassifyRes.stdout).toContain(
      `@thread:${parentThread.id} is now in`,
    );

    const assignment = workstreamStore.assignment(parentThread.id);
    expect(assignment.status).toBe("assigned");
    expect(assignment.workstreamId).toBe(shelves.id);
    expect(assignment.provenance).toBe("automatic");
  });

  it("thread mutations notify realtime views", async () => {
    const {
      w,
      workstreamStore: workstreamStore,
      parentThread,
      storage,
    } = await setup();
    const docks = workstreamStore.create("Docks", "Docks feature", storage.id);

    const count0 = w.harness.inspection.realtimeSignals.length;

    // task assign
    const assignRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      parentThread.id,
      docks.id,
    ]);
    expect(assignRes.exitCode).toBe(0);
    expect(w.harness.inspection.realtimeSignals.length).toBeGreaterThan(count0);
    expect(w.harness.inspection.realtimeSignals.at(-1)?.channel).toBe(
      "changed",
    );

    const count1 = w.harness.inspection.realtimeSignals.length;

    // task clear
    const clearRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      parentThread.id,
      "none",
    ]);
    expect(clearRes.exitCode).toBe(0);
    expect(w.harness.inspection.realtimeSignals.length).toBeGreaterThan(count1);
    expect(w.harness.inspection.realtimeSignals.at(-1)?.channel).toBe(
      "changed",
    );

    const count2 = w.harness.inspection.realtimeSignals.length;

    // task reclassify
    const reclassRes = await w.harness.behavior.runCli([
      "thread",
      "automatic",
      parentThread.id,
    ]);
    expect(reclassRes.exitCode).toBe(0);
    expect(w.harness.inspection.realtimeSignals.length).toBeGreaterThan(count2);
    expect(w.harness.inspection.realtimeSignals.at(-1)?.channel).toBe(
      "changed",
    );
  });

  it("thread reclassify on a child settles its parent thread at once, and organizing asks nothing more", async () => {
    const prompts: string[] = [];
    const {
      w,
      workstreamStore: workstreamStore,
      parentThread,
      childThread,
      shelves,
    } = await setup({
      onPrompt: (p) => prompts.push(p),
    });
    w.converse(parentThread.id, ["Design warehouse shelves distribution"]);
    w.converse(childThread.id, ["Fix minor child button styling"]);

    const reclassRes = await w.harness.behavior.runCli([
      "thread",
      "automatic",
      childThread.id,
    ]);
    expect(reclassRes.exitCode).toBe(0);

    const analysis = prompts.find((p) =>
      p.includes("You describe one agent thread"),
    )!;
    expect(analysis).toContain("Design warehouse shelves distribution");
    expect(analysis).not.toContain("Fix minor child button styling");
    const childAssign = workstreamStore.assignment(childThread.id);
    expect(childAssign.workstreamId).toBe(shelves.id);
    expect(childAssign.inheritedFrom).toBe(parentThread.id);

    const before = prompts.length;
    await w.harness.behavior.callRpc("organizeStatus", { action: "rebuild" });
    expect(prompts.length).toBe(before);
  });

  it("thread move and thread show work on archived top-level threads", async () => {
    const { w, workstreamStore, storage } = await setup();
    const docks = workstreamStore.create("Docks", "Docks feature", storage.id);
    const archived = w.addThread("t_archived", {
      title: "Archived loading dock work",
      archivedAt: 1_700_000_000_000,
    });

    const moveRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      `@thread:${archived.id}`,
      "Docks",
      "--json",
    ]);
    expect(moveRes.exitCode).toBe(0);
    const moveJson = JSON.parse(moveRes.stdout);
    expect(moveJson.assignment).toMatchObject({
      threadId: archived.id,
      workstreamId: docks.id,
      status: "assigned",
      provenance: "manual",
      label: "Storage › Docks",
      inheritedFrom: null,
    });
    expect(workstreamStore.assignment(archived.id)).toMatchObject({
      workstreamId: docks.id,
      provenance: "manual",
    });

    // `describe` sees the archived thread in its destination workstream.
    const descRes = await w.harness.behavior.runCli([
      "describe",
      "Docks",
      "--json",
    ]);
    expect(descRes.exitCode).toBe(0);
    expect(JSON.parse(descRes.stdout).threads).toContain(archived.id);

    // `thread show` reports archived status and the moved workstream.
    const showRes = await w.harness.behavior.runCli([
      "thread",
      "show",
      archived.id,
    ]);
    expect(showRes.exitCode).toBe(0);
    expect(showRes.stdout).toContain(
      `Thread:          Archived loading dock work (@thread:${archived.id})`,
    );
    expect(showRes.stdout).toContain(
      "Listed in:       not in sidebar (archived)",
    );
    expect(showRes.stdout).toContain("Workstream:      Storage › Docks");
    expect(showRes.stdout).toContain("Source:          moved there by you");

    const showJsonRes = await w.harness.behavior.runCli([
      "thread",
      "show",
      archived.id,
      "--json",
    ]);
    expect(showJsonRes.exitCode).toBe(0);
    expect(JSON.parse(showJsonRes.stdout)).toMatchObject({
      threadId: archived.id,
      archived: true,
      listedIn: null,
      assignment: {
        threadId: archived.id,
        workstreamId: docks.id,
        provenance: "manual",
      },
    });

    // Clearing an archived thread to `none` omits the active-sidebar phrasing.
    const clearRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      archived.id,
      "none",
    ]);
    expect(clearRes.exitCode).toBe(0);
    expect(clearRes.stdout).toBe(
      `Moved @thread:${archived.id} to No workstream.`,
    );
    expect(workstreamStore.assignment(archived.id)).toMatchObject({
      status: "none",
      workstreamId: null,
      provenance: "manual",
    });
  });

  it("thread move and thread show resolve archived child threads to their top-level parent", async () => {
    const { w, workstreamStore, storage, parentThread } = await setup();
    const docks = workstreamStore.create("Docks", "Docks feature", storage.id);
    const db = openDatabase(w.bb);

    // Three-level archived chain: grandparent -> parent -> child.
    const archivedRoot = w.addThread("t_arch_root", {
      title: "Archived root",
      archivedAt: 1_700_000_000_000,
    });
    const archivedMid = w.addThread("t_arch_mid", {
      title: "Archived mid",
      parentThreadId: archivedRoot.id,
      archivedAt: 1_700_000_000_000,
    });
    const archivedLeaf = w.addThread("t_arch_leaf", {
      title: "Archived leaf",
      parentThreadId: archivedMid.id,
      archivedAt: 1_700_000_000_000,
    });

    const moveLeafRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      archivedLeaf.id,
      docks.id,
      "--json",
    ]);
    expect(moveLeafRes.exitCode).toBe(0);
    expect(JSON.parse(moveLeafRes.stdout).assignment).toMatchObject({
      threadId: archivedLeaf.id,
      workstreamId: docks.id,
      provenance: "manual",
      inheritedFrom: archivedRoot.id,
    });

    // Only the top-level archived ancestor has a stored row; no orphaned child rows.
    const storedIds = (
      db.prepare("SELECT thread_id FROM ws_thread_workstream").all() as {
        thread_id: string;
      }[]
    ).map((r) => r.thread_id);
    expect(storedIds).toContain(archivedRoot.id);
    expect(storedIds).not.toContain(archivedMid.id);
    expect(storedIds).not.toContain(archivedLeaf.id);

    // The Info tab reads the same effective assignment outside the snapshot.
    await expect(
      w.harness.behavior.callRpc("recap_get", { threadId: archivedLeaf.id }),
    ).resolves.toMatchObject({
      assignment: {
        threadId: archivedLeaf.id,
        workstreamId: docks.id,
        inheritedFrom: archivedRoot.id,
      },
    });

    // `thread show` on the archived leaf inherits from the archived root.
    const showLeafRes = await w.harness.behavior.runCli([
      "thread",
      "show",
      archivedLeaf.id,
    ]);
    expect(showLeafRes.exitCode).toBe(0);
    expect(showLeafRes.stdout).toContain(
      "Listed in:       not in sidebar (archived)",
    );
    expect(showLeafRes.stdout).toContain("Workstream:      Storage › Docks");
    expect(showLeafRes.stdout).toContain(
      "Source:          follows its parent thread's workstream",
    );
    expect(showLeafRes.stdout).toContain(
      `Follows parent:  @thread:${archivedRoot.id}`,
    );

    // Archived child of an active parent updates the active parent, not the child.
    const archivedChildOfActive = w.addThread("t_arch_child_of_active", {
      title: "Archived child of active parent",
      parentThreadId: parentThread.id,
      archivedAt: 1_700_000_000_000,
    });
    const moveActiveParentRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      archivedChildOfActive.id,
      docks.id,
    ]);
    expect(moveActiveParentRes.exitCode).toBe(0);
    expect(workstreamStore.assignment(parentThread.id)).toMatchObject({
      workstreamId: docks.id,
      provenance: "manual",
    });
    const orphanRow = db
      .prepare("SELECT thread_id FROM ws_thread_workstream WHERE thread_id = ?")
      .get(archivedChildOfActive.id);
    expect(orphanRow).toBeUndefined();

    // Archived child whose parent no longer exists writes to itself without crashing.
    const orphanedArchived = w.addThread("t_arch_orphan", {
      title: "Archived orphan",
      parentThreadId: "t_deleted_parent",
      archivedAt: 1_700_000_000_000,
    });
    const moveOrphanRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      orphanedArchived.id,
      docks.id,
    ]);
    expect(moveOrphanRes.exitCode).toBe(0);
    expect(workstreamStore.assignment(orphanedArchived.id)).toMatchObject({
      workstreamId: docks.id,
      provenance: "manual",
    });
    expect(
      db
        .prepare(
          "SELECT thread_id FROM ws_thread_workstream WHERE thread_id = ?",
        )
        .get("t_deleted_parent"),
    ).toBeUndefined();

    // Cyclic archived parent links terminate cleanly.
    const cycleA = w.addThread("t_cycle_a", {
      title: "Cycle A",
      parentThreadId: "t_cycle_b",
      archivedAt: 1_700_000_000_000,
    });
    w.addThread("t_cycle_b", {
      title: "Cycle B",
      parentThreadId: cycleA.id,
      archivedAt: 1_700_000_000_000,
    });
    const moveCycleRes = await w.harness.behavior.runCli([
      "thread",
      "move",
      cycleA.id,
      docks.id,
    ]);
    expect(moveCycleRes.exitCode).toBe(0);
  });

  it("thread automatic refuses archived threads and active children of archived parents without changing provenance", async () => {
    const { w, workstreamStore, shelves } = await setup();
    const archivedParent = w.addThread("t_arch_parent", {
      title: "Archived parent",
      archivedAt: 1_700_000_000_000,
    });
    const activeChild = w.addThread("t_active_child_of_arch", {
      title: "Active child",
      parentThreadId: archivedParent.id,
    });
    workstreamStore.assign(archivedParent.id, shelves.id, {
      provenance: "manual",
    });

    const archAuto = await w.harness.behavior.runCli([
      "thread",
      "automatic",
      archivedParent.id,
    ]);
    expect(archAuto.exitCode).not.toBe(0);
    expect(archAuto.stderr).toContain("Archived threads cannot be classified");
    expect(workstreamStore.assignment(archivedParent.id).provenance).toBe(
      "manual",
    );

    const childAuto = await w.harness.behavior.runCli([
      "thread",
      "automatic",
      activeChild.id,
    ]);
    expect(childAuto.exitCode).not.toBe(0);
    expect(childAuto.stderr).toContain(`@thread:${archivedParent.id}`);
    expect(workstreamStore.assignment(archivedParent.id).provenance).toBe(
      "manual",
    );
  });

  it("thread commands reject unknown, deleted, and hidden threads", async () => {
    const { w, shelves } = await setup();
    const deleted = w.addThread("t_deleted", {
      title: "Deleted",
      archivedAt: 1_700_000_000_000,
      deletedAt: 1_700_000_001_000,
    });
    const hidden = w.addThread("t_hidden", {
      title: "Hidden worker",
      visibility: "hidden",
    });

    for (const id of ["t_does_not_exist", deleted.id, hidden.id]) {
      const moveRes = await w.harness.behavior.runCli([
        "thread",
        "move",
        id,
        shelves.id,
      ]);
      expect(moveRes.exitCode).not.toBe(0);
      expect(moveRes.stderr).toContain(`Unknown thread: "${id}"`);

      const showRes = await w.harness.behavior.runCli(["thread", "show", id]);
      expect(showRes.exitCode).not.toBe(0);
      expect(showRes.stderr).toContain(`Unknown thread: "${id}"`);
    }
  });

  it("reads and retries organization via CLI and rejects removed manual workstream commands", async () => {
    const { w } = await setup();

    // 1. organization read
    const readRes = await w.harness.behavior.runCli(["organize", "--json"]);
    expect(readRes.exitCode).toBe(0);
    const readState = JSON.parse(readRes.stdout);
    expect(readState).toHaveProperty("status");
    expect(readState).toHaveProperty("counts");

    // 2. organization rebuild
    const retryRes = await w.harness.behavior.runCli([
      "organize",
      "--rebuild",
      "--json",
    ]);
    expect(retryRes.exitCode).toBe(0);
    const retryState = JSON.parse(retryRes.stdout);
    expect(retryState.status).toBe("idle");

    // 3. Removed manual workstream commands are not recognized
    for (const cmd of [
      "file",
      "new",
      "prioritize",
      "edit",
      "handoff",
      "rebuild",
    ]) {
      const res = await w.harness.behavior.runCli([cmd]);
      expect(res.exitCode).not.toBe(0);
    }
  });

  it("reply inspects raw agent output and diagnoses malformed reply blocks by thread, mention, or URL", async () => {
    const { w, parentThread } = await setup();
    w.turn(parentThread.id);
    w.say(parentThread.id, ":::reply\n# Valid first reply\n:::\n");
    w.turn(parentThread.id);
    const broken = [
      ":::reply",
      "**Draft approval required.**",
      "",
      '```workstreams\n{"type":"context","topic":"PR approval"}\n```',
      "",
      "Closing paragraph.",
      ":::reply",
    ].join("\n");
    w.say(parentThread.id, broken);

    const textRes = await w.harness.behavior.runCli([
      "reply",
      `http://127.0.0.1:38886/projects/proj_1/threads/${parentThread.id}#msg=21`,
    ]);
    expect(textRes.exitCode).toBe(0);
    expect(textRes.stdout).toContain(`@thread:${parentThread.id}#msg=21`);
    expect(textRes.stdout).toContain("Status:   unclosed");
    expect(textRes.stdout).toContain(
      'Line 9: Closing line is ":::reply" — close ":::reply" with ":::" alone on a line, not ":::reply".',
    );
    expect(textRes.stdout).toContain(broken);

    const jsonRes = await w.harness.behavior.runCli([
      "reply",
      `@thread:${parentThread.id}#msg=11`,
      "--json",
    ]);
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout);
    expect(parsed).toMatchObject({
      threadId: parentThread.id,
      messageSeq: 11,
      status: "valid",
      issues: [],
      reply: { headline: "Valid first reply" },
    });
  });
});
