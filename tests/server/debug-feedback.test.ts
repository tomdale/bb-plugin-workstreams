import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../src/server/db.ts";
import { savePrefs } from "../../src/server/prefs.ts";
import { WorkstreamStore } from "../../src/server/workstreams.ts";
import { fakeWorld } from "./fake-bb.ts";
import type { PrefsPatch } from "../../src/domain/prefs.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;
afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

async function setup(options: Parameters<typeof fakeWorld>[0] = {}) {
  world = await fakeWorld(options);
  const w = world;
  const rpc = <T>(method: string, input: unknown = null) =>
    w.harness.behavior.callRpc(method, input) as Promise<T>;
  return { w, rpc };
}

describe("debug feedback RPCs", () => {
  it("auto-selects bb-plugin-workstreams project and Workstreams Plugin workstream and spawns a new worktree", async () => {
    const pluginProject = {
      id: "proj_ws_plugin",
      name: "bb-plugin-workstreams",
      kind: "standard" as const,
      gitRemoteUrl: null,
      createdAt: 1,
      updatedAt: 1,
      sources: [
        {
          id: "src_1",
          projectId: "proj_ws_plugin",
          hostId: "host_mac",
          type: "local_path" as const,
          path: "/Users/tom/Code/Repos/bb-plugin-workstreams/main",
          isDefault: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    };

    const { w, rpc } = await setup({
      extraProjects: [pluginProject],
    });

    const source = w.addThread("thr_source", {
      title: "Debugging sidebar overlap",
      projectId: "proj_1",
    });
    const ws = await rpc<{ workstream: { id: string } }>("workstreamCreate", {
      name: "Workstreams Plugin",
      description: "BB Workstreams plugin",
    });
    await rpc("workstreamUpdate", {
      workstreamId: ws.workstream.id,
      projectId: "proj_ws_plugin",
    });

    const target = await rpc<{
      projectId: string | null;
      projectName: string | null;
      workstreamId: string | null;
      workstreamName: string | null;
      error: string | null;
    }>("debugFeedbackTarget");
    expect(target).toEqual({
      projectId: "proj_ws_plugin",
      projectName: "bb-plugin-workstreams",
      workstreamId: ws.workstream.id,
      workstreamName: "Workstreams Plugin",
      error: null,
    });

    const result = await rpc<{
      threadId: string;
      projectId: string;
      workstreamId: string | null;
    }>("debugFeedback", {
      threadId: source.id,
      message: "The sticky goal header overlaps the top banner.",
      screenshots: [
        {
          path: ".bb/attachments/proj_ws_plugin/clip.png",
          name: "workstreams-clip.png",
          width: 800,
          height: 500,
          kind: "clip",
          sourceProjectId: "proj_ws_plugin",
        },
      ],
      clientContext: {
        pathname: "/threads/thr_source",
        viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
        theme: "dark",
        visibleSurfaces: ["sticky-goal-header", "recap-card"],
      },
    });

    expect(result).toEqual({
      threadId: "spawn1",
      projectId: "proj_ws_plugin",
      workstreamId: ws.workstream.id,
    });

    expect(w.spawned).toHaveLength(1);
    const spawned = w.spawned[0]!;
    expect(spawned).toMatchObject({
      projectId: "proj_ws_plugin",
      title: "Feedback: The sticky goal header overlaps the top banner.",
      environment: {
        type: "host",
        hostId: "host_mac",
        workspace: {
          type: "managed-worktree",
          baseBranch: { kind: "default" },
        },
      },
    });

    const input = spawned.input as {
      type: string;
      text?: string;
      path?: string;
    }[];
    expect(input).toHaveLength(2);
    expect(input[0]!.type).toBe("text");
    expect(input[0]!.text).toContain(
      "The sticky goal header overlaps the top banner.",
    );
    expect(input[0]!.text).toContain("@thread:thr_source");
    expect(input[0]!.text).toContain("sticky-goal-header, recap-card");
    expect(input[0]!.text).toContain(
      "workstreams-clip.png (window clip, 800×500)",
    );
    expect(input[1]).toEqual({
      type: "localImage",
      path: ".bb/attachments/proj_ws_plugin/clip.png",
    });

    const tree = await rpc<{
      assignments: Record<
        string,
        { workstreamId: string | null; provenance: string }
      >;
    }>("tree");
    expect(tree.assignments.spawn1).toMatchObject({
      workstreamId: ws.workstream.id,
      provenance: "manual",
    });
  });

  it("respects explicit debugProjectId and debugWorkstreamId overrides and falls back to project-default when no source host exists", async () => {
    const prefs: PrefsPatch = {
      advanced: { debugProjectId: "proj_other" },
    };
    const { w, rpc } = await setup({ prefs });

    const chosenWs = await rpc<{ workstream: { id: string } }>(
      "workstreamCreate",
      { name: "Custom Debug Queue", description: "" },
    );
    await rpc("setPrefs", {
      patch: { advanced: { debugWorkstreamId: chosenWs.workstream.id } },
    });

    w.addThread("thr_src", { title: "Some thread", projectId: "proj_1" });

    const res = await rpc<{
      threadId: string;
      projectId: string;
      workstreamId: string | null;
    }>("debugFeedback", {
      threadId: "thr_src",
      message: "Why was this thread not auto-titled?",
    });

    expect(res.projectId).toBe("proj_other");
    expect(res.workstreamId).toBe(chosenWs.workstream.id);
    expect(w.spawned[0]).toMatchObject({
      projectId: "proj_other",
      environment: { type: "project-default" },
    });
  });

  it("returns an actionable error from debugFeedbackTarget when no debug project can be resolved", async () => {
    const { rpc } = await setup();
    const target = await rpc<{
      projectId: string | null;
      error: string | null;
    }>("debugFeedbackTarget");
    expect(target.projectId).toBeNull();
    expect(target.error).toMatch(/debug threads project/i);
  });

  it("refuses feedback thread spawn while a spend cap is active", async () => {
    const { w, rpc } = await setup({
      prefs: {
        advanced: { debugProjectId: "proj_other" },
        usage: { hourCallsCap: 1 },
      },
    });
    w.addThread("thr_src", { title: "Some thread", projectId: "proj_1" });

    await rpc("debugFeedback", {
      threadId: "thr_src",
      message: "First report",
    });
    expect(w.spawned).toHaveLength(1);

    await expect(
      rpc("debugFeedback", {
        threadId: "thr_src",
        message: "Second report",
      }),
    ).rejects.toThrow();
    expect(w.spawned).toHaveLength(1);
  });

  it("accepts feedback submitted away from a thread (threadId: null)", async () => {
    const { w, rpc } = await setup({
      prefs: {
        advanced: { debugProjectId: "proj_other" },
      },
    });

    const res = await rpc<{
      threadId: string;
      projectId: string;
      workstreamId: string | null;
    }>("debugFeedback", {
      threadId: null,
      message: "Overview queue keyboard nav skipped a card",
      clientContext: {
        pathname: "/plugins/workstreams/home",
        viewport: { width: 1280, height: 800 },
        theme: "dark",
        visibleSurfaces: ["workstreams-sidebar"],
      },
    });

    expect(res.threadId).toBe("spawn1");
    expect(res.projectId).toBe("proj_other");
    const spawned = w.spawned[0]!;
    expect(spawned).toMatchObject({
      projectId: "proj_other",
      title: "Feedback: Overview queue keyboard nav skipped a card",
    });
    const text = (spawned.input as { type: string; text?: string }[])[0]?.text;
    expect(text).toContain("### Source view");
    expect(text).toContain("route `/plugins/workstreams/home`");
    expect(text).not.toContain("@thread:null");
  });

  it("omits source thread context, thread route, activity, and traces when includeThreadContext is false", async () => {
    const { w, rpc } = await setup({
      prefs: {
        advanced: { debugProjectId: "proj_other" },
      },
    });

    const source = w.addThread("thr_private", {
      title: "Secret customer launch plan",
      projectId: "proj_1",
    });

    const res = await rpc<{
      threadId: string;
      projectId: string;
      workstreamId: string | null;
    }>("debugFeedback", {
      threadId: source.id,
      includeThreadContext: false,
      message: "Feedback dialog should support omitting thread context",
      screenshots: [
        {
          path: ".bb/attachments/proj_other/clip.png",
          name: "clip.png",
          width: 640,
          height: 400,
          kind: "clip",
          sourceProjectId: "proj_other",
        },
      ],
      clientContext: {
        pathname: "/threads/thr_private",
        viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
        theme: "dark",
        visibleSurfaces: ["sticky-goal-header", "recap-card"],
      },
    });

    expect(res.threadId).toBe("spawn1");
    const spawned = w.spawned[0]!;
    expect(spawned).toMatchObject({
      projectId: "proj_other",
      title: "Feedback: Feedback dialog should support omitting thread context",
    });
    const input = spawned.input as { type: string; text?: string }[];
    const text = input[0]?.text ?? "";
    expect(text).toContain(
      "Feedback dialog should support omitting thread context",
    );
    expect(text).toContain("- Thread context: omitted");
    expect(text).toContain("viewport 1440×900 @2x · dark theme");
    expect(text).toContain("clip.png (window clip, 640×400)");
    expect(text).toContain("### Relevant settings");
    expect(text).not.toContain("thr_private");
    expect(text).not.toContain("Secret customer launch plan");
    expect(text).not.toContain("### Source thread");
    expect(text).not.toContain("### Workstreams state");
    expect(text).not.toContain("### Recent Workstreams activity");
    expect(text).not.toContain("### Recent model traces");
    expect(text).not.toContain("Visible Workstreams surfaces");
    expect(text).not.toContain("bb workstreams thread show");

    // Screenshot-only feedback with thread context omitted does not leak thread title into the title.
    await rpc("debugFeedback", {
      threadId: source.id,
      includeThreadContext: false,
      message: "   ",
      screenshots: [
        {
          path: ".bb/attachments/proj_other/clip.png",
          name: "clip.png",
          kind: "clip",
          sourceProjectId: "proj_other",
        },
      ],
    });
    expect(w.spawned[1]).toMatchObject({
      title: "Feedback: Workstreams issue",
    });
  });

  it("returns null instead of falling back to an unrelated leaf when the configured or project-linked workstream is a group", async () => {
    const pluginProject = {
      id: "proj_ws_plugin",
      name: "bb-plugin-workstreams",
      kind: "standard" as const,
      gitRemoteUrl: null,
      createdAt: 1,
      updatedAt: 1,
      sources: [],
    };
    const { w, rpc } = await setup({ extraProjects: [pluginProject] });

    const group = await rpc<{ workstream: { id: string } }>(
      "workstreamCreate",
      { name: "Workstreams Plugin", description: "BB Workstreams plugin" },
    );
    await rpc("workstreamUpdate", {
      workstreamId: group.workstream.id,
      projectId: "proj_ws_plugin",
    });
    await rpc("workstreamCreate", {
      name: "Enhanced Responses",
      description: "",
      parentId: group.workstream.id,
    });
    await rpc("workstreamCreate", {
      name: "Sidebar & Organization",
      description: "",
      parentId: group.workstream.id,
    });
    await rpc("workstreamCreate", {
      name: "Cloud Workstreams",
      description: "Unrelated workstream whose name contains Workstreams",
    });

    // Automatic mode: project is linked to the parent group, not a leaf.
    const autoTarget = await rpc<{
      projectId: string | null;
      workstreamId: string | null;
      workstreamName: string | null;
      error: string | null;
    }>("debugFeedbackTarget");
    expect(autoTarget).toMatchObject({
      projectId: "proj_ws_plugin",
      workstreamId: null,
      workstreamName: null,
      error: null,
    });

    // Explicit debugWorkstreamId pointing at the parent group also returns null.
    await rpc("setPrefs", {
      patch: { advanced: { debugWorkstreamId: group.workstream.id } },
    });
    const configuredTarget = await rpc<{
      projectId: string | null;
      workstreamId: string | null;
      workstreamName: string | null;
      error: string | null;
    }>("debugFeedbackTarget");
    expect(configuredTarget).toMatchObject({
      projectId: "proj_ws_plugin",
      workstreamId: null,
      workstreamName: null,
      error: null,
    });

    w.addThread("thr_src", { title: "Some thread", projectId: "proj_1" });
    const res = await rpc<{
      threadId: string;
      projectId: string;
      workstreamId: string | null;
    }>("debugFeedback", {
      threadId: "thr_src",
      message: "Why did this land in Cloud Workstreams?",
    });
    expect(res).toEqual({
      threadId: "spawn1",
      projectId: "proj_ws_plugin",
      workstreamId: null,
    });
    expect(w.spawned[0]).not.toHaveProperty("sectionId");

    const tree = await rpc<{
      assignments: Record<
        string,
        { workstreamId: string | null; provenance: string }
      >;
    }>("tree");
    expect(tree.assignments.spawn1?.workstreamId ?? null).toBeNull();
  });

  it("does not match unrelated workstreams by /workstreams/i substring or fall through past a Workstreams Plugin group", async () => {
    const { rpc } = await setup({
      prefs: { advanced: { debugProjectId: "proj_other" } },
    });

    await rpc("workstreamCreate", {
      name: "Cloud Workstreams",
      description: "Unrelated workstream whose name contains Workstreams",
    });

    const substringOnly = await rpc<{
      workstreamId: string | null;
      workstreamName: string | null;
    }>("debugFeedbackTarget");
    expect(substringOnly).toMatchObject({
      workstreamId: null,
      workstreamName: null,
    });

    // An exact leaf named "Workstreams" matches when no "Workstreams Plugin" exists.
    const exactLeaf = await rpc<{ workstream: { id: string } }>(
      "workstreamCreate",
      { name: "Workstreams", description: "" },
    );
    const exactMatch = await rpc<{
      workstreamId: string | null;
      workstreamName: string | null;
    }>("debugFeedbackTarget");
    expect(exactMatch).toMatchObject({
      workstreamId: exactLeaf.workstream.id,
      workstreamName: "Workstreams",
    });

    // Once a "Workstreams Plugin" group exists, do not fall through to the separate "Workstreams" leaf.
    const pluginGroup = await rpc<{ workstream: { id: string } }>(
      "workstreamCreate",
      { name: "Workstreams Plugin", description: "" },
    );
    await rpc("workstreamCreate", {
      name: "Enhanced Responses",
      description: "",
      parentId: pluginGroup.workstream.id,
    });
    const groupWins = await rpc<{
      workstreamId: string | null;
      workstreamName: string | null;
    }>("debugFeedbackTarget");
    expect(groupWins).toMatchObject({
      workstreamId: null,
      workstreamName: null,
    });
  });

  it("clears debugWorkstreamId on startup if stale and updates prefs live when a workstream becomes a group or merges", async () => {
    // Startup reconciliation clears a pre-existing group debugWorkstreamId in the database.
    const { w, rpc } = await setup({
      beforeActivate: (host) => {
        const db = openDatabase(host.bb);
        const store = new WorkstreamStore(db);
        const existingGroup = store.create("Existing Group", "");
        store.create("Existing Child", "", existingGroup.id);
        savePrefs(db, {
          advanced: {
            debugProjectId: "proj_other",
            debugWorkstreamId: existingGroup.id,
          },
        });
      },
    });
    const initial = await rpc<{
      prefs: { advanced: { debugWorkstreamId: string } };
    }>("prefs");
    expect(initial.prefs.advanced.debugWorkstreamId).toBe("");

    // Turning the configured leaf into a group clears debugWorkstreamId and publishes prefs.
    const parent = await rpc<{ workstream: { id: string } }>(
      "workstreamCreate",
      { name: "Workstreams Plugin", description: "" },
    );
    await rpc("setPrefs", {
      patch: { advanced: { debugWorkstreamId: parent.workstream.id } },
    });
    const prefsBefore = w.harness.inspection.realtimeSignals.filter(
      (signal) => signal.channel === "prefs",
    ).length;

    await rpc("workstreamCreate", {
      name: "Enhanced Responses",
      description: "",
      parentId: parent.workstream.id,
    });
    const afterChild = await rpc<{
      prefs: { advanced: { debugWorkstreamId: string } };
    }>("prefs");
    expect(afterChild.prefs.advanced.debugWorkstreamId).toBe("");
    const published = w.harness.inspection.realtimeSignals.filter(
      (signal) => signal.channel === "prefs",
    );
    expect(published.length).toBeGreaterThan(prefsBefore);
    expect(published.at(-1)?.payload).toMatchObject({
      prefs: { advanced: { debugWorkstreamId: "" } },
    });

    // Merging the configured leaf into another leaf migrates debugWorkstreamId.
    const first = await rpc<{ workstream: { id: string } }>(
      "workstreamCreate",
      { name: "First Queue", description: "" },
    );
    const second = await rpc<{ workstream: { id: string } }>(
      "workstreamCreate",
      { name: "Second Queue", description: "" },
    );
    await rpc("setPrefs", {
      patch: { advanced: { debugWorkstreamId: first.workstream.id } },
    });
    await rpc("workstreamMerge", {
      sourceWorkstreamId: first.workstream.id,
      targetWorkstreamId: second.workstream.id,
    });
    const afterMerge = await rpc<{
      prefs: { advanced: { debugWorkstreamId: string } };
    }>("prefs");
    expect(afterMerge.prefs.advanced.debugWorkstreamId).toBe(
      second.workstream.id,
    );
  });
});
