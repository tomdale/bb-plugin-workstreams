/**
 * The one projection behind the sidebar and the Workstreams page.
 *
 * A workstream is a native BB section. Threads are grouped the way BB's own
 * sidebar groups them: build the complete parent/child forest first, then list
 * each tree under the section of the thread at its top. Every visible,
 * non-archived thread appears in exactly one group row, or in Snoozed: a
 * snoozed thread leaves its group, with its descendants, until it wakes. Up
 * Next and Recents (see `upNext.ts`), and Pinned, are overlays that reference
 * the group rows; they never replace them, and never show snoozed threads.
 * Focused workstreams (`focused`) lead the groups and never go dormant.
 */
import { applyOrder, type ManualOrder } from "./order.ts";
import {
  buildForest,
  flatten,
  type TreeNode,
  type TreeThread,
} from "./tree.ts";

export type WorkstreamThread = TreeThread & {
  readonly sectionId: string | null;
  readonly isHidden: boolean;
  readonly isArchived: boolean;
  readonly isPinned: boolean;
  readonly pinnedAt?: number | null;
  readonly pinSortKey?: string | null;
  readonly hasPendingInteraction: boolean;
  readonly latestAttentionAt: number;
  readonly createdAt: number;
};

export type Section = { readonly id: string; readonly name: string };

export type Row<T extends WorkstreamThread> = {
  readonly thread: T;
  readonly depth: number;
  readonly hasChildren: boolean;
  /** The workstream (section id) the row's tree belongs to; null = Other. */
  readonly workstreamId: string | null;
  readonly needsYou: boolean;
};

export type Group<T extends WorkstreamThread> = {
  /** Section id, or {@link OTHER_ID}. */
  readonly id: string;
  readonly name: string;
  readonly rows: readonly Row<T>[];
  readonly total: number;
  readonly needsYou: number;
  /** Latest attention time across the group's threads; 0 when empty. */
  readonly lastActiveAt: number;
  /** The user focused on this workstream (never Other). */
  readonly focused: boolean;
};

export type Projection<T extends WorkstreamThread> = {
  readonly needsYou: readonly Row<T>[];
  /**
   * Pinned top-level threads in BB's pin order, for the Pinned band under Up
   * Next. An overlay like `needsYou`: each row's thread also stays in its
   * group. A pinned thread that is snoozed waits in Snoozed until it wakes, and
   * a pinned child thread stays under its parent thread rather than appearing
   * alone.
   */
  readonly pinnedThreads: readonly Row<T>[];
  /**
   * Active workstreams: focused ones first, each tier in the manual
   * order, else BB's section order.
   */
  readonly groups: readonly Group<T>[];
  /**
   * Every workstream in the manual order, else BB's section order, empty ones
   * included; `groups` and `dormant` draw their non-empty ones from it.
   */
  readonly all: readonly Group<T>[];
  readonly other: Group<T>;
  /** Workstreams with nothing active within the window and nothing waiting. */
  readonly dormant: readonly Group<T>[];
  /**
   * Snoozed subtrees, soonest to wake first (activity snoozes last). Depths
   * start at 0 for each snoozed thread; `workstreamId` is still the group the
   * thread returns to.
   */
  readonly snoozed: readonly Row<T>[];
  /** Every row, snoozed ones included. */
  readonly rowOf: ReadonlyMap<string, Row<T>>;
  /**
   * Children whose question folded into their parent's newer one, keyed by
   * parent id. Folded children stay in their group but leave the Up Next
   * band and counts, so one decision isn't counted twice.
   */
  readonly needsYouVia: ReadonlyMap<string, readonly T[]>;
};

/**
 * The virtual group of threads with no workstream, shown as
 * {@link OTHER_NAME}. Stored manual order is keyed by its id.
 */
export const OTHER_ID = "other";
export const OTHER_NAME = "Other";
export const DAY_MS = 24 * 60 * 60 * 1000;

type ProjectionOptions<T extends WorkstreamThread> = {
  readonly now: number;
  readonly dormantAfterMs?: number;
  /** Whether a thread needs the user. Defaults to a live pending interaction. */
  readonly needsYou?: (thread: T) => boolean;
  /**
   * The user's drag-and-drop order for workstreams and threads, and the
   * focused workstreams.
   */
  readonly order?: ManualOrder;
  /**
   * A snoozed thread's wake time (null: until its next activity); undefined
   * when the thread isn't snoozed.
   */
  readonly snoozedUntil?: (thread: T) => number | null | undefined;
  /**
   * The projection this one replaces. A row or group whose content is
   * unchanged keeps the previous object, so a consumer that memoizes on
   * identity does no work for an unchanged workstream.
   */
  readonly previous?: Projection<T>;
};

const pendingInteractionThreads = new WeakMap<
  WorkstreamThread,
  WorkstreamThread
>();

/**
 * Marks threads that have an open durable Workstreams question or PR approval
 * card as having a pending interaction, so Up Next, needs-you counts, and
 * staleness rules treat them the same as a live BB waiter. Reuses one wrapper
 * per raw thread object so structural sharing across projections holds.
 */
export function withPendingQuestions<T extends WorkstreamThread>(
  threads: readonly T[],
  pendingQuestions: readonly string[] | undefined,
): readonly T[] {
  if (!pendingQuestions || pendingQuestions.length === 0) return threads;
  const pending = new Set(pendingQuestions);
  let changed = false;
  const next = threads.map((thread) => {
    if (thread.hasPendingInteraction || !pending.has(thread.id)) return thread;
    changed = true;
    let wrapped = pendingInteractionThreads.get(thread) as T | undefined;
    if (!wrapped) {
      wrapped = { ...thread, hasPendingInteraction: true };
      pendingInteractionThreads.set(thread, wrapped);
    }
    return wrapped;
  });
  return changed ? next : threads;
}

/**
 * The previous row while nothing the row shows has changed. The thread is the
 * same object again whenever its data is unchanged, because the client shares
 * SDK snapshots structurally (see `useStableSidebarThreads`).
 */
function shareRow<T extends WorkstreamThread>(
  previous: Row<T> | undefined,
  next: Row<T>,
): Row<T> {
  return previous &&
    previous.thread === next.thread &&
    previous.depth === next.depth &&
    previous.hasChildren === next.hasChildren &&
    previous.workstreamId === next.workstreamId &&
    previous.needsYou === next.needsYou
    ? previous
    : next;
}

/** The previous row list while it holds the same rows in the same order. */
function shareRowList<T extends WorkstreamThread>(
  previous: readonly Row<T>[] | undefined,
  rows: readonly Row<T>[],
): readonly Row<T>[] {
  if (!previous || previous.length !== rows.length) return rows;
  return rows.every((row, index) => row === previous[index]) ? previous : rows;
}

/** The previous group while nothing the group shows has changed. */
function shareGroup<T extends WorkstreamThread>(
  previous: Group<T> | undefined,
  next: Group<T>,
): Group<T> {
  return previous &&
    previous.id === next.id &&
    previous.name === next.name &&
    previous.rows === next.rows &&
    previous.total === next.total &&
    previous.needsYou === next.needsYou &&
    previous.lastActiveAt === next.lastActiveAt &&
    previous.focused === next.focused
    ? previous
    : next;
}

/**
 * BB's order among pinned threads: the ones the user has reordered come
 * first, by their stored sort key, then the pins never reordered, most
 * recent pin first. The id keeps the order stable between equal pins.
 */
export function comparePinned(
  a: WorkstreamThread,
  b: WorkstreamThread,
): number {
  const aKey = a.pinSortKey ?? null;
  const bKey = b.pinSortKey ?? null;
  if (aKey !== null && bKey !== null) {
    const byKey = aKey.localeCompare(bKey);
    if (byKey) return byKey;
  } else if (aKey !== null) return -1;
  else if (bKey !== null) return 1;
  return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || a.id.localeCompare(b.id);
}

/** Pinned threads first in pin order, then most recent attention first. */
function compareThreads(a: WorkstreamThread, b: WorkstreamThread): number {
  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
  if (a.isPinned) return comparePinned(a, b);
  return b.latestAttentionAt - a.latestAttentionAt || a.id.localeCompare(b.id);
}

/** Children keep creation order so a delegation reads top to bottom. */
function compareChildren(a: WorkstreamThread, b: WorkstreamThread): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

/** The next quiet workstream's transition into dormancy, if one is pending. */
export function nextDormancyDeadline<T extends WorkstreamThread>(
  threads: readonly T[],
  sections: readonly Section[],
  options: Pick<
    ProjectionOptions<T>,
    "now" | "dormantAfterMs" | "needsYou" | "order" | "snoozedUntil"
  >,
): number | undefined {
  const visible = threads.filter(
    (thread) => !thread.isHidden && !thread.isArchived,
  );
  const forest = buildForest(visible);
  const known = new Set(sections.map((section) => section.id));
  const focused = new Set(options.order?.focused ?? []);
  const wakeOf = options.snoozedUntil ?? (() => undefined);
  const needsYou =
    options.needsYou ?? ((thread: T) => thread.hasPendingInteraction);
  const stats = new Map<string, { lastActiveAt: number; needsYou: boolean }>();
  const visit = (node: TreeNode<T>, key: string) => {
    if (wakeOf(node.thread) !== undefined) return;
    if (key !== OTHER_ID) {
      const stat = stats.get(key) ?? { lastActiveAt: 0, needsYou: false };
      stat.lastActiveAt = Math.max(
        stat.lastActiveAt,
        node.thread.latestAttentionAt,
      );
      stat.needsYou ||= needsYou(node.thread);
      stats.set(key, stat);
    }
    for (const child of node.children) visit(child, key);
  };
  for (const root of forest.threads) {
    const sectionId = root.thread.sectionId;
    visit(root, sectionId && known.has(sectionId) ? sectionId : OTHER_ID);
  }

  const dormantAfterMs = options.dormantAfterMs ?? 30 * DAY_MS;
  let next = Number.POSITIVE_INFINITY;
  for (const [id, stat] of stats) {
    if (stat.needsYou || focused.has(id)) continue;
    // Dormancy uses a strict age comparison, so wake just after the boundary.
    const deadline = stat.lastActiveAt + dormantAfterMs + 1;
    if (deadline > options.now) next = Math.min(next, deadline);
  }
  return Number.isFinite(next) ? next : undefined;
}

export function projectWorkstreams<T extends WorkstreamThread>(
  threads: readonly T[],
  sections: readonly Section[],
  options: ProjectionOptions<T>,
): Projection<T> {
  const dormantAfterMs = options.dormantAfterMs ?? 30 * DAY_MS;
  const needsYou =
    options.needsYou ?? ((thread: T) => thread.hasPendingInteraction);
  const visible = threads.filter(
    (thread) => !thread.isHidden && !thread.isArchived,
  );
  const forest = buildForest(visible, {
    threads: compareThreads,
    children: compareChildren,
  });
  const known = new Set(sections.map((section) => section.id));
  const groupKeyOf = (root: T) =>
    root.sectionId && known.has(root.sectionId) ? root.sectionId : OTHER_ID;

  // Snoozed threads leave their trees with their whole subtree; what's left
  // of each tree stays in its group.
  const wakeOf = options.snoozedUntil ?? (() => undefined);
  const snoozedNodes: TreeNode<T>[] = [];
  const prune = (node: TreeNode<T>): TreeNode<T> => ({
    ...node,
    children: node.children
      .filter((child) => {
        if (wakeOf(child.thread) === undefined) return true;
        snoozedNodes.push(child);
        return false;
      })
      .map(prune),
  });
  const activeThreads: TreeNode<T>[] = [];
  for (const root of forest.threads)
    if (wakeOf(root.thread) === undefined) activeThreads.push(prune(root));
    else snoozedNodes.push(root);

  const previousRows = options.previous?.rowOf;
  const previousGroups = new Map<string, Group<T>>(
    [
      ...(options.previous?.all ?? []),
      ...(options.previous ? [options.previous.other] : []),
    ].map((group) => [group.id, group]),
  );

  const threadsBySection = new Map<string, TreeNode<T>[]>();
  for (const node of activeThreads) {
    const key = groupKeyOf(node.thread);
    const nodes = threadsBySection.get(key) ?? [];
    nodes.push(node);
    threadsBySection.set(key, nodes);
  }
  const rowsBySection = new Map<string, Row<T>[]>();
  const rowOf = new Map<string, Row<T>>();
  for (const [key, nodes] of threadsBySection) {
    const workstreamId = key === OTHER_ID ? null : key;
    const rows: Row<T>[] = [];
    const ordered = [
      ...nodes.filter((node) => node.thread.isPinned),
      ...applyOrder(
        nodes.filter((node) => !node.thread.isPinned),
        options.order?.threads[key],
        (node) => node.thread.id,
        "first",
      ),
    ];
    for (const node of ordered.flatMap((thread) => flatten(thread))) {
      const row = shareRow(previousRows?.get(node.thread.id), {
        thread: node.thread,
        depth: node.depth,
        hasChildren: node.children.length > 0,
        workstreamId,
        needsYou: needsYou(node.thread),
      });
      rows.push(row);
      rowOf.set(node.thread.id, row);
    }
    rowsBySection.set(key, rows);
  }

  // A child's question folds into its parent when the parent has a newer
  // turn that also needs input (comparing timestamps only). A pending
  // interaction never folds: only the child can answer it.
  const needsYouVia = new Map<string, T[]>();
  const folded = new Set<string>();
  for (const row of rowOf.values()) {
    if (!row.needsYou || !row.thread.parentThreadId) continue;
    if (row.thread.hasPendingInteraction) continue;
    const parent = rowOf.get(row.thread.parentThreadId);
    if (
      !parent?.needsYou ||
      parent.thread.latestAttentionAt <= row.thread.latestAttentionAt
    )
      continue;
    folded.add(row.thread.id);
    needsYouVia.set(parent.thread.id, [
      ...(needsYouVia.get(parent.thread.id) ?? []),
      row.thread,
    ]);
  }
  const counts = (row: Row<T>) => row.needsYou && !folded.has(row.thread.id);

  const focused = new Set(options.order?.focused ?? []);
  const group = (id: string, name: string): Group<T> => {
    const previous = previousGroups.get(id);
    const rows = shareRowList(previous?.rows, rowsBySection.get(id) ?? []);
    return shareGroup(previous, {
      id,
      name,
      rows,
      total: rows.length,
      needsYou: rows.filter(counts).length,
      lastActiveAt: Math.max(
        0,
        ...rows.map((row) => row.thread.latestAttentionAt),
      ),
      focused: id !== OTHER_ID && focused.has(id),
    });
  };

  const focusedGroups: Group<T>[] = [];
  const groups: Group<T>[] = [];
  const dormant: Group<T>[] = [];
  const allGroups: Group<T>[] = [];
  const orderedSections = applyOrder(
    sections,
    options.order?.workstreams,
    (section) => section.id,
    "last",
  );
  for (const section of orderedSections)
    allGroups.push(group(section.id, section.name));
  // A workstream shows only while it holds a visible thread: the moment its
  // last one is archived or snoozed, its row leaves the list.
  for (const g of allGroups) {
    if (g.total === 0) continue;
    const quiet = options.now - g.lastActiveAt > dormantAfterMs;
    if (g.focused) focusedGroups.push(g);
    else if (quiet && g.needsYou === 0) dormant.push(g);
    else groups.push(g);
  }

  const byAttention = (a: Row<T>, b: Row<T>) =>
    b.thread.latestAttentionAt - a.thread.latestAttentionAt ||
    a.thread.id.localeCompare(b.thread.id);
  const all = [...rowOf.values()];
  const needsYouRows = all.filter(counts).sort(byAttention);
  const pinnedThreads = activeThreads
    .filter((root) => root.thread.isPinned)
    .map((root) => rowOf.get(root.thread.id)!)
    .sort((a, b) => comparePinned(a.thread, b.thread));

  const wakeRank = (node: TreeNode<T>) =>
    wakeOf(node.thread) ?? Number.POSITIVE_INFINITY;
  const snoozed: Row<T>[] = [];
  for (const node of snoozedNodes.sort(
    (a, b) => wakeRank(a) - wakeRank(b) || compareThreads(a.thread, b.thread),
  )) {
    const root = forest.rootOf.get(node.thread.id) ?? node.thread;
    const key = groupKeyOf(root);
    for (const child of flatten(node)) {
      const row = shareRow(previousRows?.get(child.thread.id), {
        thread: child.thread,
        depth: child.depth - node.depth,
        hasChildren: child.children.length > 0,
        workstreamId: key === OTHER_ID ? null : key,
        needsYou: needsYou(child.thread),
      });
      snoozed.push(row);
      rowOf.set(child.thread.id, row);
    }
  }

  return {
    needsYou: needsYouRows,
    pinnedThreads,
    groups: [...focusedGroups, ...groups],
    all: allGroups,
    other: group(OTHER_ID, OTHER_NAME),
    dormant,
    snoozed,
    rowOf,
    needsYouVia,
  };
}
