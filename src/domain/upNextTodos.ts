/**
 * Mixed Up Next ranking combining BB threads (`selectUpNext`) with active
 * Workstreams todos (`src/domain/todos.ts`), so critical and due todos share
 * the Up Next card with threads and hold a protected slot floor against thread
 * churn.
 *
 * Pure and zero-I/O so the sidebar, phone Home, Queue, and Priority debug view
 * always compute the exact same ordering.
 */
import type { Row, WorkstreamThread } from "./project.ts";
import {
  agedRank,
  unseenHours,
  UP_NEXT_LIMIT,
  UP_NEXT_MAX,
  type UpNextThread,
} from "./upNext.ts";
import {
  computeTodoUpNextPriority,
  isTodoActive,
  isTodoOverdue,
  type Todo,
  type TodoUpNextPriority,
} from "./todos.ts";

export type UpNextTodoItem = {
  readonly kind: "todo";
  /** Namespaced key (`todo:<id>`) that never collides with BB thread IDs. */
  readonly key: string;
  readonly todo: Todo;
  readonly priority: TodoUpNextPriority;
};

export type UpNextThreadItem<T extends WorkstreamThread> = {
  readonly kind: "thread";
  readonly key: string;
  readonly row: Row<T>;
};

export type UpNextMixedItem<T extends WorkstreamThread> =
  UpNextThreadItem<T> | UpNextTodoItem;

export type UpNextThreadSelection<T extends WorkstreamThread> = {
  readonly rows: readonly Row<T>[];
  readonly more: readonly Row<T>[];
  readonly trimmed: readonly Row<T>[];
  readonly focused: boolean;
};

export type UpNextMixedSelection<T extends WorkstreamThread> = {
  /** Visible Up Next rows (threads + todos), most urgent first. */
  readonly items: readonly UpNextMixedItem<T>[];
  /** Overflow items behind Show more (unread/actionable threads + remaining open todos). */
  readonly more: readonly UpNextMixedItem<T>[];
  /** All trimmed thread IDs (for existing thread-row presence transitions). */
  readonly trimmedThreadIds: ReadonlySet<string>;
  /** All trimmed item keys (threads + todos). */
  readonly trimmedKeys: ReadonlySet<string>;
  readonly focused: boolean;
};

export const todoItemKey = (id: string) => `todo:${id}`;

type RankedEntry<T extends WorkstreamThread> = {
  readonly item: UpNextMixedItem<T>;
  /**
   * Unified cross-kind urgency bucket (0 highest):
   * 0 = urgent pending thread OR critical/overdue todo
   * 1 = escalated protected thread OR due-soon / aged normal todo
   * 2 = normal actionable/unread thread OR normal todo
   * 3 = read filler thread OR low-priority todo
   */
  readonly rankGroup: number;
  readonly score: number;
  readonly protectedTodo: boolean;
  readonly actionable: boolean;
  readonly tiebreakAt: number;
};

export type UpNextThreadPriority = {
  readonly raw: number;
  readonly escalated: boolean;
  readonly urgentPending: boolean;
  readonly onYou: boolean;
};

export function selectUpNextWithTodos<T extends UpNextThread>(
  threads: UpNextThreadSelection<T>,
  todos: readonly Todo[],
  options: {
    readonly now: number;
    readonly shown?: number;
    readonly fill?: boolean;
    /** Focused workstream IDs (from Workstreams tree) when focus is active. */
    readonly focusedWorkstreamIds?: ReadonlySet<string>;
    /** Score getter for threads on the same 0–100 scale (`computeUpNextPriority`). */
    readonly threadPriorityOf?: (thread: T) => UpNextThreadPriority;
  },
): UpNextMixedSelection<T> {
  const shownCount = Math.min(
    UP_NEXT_MAX,
    Math.max(1, Math.round(options.shown ?? UP_NEXT_LIMIT)),
  );
  const fill = options.fill ?? true;

  // 1. Convert already-ranked threads into entries preserving their relative
  // tiering while exposing their score for interleaving with todos.
  const threadMoreSet = new Set(threads.more.map((row) => row.thread.id));
  const threadShownSet = new Set(threads.rows.map((row) => row.thread.id));
  const allThreadRows: Row<T>[] = [
    ...threads.rows,
    ...threads.more,
    ...threads.trimmed.filter((row) => !threadMoreSet.has(row.thread.id)),
  ];

  const threadEntries: RankedEntry<T>[] = allThreadRows.map((row, index) => {
    const meta = options.threadPriorityOf?.(row.thread);
    const actionable =
      threadShownSet.has(row.thread.id) ||
      threadMoreSet.has(row.thread.id) ||
      row.thread.isUnread ||
      (meta?.onYou ?? false);
    const rankGroup = meta?.urgentPending
      ? 0
      : meta?.escalated
        ? 1
        : actionable && (row.thread.isUnread || (meta?.onYou ?? false))
          ? 2
          : 3;
    // Slight deterministic order bias preserves `selectUpNext`'s exact order
    // among threads of equal score.
    const score = meta ? meta.raw : Math.max(0, 60 - index * 2);
    return {
      item: {
        kind: "thread",
        key: row.thread.id,
        row,
      },
      rankGroup,
      score,
      protectedTodo: false,
      actionable:
        row.thread.isUnread ||
        (meta?.onYou ?? false) ||
        threadMoreSet.has(row.thread.id),
      tiebreakAt: row.thread.latestAttentionAt,
    };
  });

  // 2. Filter active todos. Critical or overdue todos stay visible even while
  // focused on another workstream so critical items are never dropped.
  const activeTodos = todos.filter((todo) => {
    if (!isTodoActive(todo, options.now)) return false;
    if (
      threads.focused &&
      options.focusedWorkstreamIds &&
      options.focusedWorkstreamIds.size > 0
    ) {
      if (todo.priority === "critical" || isTodoOverdue(todo, options.now))
        return true;
      return (
        todo.workstreamId !== null &&
        options.focusedWorkstreamIds.has(todo.workstreamId)
      );
    }
    return true;
  });

  const todoEntries: RankedEntry<T>[] = activeTodos
    .map((todo) => {
      const priority = computeTodoUpNextPriority(todo, options.now);
      const isTopCritical = todo.priority === "critical" || priority.overdue;
      const rankGroup = isTopCritical
        ? 0
        : priority.escalated
          ? 1
          : todo.priority === "normal"
            ? 2
            : 3;
      const actionable = todo.priority !== "low" || priority.protected;
      return {
        item: {
          kind: "todo" as const,
          key: todoItemKey(todo.id),
          todo,
          priority,
        },
        rankGroup,
        score: priority.raw,
        protectedTodo: priority.protected,
        actionable,
        tiebreakAt: todo.dueAt ?? todo.createdAt,
      };
    })
    .filter((entry) => fill || entry.actionable);

  // If there are no active todos, keep `selectUpNext`'s exact output untouched.
  if (todoEntries.length === 0) {
    const shownItems: UpNextMixedItem<T>[] = threads.rows.map((row) => ({
      kind: "thread",
      key: row.thread.id,
      row,
    }));
    const moreItems: UpNextMixedItem<T>[] = threads.more.map((row) => ({
      kind: "thread",
      key: row.thread.id,
      row,
    }));
    const trimmedThreadIds = new Set(
      threads.trimmed.map((row) => row.thread.id),
    );
    return {
      items: shownItems,
      more: moreItems,
      trimmedThreadIds,
      trimmedKeys: new Set(trimmedThreadIds),
      focused: threads.focused,
    };
  }

  // Todos compete with threads, but never change the relative order of
  // threads from selectUpNext. Use the thread slots in that order.
  const weight = (entry: RankedEntry<T>) =>
    agedRank(
      (3 - entry.rankGroup) * 100 + Math.max(0, entry.score),
      entry.item.kind === "thread"
        ? unseenHours(entry.item.row.thread, options.now)
        : 0,
    );
  const byWeight = (a: RankedEntry<T>, b: RankedEntry<T>) =>
    weight(b) - weight(a) ||
    b.tiebreakAt - a.tiebreakAt ||
    a.item.key.localeCompare(b.item.key);
  todoEntries.sort(byWeight);
  const combined: RankedEntry<T>[] = [];
  let cursor = 0;
  for (const entry of threadEntries) {
    if (
      !fill &&
      !threadShownSet.has(entry.item.key) &&
      !threadMoreSet.has(entry.item.key)
    )
      continue;
    while (
      cursor < todoEntries.length &&
      byWeight(todoEntries[cursor]!, entry) < 0
    )
      combined.push(todoEntries[cursor++]!);
    combined.push(entry);
  }
  combined.push(...todoEntries.slice(cursor));
  const order = new Map(combined.map((entry, index) => [entry, index]));
  const byRank = (a: RankedEntry<T>, b: RankedEntry<T>) =>
    order.get(a)! - order.get(b)!;

  // Cap critical/protected todos in the top window (max half of shown, up to 3)
  // so a burst of many critical todos still leaves room for live threads,
  // while keeping the overflow right at the top of Show more.
  const maxProtectedTodos = Math.min(3, Math.ceil(shownCount / 2));
  const capped: RankedEntry<T>[] = [];
  const overflowProtected: RankedEntry<T>[] = [];
  const rest: RankedEntry<T>[] = [];
  let keptProtected = 0;
  for (const entry of combined) {
    if (entry.protectedTodo) {
      if (keptProtected < maxProtectedTodos) {
        capped.push(entry);
        keptProtected += 1;
      } else {
        overflowProtected.push(entry);
      }
    } else {
      rest.push(entry);
    }
  }
  const ordered = [
    ...capped,
    ...rest.slice(0, Math.max(0, shownCount - capped.length)),
    ...overflowProtected,
    ...rest.slice(Math.max(0, shownCount - capped.length)),
  ];

  const shown = (shownCount === 1 ? combined : ordered)
    .slice(0, shownCount)
    .sort(byRank);

  // Protected slot floor: guarantee up to 2 protected todos (critical/overdue/
  // due soon) remain in the visible window unless displaced only by other
  // protected todos or urgent pending thread cards.
  const protectedFloor = Math.min(2, Math.floor(shownCount / 2));
  const protectedInShown = shown.filter((e) => e.protectedTodo).length;
  const floorNeed = Math.max(0, protectedFloor - protectedInShown);
  if (floorNeed > 0) {
    const shownKeys = new Set(shown.map((e) => e.item.key));
    const rescuePool = combined.filter(
      (e) => !shownKeys.has(e.item.key) && e.protectedTodo,
    );
    let rescued = 0;
    for (const candidate of rescuePool) {
      if (rescued >= floorNeed) break;
      let victim = -1;
      for (let i = shown.length - 1; i >= 0; i--) {
        const cur = shown[i]!;
        if (!cur.protectedTodo && cur.rankGroup > 0) {
          victim = i;
          break;
        }
      }
      if (victim < 0) break;
      shown.splice(victim, 1);
      shown.push(candidate);
      rescued += 1;
    }
    if (rescued > 0) {
      shown.sort(byRank);
    }
  }

  const shownKeySet = new Set(shown.map((e) => e.item.key));
  const trimmed = combined.filter((e) => !shownKeySet.has(e.item.key));
  const more = trimmed.filter((e) => e.actionable);

  const trimmedThreadIds = new Set<string>();
  const trimmedKeys = new Set<string>();
  for (const entry of trimmed) {
    trimmedKeys.add(entry.item.key);
    if (entry.item.kind === "thread") trimmedThreadIds.add(entry.item.key);
  }

  return {
    items: shown.map((e) => e.item),
    more: more.map((e) => e.item),
    trimmedThreadIds,
    trimmedKeys,
    focused: threads.focused,
  };
}
