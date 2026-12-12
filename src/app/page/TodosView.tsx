/**
 * Dedicated Todos tab on the Workstreams page: inline quick-add, filters by
 * status/priority/workstream/search, priority-ranked open list showing exact
 * Up Next urgency cues, inline complete/reopen/snooze/start-thread/open-link/
 * edit/delete actions, and deep-link highlighting (`todos/<id>`).
 */
import { useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  computeTodoUpNextPriority,
  formatDueLabel,
  isTodoActive,
  isTodoSnoozed,
  parseDueInput,
  safeTodoUrl,
  type Todo,
  type TodoPriority,
} from "../../domain/todos.ts";
import { describeWake } from "../../domain/snooze.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
} from "../../domain/workstreamColor.ts";
import { workstreamIndex } from "../../domain/workstream-path.ts";
import { Hint } from "../Hint.tsx";
import { SelectField } from "../SelectField.tsx";
import { SnoozeIcon, TrashIcon, WakeIcon } from "../snooze/icons.tsx";
import {
  CurrentSnoozeMenuItems,
  snoozeMenuContentClass,
} from "../snooze/SnoozeMenuItems.tsx";
import { CustomSnoozeDialog } from "../snooze/CustomSnoozeDialog.tsx";
import type { useWorkstreams } from "../useWorkstreams.ts";
import { TodoEditDialog } from "../todos/TodoEditDialog.tsx";
import {
  completeTodoWithUndo,
  deleteTodoWithToast,
  dueDaysFromNow,
  reopenTodoWithToast,
  snoozeTodoWithToast,
  startThreadForTodo,
} from "../todos/actions.ts";

type Workstreams = ReturnType<typeof useWorkstreams>;
type StatusFilter = "open" | "snoozed" | "done";
type PriorityFilter = "all" | TodoPriority;
type DuePreset = "none" | "today" | "tomorrow" | "week" | "custom";

const PRIORITY_OPTIONS = [
  { value: "normal", label: "Normal" },
  { value: "critical", label: "Critical" },
  { value: "low", label: "Low" },
] as const;

const PRIORITY_FILTER_OPTIONS = [
  { value: "all", label: "All priorities" },
  { value: "critical", label: "Critical" },
  { value: "normal", label: "Normal" },
  { value: "low", label: "Low" },
] as const;

const DUE_PRESET_OPTIONS: readonly { value: DuePreset; label: string }[] = [
  { value: "none", label: "No due date" },
  { value: "today", label: "Due today" },
  { value: "tomorrow", label: "Due tomorrow" },
  { value: "week", label: "Due in 1 week" },
  { value: "custom", label: "Pick date…" },
];

export function TodosView({
  ws,
  focusId,
}: {
  ws: Workstreams;
  focusId: string | null;
}) {
  const navigate = useBbNavigate();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  const [workstreamFilter, setWorkstreamFilter] = useState<string>("");
  const [query, setQuery] = useState("");

  // Quick-add state
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [priority, setPriority] = useState<TodoPriority>("normal");
  const [duePreset, setDuePreset] = useState<DuePreset>("none");
  const [customDue, setCustomDue] = useState("");
  const [workstreamId, setWorkstreamId] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Edit & custom snooze dialogs (open state kept separate from entity so
  // dialog contents stay stable while closing).
  const [editOpen, setEditOpen] = useState(false);
  const [editingTodo, setEditingTodo] = useState<Todo | null>(null);
  const [snoozeTarget, setSnoozeTarget] = useState<Todo | null>(null);

  const workstreams = useMemo(
    () => ws.server.tree?.workstreams ?? [],
    [ws.server.tree?.workstreams],
  );
  const wsIndex = useMemo(() => workstreamIndex(workstreams), [workstreams]);
  const leafWorkstreams = useMemo(
    () =>
      workstreams
        .filter((w) => !workstreams.some((child) => child.parentId === w.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [workstreams],
  );
  const workstreamOptions = useMemo(
    () => [
      { value: "", label: "No workstream" },
      ...leafWorkstreams.map((w) => ({ value: w.id, label: w.name })),
    ],
    [leafWorkstreams],
  );
  const workstreamFilterOptions = useMemo(
    () => [
      { value: "", label: "All workstreams" },
      ...leafWorkstreams.map((w) => ({ value: w.id, label: w.name })),
    ],
    [leafWorkstreams],
  );

  const now = ws.now;

  // Deep-link focus (`todos/<id>`): switch to the matching status tab and open
  // the editor if requested via direct navigation.
  const focusedTodo = focusId
    ? ws.todos.find((t) => t.id === focusId)
    : undefined;
  const focusedTab = focusedTodo
    ? focusedTodo.status !== "open"
      ? "done"
      : isTodoSnoozed(focusedTodo, now)
        ? "snoozed"
        : "open"
    : null;
  const [prevFocus, setPrevFocus] = useState({
    focusId,
    focusedTab,
  });
  if (prevFocus.focusId !== focusId || prevFocus.focusedTab !== focusedTab) {
    setPrevFocus({ focusId, focusedTab });
    if (focusedTab) setStatusFilter(focusedTab);
  }

  const counts = useMemo(() => {
    let open = 0;
    let snoozed = 0;
    let done = 0;
    for (const todo of ws.todos) {
      if (todo.status !== "open") done += 1;
      else if (isTodoSnoozed(todo, now)) snoozed += 1;
      else open += 1;
    }
    return { open, snoozed, done };
  }, [ws.todos, now]);

  const visibleTodos = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = ws.todos.filter((todo) => {
      if (statusFilter === "open" && !isTodoActive(todo, now)) return false;
      if (statusFilter === "snoozed" && !isTodoSnoozed(todo, now)) return false;
      if (statusFilter === "done" && todo.status === "open") return false;
      if (priorityFilter !== "all" && todo.priority !== priorityFilter)
        return false;
      if (workstreamFilter && todo.workstreamId !== workstreamFilter)
        return false;
      if (q) {
        const hay =
          `${todo.title} ${todo.notes ?? ""} ${todo.url ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return filtered
      .map((todo) => ({
        todo,
        priority: computeTodoUpNextPriority(todo, now),
      }))
      .sort((a, b) => {
        if (statusFilter === "done") {
          return (
            (b.todo.completedAt ?? b.todo.updatedAt) -
            (a.todo.completedAt ?? a.todo.updatedAt)
          );
        }
        if (statusFilter === "snoozed") {
          return (
            (a.todo.snoozedUntil ?? Number.POSITIVE_INFINITY) -
            (b.todo.snoozedUntil ?? Number.POSITIVE_INFINITY)
          );
        }
        return (
          b.priority.raw - a.priority.raw ||
          b.todo.createdAt - a.todo.createdAt ||
          a.todo.id.localeCompare(b.todo.id)
        );
      });
  }, [ws.todos, statusFilter, priorityFilter, workstreamFilter, query, now]);

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setAddError("Enter a title.");
      return;
    }
    const trimmedUrl = url.trim();
    if (trimmedUrl && !safeTodoUrl(trimmedUrl)) {
      setAddError("Link must start with http:// or https://");
      return;
    }
    let dueAt: number | null = null;
    if (duePreset === "today") dueAt = dueDaysFromNow(0);
    else if (duePreset === "tomorrow") dueAt = dueDaysFromNow(1);
    else if (duePreset === "week") dueAt = dueDaysFromNow(7);
    else if (duePreset === "custom" && customDue.trim()) {
      dueAt = parseDueInput(customDue.trim());
      if (dueAt === null) {
        setAddError("Enter a valid date (YYYY-MM-DD).");
        return;
      }
    }
    setAdding(true);
    setAddError(null);
    try {
      await ws.rpc.call("todo_create", {
        title: trimmedTitle,
        url: trimmedUrl || null,
        priority,
        dueAt,
        workstreamId: workstreamId || null,
      });
      toast(`Added todo "${trimmedTitle}"`);
      setTitle("");
      setUrl("");
      setPriority("normal");
      setDuePreset("none");
      setCustomDue("");
      setWorkstreamId("");
      setStatusFilter("open");
    } catch (err) {
      setAddError(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  const workstreamMeta = (id: string | null) => {
    if (!id) return null;
    const item = wsIndex.byId.get(id);
    if (!item) return null;
    const treeColors = ws.server.tree
      ? { groups: ws.server.tree.groups, colors: ws.server.tree.colors }
      : undefined;
    const color = colorForWorkstream(id, treeColors, id);
    return {
      name: wsIndex.path(id),
      shortName: item.name,
      style: workstreamColorStyle(color) as CSSProperties,
    };
  };

  return (
    <div className="flex flex-col gap-5">
      <form
        onSubmit={(e) => void handleAdd(e)}
        className="flex flex-col gap-2.5 rounded-lg border border-border/80 bg-card/50 p-3.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (addError) setAddError(null);
            }}
            placeholder="Add a todo that feeds into Up Next…"
            aria-label="New todo title"
            className="h-8 min-w-52 flex-1 text-xs"
          />
          <Input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (addError) setAddError(null);
            }}
            placeholder="Link (optional, https://…)"
            aria-label="New todo link"
            className="h-8 w-56 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            label="Priority"
            value={priority}
            options={PRIORITY_OPTIONS}
            onChange={(next) => setPriority(next)}
            className="h-8 w-28 text-xs"
          />
          <SelectField
            label="Due date"
            value={duePreset}
            options={DUE_PRESET_OPTIONS}
            onChange={(next) => setDuePreset(next)}
            className="h-8 w-36 text-xs"
          />
          {duePreset === "custom" ? (
            <Input
              type="date"
              value={customDue}
              onChange={(e) => setCustomDue(e.target.value)}
              aria-label="Custom due date"
              className="h-8 w-36 text-xs"
            />
          ) : null}
          {workstreamOptions.length > 1 ? (
            <SelectField
              label="Workstream"
              value={workstreamId}
              options={workstreamOptions}
              onChange={(next) => setWorkstreamId(next)}
              className="h-8 w-44 text-xs"
            />
          ) : null}
          <Button
            type="submit"
            size="sm"
            className="ml-auto h-8 px-3 text-xs"
            disabled={adding || !title.trim()}
          >
            <Icon name="Plus" className="mr-1 size-3.5" />
            {adding ? "Adding…" : "Add todo"}
          </Button>
        </div>
        {addError ? (
          <p role="alert" className="text-xs text-destructive">
            {addError}
          </p>
        ) : null}
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <div
          role="tablist"
          aria-label="Todo status"
          className="inline-flex items-center rounded-md border border-border/80 bg-muted/40 p-0.5"
        >
          {(
            [
              ["open", "Open", counts.open],
              ["snoozed", "Snoozed", counts.snoozed],
              ["done", "Done", counts.done],
            ] as const
          ).map(([id, label, count]) => {
            const active = statusFilter === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(id)}
                className={cn(
                  "cursor-pointer rounded-sm px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
                <span className="ml-1.5 tabular-nums text-muted-foreground">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
        <SelectField
          label="Filter by priority"
          value={priorityFilter}
          options={PRIORITY_FILTER_OPTIONS}
          onChange={(next) => setPriorityFilter(next)}
          className="h-8 w-36 text-xs"
        />
        {workstreamFilterOptions.length > 1 ? (
          <SelectField
            label="Filter by workstream"
            value={workstreamFilter}
            options={workstreamFilterOptions}
            onChange={(next) => setWorkstreamFilter(next)}
            className="h-8 w-44 text-xs"
          />
        ) : null}
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search todos…"
          aria-label="Search todos"
          className="ml-auto h-8 w-48 text-xs"
        />
      </div>

      {visibleTodos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border/80 px-4 py-8 text-center text-xs text-muted-foreground">
          {statusFilter === "open"
            ? "No open todos match your filters. Critical and due todos surface automatically in Up Next."
            : statusFilter === "snoozed"
              ? "No snoozed todos."
              : "No completed todos yet."}
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border/80 bg-card/30">
          {visibleTodos.map(({ todo, priority: todoPriority }) => {
            const safeUrl = safeTodoUrl(todo.url);
            const wsMeta = workstreamMeta(todo.workstreamId);
            const isCriticalOrOverdue =
              todo.priority === "critical" || todoPriority.overdue;
            const isDueSoon = todoPriority.dueSoon;
            const isDone = todo.status !== "open";
            const snoozed = isTodoSnoozed(todo, now);
            const highlighted = focusId === todo.id;

            return (
              <li
                key={todo.id}
                data-ws-todo-item={todo.id}
                className={cn(
                  "flex items-start gap-3 px-3.5 py-2.5 transition-colors",
                  highlighted && "bg-sidebar-accent/50",
                )}
              >
                <Hint label={isDone ? "Reopen todo" : "Mark done"}>
                  <button
                    type="button"
                    aria-label={
                      isDone
                        ? `Reopen "${todo.title}"`
                        : `Mark "${todo.title}" done`
                    }
                    onClick={() =>
                      void (isDone
                        ? reopenTodoWithToast(ws.rpc, todo)
                        : completeTodoWithUndo(ws.rpc, todo))
                    }
                    className={cn(
                      "mt-0.5 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors",
                      isDone
                        ? "border-(--ws-complete) bg-(--ws-complete-surface) text-(--ws-complete-text)"
                        : isCriticalOrOverdue
                          ? "border-(--ws-blocked) text-(--ws-blocked-text) hover:bg-(--ws-blocked-surface)"
                          : isDueSoon
                            ? "border-(--ws-needs-input) text-(--ws-needs-input-text) hover:bg-(--ws-needs-input-surface)"
                            : "border-muted-foreground/60 text-muted-foreground hover:border-foreground hover:text-foreground",
                    )}
                  >
                    <Icon
                      name="Check"
                      className={cn("size-2.5", !isDone && "opacity-40")}
                    />
                  </button>
                </Hint>

                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "text-[13px] font-medium leading-snug",
                        isDone
                          ? "text-muted-foreground line-through"
                          : "text-foreground",
                      )}
                    >
                      {todo.title}
                    </span>
                    {todo.priority === "critical" ? (
                      <span className="rounded-sm bg-(--ws-blocked-surface) px-1.5 py-0.5 text-[11px] font-medium text-(--ws-blocked-text)">
                        Critical
                      </span>
                    ) : todo.priority === "low" ? (
                      <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        Low
                      </span>
                    ) : null}
                    {todo.dueAt !== null && !isDone ? (
                      <span
                        className={cn(
                          "text-[11px] font-medium",
                          todoPriority.overdue
                            ? "text-(--ws-blocked-text)"
                            : todoPriority.dueSoon
                              ? "text-(--ws-needs-input-text)"
                              : "text-muted-foreground",
                        )}
                      >
                        {formatDueLabel(todo.dueAt, now)}
                      </span>
                    ) : null}
                    {snoozed ? (
                      <span className="text-[11px] text-muted-foreground">
                        Snoozed {describeWake(todo.snoozedUntil, now)}
                      </span>
                    ) : null}
                    {!isDone && !snoozed ? (
                      <span className="text-[11px] tabular-nums text-muted-foreground/75">
                        Score {todoPriority.score}
                      </span>
                    ) : null}
                  </div>

                  {todo.notes ? (
                    <p className="line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                      {todo.notes}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                    {wsMeta ? (
                      <span
                        style={wsMeta.style}
                        className="ws-workstream-color font-medium"
                      >
                        {wsMeta.name}
                      </span>
                    ) : null}
                    {safeUrl ? (
                      <button
                        type="button"
                        onClick={() => navigate.openUrl(safeUrl)}
                        className="inline-flex max-w-80 cursor-pointer items-center gap-1 truncate text-muted-foreground hover:text-foreground"
                      >
                        <Icon name="ExternalLink" className="size-3 shrink-0" />
                        <span className="truncate">{safeUrl}</span>
                      </button>
                    ) : null}
                    {todo.threadId ? (
                      <button
                        type="button"
                        onClick={() => navigate.toThread(todo.threadId!)}
                        className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
                      >
                        <Icon name="ArrowRight" className="size-3 shrink-0" />
                        <span>Open linked thread</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {!isDone && !todo.threadId ? (
                    <Hint label="Start thread">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          startThreadForTodo(todo, navigate, {
                            workstreamName: wsMeta?.shortName,
                          })
                        }
                      >
                        <Icon name="ArrowRight" className="size-3.5" />
                      </Button>
                    </Hint>
                  ) : null}

                  {!isDone ? (
                    snoozed ? (
                      <Hint label="Wake now">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() =>
                            void snoozeTodoWithToast(ws.rpc, todo, null)
                          }
                        >
                          <WakeIcon className="size-3.5" />
                        </Button>
                      </Hint>
                    ) : (
                      <DropdownMenu.Root>
                        <Hint label="Snooze">
                          <DropdownMenu.Trigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Snooze "${todo.title}"`}
                              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                            >
                              <SnoozeIcon className="size-3.5" />
                            </Button>
                          </DropdownMenu.Trigger>
                        </Hint>
                        <DropdownMenu.Portal>
                          <DropdownMenu.Content
                            align="end"
                            sideOffset={4}
                            className={snoozeMenuContentClass}
                          >
                            <CurrentSnoozeMenuItems
                              prefs={ws.snoozePrefs}
                              onSnooze={(when) => {
                                const until =
                                  when.until ??
                                  Date.now() + 24 * 60 * 60 * 1000;
                                void snoozeTodoWithToast(ws.rpc, todo, until);
                              }}
                              onCustom={() => setSnoozeTarget(todo)}
                            />
                          </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    )
                  ) : null}

                  <Hint label="Edit">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Edit "${todo.title}"`}
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setEditingTodo(todo);
                        setEditOpen(true);
                      }}
                    >
                      <Icon name="Edit" className="size-3.5" />
                    </Button>
                  </Hint>

                  <Hint label="Delete">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete "${todo.title}"`}
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                      onClick={() => void deleteTodoWithToast(ws.rpc, todo)}
                    >
                      <TrashIcon className="size-3.5" />
                    </Button>
                  </Hint>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <TodoEditDialog
        open={editOpen}
        todo={editingTodo}
        workstreams={workstreams}
        onClose={() => setEditOpen(false)}
      />

      <CustomSnoozeDialog
        open={snoozeTarget !== null}
        onClose={() => setSnoozeTarget(null)}
        onSubmit={(when) => {
          if (!snoozeTarget) return;
          const until = when.until ?? Date.now() + 24 * 60 * 60 * 1000;
          void snoozeTodoWithToast(ws.rpc, snoozeTarget, until);
          setSnoozeTarget(null);
        }}
      />
    </div>
  );
}
