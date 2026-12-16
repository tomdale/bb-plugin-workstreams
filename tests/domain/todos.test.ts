import { describe, expect, it } from "vitest";
import {
  TODO_DUE_SOON_MS,
  TODO_NORMAL_ESCALATION_MS,
  composeTodoPrompt,
  computeTodoUpNextPriority,
  formatDueLabel,
  isTodoActive,
  isTodoEscalated,
  isTodoProtected,
  isTodoSnoozed,
  nextTodoDeadline,
  parseDueInput,
  safeTodoUrl,
  type Todo,
} from "../../src/domain/todos.ts";
import { selectUpNextWithTodos } from "../../src/domain/upNextTodos.ts";
import type { Row } from "../../src/domain/project.ts";
import type { UpNextThread } from "../../src/domain/upNext.ts";

const NOW = Date.UTC(2026, 11, 9, 15, 0, 0);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function makeTodo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "todo_1",
    title: "Review API design principles",
    notes: null,
    url: "https://example.com/docs/design-principles",
    priority: "normal",
    status: "open",
    workstreamId: null,
    threadId: null,
    dueAt: null,
    snoozedUntil: null,
    source: "user",
    createdAt: NOW - HOUR,
    updatedAt: NOW - HOUR,
    completedAt: null,
    ...overrides,
  };
}

function makeThreadRow(
  id: string,
  overrides: Partial<UpNextThread> = {},
  workstreamId: string | null = "ws_a",
): Row<UpNextThread> {
  return {
    thread: {
      id,
      sectionId: workstreamId,
      parentThreadId: null,
      latestAttentionAt: NOW - HOUR,
      createdAt: NOW - 2 * HOUR,
      isArchived: false,
      isHidden: false,
      isPinned: false,
      hasPendingInteraction: false,
      isUnread: true,
      status: "idle",
      ...overrides,
    },
    depth: 0,
    workstreamId,
    hasChildren: false,
    needsYou: true,
  };
}

describe("domain/todos", () => {
  it("keeps a neglected thread visible when todos compete for the last row", () => {
    const rows = [
      makeThreadRow("recent", { lastReadAt: NOW }),
      makeThreadRow("old", { isUnread: false, lastReadAt: NOW - DAY }),
    ];
    const mixed = selectUpNextWithTodos(
      { rows, more: [], trimmed: [], focused: false },
      [makeTodo({ priority: "critical" })],
      { now: NOW, shown: 2 },
    );
    expect(mixed.items.map((item) => item.key)).toEqual(["todo:todo_1", "old"]);
    expect(mixed.more.map((item) => item.key)).toEqual(["recent"]);
  });

  it("validates http(s) URLs and rejects unsafe schemes", () => {
    expect(safeTodoUrl("https://example.com/docs/abc")).toBe(
      "https://example.com/docs/abc",
    );
    expect(safeTodoUrl("http://localhost:3000/test")).toBe(
      "http://localhost:3000/test",
    );
    expect(safeTodoUrl("javascript:alert(1)")).toBeNull();
    expect(safeTodoUrl("file:///etc/passwd")).toBeNull();
    expect(safeTodoUrl("not a url")).toBeNull();
    expect(safeTodoUrl("")).toBeNull();
  });

  it("scores critical and overdue todos above normal and low todos", () => {
    const overdueCritical = computeTodoUpNextPriority(
      makeTodo({ priority: "critical", dueAt: NOW - 4 * HOUR }),
      NOW,
    );
    const critical = computeTodoUpNextPriority(
      makeTodo({ priority: "critical" }),
      NOW,
    );
    const dueSoon = computeTodoUpNextPriority(
      makeTodo({ priority: "normal", dueAt: NOW + 4 * HOUR }),
      NOW,
    );
    const agedNormal = computeTodoUpNextPriority(
      makeTodo({ priority: "normal", createdAt: NOW - 2 * DAY }),
      NOW,
    );
    const freshNormal = computeTodoUpNextPriority(
      makeTodo({ priority: "normal", createdAt: NOW - 5 * 60 * 1000 }),
      NOW,
    );
    const low = computeTodoUpNextPriority(
      makeTodo({ priority: "low", createdAt: NOW - 5 * DAY }),
      NOW,
    );

    expect(overdueCritical.raw).toBeGreaterThan(critical.raw);
    expect(critical.raw).toBeGreaterThan(freshNormal.raw);
    expect(dueSoon.raw).toBeGreaterThan(freshNormal.raw);
    expect(agedNormal.raw).toBeGreaterThan(freshNormal.raw);
    expect(freshNormal.raw).toBeGreaterThan(low.raw);

    expect(overdueCritical.protected).toBe(true);
    expect(critical.protected).toBe(true);
    expect(dueSoon.protected).toBe(true);
    expect(agedNormal.escalated).toBe(true);
    expect(agedNormal.protected).toBe(false);
    expect(freshNormal.escalated).toBe(false);
    expect(low.escalated).toBe(false);
  });

  it("tracks snooze, active, protection, and next deadline boundaries", () => {
    const snoozed = makeTodo({ snoozedUntil: NOW + 2 * HOUR });
    expect(isTodoSnoozed(snoozed, NOW)).toBe(true);
    expect(isTodoActive(snoozed, NOW)).toBe(false);
    expect(isTodoActive(snoozed, NOW + 2 * HOUR)).toBe(true);

    const normal = makeTodo({ createdAt: NOW - HOUR, dueAt: NOW + 2 * DAY });
    expect(isTodoProtected(normal, NOW)).toBe(false);
    expect(isTodoEscalated(normal, NOW)).toBe(false);
    // Escalation at createdAt + 24h comes before dueAt - 24h (NOW + 24h).
    expect(nextTodoDeadline([normal], NOW)).toBe(
      normal.createdAt + TODO_NORMAL_ESCALATION_MS,
    );

    const dueLater = makeTodo({
      priority: "low",
      dueAt: NOW + TODO_DUE_SOON_MS + HOUR,
    });
    expect(nextTodoDeadline([dueLater], NOW)).toBe(NOW + HOUR);
  });

  it("formats due labels and composes start-thread prompts", () => {
    expect(formatDueLabel(NOW - 3 * HOUR, NOW)).toBe("Overdue 3h");
    expect(formatDueLabel(NOW + 2 * HOUR, NOW)).toBe("Due in 2h");
    expect(
      composeTodoPrompt(
        makeTodo({
          title: "Review principles",
          url: "https://example.com/doc",
          notes: "Focus on tool naming",
        }),
      ),
    ).toBe(
      "Review principles\nhttps://example.com/doc\n\nFocus on tool naming",
    );
    expect(parseDueInput("2026-12-12")).not.toBeNull();
    expect(parseDueInput("not-a-date")).toBeNull();
  });
});

describe("domain/upNextTodos", () => {
  it("protects critical and overdue todos in the visible Up Next window against thread churn", () => {
    const threads = Array.from({ length: 6 }, (_, i) =>
      makeThreadRow(`t${i}`, { latestAttentionAt: NOW - i * 60_000 }),
    );
    const criticalTodo = makeTodo({
      id: "todo_crit",
      title: "Sign off launch blockers",
      priority: "critical",
    });
    const overdueTodo = makeTodo({
      id: "todo_over",
      title: "Review API design principles",
      priority: "normal",
      dueAt: NOW - 2 * HOUR,
    });
    const lowTodo = makeTodo({
      id: "todo_low",
      title: "Tidy backlog someday",
      priority: "low",
    });

    const result = selectUpNextWithTodos(
      {
        rows: threads.slice(0, 5),
        more: threads.slice(5),
        trimmed: threads.slice(5),
        focused: false,
      },
      [lowTodo, criticalTodo, overdueTodo],
      {
        now: NOW,
        shown: 5,
        fill: false,
        threadPriorityOf: () => ({
          raw: 42,
          escalated: false,
          urgentPending: false,
          onYou: true,
        }),
      },
    );

    expect(result.items).toHaveLength(5);
    const todoIds = result.items
      .filter((item) => item.kind === "todo")
      .map((item) => item.todo.id);
    expect(todoIds).toContain("todo_crit");
    expect(todoIds).toContain("todo_over");
    // Low-priority todo is filtered out when fill is off.
    expect(
      [...result.items, ...result.more].some(
        (item) => item.kind === "todo" && item.todo.id === "todo_low",
      ),
    ).toBe(false);
  });

  it("keeps critical and overdue todos visible even while focused on another workstream", () => {
    const thread = makeThreadRow("t1", {}, "ws_focused");
    const criticalOther = makeTodo({
      id: "todo_crit_other",
      priority: "critical",
      workstreamId: "ws_other",
    });
    const normalOther = makeTodo({
      id: "todo_norm_other",
      priority: "normal",
      workstreamId: "ws_other",
    });
    const normalFocused = makeTodo({
      id: "todo_norm_focused",
      priority: "normal",
      workstreamId: "ws_focused",
    });

    const result = selectUpNextWithTodos(
      { rows: [thread], more: [], trimmed: [], focused: true },
      [criticalOther, normalOther, normalFocused],
      {
        now: NOW,
        shown: 5,
        focusedWorkstreamIds: new Set(["ws_focused"]),
      },
    );

    const ids = result.items
      .filter((i) => i.kind === "todo")
      .map((i) => i.todo.id);
    expect(ids).toContain("todo_crit_other");
    expect(ids).toContain("todo_norm_focused");
    expect(ids).not.toContain("todo_norm_other");
  });

  it("excludes snoozed and done todos from Up Next", () => {
    const thread = makeThreadRow("t1");
    const snoozed = makeTodo({
      id: "todo_snoozed",
      priority: "critical",
      snoozedUntil: NOW + HOUR,
    });
    const done = makeTodo({
      id: "todo_done",
      priority: "critical",
      status: "done",
      completedAt: NOW - 1000,
    });

    const result = selectUpNextWithTodos(
      { rows: [thread], more: [], trimmed: [], focused: false },
      [snoozed, done],
      { now: NOW, shown: 5 },
    );

    expect(result.items.map((i) => i.key)).toEqual(["t1"]);
    expect(result.more).toEqual([]);
  });
});
