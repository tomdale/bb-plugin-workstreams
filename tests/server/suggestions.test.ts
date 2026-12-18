import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeWorld } from "./fake-bb.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { getMeta, openDatabase, setMeta } from "../../src/server/db.ts";
import type { SuggestionsStateWire } from "../../src/server/contract.ts";
import { AUTO_COOLDOWN_MS, Suggestions } from "../../src/server/suggestions.ts";
import { Journal } from "../../src/server/journal.ts";
import { createTestPluginHost } from "./test-host.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
  vi.useRealTimers();
});

const CHOICE = "You choose the workstream for one agent thread";
const TIDY = "You maintain the workstreams and groups";

/** A world whose model answers tidy and arrival-routing prompts with these. */
async function setup(answers: {
  choice?: (prompt: string) => object;
  tidy?: (prompt: string) => object | Promise<object>;
}) {
  world = await fakeWorld({
    complete: async ({ prompt }) =>
      JSON.stringify(
        prompt.includes(TIDY)
          ? ((await answers.tidy?.(prompt)) ?? { edits: [] })
          : prompt.includes(CHOICE)
            ? (answers.choice?.(prompt) ?? {
                workstream: null,
                propose: null,
                scopeShift: false,
              })
            : { recap: "r", state: "needs-input" },
      ),
  });
  const w = world;
  const workstreamStore = new WorkstreamStore(openDatabase(w.bb));
  const rpc = <T>(method: string, input: unknown = null) =>
    w.harness.behavior.callRpc(method, input) as Promise<T>;
  const run = async () =>
    (await rpc<{ state: SuggestionsStateWire }>("suggestionsRun")).state;
  const decide = (ids: string[], decision: "accept" | "decline") =>
    rpc<{ applied: string[]; failed: { id: string; reason: string }[] }>(
      "suggestionsDecide",
      { ids, decision },
    );
  return { w, workstreamStore, rpc, run, decide };
}

const tidyEdit = (fields: Record<string, unknown>) => ({
  op: "rename",
  reason: "Because",
  from: null,
  into: null,
  workstream: null,
  parent: null,
  name: null,
  description: null,
  children: null,
  thread: null,
  split: null,
  ...fields,
});

describe("split suggestions (unified into tidy)", () => {
  it("previews a lasting workstream split in the unified tidy pass, and accepting moves every visible thread", async () => {
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "split",
            workstream: "automations",
            reason: "Planning apart from triggers",
            split: [
              {
                name: "Planning",
                description: "Design",
                threads: ["r1", "r2", "r3"],
              },
              {
                name: "Triggers",
                description: "Events",
                threads: ["r4", "r5", "r6"],
              },
            ],
          }),
        ],
      }),
    });
    const auto = workstreamStore.create("Automations", "The product");
    for (let i = 1; i <= 6; i++) {
      w.addThread(`t${i}`, { title: `Task ${i}` });
      workstreamStore.assign(`t${i}`, auto.id);
    }
    await rpc("refresh");
    const state = await run();
    const [split] = state.suggestions;
    expect(split).toMatchObject({
      kind: "edit",
      status: "pending",
      summary: "Split Automations into Planning, Triggers",
      reason: "Planning apart from triggers",
      problem: null,
    });
    expect(split!.headline).toBe(
      "Split Automations into Planning and Triggers",
    );
    // Review shows each new workstream and the threads that go to it.
    expect(split!.change).toEqual({
      op: "split",
      moves: [
        ["Planning", [1, 2, 3]],
        ["Triggers", [4, 5, 6]],
      ].map(([name, threads]) => ({
        from: [{ name: "Automations", created: false }],
        to: [
          { name: "Automations", created: false },
          { name, created: true },
        ],
        threads: (threads as number[]).map((n) => ({
          id: `t${n}`,
          title: `Task ${n}`,
        })),
        carried: 0,
      })),
    });
    // The wire carries it as data too: two new workstreams, six threads moved.
    expect(split!.delta?.workstreams.map((t) => [t.name, t.parentId])).toEqual([
      ["Planning", auto.id],
      ["Triggers", auto.id],
    ]);
    expect(split!.delta?.removed).toEqual([]);
    expect(split!.delta?.assignments).toHaveLength(6);
    // Nothing changes until it's accepted.
    expect(workstreamStore.workstreams(auto.id)).toBe(0);

    expect((await decide([split!.id], "accept")).applied).toEqual([split!.id]);
    expect(workstreamStore.workstreams(auto.id)).toBe(2);
    expect(workstreamStore.assignment("t1").label).toBe(
      "Automations › Planning",
    );
    expect(workstreamStore.assignment("t6").label).toBe(
      "Automations › Triggers",
    );

    // Undo puts the tree back, even after the organizer has bound the new
    // workstreams' sections.
    await rpc("organizeStatus", { action: "rebuild" });
    const { entries } = await rpc<{
      entries: { id: string; action: string }[];
    }>("journal", {});
    const entry = entries.find((e) => e.action === "suggestion-accepted")!;
    await rpc("undo", { entryId: entry.id });
    expect(workstreamStore.workstreams(auto.id)).toBe(0);
    expect(workstreamStore.assignment("t1").workstreamId).toBe(auto.id);
  });

  it("splits only visible threads, leaving historical archived threads safely on the parent group", async () => {
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "split",
            workstream: "harbor",
            reason: "Separates billing from access control.",
            split: [
              { name: "Billing", description: "Billing", threads: ["r1"] },
              {
                name: "Access Control",
                description: "Permissions",
                threads: ["r2"],
              },
            ],
          }),
        ],
      }),
    });
    const product = workstreamStore.create("Harbor");
    w.addThread("a", { title: "Billing invoice" });
    workstreamStore.assign("a", product.id);
    w.addThread("b", { title: "Role permissions" });
    workstreamStore.assign("b", product.id);
    w.addThread("archived", {
      title: "Archived permissions",
      archivedAt: Date.now(),
    });
    workstreamStore.assign("archived", product.id, {
      provenance: "manual",
      evidence: "original",
    });
    await rpc("refresh");
    const plan = (await run()).suggestions.find(
      (suggestion) => suggestion.change?.op === "split",
    )!;
    expect(plan).toBeTruthy();
    expect(JSON.stringify(plan.change)).not.toContain("Archived permissions");
    expect((await decide([plan.id], "accept")).applied).toEqual([plan.id]);
    expect(workstreamStore.assignment("a").label).toBe("Harbor › Billing");
    expect(workstreamStore.assignment("b").label).toBe(
      "Harbor › Access Control",
    );
    // Archived thread stays on the parent group with its original provenance.
    expect(workstreamStore.assignment("archived")).toMatchObject({
      workstreamId: product.id,
      provenance: "manual",
      evidence: "original",
    });
    // Additional child workstreams can still be created under the group via the server.
    const created = await rpc<{ workstream: { parentId: string | null } }>(
      "workstreamCreate",
      {
        name: "CLI",
        description: "Command line",
        parentId: product.id,
      },
    );
    expect(created.workstream.parentId).toBe(product.id);
  });

  it("still applies after threads move, close, or join, routing newcomers into proposed children", async () => {
    const choicePrompts: string[] = [];
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "split",
            workstream: "automations",
            reason: "Planning apart from triggers",
            split: [
              {
                name: "Planning",
                description: "Design",
                threads: ["r1", "r2", "r3"],
              },
              {
                name: "Triggers",
                description: "Events",
                threads: ["r4", "r5", "r6"],
              },
            ],
          }),
        ],
      }),
      choice: (prompt) => {
        choicePrompts.push(prompt);
        return {
          workstream: "automations/triggers",
          propose: null,
          scopeShift: false,
        };
      },
    });
    const auto = workstreamStore.create("Automations", "The product");
    const other = workstreamStore.create("Other", "");
    for (let i = 1; i <= 6; i++) {
      w.addThread(`t${i}`, { title: `Task ${i}` });
      workstreamStore.assign(`t${i}`, auto.id);
    }
    await rpc("refresh");
    const [split] = (await run()).suggestions;

    // One thread moves elsewhere and a new one joins.
    workstreamStore.assign("t6", other.id);
    w.addThread("t7", { title: "Task 7" });
    w.say("t7", "Fix webhook trigger retry");
    workstreamStore.assign("t7", auto.id);
    await rpc("refresh");
    const { state } = await rpc<{ state: SuggestionsStateWire }>("suggestions");
    expect(state.suggestions[0]).toMatchObject({
      problem: null,
      arrivals: [{ id: "t7", title: "Task 7" }],
    });

    expect((await decide([split!.id], "accept")).applied).toEqual([split!.id]);
    expect(choicePrompts[0]).toContain("[automations/planning] Planning");
    expect(choicePrompts[0]).toContain("[automations/triggers] Triggers");
    expect(workstreamStore.assignment("t1").label).toBe(
      "Automations › Planning",
    );
    expect(workstreamStore.assignment("t7").label).toBe(
      "Automations › Triggers",
    );
    // The thread that moved away stays where it went.
    expect(workstreamStore.assignment("t6").workstreamId).toBe(other.id);
  });

  it("repairs a group that holds visible threads beside workstreams", async () => {
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: (prompt) => {
        expect(prompt).toContain("[automations/triggers] Triggers");
        return {
          edits: [
            tidyEdit({
              op: "split",
              workstream: "automations",
              reason: "Files the loose thread",
              split: [{ name: "Triggers", description: "", threads: ["r1"] }],
            }),
          ],
        };
      },
    });
    const db = openDatabase(w.bb);
    const auto = workstreamStore.create("Automations", "The product");
    const triggers = workstreamStore.create("Triggers", "Events", auto.id);
    w.addThread("loose", { title: "Loose task" });
    db.prepare(
      "INSERT INTO ws_thread_workstream(thread_id, workstream_id, source) VALUES ('loose', ?, 'full')",
    ).run(auto.id);
    await rpc("refresh");
    const [repair] = (await run()).suggestions;
    await decide([repair!.id], "accept");
    expect(workstreamStore.assignment("loose").workstreamId).toBe(triggers.id);
  });
});

describe("tidy suggestions", () => {
  it("proposes edits with reasons, applies accepted ones, and remembers declined ones", async () => {
    let prompts: string[] = [];
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: (prompt) => {
        prompts.push(prompt);
        const id = (name: string) =>
          prompt.match(new RegExp(`\\[([a-z0-9-]+)\\] ${name} `))?.[1] ?? null;
        return {
          edits: [
            tidyEdit({
              op: "merge",
              from: id("Alpha"),
              into: id("Beta"),
              reason: "Same product",
            }),
            tidyEdit({
              op: "rename",
              workstream: id("Gamma"),
              name: "Gamma Two",
            }),
          ],
        };
      },
    });
    const a = workstreamStore.create("Alpha", "");
    const b = workstreamStore.create("Beta", "");
    const g = workstreamStore.create("Gamma", "");
    w.addThread("t1", { title: "Alpha task" });
    workstreamStore.assign("t1", a.id);
    w.addThread("t2", { title: "Beta task" });
    workstreamStore.assign("t2", b.id);
    w.addThread("t3", { title: "Gamma task" });
    workstreamStore.assign("t3", g.id);
    await rpc("refresh");
    const state = await run();
    expect(state.suggestions.map((s) => [s.summary, s.reason])).toEqual([
      ["Merge Alpha into Beta", "Same product"],
      ["Rename Gamma to Gamma Two", "Because"],
    ]);
    const [merge, rename] = state.suggestions;
    // Each suggestion remembers the call that proposed it, so a debug thread
    // about it can carry the prompt and response.
    const tidyCalls = await rpc<{ traces: { id: string; kind: string }[] }>(
      "traces",
      { kind: "tidy" },
    );
    expect(tidyCalls.traces.map((t) => t.kind)).toEqual(["tidy"]);
    expect(merge!.traceId).toBe(tidyCalls.traces[0]!.id);
    expect(rename!.traceId).toBe(tidyCalls.traces[0]!.id);
    expect(merge!.change).toEqual({
      op: "merge",
      moves: [
        {
          from: [{ name: "Alpha", created: false }],
          to: [{ name: "Beta", created: false }],
          threads: [{ id: "t1", title: "Alpha task" }],
          carried: 0,
        },
      ],
    });
    await decide([merge!.id], "accept");
    await decide([rename!.id], "decline");
    expect(workstreamStore.getById(a.id)).toBeNull();
    expect(workstreamStore.assignment("t1").workstreamId).toBe(b.id);
    expect(workstreamStore.getById(g.id)?.name).toBe("Gamma");

    // The next pass hears both decisions and drops the declined edit.
    prompts = [];
    const next = await run();
    expect(prompts[0]).toContain("You accepted: Merge Alpha into Beta");
    expect(prompts[0]).toContain("- Rename Gamma to Gamma Two");
    expect(next.suggestions.filter((s) => s.status === "pending")).toEqual([]);
  });

  it("drops an edit that would put threads beside workstreams", async () => {
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "move-workstream",
            workstream: "alpha",
            parent: "beta",
          }),
          tidyEdit({
            op: "group",
            name: "Plugins",
            description: "BB plugins",
            parent: null,
            children: ["alpha", "beta"],
          }),
        ],
      }),
    });
    workstreamStore.create("Alpha", "");
    const b = workstreamStore.create("Beta", "");
    w.addThread("t1", { title: "Beta task" });
    workstreamStore.assign("t1", b.id);
    await rpc("refresh");
    const state = await run();
    expect(state.suggestions.map((s) => s.summary)).toEqual([
      "Group Alpha, Beta under a new group, Plugins",
    ]);
  });

  it("applies a create, then an edit that names the created group", async () => {
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "group",
            name: "Vercel",
            description: "Work",
            parent: null,
            children: ["alpha"],
          }),
          tidyEdit({
            op: "move-workstream",
            workstream: "beta",
            parent: "new:Vercel",
          }),
        ],
      }),
    });
    const a = workstreamStore.create("Alpha", "");
    const b = workstreamStore.create("Beta", "");
    w.addThread("t1", { title: "Alpha task" });
    workstreamStore.assign("t1", a.id);
    await rpc("refresh");
    const [create, reparent] = (await run()).suggestions;
    expect(reparent!.summary).toBe("Move Beta into Vercel");
    expect(reparent!.headline).toBe("Move Beta into Vercel");
    // The group the create would make reads as new until it exists.
    expect(reparent!.change?.moves).toEqual([
      {
        from: [{ name: "Beta", created: false }],
        to: [
          { name: "Vercel", created: true },
          { name: "Beta", created: false },
        ],
        threads: [],
        carried: 0,
      },
    ]);
    // Accepted alone, the reparent waits for its workstream.
    const early = await decide([reparent!.id], "accept");
    expect(early.failed).toHaveLength(1);
    await decide([create!.id, reparent!.id], "accept");
    const vercel = workstreamStore.resolve("Vercel")!;
    expect(vercel).toBeTruthy();
    expect(workstreamStore.getById(a.id)?.parentId).toBe(vercel.id);
    expect(workstreamStore.getById(b.id)?.parentId).toBe(vercel.id);
  });
});

describe("an edit that needs a declined create", () => {
  it("is retired with the create it needs", async () => {
    const { workstreamStore, run, decide, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "group",
            name: "Vercel",
            description: "Work",
            parent: null,
            children: ["alpha"],
          }),
          tidyEdit({
            op: "move-workstream",
            workstream: "beta",
            parent: "new:Vercel",
          }),
        ],
      }),
    });
    workstreamStore.create("Alpha", "");
    workstreamStore.create("Beta", "");
    await rpc("refresh");
    const [create] = (await run()).suggestions;
    await decide([create!.id], "decline");
    const { state } = await rpc<{ state: SuggestionsStateWire }>("suggestions");
    expect(state.suggestions.filter((s) => s.status === "pending")).toEqual([]);
    expect(
      state.suggestions.find((s) => s.summary === "Move Beta into Vercel"),
    ).toMatchObject({
      status: "stale",
      problem:
        "Nothing left to change: It needs a workstream another suggestion would have created.",
    });
  });
});

describe("retiring", () => {
  it("retires suggestions that would change nothing, and keeps ones blocked for now", async () => {
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: (prompt) => {
        const id = (name: string) =>
          prompt.match(new RegExp(`\\[([a-z0-9-]+)\\] ${name} `))?.[1] ?? null;
        const thread = prompt.match(/\[(r\d+)\] Gamma task/)?.[1] ?? null;
        return {
          edits: [
            tidyEdit({
              op: "rename",
              workstream: id("Alpha"),
              name: "Alpha Two",
            }),
            tidyEdit({ op: "move-thread", thread, workstream: id("Beta") }),
            tidyEdit({
              op: "move-workstream",
              workstream: id("Delta"),
              parent: id("Beta"),
            }),
          ],
        };
      },
    });
    const a = workstreamStore.create("Alpha", "");
    const b = workstreamStore.create("Beta", "");
    const g = workstreamStore.create("Gamma", "");
    workstreamStore.create("Delta", "");
    w.addThread("t1", { title: "Gamma task" });
    workstreamStore.assign("t1", g.id);
    await rpc("refresh");
    const pending = (await run()).suggestions;
    expect(pending.map((s) => s.summary)).toEqual([
      "Rename Alpha to Alpha Two",
      "Move “Gamma task” to Beta",
      "Move Delta into Beta",
    ]);
    // Done by hand since: the rename and the move change nothing now.
    // Beta now holds a thread, so moving Delta under it is blocked, but only
    // for now.
    workstreamStore.rename(a.id, "Alpha Two");
    workstreamStore.assign("t1", b.id);
    await rpc("organizeStatus", { action: "rebuild" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { state } = await rpc<{ state: SuggestionsStateWire }>("suggestions");
    expect(
      state.suggestions
        .map((s) => [s.summary, s.status, s.problem])
        .sort(
          (x, y) =>
            String(x[1]).localeCompare(String(y[1])) ||
            String(x[0]).localeCompare(String(y[0])),
        ),
    ).toEqual([
      [
        "Move Delta into Beta",
        "pending",
        "The new parent holds threads, so it can't hold workstreams.",
      ],
      [
        "Move “Gamma task” to Beta",
        "stale",
        "Nothing left to change: The thread is already there.",
      ],
      [
        "Rename Alpha to Alpha Two",
        "stale",
        "Nothing left to change: It already has that name.",
      ],
    ]);
  });
});

describe("move-workstream with rename and context enrichment", () => {
  it("applies a tidy move-workstream rename and keeps the old name as an alias", async () => {
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "move-workstream",
            workstream: "beacon-code-review",
            parent: "beacon",
            name: "Code Review",
            reason: "Beacon Code Review is Beacon's pull request review area.",
          }),
        ],
      }),
    });
    const beacon = workstreamStore.create("Beacon", "");
    const auto = workstreamStore.create("Automations", "", beacon.id);
    const review = workstreamStore.create("Beacon Code Review", "");
    w.addThread("t1", { title: "Alert triage" });
    workstreamStore.assign("t1", auto.id);
    w.addThread("t2", { title: "Approve PRs" });
    workstreamStore.assign("t2", review.id);
    await rpc("refresh");
    const state = await run();
    const move = state.suggestions.find((s) => s.status === "pending");
    expect(move).toMatchObject({
      summary: "Move Beacon Code Review into Beacon as Code Review",
      reason: "Beacon Code Review is Beacon's pull request review area.",
    });
    expect((await decide([move!.id], "accept")).applied).toEqual([move!.id]);
    const moved = workstreamStore.getById(review.id)!;
    expect(moved).toMatchObject({ name: "Code Review", parentId: beacon.id });
    expect(moved.aliases).toContain("Beacon Code Review");
    expect(workstreamStore.assignment("t2").workstreamId).toBe(review.id);
  });

  it("includes stored thread digests, archived samples for sparse workstreams, and user-created provenance in tidy", async () => {
    const prompts: string[] = [];
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: (prompt) => {
        prompts.push(prompt);
        return { edits: [] };
      },
    });
    const db = openDatabase(w.bb);
    const liveWs = workstreamStore.create("Harbor", "Core app");
    const archWs = workstreamStore.create("Quill", "Agent harness");
    w.addThread("live-1", { title: "Reviewing PR 42" });
    workstreamStore.assign("live-1", liveWs.id);
    w.addThread("arch-1", {
      title: "Compaction study",
      archivedAt: Date.now(),
    });
    workstreamStore.assign("arch-1", archWs.id);
    db.prepare(
      "INSERT INTO ws_analysis(thread_id, revision, at, result) VALUES (?, 1, 100, ?)",
    ).run(
      "live-1",
      JSON.stringify({
        title: "Reviewing PR 42",
        goal: "Audit Harbor sidebar routing changes in PR 42.",
        state: "complete",
      }),
    );
    db.prepare(
      "INSERT INTO ws_analysis(thread_id, revision, at, result) VALUES (?, 1, 200, ?)",
    ).run(
      "arch-1",
      JSON.stringify({
        title: "Explaining compaction",
        goal: "Explain how Quill summarizes old turns on context overflow.",
        state: "complete",
      }),
    );
    await rpc("refresh");
    await run();
    expect(prompts[0]).toContain(
      "[harbor] Harbor — Core app (1 thread; user-created)",
    );
    expect(prompts[0]).toContain(
      "Audit Harbor sidebar routing changes in PR 42.",
    );
    expect(prompts[0]).toContain(
      "[archived] Explaining compaction — Explain how Quill summarizes old turns on context overflow.",
    );
  });

  it("drops obsolete accepted suggestions from tidy memory and auto-retires broken splits", async () => {
    const prompts: string[] = [];
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: (prompt) => {
        prompts.push(prompt);
        return {
          edits:
            prompts.length === 1
              ? [
                  tidyEdit({
                    op: "move-workstream",
                    workstream: "plugin-a",
                    parent: "harbor",
                    reason: "Plugin A sits under Harbor.",
                  }),
                  tidyEdit({
                    op: "split",
                    workstream: "dashboard",
                    reason: "Separates routing from switchers.",
                    split: [
                      {
                        name: "Routing",
                        description: "Navigation",
                        threads: ["r1"],
                      },
                      {
                        name: "Switcher",
                        description: "Scope picker",
                        threads: ["r2", "r3"],
                      },
                    ],
                  }),
                ]
              : [],
        };
      },
    });
    const harbor = workstreamStore.create("Harbor", "Core app");
    workstreamStore.create("App", "Native UI", harbor.id);
    const pluginA = workstreamStore.create("Plugin A", "External plugin");
    const dash = workstreamStore.create("Dashboard", "Web UI");
    w.addThread("t1", { title: "Fix nav" });
    w.addThread("t2", { title: "Mock switcher" });
    w.addThread("t3", { title: "Run switcher tests" });
    for (const id of ["t1", "t2", "t3"]) workstreamStore.assign(id, dash.id);
    await rpc("refresh");
    const first = await run();
    const move = first.suggestions.find(
      (s) => s.change?.op === "move-workstream",
    )!;
    const split = first.suggestions.find((s) => s.change?.op === "split")!;
    await decide([move.id], "accept");
    expect(workstreamStore.getById(pluginA.id)?.parentId).toBe(harbor.id);

    // User later moves Plugin A back to top level and moves t1 out of Dashboard
    // so only one split bucket keeps threads.
    workstreamStore.move(pluginA.id, null);
    workstreamStore.assign("t1", pluginA.id);
    await rpc("organizeStatus", { action: "rebuild" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const { state } = await rpc<{ state: SuggestionsStateWire }>("suggestions");
    expect(state.suggestions.find((s) => s.id === split.id)).toMatchObject({
      status: "stale",
      problem:
        "Nothing left to change: Only one of its workstreams still has threads.",
    });

    prompts.length = 0;
    await run();
    expect(prompts[0]).not.toContain("Move Plugin A into Harbor");
  });

  it("includes only multi-workstream coordination checkouts in tidy, not single-product repos", async () => {
    const prompts: string[] = [];
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: (prompt) => {
        prompts.push(prompt);
        return { edits: [] };
      },
    });
    const db = openDatabase(w.bb);
    const a = workstreamStore.create("Alpha", "Alpha product");
    const b = workstreamStore.create("Beta", "Beta product");
    const c = workstreamStore.create("Gamma", "Gamma product");
    // Single-product checkout where 4/4 threads belong to Alpha despite pointing elsewhere.
    for (let i = 1; i <= 4; i++) {
      w.addThread(`prod-${i}`, { title: `Alpha work ${i}` });
      workstreamStore.assign(`prod-${i}`, a.id);
      db.prepare(
        "INSERT INTO ws_thread_checkout(thread_id, path, elsewhere) VALUES (?, '/work/alpha/main', 1)",
      ).run(`prod-${i}`);
    }
    // True coordination hub spanning 3 distinct workstreams evenly.
    for (const [id, ws] of [
      ["hub-1", a],
      ["hub-2", b],
      ["hub-3", c],
    ] as const) {
      w.addThread(id, { title: `Hub work ${id}` });
      workstreamStore.assign(id, ws.id);
      db.prepare(
        "INSERT INTO ws_thread_checkout(thread_id, path, elsewhere) VALUES (?, '/work/hub', 1)",
      ).run(id);
    }
    await rpc("refresh");
    await run();
    const coordinationBlock =
      prompts[0]!.match(/<coordination>[\s\S]*?<\/coordination>/)?.[0] ?? "";
    expect(coordinationBlock).toBe(
      "<coordination>\n- /work/hub\n</coordination>",
    );
  });
});

describe("automatic tidy after changes", () => {
  it("runs for workstream changes and moves of top-level threads, but not repeated checks or title changes", async () => {
    let calls = 0;
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return { edits: [] };
      },
    });
    const alpha = workstreamStore.create("Alpha", "");
    w.addThread("t1", { title: "First" });
    workstreamStore.assign("t1", alpha.id);
    await rpc("refresh");
    await run();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const check = async () => {
      await rpc("organizeStatus", { action: "rebuild" });
      await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    };
    await check();
    expect(calls).toBe(1);
    w.threads.get("t1")!.title = "Renamed title";
    await rpc("refresh");
    await check();
    expect(calls).toBe(1);

    const beta = workstreamStore.create("Beta", "");
    await check();
    expect(calls).toBe(2);
    workstreamStore.assign("t1", beta.id);
    await check();
    expect(calls).toBe(3);
    workstreamStore.edit(beta.id, { description: "New scope" });
    await check();
    expect(calls).toBe(4);
    w.addThread("t2", { title: "New task" });
    await rpc("refresh");
    await check();
    expect(calls).toBe(5);
    w.threads.get("t2")!.archivedAt = Date.now();
    await rpc("refresh");
    await check();
    expect(calls).toBe(6);
    await check();
    expect(calls).toBe(6);
  });

  it("responds to ordinary workstream creation and thread lifecycle events", async () => {
    let calls = 0;
    const { w, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return { edits: [] };
      },
    });
    await run();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await rpc("workstreamCreate", {
      name: "Alpha",
      description: "",
      parentId: null,
      aliases: [],
    });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(2);
    const thread = w.addThread("new-thread", { title: "New task" });
    await w.harness.behavior.emitThreadEvent("thread.created", { thread });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(3);
  });

  it("discards an in-flight answer after the input changes and runs again", async () => {
    let calls = 0;
    let release!: (value: object) => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const { workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        if (calls > 1) return { edits: [] };
        started();
        return new Promise<object>((resolve) => {
          release = resolve;
        });
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    const pending = run();
    await entered;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    workstreamStore.create("Beta", "");
    release({
      edits: [
        tidyEdit({ op: "rename", workstream: "alpha", name: "Alpha Two" }),
      ],
    });
    const state = await pending;
    expect(state.suggestions.filter((s) => s.status === "pending")).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(calls).toBe(2);
  });

  it("baselines an older memo without making a call on upgrade", async () => {
    let calls = 0;
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return { edits: [] };
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    await run();
    const db = openDatabase(w.bb);
    setMeta(
      db,
      "suggestions_tidy",
      JSON.stringify({ at: 1, workstreams: [], roots: [], mess: null }),
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(calls).toBe(1);
    workstreamStore.create("Beta", "");
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(calls).toBe(2);
  });

  it("retains the last successful fingerprint when inference fails", async () => {
    let calls = 0;
    let fail = false;
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        if (fail) throw new Error("model offline");
        return { edits: [] };
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    await run();
    const db = openDatabase(w.bb);
    const before = JSON.parse(getMeta(db, "suggestions_tidy")!);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    workstreamStore.create("Beta", "");
    fail = true;
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(2);
    expect(JSON.parse(getMeta(db, "suggestions_tidy")!).fingerprint).toBe(
      before.fingerprint,
    );
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(2);
    fail = false;
    await run();
    expect(calls).toBe(3);
  });

  it("does not run a scheduled pass after suggestions are disabled", async () => {
    let calls = 0;
    const { workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return { edits: [] };
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    await run();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    workstreamStore.create("Beta", "");
    await rpc("organizeStatus", { action: "rebuild" });
    await rpc("setPrefs", { patch: { organize: { suggestions: false } } });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(1);
  });

  it("runs while pending edits wait and replaces them with the new pass's edits", async () => {
    let calls = 0;
    const { workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return {
          edits:
            calls === 1
              ? [
                  tidyEdit({
                    op: "rename",
                    workstream: "alpha",
                    name: "Alpha Two",
                  }),
                ]
              : [
                  tidyEdit({
                    op: "rename",
                    workstream: "beta",
                    name: "Beta Two",
                  }),
                ],
        };
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    const [first] = (await run()).suggestions;
    expect(first).toMatchObject({
      summary: "Rename Alpha to Alpha Two",
      status: "pending",
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    workstreamStore.create("Beta", "");
    await rpc("organizeStatus", { action: "rebuild" });
    const revBefore = (
      await rpc<{ changes: { revisions: Record<string, number> } }>(
        "stateSlices",
        { slices: ["suggestions"] },
      )
    ).changes.revisions.suggestions!;
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(2);
    const after = (await rpc<{ state: SuggestionsStateWire }>("suggestions"))
      .state.suggestions;
    expect(after.map((s) => [s.summary, s.status])).toEqual([
      ["Rename Beta to Beta Two", "pending"],
      ["Rename Alpha to Alpha Two", "stale"],
    ]);
    expect(after[1]).toMatchObject({
      id: first!.id,
      problem: "A newer pass replaced it.",
    });
    // Replacing 1 pending edit with 1 different pending edit must still
    // notify views even though the pending count did not change.
    const revAfter = (
      await rpc<{ changes: { revisions: Record<string, number> } }>(
        "stateSlices",
        { slices: ["suggestions"] },
      )
    ).changes.revisions.suggestions!;
    expect(revAfter).toBeGreaterThan(revBefore);
  });

  it("keeps existing pending edits when an automatic pass fails", async () => {
    let calls = 0;
    let fail = false;
    const { workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        if (fail) throw new Error("model offline");
        return {
          edits: [
            tidyEdit({
              op: "rename",
              workstream: "alpha",
              name: "Alpha Two",
            }),
          ],
        };
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    const [first] = (await run()).suggestions;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    workstreamStore.create("Beta", "");
    fail = true;
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(2);
    const after = (await rpc<{ state: SuggestionsStateWire }>("suggestions"))
      .state.suggestions;
    expect(after).toEqual([first]);
  });

  it("does not re-run tidy after declining an edit when the tree did not change", async () => {
    let calls = 0;
    const { workstreamStore, run, decide } = await setup({
      tidy: () => {
        calls++;
        return {
          edits: [
            tidyEdit({
              op: "rename",
              workstream: "alpha",
              name: "Alpha Two",
            }),
          ],
        };
      },
    });
    workstreamStore.create("Alpha", "");
    const [rename] = (await run()).suggestions;
    expect(calls).toBe(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await decide([rename!.id], "decline");
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(calls).toBe(1);
  });
});

describe("automatic tidy cooldown", () => {
  it("coalesces rapid changes inside the 15-minute cooldown into one pass when it expires", async () => {
    let calls = 0;
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return { edits: [] };
      },
    });
    const alpha = workstreamStore.create("Alpha", "");
    w.addThread("t1", { title: "First" });
    workstreamStore.assign("t1", alpha.id);
    await rpc("refresh");
    await run();
    expect(calls).toBe(1);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    // Burst of 3 changes across 10 minutes inside the cooldown window.
    w.addThread("t2", { title: "Second" });
    await rpc("refresh");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(calls).toBe(1);

    workstreamStore.create("Beta", "");
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(calls).toBe(1);

    w.addThread("t3", { title: "Third" });
    await rpc("refresh");
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(calls).toBe(1);

    // Passing the 15-minute mark fires exactly one coalesced pass.
    await vi.advanceTimersByTimeAsync(65_000);
    expect(calls).toBe(2);

    // After a quiet period past the cooldown, the next change runs in 2 seconds.
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 60_000);
    w.addThread("t4", { title: "Fourth" });
    await rpc("refresh");
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(calls).toBe(3);
  });

  it("lets manual Suggest now bypass the cooldown and cancels any queued automatic pass", async () => {
    let calls = 0;
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return { edits: [] };
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    await run();
    expect(calls).toBe(1);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    w.addThread("t2", { title: "Second" });
    await rpc("refresh");
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(calls).toBe(1);

    // Manual Suggest now runs immediately even inside the cooldown window.
    await run();
    expect(calls).toBe(2);

    // Advancing past the original cooldown deadline does not trigger a duplicate run.
    await vi.advanceTimersByTimeAsync(13 * 60_000);
    expect(calls).toBe(2);
  });

  it("still retires stale suggestions immediately during cooldown and skips the LLM call if changes revert", async () => {
    let calls = 0;
    const { w, workstreamStore, run, rpc } = await setup({
      tidy: () => {
        calls++;
        return {
          edits:
            calls === 1
              ? [
                  tidyEdit({
                    op: "move-thread",
                    thread: "r1",
                    workstream: "beta",
                  }),
                ]
              : [],
        };
      },
    });
    const alpha = workstreamStore.create("Alpha", "");
    const beta = workstreamStore.create("Beta", "");
    w.addThread("t1", { title: "First" });
    workstreamStore.assign("t1", alpha.id);
    await rpc("refresh");
    const [move] = (await run()).suggestions;
    expect(move?.status).toBe("pending");
    expect(calls).toBe(1);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    // Move t1 to beta, then immediately move it back to alpha inside cooldown.
    workstreamStore.assign("t1", beta.id);
    await rpc("organizeStatus", { action: "rebuild" });
    const afterMove = (
      await rpc<{ state: SuggestionsStateWire }>("suggestions")
    ).state.suggestions;
    expect(afterMove.find((s) => s.id === move!.id)?.status).toBe("stale");

    // Reverting t1 back to alpha restores the settled fingerprint.
    workstreamStore.assign("t1", alpha.id);
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 5_000);
    expect(calls).toBe(1);
  });
});

describe("a follow-up tidy pass", () => {
  it("runs after accepting a suggestion even while another edit is still pending", async () => {
    let tidyCalls = 0;
    const { w, workstreamStore, run, decide, rpc } = await setup({
      tidy: (prompt) => {
        tidyCalls++;
        const id = (name: string) =>
          prompt.match(new RegExp(`\\[([a-z0-9-]+)\\] ${name} `))?.[1] ?? null;
        return {
          edits:
            tidyCalls === 1
              ? [
                  tidyEdit({
                    op: "rename",
                    workstream: id("Alpha"),
                    name: "Alpha Two",
                  }),
                  tidyEdit({
                    op: "rename",
                    workstream: id("Beta"),
                    name: "Beta Two",
                  }),
                ]
              : [],
        };
      },
    });
    workstreamStore.create("Alpha", "");
    workstreamStore.create("Beta", "");
    w.addThread("t1", { title: "Alpha task" });
    workstreamStore.assign("t1", workstreamStore.resolve("Alpha")!.id);
    await rpc("refresh");
    const [renameAlpha, renameBeta] = (await run()).suggestions;
    expect(tidyCalls).toBe(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await decide([renameAlpha!.id], "accept");
    // The accepted edit schedules a follow-up (after cooldown) instead of
    // waiting on Beta's pending edit; rebuilding without another change must
    // not schedule a third pass.
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(tidyCalls).toBe(2);
    const suggestions = (
      await rpc<{ state: SuggestionsStateWire }>("suggestions")
    ).state.suggestions;
    expect(suggestions.find((s) => s.id === renameBeta!.id)).toMatchObject({
      status: "stale",
      problem: "A newer pass replaced it.",
    });
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    expect(tidyCalls).toBe(2);
  });
});

describe("suggestions CLI", () => {
  it("lists, runs, and accepts suggestions", async () => {
    const { w, workstreamStore, rpc } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({ op: "rename", workstream: "alpha", name: "Alpha Two" }),
        ],
      }),
    });
    const a = workstreamStore.create("Alpha", "");
    w.addThread("t1", { title: "Alpha task" });
    workstreamStore.assign("t1", a.id);
    await rpc("refresh");
    const cli = (...args: string[]) => w.harness.behavior.runCli(args);
    expect((await cli("suggestions")).stdout).toBe("No suggestions waiting.");
    const ran = await cli("suggestions", "run");
    expect(ran.stdout).toContain(
      "Rename Alpha to Alpha Two\n    Alpha → Alpha Two (with 1 thread)\n    Because",
    );
    const accepted = await cli("suggestions", "accept", "all");
    expect(accepted.stdout).toBe("Accepted 1 suggestion.");
    expect(workstreamStore.getById(a.id)?.name).toBe("Alpha Two");
  });
});

describe("suggestion checks after organizer passes", () => {
  it("checks again only when workstreams, threads' workstreams, visible threads, or the preference changed", async () => {
    const host = createTestPluginHost({ pluginId: "suggestion-checks" });
    try {
      const db = openDatabase(host.bb);
      const workstreamStore = new WorkstreamStore(db);
      let threads = [{ id: "t1", title: "One" }];
      let enabled = false;
      const suggestions = new Suggestions({
        db,
        inference: null as never,
        workstreamStore,
        journal: new Journal(db),
        model: async () => null as never,
        enabled: () => enabled,
        threads: () => threads,
        checkout: () => null,
        coordination: () => [],
        onChange: () => {},
        log: () => {},
      });
      const reads = vi.spyOn(workstreamStore, "assignments");
      const checks = () => reads.mock.calls.length;
      suggestions.checkIfChanged();
      const once = checks();
      expect(once).toBeGreaterThan(0);
      suggestions.checkIfChanged();
      expect(checks()).toBe(once);

      const workstream = workstreamStore.create("Lantern");
      suggestions.checkIfChanged();
      expect(checks()).toBe(once * 2);
      workstreamStore.assign("t1", workstream.id);
      suggestions.checkIfChanged();
      expect(checks()).toBe(once * 3);
      // A deleted thread's assignment is gone, which moves the revision.
      workstreamStore.forget("t1");
      suggestions.checkIfChanged();
      expect(checks()).toBe(once * 4);
      threads = [...threads, { id: "t2", title: "Two" }];
      suggestions.checkIfChanged();
      expect(checks()).toBe(once * 5);
      threads = [{ id: "t1", title: "Renamed" }, threads[1]!];
      suggestions.checkIfChanged();
      expect(checks()).toBe(once * 5);
      enabled = true;
      suggestions.checkIfChanged();
      expect(checks()).toBe(once * 6);
      suggestions.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("retires pending move-thread suggestions when their thread is archived, and keeps stored titles while not yet reconciled", async () => {
    const host = createTestPluginHost({
      pluginId: "suggestion-archive-retire",
    });
    try {
      const db = openDatabase(host.bb);
      const workstreamStore = new WorkstreamStore(db);
      const platform = workstreamStore.create("Platform");
      const reviews = workstreamStore.create("Reviews");
      workstreamStore.assign("t1", platform.id);
      workstreamStore.assign("t2", platform.id);
      db.prepare(
        "INSERT INTO ws_title (thread_id, observed, written, locked) VALUES (?, ?, ?, 0)",
      ).run("t1", "Review pull request 42", null);
      db.prepare(
        "INSERT INTO ws_analysis (thread_id, revision, at, result) VALUES (?, 1, ?, ?)",
      ).run("t2", 100, JSON.stringify({ title: "Stored analysis title" }));

      let ready = true;
      let threads = [
        { id: "t1", title: "Review pull request 42" },
        { id: "t2", title: "Stored analysis title" },
      ];
      const suggestions = new Suggestions({
        db,
        inference: null as never,
        workstreamStore,
        journal: new Journal(db),
        model: async () => null as never,
        enabled: () => false,
        threads: () => threads,
        threadsReady: () => ready,
        checkout: () => null,
        coordination: () => [],
        onChange: () => {},
        log: () => {},
      });
      const propose = (
        suggestions as unknown as {
          propose: (...args: unknown[]) => void;
        }
      ).propose.bind(suggestions);
      propose(
        "pass-1",
        { op: "move-thread", thread: "t1", workstream: reviews.id },
        "Fits Reviews",
        null,
      );
      propose(
        "pass-1",
        { op: "move-thread", thread: "t2", workstream: reviews.id },
        "Fits Reviews",
        null,
      );

      // Before inventory finishes loading on restart, threads() is empty, so
      // pending move-thread edits stay unretired and keep their stored titles
      // from ws_title / ws_analysis rather than degrading to "Untitled thread".
      ready = false;
      threads = [];
      suggestions.check();
      const beforeReady = suggestions.state().suggestions;
      expect(beforeReady.every((s) => s.status === "pending")).toBe(true);
      expect(beforeReady.map((s) => s.headline)).toEqual([
        "Move “Review pull request 42” to Reviews",
        "Move “Stored analysis title” to Reviews",
      ]);

      // Once inventory is ready and t1 is archived (no longer in threads()),
      // t1's move-thread suggestion retires while t2's remains pending.
      ready = true;
      threads = [{ id: "t2", title: "Stored analysis title" }];
      suggestions.checkIfChanged();
      const afterArchive = suggestions.state().suggestions;
      const t1 = afterArchive.find((s) =>
        s.summary.includes("Review pull request 42"),
      )!;
      const t2 = afterArchive.find((s) =>
        s.summary.includes("Stored analysis title"),
      )!;
      expect(t1.status).toBe("stale");
      expect(t1.problem).toBe(
        "Nothing left to change: That thread is no longer open.",
      );
      expect(t2.status).toBe("pending");
      expect(t2.problem).toBeNull();
      suggestions.dispose();
    } finally {
      await host.harness.lifecycle.dispose();
    }
  });

  it("pauses automatic tidy passes while a review pane holds a lease, defers in-flight replacements, and resumes on close", async () => {
    let calls = 0;
    let releaseInFlight: (() => void) | null = null;
    const { workstreamStore, run, rpc } = await setup({
      tidy: async () => {
        calls++;
        if (calls === 1)
          return {
            edits: [
              tidyEdit({
                op: "rename",
                workstream: "alpha",
                name: "Alpha Two",
              }),
            ],
          };
        if (calls === 2) {
          await new Promise<void>((resolve) => {
            releaseInFlight = resolve;
          });
          return {
            edits: [
              tidyEdit({
                op: "rename",
                workstream: "beta",
                name: "Beta Two",
              }),
            ],
          };
        }
        return {
          edits: [
            tidyEdit({
              op: "rename",
              workstream: "beta",
              name: "Beta Two",
            }),
          ],
        };
      },
    });
    workstreamStore.create("Alpha", "");
    await rpc("refresh");
    const [first] = (await run()).suggestions;
    expect(first?.summary).toBe("Rename Alpha to Alpha Two");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    // Advance past cooldown so the automatic pass starts promptly after the
    // debounce, then open the review pane while it is in flight.
    await vi.advanceTimersByTimeAsync(AUTO_COOLDOWN_MS + 500);
    workstreamStore.create("Beta", "");
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(2_100);
    expect(calls).toBe(2);
    expect(releaseInFlight).not.toBeNull();

    await rpc("suggestionsReviewing", { id: "pane-1", active: true });
    // Even after the in-flight pass resolves and another change arrives,
    // pending suggestions must not be replaced while the pane is open.
    releaseInFlight!();
    await vi.advanceTimersByTimeAsync(2_500);
    workstreamStore.create("Gamma", "");
    await rpc("organizeStatus", { action: "rebuild" });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(calls).toBe(2);
    const whileOpen = (
      await rpc<{ state: SuggestionsStateWire }>("suggestions")
    ).state.suggestions;
    expect(whileOpen.filter((s) => s.status === "pending")).toHaveLength(1);
    expect(whileOpen[0]?.id).toBe(first!.id);

    // Closing the review pane releases the lease and runs the deferred pass
    // (since the in-flight pass was deferred, cooldown never reset).
    await rpc("suggestionsReviewing", { id: "pane-1", active: false });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(calls).toBe(3);
    const afterClose = (
      await rpc<{ state: SuggestionsStateWire }>("suggestions")
    ).state.suggestions;
    expect(
      afterClose.filter((s) => s.status === "pending").map((s) => s.summary),
    ).toEqual(["Rename Beta to Beta Two"]);
  });

  it("keeps the same suggestion ID when a newer pass proposes the same edit", async () => {
    let reason = "First reason";
    const { workstreamStore, run } = await setup({
      tidy: () => ({
        edits: [
          tidyEdit({
            op: "rename",
            workstream: "alpha",
            name: "Alpha Two",
            reason,
          }),
        ],
      }),
    });
    workstreamStore.create("Alpha", "");
    const [first] = (await run()).suggestions;
    reason = "Updated reason";
    const second = (await run()).suggestions;
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({
      id: first!.id,
      status: "pending",
      reason: "Updated reason",
    });
  });
});
