import { afterEach, describe, expect, it } from "vitest";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { fakeWorld } from "./fake-bb.ts";
import { TODOS_DISABLED_MESSAGE } from "../../src/domain/todos.ts";
import { WORKSTREAMS_TODO_TOOL_NAME } from "../../src/server/todos/tool.ts";

type World = Awaited<ReturnType<typeof fakeWorld>>;
let world: World | null = null;

afterEach(async () => {
  await world?.harness.lifecycle.dispose();
  world = null;
});

async function enableTodos(w: World, enabled = true) {
  await w.harness.behavior.callRpc("setPrefs", {
    patch: { todos: { enabled } },
  });
}

describe("todos RPC, state slice, agent tool, and CLI", () => {
  it("disables todo RPCs, state slice, agent tool, and CLI by default until enabled", async () => {
    world = await fakeWorld();
    const w = world;

    await expect(
      w.harness.behavior.callRpc("todo_create", { title: "Should fail" }),
    ).rejects.toThrow(TODOS_DISABLED_MESSAGE);

    const configured = await w.harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "t1", parentThreadId: null },
      }),
    );
    expect(configured.tools.map((entry) => entry.name)).not.toContain(
      WORKSTREAMS_TODO_TOOL_NAME,
    );

    const tool = w.harness.inspection.registrations.agentTools.find(
      (entry) => entry.name === WORKSTREAMS_TODO_TOOL_NAME,
    );
    expect(tool).toBeDefined();
    await expect(
      tool!.execute({ action: "list" }, {
        threadId: "t1",
        projectId: "proj_1",
      } as never),
    ).rejects.toThrow(TODOS_DISABLED_MESSAGE);

    const cliList = await w.harness.behavior.runCli(["todo", "list"]);
    expect(cliList.exitCode).toBe(1);
    expect(cliList.stderr).toContain(TODOS_DISABLED_MESSAGE);

    // Enable, add a todo, disable again, and confirm stored data stays hidden
    // while off and returns when re-enabled.
    await enableTodos(w, true);
    const created = (await w.harness.behavior.callRpc("todo_create", {
      title: "Preserved across toggle",
    })) as { todo: { id: string } };
    expect(
      (
        (await w.harness.behavior.callRpc("stateSlices", {
          slices: ["todos"],
        })) as { todos: Array<{ id: string }> }
      ).todos.map((t) => t.id),
    ).toContain(created.todo.id);

    await enableTodos(w, false);
    expect(
      (
        (await w.harness.behavior.callRpc("stateSlices", {
          slices: ["todos"],
        })) as { todos: Array<{ id: string }> }
      ).todos,
    ).toEqual([]);

    await enableTodos(w, true);
    expect(
      (
        (await w.harness.behavior.callRpc("stateSlices", {
          slices: ["todos"],
        })) as { todos: Array<{ id: string }> }
      ).todos.map((t) => t.id),
    ).toContain(created.todo.id);
  });

  it("persists CRUD lifecycle through RPC and publishes the todos state slice", async () => {
    world = await fakeWorld();
    const w = world;
    await enableTodos(w);

    const created = (await w.harness.behavior.callRpc("todo_create", {
      title: "Review API design principles",
      url: "https://example.com/docs/design-principles",
      priority: "critical",
      notes: "Focus on tool naming",
    })) as {
      todo: { id: string; title: string; priority: string; status: string };
    };
    expect(created.todo.id).toMatch(/^todo_/);
    expect(created.todo.priority).toBe("critical");
    expect(created.todo.status).toBe("open");

    const slice = (await w.harness.behavior.callRpc("stateSlices", {
      slices: ["todos"],
    })) as { todos: Array<{ id: string; title: string }> };
    expect(slice.todos.map((t) => t.id)).toContain(created.todo.id);

    const snoozeUntil = Date.now() + 3_600_000;
    const snoozed = (await w.harness.behavior.callRpc("todo_snooze", {
      id: created.todo.id,
      until: snoozeUntil,
    })) as { todo: { snoozedUntil: number | null } };
    expect(snoozed.todo.snoozedUntil).toBe(snoozeUntil);

    const done = (await w.harness.behavior.callRpc("todo_complete", {
      id: created.todo.id,
    })) as {
      todo: {
        status: string;
        completedAt: number | null;
        snoozedUntil: number | null;
      };
    };
    expect(done.todo.status).toBe("done");
    expect(done.todo.completedAt).not.toBeNull();
    expect(done.todo.snoozedUntil).toBeNull();

    const reopened = (await w.harness.behavior.callRpc("todo_reopen", {
      id: created.todo.id,
    })) as { todo: { status: string; completedAt: number | null } };
    expect(reopened.todo.status).toBe("open");
    expect(reopened.todo.completedAt).toBeNull();

    const deleted = (await w.harness.behavior.callRpc("todo_delete", {
      id: created.todo.id,
    })) as { deleted: boolean };
    expect(deleted.deleted).toBe(true);
  });

  it("exposes WorkstreamsTodo agent tool for adding, listing, completing, and deleting todos", async () => {
    world = await fakeWorld();
    const w = world;
    await enableTodos(w);
    const alpha = w.addSection("Platform");
    w.addThread("t1", { sectionId: alpha.id, title: "Platform discussion" });
    await w.harness.behavior.callRpc("refresh", null);

    const tool = w.harness.inspection.registrations.agentTools.find(
      (entry) => entry.name === WORKSTREAMS_TODO_TOOL_NAME,
    );
    expect(tool).toBeDefined();

    const addedRaw = await tool!.execute(
      {
        action: "add",
        title: "Review API design principles",
        url: "https://example.com/docs/design-principles",
        priority: "critical",
      },
      { threadId: "t1", projectId: "proj_1" } as never,
    );
    const added = JSON.parse(addedRaw as string) as {
      todo: {
        id: string;
        priority: string;
        url: string;
        threadId: string | null;
      };
    };
    expect(added.todo.priority).toBe("critical");
    expect(added.todo.url).toBe("https://example.com/docs/design-principles");
    // Standalone items do not link to the thread unless linkThread is true.
    expect(added.todo.threadId).toBeNull();

    const listedRaw = await tool!.execute({ action: "list" }, {
      threadId: "t1",
      projectId: "proj_1",
    } as never);
    const listed = JSON.parse(listedRaw as string) as {
      todos: Array<{ id: string }>;
    };
    expect(listed.todos.map((t) => t.id)).toContain(added.todo.id);

    const completedRaw = await tool!.execute(
      { action: "complete", id: added.todo.id },
      { threadId: "t1", projectId: "proj_1" } as never,
    );
    const completed = JSON.parse(completedRaw as string) as {
      todo: { status: string };
    };
    expect(completed.todo.status).toBe("done");

    await expect(
      tool!.execute(
        { action: "add", title: "Bad WS", workstream: "nonexistent-ws" },
        { threadId: "t1", projectId: "proj_1" } as never,
      ),
    ).rejects.toThrow(/Workstream not found/);

    await expect(
      tool!.execute(
        {
          action: "update",
          id: added.todo.id,
          workstream: "nonexistent-ws",
        },
        { threadId: "t1", projectId: "proj_1" } as never,
      ),
    ).rejects.toThrow(/Workstream not found/);
  });

  it("supports bb workstreams todo CLI subcommands", async () => {
    world = await fakeWorld();
    const w = world;
    await enableTodos(w);

    const addRes = await w.harness.behavior.runCli([
      "todo",
      "add",
      "Check launch checklist",
      "--priority",
      "critical",
      "--url",
      "https://example.com/docs/checklist",
      "--json",
    ]);
    expect(addRes.exitCode).toBe(0);
    const { todo } = JSON.parse(addRes.stdout) as {
      todo: { id: string; title: string; priority: string };
    };
    expect(todo.title).toBe("Check launch checklist");
    expect(todo.priority).toBe("critical");

    const listRes = await w.harness.behavior.runCli(["todo", "list", "--json"]);
    expect(listRes.exitCode).toBe(0);
    const listed = JSON.parse(listRes.stdout) as {
      todos: Array<{ id: string }>;
    };
    expect(listed.todos.map((t) => t.id)).toContain(todo.id);

    const doneRes = await w.harness.behavior.runCli([
      "todo",
      "done",
      todo.id,
      "--json",
    ]);
    expect(doneRes.exitCode).toBe(0);
    expect(JSON.parse(doneRes.stdout).todo.status).toBe("done");

    const rmRes = await w.harness.behavior.runCli([
      "todo",
      "rm",
      todo.id,
      "--json",
    ]);
    expect(rmRes.exitCode).toBe(0);
    expect(JSON.parse(rmRes.stdout).deleted).toBe(true);
  });
});
