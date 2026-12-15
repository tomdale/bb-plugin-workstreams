/**
 * `WorkstreamsTodo` agent tool: lets any BB thread add, list, update,
 * complete, reopen, snooze, or delete todos in Workstreams so items captured
 * in chat feed directly into Up Next.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  TODO_NOTES_MAX,
  TODO_PRIORITIES,
  TODO_TITLE_MAX,
  TODO_URL_MAX,
  TODOS_DISABLED_MESSAGE,
  computeTodoUpNextPriority,
  isTodoSnoozed,
  parseDueInput,
  type Todo,
} from "../../domain/todos.ts";
import { MAX_SNOOZE_MS } from "../../domain/snooze.ts";
import type { WorkstreamStore } from "../workstreams.ts";
import type { TodoStore } from "./store.ts";

export const WORKSTREAMS_TODO_TOOL_NAME = "WorkstreamsTodo";

export const WORKSTREAMS_TODO_INSTRUCTIONS =
  "Use WorkstreamsTodo when the user asks to add, review, check off, snooze, or manage personal todos, reading/review lists, or follow-up items in Workstreams. Open todos feed into Up Next: critical and due todos are protected against dropping behind thread churn. Include canonical URLs (such as Notion docs, GitHub PRs, or Linear issues) in url when available, and keep title concise and actionable.";

export const workstreamsTodoParameters = z
  .object({
    action: z
      .enum(["add", "list", "update", "complete", "reopen", "snooze", "delete"])
      .default("add")
      .describe(
        "Operation to perform: add a todo, list todos, update fields, complete/reopen, snooze/wake, or delete.",
      ),
    id: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Todo ID (required for update, complete, reopen, snooze, delete).",
      ),
    title: z
      .string()
      .min(1)
      .max(TODO_TITLE_MAX)
      .optional()
      .describe("Short actionable title (required for add)."),
    notes: z
      .string()
      .max(TODO_NOTES_MAX)
      .nullable()
      .optional()
      .describe("Optional supporting context or notes."),
    url: z
      .string()
      .max(TODO_URL_MAX)
      .nullable()
      .optional()
      .describe(
        "Optional http(s) URL (Notion doc, GitHub PR, Linear ticket, etc.).",
      ),
    priority: z
      .enum(TODO_PRIORITIES)
      .optional()
      .describe(
        "critical (protected top of Up Next), normal (default, escalates after 24h), or low (backlog unless due).",
      ),
    workstream: z
      .string()
      .nullable()
      .optional()
      .describe(
        "Workstream name or ID to associate with this todo, or null to clear. Defaults to this thread's workstream on add when omitted.",
      ),
    linkThread: z
      .boolean()
      .optional()
      .describe(
        "On add, set true to link this todo to the current BB thread (defaults to false for standalone items).",
      ),
    threadId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe("Explicit BB thread ID to link, or null to unlink."),
    dueAt: z
      .string()
      .nullable()
      .optional()
      .describe(
        "Optional ISO 8601 date (YYYY-MM-DD) or datetime when the todo is due, or null to clear.",
      ),
    snoozeMinutes: z
      .number()
      .int()
      .min(1)
      .max(Math.floor(MAX_SNOOZE_MS / 60_000))
      .optional()
      .describe("For snooze: hide from Up Next for this many minutes."),
    snoozeUntil: z
      .string()
      .nullable()
      .optional()
      .describe(
        "For snooze: ISO 8601 datetime until which to hide from Up Next, or null to wake now.",
      ),
    status: z
      .enum(["open", "done", "all"])
      .optional()
      .describe("For list: filter by status (default open)."),
  })
  .strict();

function resolveWorkstreamId(
  workstreams: WorkstreamStore,
  raw: string,
): string | null {
  const needle = raw.trim();
  if (!needle) return null;
  const list = workstreams.list();
  const byId = list.find((w) => w.id === needle);
  if (byId) return byId.id;
  const lowered = needle.toLowerCase();
  const byName = list.find((w) => w.name.toLowerCase() === lowered);
  if (byName) return byName.id;
  const byAlias = list.find((w) =>
    w.aliases.some((alias) => alias.toLowerCase() === lowered),
  );
  return byAlias?.id ?? null;
}

function todoSummary(todo: Todo, workstreams: WorkstreamStore, now: number) {
  const ws = todo.workstreamId
    ? workstreams.list().find((item) => item.id === todo.workstreamId)
    : undefined;
  const priorityInfo =
    todo.status === "open" ? computeTodoUpNextPriority(todo, now) : null;
  return {
    id: todo.id,
    title: todo.title,
    notes: todo.notes,
    url: todo.url,
    priority: todo.priority,
    status: todo.status,
    workstreamId: todo.workstreamId,
    workstreamName: ws?.name ?? null,
    threadId: todo.threadId,
    dueAt: todo.dueAt ? new Date(todo.dueAt).toISOString() : null,
    snoozedUntil: isTodoSnoozed(todo, now)
      ? new Date(todo.snoozedUntil!).toISOString()
      : null,
    upNextScore: priorityInfo?.score ?? null,
    cue: priorityInfo?.cue ?? null,
  };
}

export function registerWorkstreamsTodoTool(
  bb: BbPluginApi,
  deps: {
    readonly store: TodoStore;
    readonly workstreams: WorkstreamStore;
    readonly enabled?: () => boolean;
    readonly now?: () => number;
  },
): void {
  const nowOf = () => (deps.now ? deps.now() : Date.now());
  bb.agents.registerTool({
    name: WORKSTREAMS_TODO_TOOL_NAME,
    description:
      "Add, list, update, complete, reopen, snooze, or delete Workstreams todos that feed into Up Next. Critical and due todos hold a protected slot floor in Up Next so they are never silently dropped.",
    instructions: WORKSTREAMS_TODO_INSTRUCTIONS,
    parameters: workstreamsTodoParameters,
    execute: async (input, ctx) => {
      if (deps.enabled && !deps.enabled()) {
        throw new Error(TODOS_DISABLED_MESSAGE);
      }
      const now = nowOf();
      if (input.action === "list") {
        const status = input.status ?? "open";
        const todos = deps.store.list({
          status: status === "all" ? "all" : status,
          limit: 50,
        });
        return JSON.stringify({
          todos: todos.map((t) => todoSummary(t, deps.workstreams, now)),
        });
      }

      if (input.action === "add") {
        if (!input.title?.trim()) {
          throw new Error("Provide a non-empty title to add a todo.");
        }
        let workstreamId: string | null = null;
        if (input.workstream !== undefined) {
          workstreamId =
            input.workstream === null
              ? null
              : resolveWorkstreamId(deps.workstreams, input.workstream);
        } else {
          workstreamId = deps.workstreams.assignment(ctx.threadId).workstreamId;
        }
        const dueAt =
          input.dueAt !== undefined && input.dueAt !== null
            ? parseDueInput(input.dueAt)
            : null;
        if (input.dueAt && dueAt === null) {
          throw new Error(`Could not parse dueAt: ${input.dueAt}`);
        }
        const threadId =
          input.threadId !== undefined
            ? input.threadId
            : input.linkThread
              ? ctx.threadId
              : null;
        const created = deps.store.create({
          title: input.title,
          notes: input.notes ?? null,
          url: input.url ?? null,
          priority: input.priority ?? "normal",
          workstreamId,
          threadId,
          dueAt,
          source: "agent",
        });
        return JSON.stringify({
          todo: todoSummary(created, deps.workstreams, now),
        });
      }

      if (!input.id) {
        throw new Error(`Provide id for action "${input.action}".`);
      }

      if (input.action === "complete") {
        const todo = deps.store.complete(input.id);
        return JSON.stringify({
          todo: todoSummary(todo, deps.workstreams, now),
        });
      }

      if (input.action === "reopen") {
        const todo = deps.store.reopen(input.id);
        return JSON.stringify({
          todo: todoSummary(todo, deps.workstreams, now),
        });
      }

      if (input.action === "delete") {
        const deleted = deps.store.remove(input.id);
        return JSON.stringify({ id: input.id, deleted });
      }

      if (input.action === "snooze") {
        let until: number | null = null;
        if (input.snoozeMinutes !== undefined) {
          until = now + input.snoozeMinutes * 60_000;
        } else if (input.snoozeUntil !== undefined) {
          if (input.snoozeUntil === null) {
            until = null;
          } else {
            const parsed = parseDueInput(input.snoozeUntil);
            if (parsed === null || parsed <= now) {
              throw new Error(
                "Provide a valid future ISO datetime for snoozeUntil.",
              );
            }
            if (parsed > now + MAX_SNOOZE_MS) {
              throw new Error("Pick a snooze time within the next year.");
            }
            until = parsed;
          }
        }
        const todo = deps.store.snooze(input.id, until);
        return JSON.stringify({
          todo: todoSummary(todo, deps.workstreams, now),
        });
      }

      // action === "update"
      const dueAt =
        input.dueAt === undefined
          ? undefined
          : input.dueAt === null
            ? null
            : parseDueInput(input.dueAt);
      if (input.dueAt && dueAt === null) {
        throw new Error(`Could not parse dueAt: ${input.dueAt}`);
      }
      const workstreamId =
        input.workstream === undefined
          ? undefined
          : input.workstream === null
            ? null
            : resolveWorkstreamId(deps.workstreams, input.workstream);
      const updated = deps.store.update(input.id, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.url !== undefined ? { url: input.url } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(workstreamId !== undefined ? { workstreamId } : {}),
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
        ...(dueAt !== undefined ? { dueAt } : {}),
      });
      return JSON.stringify({
        todo: todoSummary(updated, deps.workstreams, now),
      });
    },
  });
}
