// @vitest-environment jsdom
import { renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkstreamsPage } from "../../src/app/page/Page.tsx";
import { WorkstreamsThreadList } from "../../src/app/sidebar/ThreadList.tsx";
import { ServerStateRealtime } from "../../src/app/serverState.ts";
import type { Todo } from "../../src/domain/todos.ts";
import { emptyState, sidebarThread } from "./fixtures.ts";

afterEach(cleanup);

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
          prefs: () => ({}),
          todo_complete: todoComplete,
        },
      },
    );

    const todoTitle = await slot.findByText("Review API design principles");
    expect(todoTitle).toBeTruthy();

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
          prefs: () => ({}),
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
});
