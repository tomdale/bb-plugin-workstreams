/**
 * Workstreams todos: personal and agent-captured action items that feed into
 * Up Next so critical tasks, reviews, and links are never silently dropped.
 *
 * Pure and zero-I/O so the server, sidebar, phone Home, Queue, Todos tab,
 * Priority diagnostics, and CLI all share one schema, urgency model, and
 * deadline calculation.
 */
import { z } from "zod";
import { DAY_MS } from "./project.ts";

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export const TODO_PRIORITIES = ["critical", "normal", "low"] as const;
export type TodoPriority = (typeof TODO_PRIORITIES)[number];

export const TODO_STATUSES = ["open", "done", "dismissed"] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

export const TODO_SOURCES = ["user", "agent"] as const;
export type TodoSource = (typeof TODO_SOURCES)[number];

/** Maximum characters accepted for a todo's title and notes. */
export const TODO_TITLE_MAX = 240;
export const TODO_NOTES_MAX = 4000;
export const TODO_URL_MAX = 2048;

/** Message shown when todo RPCs, tools, or CLI commands run while Todos is off. */
export const TODOS_DISABLED_MESSAGE =
  "Todos are off (experimental). Turn on Todos under Settings → Workstreams → Advanced.";

/** A due date within this window counts as due soon and receives protection. */
export const TODO_DUE_SOON_MS = DAY_MS;

/** A due date within this window receives an approaching-due priority boost. */
export const TODO_DUE_UPCOMING_MS = 3 * DAY_MS;

/**
 * Age after which a normal-priority todo escalates above routine thread churn
 * so open tasks cannot quietly stall forever without being done or snoozed.
 */
export const TODO_NORMAL_ESCALATION_MS = DAY_MS;

export const todoSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(TODO_TITLE_MAX),
  notes: z.string().max(TODO_NOTES_MAX).nullable().default(null),
  url: z.string().max(TODO_URL_MAX).nullable().default(null),
  priority: z.enum(TODO_PRIORITIES).default("normal"),
  status: z.enum(TODO_STATUSES).default("open"),
  workstreamId: z.string().min(1).nullable().default(null),
  threadId: z.string().min(1).nullable().default(null),
  dueAt: z.number().int().nullable().default(null),
  snoozedUntil: z.number().int().nullable().default(null),
  source: z.enum(TODO_SOURCES).default("user"),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  completedAt: z.number().int().nullable().default(null),
});

export type Todo = z.infer<typeof todoSchema>;

/** Validates an external HTTP(S) URL for a todo, returning the normalized href or null. */
export function safeTodoUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** Whether an open todo is snoozed past `now`. */
export function isTodoSnoozed(
  todo: Pick<Todo, "status" | "snoozedUntil">,
  now: number,
): boolean {
  return (
    todo.status === "open" &&
    todo.snoozedUntil !== null &&
    todo.snoozedUntil > now
  );
}

/** Whether a todo is open and not currently snoozed. */
export function isTodoActive(
  todo: Pick<Todo, "status" | "snoozedUntil">,
  now: number,
): boolean {
  return todo.status === "open" && !isTodoSnoozed(todo, now);
}

export function isTodoOverdue(
  todo: Pick<Todo, "status" | "dueAt">,
  now: number,
): boolean {
  return todo.status === "open" && todo.dueAt !== null && todo.dueAt <= now;
}

export function isTodoDueSoon(
  todo: Pick<Todo, "status" | "dueAt">,
  now: number,
): boolean {
  return (
    todo.status === "open" &&
    todo.dueAt !== null &&
    todo.dueAt > now &&
    todo.dueAt - now <= TODO_DUE_SOON_MS
  );
}

/**
 * Protected todos hold a guaranteed Up Next slot floor and cannot be buried
 * behind Show more by routine thread churn.
 */
export function isTodoProtected(
  todo: Pick<Todo, "status" | "priority" | "dueAt">,
  now: number,
): boolean {
  if (todo.status !== "open") return false;
  return (
    todo.priority === "critical" ||
    isTodoOverdue(todo, now) ||
    isTodoDueSoon(todo, now)
  );
}

/**
 * Escalated todos rank ahead of normal thread LIFO churn: every critical,
 * overdue, or due-soon todo, plus normal-priority todos older than 24h.
 */
export function isTodoEscalated(
  todo: Pick<Todo, "status" | "priority" | "dueAt" | "createdAt">,
  now: number,
): boolean {
  if (todo.status !== "open") return false;
  if (isTodoProtected(todo, now)) return true;
  return (
    todo.priority === "normal" &&
    now - todo.createdAt >= TODO_NORMAL_ESCALATION_MS
  );
}

/**
 * Calibrated 0–100 priority weights on the same scale as `computeUpNextPriority`
 * (`src/domain/upNextPriority.ts`), so todos and threads compare directly:
 * - Base 20 matches threads.
 * - Critical todos start around 60 and climb toward 85–95 with due/overdue age.
 * - Overdue todos add +24 plus an overdue age ramp up to +12.
 * - Normal todos start around 34 and climb toward 50 as they age past 24h.
 * - Low todos sit around 16 (below normal threads) unless they have a due date.
 */
export const TODO_PRIORITY_WEIGHTS = {
  base: 20,
  critical: 36,
  normal: 14,
  low: -4,
  overdueBase: 24,
  overdueAgeMax: 12,
  overdueAgeHalfLifeHours: 24,
  dueSoonBase: 16,
  dueSoonProximityMax: 8,
  dueUpcoming: 8,
  criticalAgeBase: 4,
  criticalAgeMax: 12,
  criticalAgeHalfLifeHours: 6,
  normalAgeMax: 16,
  normalAgeHalfLifeHours: 24,
} as const;

export type TodoPriorityFactor = {
  readonly id: string;
  readonly label: string;
  readonly points: number;
  readonly detail?: string;
};

export type TodoUpNextPriority = {
  readonly base: number;
  /** Clamped 0–100 integer score matching thread priority diagnostics. */
  readonly score: number;
  /** Unclamped floating-point score for tie-free sorting. */
  readonly raw: number;
  readonly protected: boolean;
  readonly escalated: boolean;
  readonly overdue: boolean;
  readonly dueSoon: boolean;
  /** Short plain-text cue shown on Up Next rows, or null for none. */
  readonly cue: string | null;
  readonly factors: readonly TodoPriorityFactor[];
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatShortSpan(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / MINUTE_MS));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** Short human-readable due date label relative to `now`. */
export function formatDueLabel(dueAt: number, now: number): string {
  const delta = dueAt - now;
  if (delta <= 0) {
    const overdue = now - dueAt;
    if (overdue < MINUTE_MS) return "Overdue";
    return `Overdue ${formatShortSpan(overdue)}`;
  }
  if (delta < HOUR_MS) {
    const mins = Math.max(1, Math.ceil(delta / MINUTE_MS));
    return `Due in ${mins}m`;
  }
  if (delta < 12 * HOUR_MS) {
    const hrs = Math.ceil(delta / HOUR_MS);
    return `Due in ${hrs}h`;
  }
  const dueDate = new Date(dueAt);
  const nowDate = new Date(now);
  const sameDay =
    dueDate.getFullYear() === nowDate.getFullYear() &&
    dueDate.getMonth() === nowDate.getMonth() &&
    dueDate.getDate() === nowDate.getDate();
  if (sameDay) return "Due today";
  const tomorrow = new Date(nowDate);
  tomorrow.setDate(nowDate.getDate() + 1);
  const isTomorrow =
    dueDate.getFullYear() === tomorrow.getFullYear() &&
    dueDate.getMonth() === tomorrow.getMonth() &&
    dueDate.getDate() === tomorrow.getDate();
  if (isTomorrow) return "Due tomorrow";
  const sameYear = dueDate.getFullYear() === nowDate.getFullYear();
  const formatted = dueDate.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `Due ${formatted}`;
}

export function computeTodoUpNextPriority(
  todo: Todo,
  now: number,
): TodoUpNextPriority {
  const w = TODO_PRIORITY_WEIGHTS;
  const factors: TodoPriorityFactor[] = [];
  let exactRaw: number = w.base;
  const add = (id: string, label: string, points: number, detail?: string) => {
    exactRaw += points;
    if (Math.abs(points) < 0.05) return;
    factors.push({
      id,
      label,
      points: round1(points),
      ...(detail ? { detail } : {}),
    });
  };

  if (todo.priority === "critical") {
    add("priority", "Critical todo", w.critical);
  } else if (todo.priority === "normal") {
    add("priority", "Normal todo", w.normal);
  } else {
    add("priority", "Low priority", w.low);
  }

  const overdue = isTodoOverdue(todo, now);
  const dueSoon = isTodoDueSoon(todo, now);
  if (todo.dueAt !== null) {
    if (overdue) {
      const overdueHours = Math.max(0, (now - todo.dueAt) / HOUR_MS);
      const ramp =
        w.overdueAgeMax *
        (overdueHours / (overdueHours + w.overdueAgeHalfLifeHours));
      add(
        "due",
        "Overdue",
        w.overdueBase + ramp,
        formatDueLabel(todo.dueAt, now),
      );
    } else if (dueSoon) {
      const remaining = Math.max(0, todo.dueAt - now);
      const closeness = 1 - remaining / TODO_DUE_SOON_MS;
      add(
        "due",
        "Due soon",
        w.dueSoonBase + w.dueSoonProximityMax * closeness,
        formatDueLabel(todo.dueAt, now),
      );
    } else if (todo.dueAt - now <= TODO_DUE_UPCOMING_MS) {
      add("due", "Due soon", w.dueUpcoming, formatDueLabel(todo.dueAt, now));
    }
  }

  const ageHours = Math.max(0, (now - todo.createdAt) / HOUR_MS);
  if (todo.priority === "critical") {
    const agePoints =
      w.criticalAgeBase +
      w.criticalAgeMax * (ageHours / (ageHours + w.criticalAgeHalfLifeHours));
    add(
      "aging",
      "Critical aging",
      agePoints,
      formatShortSpan(now - todo.createdAt),
    );
  } else if (todo.priority === "normal" && ageHours > 0) {
    const agePoints =
      w.normalAgeMax * (ageHours / (ageHours + w.normalAgeHalfLifeHours));
    add(
      "aging",
      "Age escalation",
      agePoints,
      formatShortSpan(now - todo.createdAt),
    );
  }

  factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));

  const protectedTodo = isTodoProtected(todo, now);
  const escalated = isTodoEscalated(todo, now);
  const cue = overdue
    ? formatDueLabel(todo.dueAt!, now)
    : dueSoon
      ? formatDueLabel(todo.dueAt!, now)
      : todo.priority === "critical"
        ? "Critical"
        : todo.dueAt !== null
          ? formatDueLabel(todo.dueAt, now)
          : escalated
            ? `Open ${formatShortSpan(now - todo.createdAt)}`
            : null;

  return {
    base: w.base,
    score: Math.max(0, Math.min(100, Math.round(exactRaw))),
    raw: exactRaw,
    protected: protectedTodo,
    escalated,
    overdue,
    dueSoon,
    cue,
    factors,
  };
}

/**
 * Next timestamp when time alone changes a todo's Up Next visibility or tier
 * (a snooze waking, a due-soon or overdue threshold, or a normal todo crossing
 * its 24h aging escalation boundary).
 */
export function nextTodoDeadline(
  todos: readonly Todo[],
  now: number,
): number | undefined {
  let next = Number.POSITIVE_INFINITY;
  const consider = (at: number | null) => {
    if (at !== null && at > now) next = Math.min(next, at);
  };
  for (const todo of todos) {
    if (todo.status !== "open") continue;
    consider(todo.snoozedUntil);
    if (todo.dueAt !== null) {
      consider(todo.dueAt - TODO_DUE_UPCOMING_MS);
      consider(todo.dueAt - TODO_DUE_SOON_MS);
      consider(todo.dueAt);
    }
    if (todo.priority === "normal") {
      consider(todo.createdAt + TODO_NORMAL_ESCALATION_MS);
    }
  }
  return Number.isFinite(next) ? next : undefined;
}

/** Builds a clean initial prompt when starting a BB thread from a todo. */
export function composeTodoPrompt(
  todo: Pick<Todo, "title" | "url" | "notes">,
): string {
  const lines = [todo.title.trim()];
  const url = safeTodoUrl(todo.url);
  if (url) lines.push(url);
  const notes = todo.notes?.trim();
  if (notes) lines.push("", notes);
  return lines.join("\n");
}

/** Parses an ISO date (`YYYY-MM-DD`, end of local day) or ISO datetime string into epoch ms. */
export function parseDueInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split("-").map(Number);
    const localEndOfDay = new Date(y!, m! - 1, d!, 17, 0, 0, 0);
    return Number.isNaN(localEndOfDay.getTime())
      ? null
      : localEndOfDay.getTime();
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}
