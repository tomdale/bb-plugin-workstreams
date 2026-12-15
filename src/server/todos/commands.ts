/**
 * `bb workstreams todo …`: terminal and script access to Workstreams todos.
 */
import {
  PluginCliError,
  cliCommand,
  type PluginCliCommand,
} from "@get-bb/plugin-sdk";
import {
  TODO_PRIORITIES,
  TODOS_DISABLED_MESSAGE,
  computeTodoUpNextPriority,
  formatDueLabel,
  isTodoSnoozed,
  parseDueInput,
  type Todo,
  type TodoPriority,
} from "../../domain/todos.ts";
import { MAX_SNOOZE_MS } from "../../domain/snooze.ts";
import type { WorkstreamStore } from "../workstreams.ts";
import { TodoError, type TodoStore } from "./store.ts";

export type TodoCommandDeps = {
  readonly store: TodoStore;
  readonly workstreams: WorkstreamStore;
  readonly enabled?: () => boolean;
  readonly now?: () => number;
};

function resolveWorkstream(
  workstreams: WorkstreamStore,
  raw: string,
): { id: string; name: string } {
  const needle = raw.trim();
  const list = workstreams.list();
  const byId = list.find((w) => w.id === needle);
  if (byId) return byId;
  const lowered = needle.toLowerCase();
  const byName = list.find((w) => w.name.toLowerCase() === lowered);
  if (byName) return byName;
  const byAlias = list.find((w) =>
    w.aliases.some((alias) => alias.toLowerCase() === lowered),
  );
  if (byAlias) return byAlias;
  throw new PluginCliError(`Workstream not found: ${raw}`, { exitCode: 1 });
}

function parsePriority(raw: string | undefined): TodoPriority | undefined {
  if (!raw) return undefined;
  const lowered = raw.trim().toLowerCase();
  if ((TODO_PRIORITIES as readonly string[]).includes(lowered)) {
    return lowered as TodoPriority;
  }
  throw new PluginCliError(
    `Invalid priority "${raw}". Choose one of: ${TODO_PRIORITIES.join(", ")}.`,
    { exitCode: 1 },
  );
}

function formatTodoLine(
  todo: Todo,
  wsName: string | null,
  now: number,
): string {
  const box = todo.status === "done" ? "[x]" : "[ ]";
  const prio =
    todo.priority === "critical"
      ? " [critical]"
      : todo.priority === "low"
        ? " [low]"
        : "";
  const due =
    todo.dueAt !== null && todo.status === "open"
      ? ` · ${formatDueLabel(todo.dueAt, now)}`
      : "";
  const snooze = isTodoSnoozed(todo, now)
    ? ` · snoozed until ${new Date(todo.snoozedUntil!).toLocaleString()}`
    : "";
  const ws = wsName ? ` · ${wsName}` : "";
  const score =
    todo.status === "open" && !isTodoSnoozed(todo, now)
      ? ` (score ${computeTodoUpNextPriority(todo, now).score})`
      : "";
  return `${box} ${todo.id}  ${todo.title}${prio}${due}${snooze}${ws}${score}`;
}

function wrapError<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof TodoError) {
      throw new PluginCliError(error.message, { exitCode: 1 });
    }
    throw error;
  }
}

export function todoCommands(
  deps: TodoCommandDeps,
): Record<string, PluginCliCommand> {
  const nowOf = () => (deps.now ? deps.now() : Date.now());
  const assertEnabled = () => {
    if (deps.enabled && !deps.enabled()) {
      throw new PluginCliError(TODOS_DISABLED_MESSAGE, { exitCode: 1 });
    }
  };
  const wsNameOf = (id: string | null) =>
    id
      ? (deps.workstreams.list().find((w) => w.id === id)?.name ?? null)
      : null;

  return {
    "todo list": cliCommand({
      summary:
        "List Workstreams todos (experimental; open by default, ranked by Up Next priority)",
      options: {
        all: {
          type: "boolean",
          description: "Include completed and dismissed todos",
        },
        workstream: {
          type: "string",
          description: "Filter by workstream name or ID",
        },
        priority: {
          type: "string",
          description: "Filter by priority (critical, normal, low)",
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ options }) {
        assertEnabled();
        const now = nowOf();
        const workstreamId = options.workstream
          ? resolveWorkstream(deps.workstreams, options.workstream).id
          : undefined;
        const priority = parsePriority(options.priority);
        const todos = deps.store.list({
          status: options.all ? "all" : "open",
          workstreamId,
          priority,
          limit: 100,
        });
        todos.sort((a, b) => {
          if (a.status !== b.status) return a.status === "open" ? -1 : 1;
          if (a.status === "open") {
            const aSnoozed = isTodoSnoozed(a, now);
            const bSnoozed = isTodoSnoozed(b, now);
            if (aSnoozed !== bSnoozed) return aSnoozed ? 1 : -1;
            const pa = computeTodoUpNextPriority(a, now);
            const pb = computeTodoUpNextPriority(b, now);
            return pb.raw - pa.raw || b.createdAt - a.createdAt;
          }
          return (
            (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt)
          );
        });
        if (options.json) {
          return {
            exitCode: 0,
            stdout: JSON.stringify(
              {
                todos: todos.map((t) => ({
                  ...t,
                  workstreamName: wsNameOf(t.workstreamId),
                  upNextPriority:
                    t.status === "open"
                      ? computeTodoUpNextPriority(t, now)
                      : null,
                })),
              },
              null,
              2,
            ),
          };
        }
        if (todos.length === 0) {
          return { exitCode: 0, stdout: "No todos." };
        }
        return {
          exitCode: 0,
          stdout: todos
            .map((t) => formatTodoLine(t, wsNameOf(t.workstreamId), now))
            .join("\n"),
        };
      },
    }),

    "todo add": cliCommand({
      summary: "Add a todo that feeds into Up Next (experimental)",
      positionals: [
        {
          name: "title",
          description: "Short actionable title",
          required: true,
        },
      ],
      options: {
        url: { type: "string", description: "Associated http(s) URL" },
        notes: { type: "string", description: "Optional notes" },
        priority: {
          type: "string",
          description: "critical, normal (default), or low",
        },
        due: {
          type: "string",
          description: "Optional due date (YYYY-MM-DD or ISO datetime)",
        },
        workstream: {
          type: "string",
          description: "Workstream name or ID",
        },
        thread: {
          type: "string",
          description: "Optional linked BB thread ID",
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }) {
        assertEnabled();
        const now = nowOf();
        const priority = parsePriority(options.priority) ?? "normal";
        const workstreamId = options.workstream
          ? resolveWorkstream(deps.workstreams, options.workstream).id
          : null;
        const dueAt = options.due ? parseDueInput(options.due) : null;
        if (options.due && dueAt === null) {
          throw new PluginCliError(`Could not parse --due: ${options.due}`, {
            exitCode: 1,
          });
        }
        const todo = wrapError(() =>
          deps.store.create({
            title: positionals.title,
            url: options.url ?? null,
            notes: options.notes ?? null,
            priority,
            workstreamId,
            threadId: options.thread ?? null,
            dueAt,
            source: "user",
          }),
        );
        if (options.json) {
          return { exitCode: 0, stdout: JSON.stringify({ todo }, null, 2) };
        }
        return {
          exitCode: 0,
          stdout: `Added ${formatTodoLine(todo, wsNameOf(todo.workstreamId), now)}`,
        };
      },
    }),

    "todo show": cliCommand({
      summary: "Show full details of one todo (experimental)",
      positionals: [{ name: "id", description: "Todo ID", required: true }],
      options: {
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }) {
        assertEnabled();
        const now = nowOf();
        const todo = wrapError(() => deps.store.require(positionals.id));
        const wsName = wsNameOf(todo.workstreamId);
        const priorityInfo =
          todo.status === "open" ? computeTodoUpNextPriority(todo, now) : null;
        if (options.json) {
          return {
            exitCode: 0,
            stdout: JSON.stringify(
              { todo, workstreamName: wsName, upNextPriority: priorityInfo },
              null,
              2,
            ),
          };
        }
        const lines = [
          `ID:         ${todo.id}`,
          `Title:      ${todo.title}`,
          `Status:     ${todo.status}`,
          `Priority:   ${todo.priority}`,
          ...(priorityInfo
            ? [
                `Up Next:    score ${priorityInfo.score}${priorityInfo.cue ? ` (${priorityInfo.cue})` : ""}`,
              ]
            : []),
          ...(wsName ? [`Workstream: ${wsName} (${todo.workstreamId})`] : []),
          ...(todo.url ? [`URL:        ${todo.url}`] : []),
          ...(todo.threadId ? [`Thread:     @thread:${todo.threadId}`] : []),
          ...(todo.dueAt
            ? [
                `Due:        ${new Date(todo.dueAt).toLocaleString()} (${formatDueLabel(todo.dueAt, now)})`,
              ]
            : []),
          ...(isTodoSnoozed(todo, now)
            ? [
                `Snoozed:    until ${new Date(todo.snoozedUntil!).toLocaleString()}`,
              ]
            : []),
          ...(todo.notes ? [`Notes:\n${todo.notes}`] : []),
        ];
        return { exitCode: 0, stdout: lines.join("\n") };
      },
    }),

    "todo update": cliCommand({
      summary: "Update a todo's fields (experimental)",
      positionals: [{ name: "id", description: "Todo ID", required: true }],
      options: {
        title: { type: "string", description: "New title" },
        url: { type: "string", description: "New URL (or empty to clear)" },
        notes: { type: "string", description: "New notes (or empty to clear)" },
        priority: { type: "string", description: "critical, normal, or low" },
        due: {
          type: "string",
          description: "New due date (YYYY-MM-DD / ISO, or 'none' to clear)",
        },
        workstream: {
          type: "string",
          description: "Workstream name/ID, or 'none' to clear",
        },
        thread: {
          type: "string",
          description: "Thread ID, or 'none' to unlink",
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }) {
        assertEnabled();
        const now = nowOf();
        const priority = parsePriority(options.priority);
        const workstreamId =
          options.workstream === undefined
            ? undefined
            : options.workstream.trim().toLowerCase() === "none"
              ? null
              : resolveWorkstream(deps.workstreams, options.workstream).id;
        const threadId =
          options.thread === undefined
            ? undefined
            : options.thread.trim().toLowerCase() === "none"
              ? null
              : options.thread.trim();
        let dueAt: number | null | undefined;
        if (options.due !== undefined) {
          if (
            options.due.trim() === "" ||
            options.due.trim().toLowerCase() === "none"
          ) {
            dueAt = null;
          } else {
            dueAt = parseDueInput(options.due);
            if (dueAt === null) {
              throw new PluginCliError(
                `Could not parse --due: ${options.due}`,
                {
                  exitCode: 1,
                },
              );
            }
          }
        }
        const todo = wrapError(() =>
          deps.store.update(positionals.id, {
            ...(options.title !== undefined ? { title: options.title } : {}),
            ...(options.url !== undefined ? { url: options.url || null } : {}),
            ...(options.notes !== undefined
              ? { notes: options.notes || null }
              : {}),
            ...(priority !== undefined ? { priority } : {}),
            ...(workstreamId !== undefined ? { workstreamId } : {}),
            ...(threadId !== undefined ? { threadId } : {}),
            ...(dueAt !== undefined ? { dueAt } : {}),
          }),
        );
        if (options.json) {
          return { exitCode: 0, stdout: JSON.stringify({ todo }, null, 2) };
        }
        return {
          exitCode: 0,
          stdout: `Updated ${formatTodoLine(todo, wsNameOf(todo.workstreamId), now)}`,
        };
      },
    }),

    "todo done": cliCommand({
      summary: "Mark a todo done (experimental)",
      positionals: [{ name: "id", description: "Todo ID", required: true }],
      options: {
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }) {
        assertEnabled();
        const todo = wrapError(() => deps.store.complete(positionals.id));
        if (options.json) {
          return { exitCode: 0, stdout: JSON.stringify({ todo }, null, 2) };
        }
        return { exitCode: 0, stdout: `Completed ${todo.id}: ${todo.title}` };
      },
    }),

    "todo reopen": cliCommand({
      summary: "Reopen a completed or dismissed todo (experimental)",
      positionals: [{ name: "id", description: "Todo ID", required: true }],
      options: {
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }) {
        assertEnabled();
        const todo = wrapError(() => deps.store.reopen(positionals.id));
        if (options.json) {
          return { exitCode: 0, stdout: JSON.stringify({ todo }, null, 2) };
        }
        return { exitCode: 0, stdout: `Reopened ${todo.id}: ${todo.title}` };
      },
    }),

    "todo snooze": cliCommand({
      summary:
        "Snooze a todo until a time, or wake it with --wake (experimental)",
      positionals: [{ name: "id", description: "Todo ID", required: true }],
      options: {
        minutes: {
          type: "string",
          description: "Snooze for this many minutes",
        },
        until: {
          type: "string",
          description: "Snooze until this ISO date/datetime",
        },
        wake: {
          type: "boolean",
          description: "Wake a snoozed todo now",
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }) {
        assertEnabled();
        const now = nowOf();
        let until: number | null;
        if (options.wake) {
          until = null;
        } else if (options.minutes !== undefined) {
          const mins = Number(options.minutes);
          if (!Number.isFinite(mins) || mins <= 0) {
            throw new PluginCliError("--minutes must be a positive number.", {
              exitCode: 1,
            });
          }
          until = now + Math.round(mins * 60_000);
        } else if (options.until !== undefined) {
          until = parseDueInput(options.until);
          if (until === null || until <= now) {
            throw new PluginCliError(
              "--until must be a valid future date/time.",
              {
                exitCode: 1,
              },
            );
          }
        } else {
          throw new PluginCliError(
            "Pass --minutes <n>, --until <iso>, or --wake.",
            { exitCode: 1 },
          );
        }
        if (until !== null && until > now + MAX_SNOOZE_MS) {
          throw new PluginCliError("Pick a snooze time within the next year.", {
            exitCode: 1,
          });
        }
        const todo = wrapError(() => deps.store.snooze(positionals.id, until));
        if (options.json) {
          return { exitCode: 0, stdout: JSON.stringify({ todo }, null, 2) };
        }
        return {
          exitCode: 0,
          stdout:
            until === null
              ? `Woke ${todo.id}: ${todo.title}`
              : `Snoozed ${todo.id} until ${new Date(until).toLocaleString()}`,
        };
      },
    }),

    "todo rm": cliCommand({
      summary: "Delete a todo permanently (experimental)",
      positionals: [{ name: "id", description: "Todo ID", required: true }],
      options: {
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }) {
        assertEnabled();
        const deleted = deps.store.remove(positionals.id);
        if (!deleted) {
          throw new PluginCliError(`Todo not found: ${positionals.id}`, {
            exitCode: 1,
          });
        }
        if (options.json) {
          return {
            exitCode: 0,
            stdout: JSON.stringify(
              { id: positionals.id, deleted: true },
              null,
              2,
            ),
          };
        }
        return { exitCode: 0, stdout: `Deleted ${positionals.id}.` };
      },
    }),
  };
}
