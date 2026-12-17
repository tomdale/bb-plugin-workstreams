// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkstreamsPage } from "../../src/app/page/Page.tsx";
import { TodoEditDialog } from "../../src/app/todos/TodoEditDialog.tsx";
import { HomeSection } from "../../src/app/home/HomeSection.tsx";
import { WorkstreamsThreadList } from "../../src/app/sidebar/ThreadList.tsx";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import { parsePrefs } from "../../src/domain/prefs.ts";
import type { Todo } from "../../src/domain/todos.ts";
import { emptyState, sidebarThread } from "./fixtures.ts";

afterEach(cleanup);

const todosOnPrefs = () => ({
  prefs: parsePrefs({ todos: { enabled: true } }),
});
const todosOffPrefs = () => ({ prefs: parsePrefs({}) });

function makeTodo(overrides: Partial<Todo> = {}): Todo {
  const now = Date.now();
  return {
    id: "todo_doc",
    title: "Review API design principles",
    notes: "Check tool naming rules",
    url: "https://example.com/docs/design-principles",
    priority: "critical",
    status: "open",
    workstreamId: null,
    threadId: null,
    dueAt: null,
    snoozedUntil: null,
    source: "user",
    createdAt: now - 60_000,
    updatedAt: now - 60_000,
    completedAt: null,
    ...overrides,
  };
}

describe("todos UI integration", () => {
  it("hides todo rows, quick-add, the Todos tab, and phone Home todos when disabled by default", async () => {
    const todo = makeTodo();
    const sidebarSlot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <WorkstreamsThreadList
              activeThreadId={null}
              activeProjectId={null}
              isCompactViewport={false}
              experimental_scrollElement={document.body}
              onNavigate={() => {}}
            />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          threads: [sidebarThread("t1", { title: "Existing thread" })],
        },
        rpc: {
          state: () => ({ ...emptyState(), todos: [todo] }),
          prefs: todosOffPrefs,
        },
      },
    );

    expect(
      (await sidebarSlot.findAllByText("Existing thread")).length,
    ).toBeGreaterThan(0);
    expect(sidebarSlot.queryByText("Review API design principles")).toBeNull();
    expect(sidebarSlot.queryByLabelText("Add todo")).toBeNull();
    sidebarSlot.lifecycle.unmount();

    const pageSlot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <WorkstreamsPage subPath="todos" />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          threads: [sidebarThread("t1", { title: "Existing thread" })],
        },
        rpc: {
          state: () => ({ ...emptyState(), todos: [todo] }),
          prefs: todosOffPrefs,
          usageStatus: () => ({ level: "ok", flags: 0 }),
        },
      },
    );

    expect(await pageSlot.findByRole("tab", { name: "Queue" })).toBeTruthy();
    expect(pageSlot.queryByRole("tab", { name: /Todos/i })).toBeNull();
    expect(pageSlot.queryByLabelText("New todo title")).toBeNull();
    pageSlot.lifecycle.unmount();

    const prioritySlot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <WorkstreamsPage subPath="priority" />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          threads: [sidebarThread("t1", { title: "Existing thread" })],
        },
        rpc: {
          state: () => ({ ...emptyState(), todos: [todo] }),
          prefs: todosOffPrefs,
          usageStatus: () => ({ level: "ok", flags: 0 }),
        },
      },
    );

    expect(await prioritySlot.findByText("Up Next priority")).toBeTruthy();
    expect(
      prioritySlot.queryByText("Active todos feeding into Up Next"),
    ).toBeNull();
    prioritySlot.lifecycle.unmount();

    const homeSlot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <HomeSection projectId={null} />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          threads: [
            sidebarThread("t1", {
              title: "Existing thread",
              isUnread: true,
              latestAttentionAt: Date.now(),
            }),
          ],
        },
        rpc: {
          state: () => ({ ...emptyState(), todos: [todo] }),
          prefs: todosOffPrefs,
        },
      },
    );

    await waitFor(() =>
      expect(homeSlot.queryByText("Review API design principles")).toBeNull(),
    );
    homeSlot.lifecycle.unmount();
  });

  it("renders critical todos inside the sidebar Up Next card with context-aware click and check-off", async () => {
    const todo = makeTodo();
    const todoComplete = vi.fn(async () => ({
      todo: { ...todo, status: "done", completedAt: Date.now() },
    }));
    const slot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <WorkstreamsThreadList
              activeThreadId={null}
              activeProjectId={null}
              isCompactViewport={false}
              experimental_scrollElement={document.body}
              onNavigate={() => {}}
            />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          threads: [sidebarThread("t1", { title: "Existing thread" })],
        },
        rpc: {
          state: () => ({ ...emptyState(), todos: [todo] }),
          prefs: todosOnPrefs,
          todo_complete: todoComplete,
        },
      },
    );

    const todoTitle = await slot.findByText("Review API design principles");
    expect(todoTitle).toBeTruthy();
    expect(slot.getByLabelText("Add todo")).toBeTruthy();

    // Context-aware click on a URL-only todo opens its external URL.
    fireEvent.click(todoTitle);
    expect(slot.inspection.navigateCalls).toContainEqual({
      method: "openUrl",
      url: "https://example.com/docs/design-principles",
    });

    // Clicking the check circle completes the todo.
    fireEvent.click(
      slot.getByLabelText('Mark "Review API design principles" done'),
    );
    await waitFor(() =>
      expect(todoComplete).toHaveBeenCalledWith({ id: "todo_doc" }),
    );
    slot.lifecycle.unmount();
  });

  it("renders the Todos tab on the Workstreams page and creates todos inline", async () => {
    const todo = makeTodo({ id: "todo_existing", priority: "normal" });
    const todoCreate = vi.fn(async (input: unknown) => {
      const { title } = input as { title: string };
      return { todo: makeTodo({ id: "todo_new", title }) };
    });
    const slot = renderSlot(
      {
        component: () => (
          <>
            <ServerStateRealtime />
            <WorkstreamsPage subPath="todos" />
          </>
        ),
      },
      {},
      {
        sidebarThreads: {
          threads: [sidebarThread("t1", { title: "Existing thread" })],
        },
        rpc: {
          state: () => ({ ...emptyState(), todos: [todo] }),
          prefs: todosOnPrefs,
          usageStatus: () => ({ level: "ok", flags: 0 }),
          todo_create: todoCreate,
        },
      },
    );

    expect(await slot.findByRole("tab", { name: /Todos/i })).toBeTruthy();
    expect(await slot.findByText("Review API design principles")).toBeTruthy();

    fireEvent.change(slot.getByLabelText("New todo title"), {
      target: { value: "Follow up on launch blockers" },
    });
    fireEvent.click(slot.getByRole("button", { name: /Add todo/i }));
    await waitFor(() =>
      expect(todoCreate).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Follow up on launch blockers" }),
      ),
    );
    slot.lifecycle.unmount();
  });

  it("omits dueAt on save when editing a todo without changing its date, preserving time-of-day", async () => {
    const morningDeadline = new Date(2026, 11, 20, 9, 30, 0, 0).getTime();
    const todo = makeTodo({
      id: "todo_morning",
      title: "Morning standup prep",
      dueAt: morningDeadline,
    });
    const todoUpdate = vi.fn(async (_input: unknown) => ({ todo }));
    const onClose = vi.fn();
    const slot = renderSlot(
      {
        component: () => (
          <TodoEditDialog
            open={true}
            todo={todo}
            workstreams={[]}
            onClose={onClose}
          />
        ),
      },
      {},
      { rpc: { todo_update: todoUpdate } },
    );

    const titleInput = slot.getByDisplayValue("Morning standup prep");
    fireEvent.change(titleInput, {
      target: { value: "Updated standup prep" },
    });
    fireEvent.click(slot.getByRole("button", { name: /Save/i }));

    await waitFor(() => expect(todoUpdate).toHaveBeenCalledTimes(1));
    const sent = todoUpdate.mock.calls[0]![0] as Record<string, unknown>;
    expect(sent.title).toBe("Updated standup prep");
    expect("dueAt" in sent).toBe(false);
    slot.lifecycle.unmount();
  });
});
