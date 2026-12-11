/**
 * Persistent SQLite store for Workstreams todos (`ws_todo`).
 *
 * Keeps validation, URL normalization, timestamps, and workstream remap/clear
 * helpers in one place so RPC handlers, CLI commands, and the `WorkstreamsTodo`
 * agent tool share identical invariants.
 */
import { randomUUID } from "node:crypto";
import {
  TODO_NOTES_MAX,
  TODO_PRIORITIES,
  TODO_SOURCES,
  TODO_STATUSES,
  TODO_TITLE_MAX,
  safeTodoUrl,
  type Todo,
  type TodoPriority,
  type TodoSource,
  type TodoStatus,
} from "../../domain/todos.ts";
import type { Database } from "../db.ts";

const DONE_HISTORY_LIMIT = 150;

type TodoRow = {
  id: string;
  title: string;
  notes: string | null;
  url: string | null;
  priority: string;
  status: string;
  workstream_id: string | null;
  thread_id: string | null;
  due_at: number | null;
  snoozed_until: number | null;
  source: string;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
};

export class TodoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TodoError";
  }
}

function asPriority(value: string): TodoPriority {
  return (TODO_PRIORITIES as readonly string[]).includes(value)
    ? (value as TodoPriority)
    : "normal";
}

function asStatus(value: string): TodoStatus {
  return (TODO_STATUSES as readonly string[]).includes(value)
    ? (value as TodoStatus)
    : "open";
}

function asSource(value: string): TodoSource {
  return (TODO_SOURCES as readonly string[]).includes(value)
    ? (value as TodoSource)
    : "user";
}

function rowToTodo(row: TodoRow): Todo {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    url: row.url,
    priority: asPriority(row.priority),
    status: asStatus(row.status),
    workstreamId: row.workstream_id,
    threadId: row.thread_id,
    dueAt: row.due_at,
    snoozedUntil: row.snoozed_until,
    source: asSource(row.source),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

function normalizeTitle(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) throw new TodoError("Todo title cannot be empty.");
  if (clean.length > TODO_TITLE_MAX)
    throw new TodoError(
      `Todo title must be ${TODO_TITLE_MAX} characters or fewer.`,
    );
  return clean;
}

function normalizeNotes(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > TODO_NOTES_MAX)
    throw new TodoError(
      `Todo notes must be ${TODO_NOTES_MAX} characters or fewer.`,
    );
  return trimmed;
}

function normalizeUrl(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const safe = safeTodoUrl(trimmed);
  if (!safe)
    throw new TodoError("Todo URL must be a valid http or https link.");
  return safe;
}

export type CreateTodoInput = {
  readonly title: string;
  readonly notes?: string | null;
  readonly url?: string | null;
  readonly priority?: TodoPriority;
  readonly workstreamId?: string | null;
  readonly threadId?: string | null;
  readonly dueAt?: number | null;
  readonly snoozedUntil?: number | null;
  readonly source?: TodoSource;
};

export type UpdateTodoPatch = {
  readonly title?: string;
  readonly notes?: string | null;
  readonly url?: string | null;
  readonly priority?: TodoPriority;
  readonly status?: TodoStatus;
  readonly workstreamId?: string | null;
  readonly threadId?: string | null;
  readonly dueAt?: number | null;
  readonly snoozedUntil?: number | null;
};

export class TodoStore {
  constructor(
    private readonly db: Database,
    private readonly options: {
      readonly now?: () => number;
      readonly onChange?: () => void;
    } = {},
  ) {}

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  private changed(): void {
    this.options.onChange?.();
  }

  get(id: string): Todo | undefined {
    const row = this.db
      .prepare("SELECT * FROM ws_todo WHERE id = ?")
      .get(id) as TodoRow | undefined;
    return row ? rowToTodo(row) : undefined;
  }

  require(id: string): Todo {
    const todo = this.get(id);
    if (!todo) throw new TodoError(`Todo not found: ${id}`);
    return todo;
  }

  /**
   * All open todos plus the most recent completed/dismissed todos for the
   * client state snapshot (`state.todos`).
   */
  allForState(): Todo[] {
    const openRows = this.db
      .prepare(
        `SELECT * FROM ws_todo
          WHERE status = 'open'
          ORDER BY created_at DESC, id ASC`,
      )
      .all() as TodoRow[];
    const closedRows = this.db
      .prepare(
        `SELECT * FROM ws_todo
          WHERE status != 'open'
          ORDER BY COALESCE(completed_at, updated_at) DESC, id ASC
          LIMIT ?`,
      )
      .all(DONE_HISTORY_LIMIT) as TodoRow[];
    return [...openRows, ...closedRows].map(rowToTodo);
  }

  list(filter?: {
    readonly status?: TodoStatus | "all";
    readonly workstreamId?: string;
    readonly priority?: TodoPriority;
    readonly threadId?: string;
    readonly limit?: number;
  }): Todo[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.status && filter.status !== "all") {
      where.push("status = ?");
      params.push(filter.status);
    }
    if (filter?.workstreamId !== undefined) {
      where.push("workstream_id = ?");
      params.push(filter.workstreamId);
    }
    if (filter?.priority !== undefined) {
      where.push("priority = ?");
      params.push(filter.priority);
    }
    if (filter?.threadId !== undefined) {
      where.push("thread_id = ?");
      params.push(filter.threadId);
    }
    const sql =
      `SELECT * FROM ws_todo` +
      (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
      ` ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, updated_at DESC, id ASC` +
      (filter?.limit ? ` LIMIT ?` : "");
    if (filter?.limit) params.push(filter.limit);
    const rows = this.db.prepare(sql).all(...params) as TodoRow[];
    return rows.map(rowToTodo);
  }

  create(input: CreateTodoInput): Todo {
    const now = this.now();
    const id = `todo_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const title = normalizeTitle(input.title);
    const notes = normalizeNotes(input.notes);
    const url = normalizeUrl(input.url);
    const priority: TodoPriority = input.priority ?? "normal";
    const source: TodoSource = input.source ?? "user";
    const workstreamId = input.workstreamId?.trim() || null;
    const threadId = input.threadId?.trim() || null;
    const dueAt = input.dueAt ?? null;
    const snoozedUntil = input.snoozedUntil ?? null;
    this.db
      .prepare(
        `INSERT INTO ws_todo (
           id, title, notes, url, priority, status,
           workstream_id, thread_id, due_at, snoozed_until,
           source, created_at, updated_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        id,
        title,
        notes,
        url,
        priority,
        workstreamId,
        threadId,
        dueAt,
        snoozedUntil,
        source,
        now,
        now,
      );
    this.changed();
    return this.require(id);
  }

  update(id: string, patch: UpdateTodoPatch): Todo {
    const current = this.require(id);
    const now = this.now();
    const title =
      patch.title !== undefined ? normalizeTitle(patch.title) : current.title;
    const notes =
      patch.notes !== undefined ? normalizeNotes(patch.notes) : current.notes;
    const url = patch.url !== undefined ? normalizeUrl(patch.url) : current.url;
    const priority = patch.priority ?? current.priority;
    const status = patch.status ?? current.status;
    const workstreamId =
      patch.workstreamId !== undefined
        ? patch.workstreamId?.trim() || null
        : current.workstreamId;
    const threadId =
      patch.threadId !== undefined
        ? patch.threadId?.trim() || null
        : current.threadId;
    const dueAt = patch.dueAt !== undefined ? patch.dueAt : current.dueAt;
    let snoozedUntil =
      patch.snoozedUntil !== undefined
        ? patch.snoozedUntil
        : current.snoozedUntil;
    let completedAt = current.completedAt;
    if (status !== current.status) {
      if (status === "open") {
        completedAt = null;
      } else {
        completedAt = now;
        snoozedUntil = null;
      }
    }
    this.db
      .prepare(
        `UPDATE ws_todo
            SET title = ?,
                notes = ?,
                url = ?,
                priority = ?,
                status = ?,
                workstream_id = ?,
                thread_id = ?,
                due_at = ?,
                snoozed_until = ?,
                updated_at = ?,
                completed_at = ?
          WHERE id = ?`,
      )
      .run(
        title,
        notes,
        url,
        priority,
        status,
        workstreamId,
        threadId,
        dueAt,
        snoozedUntil,
        now,
        completedAt,
        id,
      );
    this.changed();
    return this.require(id);
  }

  complete(id: string): Todo {
    return this.update(id, { status: "done", snoozedUntil: null });
  }

  reopen(id: string): Todo {
    return this.update(id, { status: "open" });
  }

  snooze(id: string, until: number | null): Todo {
    const current = this.require(id);
    if (until !== null && current.status !== "open") {
      throw new TodoError("Only open todos can be snoozed.");
    }
    return this.update(id, { snoozedUntil: until });
  }

  remove(id: string): boolean {
    const info = this.db.prepare("DELETE FROM ws_todo WHERE id = ?").run(id);
    if (info.changes > 0) this.changed();
    return info.changes > 0;
  }

  /** Remaps todos when one workstream is merged into another. */
  remapWorkstream(
    fromWorkstreamId: string,
    toWorkstreamId: string | null,
  ): void {
    const info = this.db
      .prepare(
        `UPDATE ws_todo
            SET workstream_id = ?, updated_at = ?
          WHERE workstream_id = ?`,
      )
      .run(toWorkstreamId, this.now(), fromWorkstreamId);
    if (info.changes > 0) this.changed();
  }
}
