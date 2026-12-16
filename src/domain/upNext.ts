/**
 * Up Next's membership and order, shared by the sidebar, the phone Home
 * screen, and the next-Up-Next command so they always list the same threads.
 *
 * Every top-level thread that is in a group (not archived, hidden, or
 * snoozed) is a candidate, except one whose turn is still under way or
 * waiting on something else: a working thread has nothing to act on yet, and a
 * Waiting thread (see `isRunning` and `upNextKind`) belongs in its workstream
 * until it asks for the user or finishes. The queue page takes those Waiting
 * threads too (`includeWaiting`), after everything else, because it is where a
 * Waiting recap's status check is watched and cancelled. A blocked thread or
 * one needing input is awaiting the user; anything else (complete, failed) is
 * not. A blocked or needs-input turn that ended more than
 * {@link UP_NEXT_STALE_AFTER_MS} ago has gone stale and ranks as `other` (see
 * `agedKind`). While any focused workstream has visible threads, only focused
 * workstreams' threads are candidates; threads elsewhere wait outside Up Next.
 *
 * Candidates rank by tier, then by latest attention (BB's turn-end time,
 * the one unread compares against), newest first. Blocked threads outrank
 * needs-input threads, which outrank complete/other threads. With "Prioritize
 * unread threads" on, every unread thread comes before every read thread,
 * keeping that same urgency order inside each half:
 *
 * 1. unread blocked   2. unread needs input   3. unread complete / other
 * 4. read blocked     5. read needs input     6. read complete / other
 *
 * With that setting off (`unreadFirst`), each thread keeps its kind's tier and
 * latest attention breaks ties:
 *
 * 1. blocked   2. needs input   3. complete / other
 *
 * "Prioritize recent threads" (`freshWithinMs`) puts the threads whose turn
 * ended inside that window above every other thread, before any of this
 * applies; inside each of the two groups the order is the same one above.
 *
 * When the list overflows, the last row rotates through threads BB hasn't
 * marked read in an hour. The other rows follow the ranking above. A single
 * row always goes to the highest-ranked thread.
 *
 * Up Next shows up to `shown` threads (see
 * {@link UP_NEXT_LIMIT}), and never more: the rest are Trimmed, and those that
 * are unread or awaiting the user wait behind Show more. So the list stays
 * short enough to act on, and a thread awaiting the user is never a reason
 * to grow it. With `fill` off ("Show read threads" in
 * settings), Up Next lists just the threads that are
 * unread or awaiting the user, and can be empty.
 *
 * Nested threads never appear on their own (BB doesn't mark a child thread
 * unread when its turn ends); they show under their parent's row. Parent links
 * decide this even when the parent is absent from the visible tree.
 */
import {
  DAY_MS,
  type Projection,
  type Row,
  type WorkstreamThread,
} from "./project.ts";
import type { UpNextKind } from "./status.ts";
import { buildForest } from "./tree.ts";
import {
  isEscalatedProtection,
  PROTECTION_TIER_RANK,
  UP_NEXT_ESCALATION_MS,
  type ActiveProtectionTier,
  type UpNextProtectionTier,
} from "./upNextSignals.ts";

/**
 * How many rows Up Next shows before Show more unless the user chooses
 * another count (see `UP_NEXT_SHOWN` in domain/prefs.ts).
 */
export const UP_NEXT_LIMIT = 5;
/** The most rows the Threads shown setting allows Up Next to list. */
export const UP_NEXT_MAX = 10;
/** How long a finished turn's review or decision stays awaiting the user. */
export const UP_NEXT_STALE_AFTER_MS = 7 * DAY_MS;

/**
 * The windows "Prioritize recent threads" offers, in milliseconds. `off`
 * leaves the order to tiers and attention alone.
 */
export const UP_NEXT_FRESH_WINDOWS = {
  off: 0,
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "12h": 12 * 60 * 60 * 1000,
  "1d": DAY_MS,
  "3d": 3 * DAY_MS,
  "7d": 7 * DAY_MS,
} as const;

/** A window from {@link UP_NEXT_FRESH_WINDOWS}. */
export type UpNextFreshWindow = keyof typeof UP_NEXT_FRESH_WINDOWS;

const ROTATION_INTERVAL = 5 * 60_000;
const ROTATION_AGE = 60 * 60_000;

export type UpNextThread = WorkstreamThread & {
  readonly lastReadAt?: number | null;
  readonly isUnread: boolean;
  /** BB's execution status; unknown values count as idle. */
  readonly status: string;
};

/** BB's statuses for a turn underway, from queued to winding down. */
const RUNNING_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "starting",
  "active",
  "stopping",
]);

/**
 * The thread's turn is underway and asks nothing of the user, so Up Next
 * leaves it out: there is nothing to act on yet, and it returns, unread,
 * when the turn ends. A pending question card or approval keeps a running
 * thread in, since the agent is awaiting the user.
 */
export function isRunning(
  thread: Pick<UpNextThread, "status" | "hasPendingInteraction">,
): boolean {
  return RUNNING_STATUSES.has(thread.status) && !thread.hasPendingInteraction;
}

/** What Up Next ranks by; every caller that wants Up Next's rows passes it. */
export type UpNextOptions<T extends UpNextThread> = {
  /** What each thread is awaiting the user for (see `upNextKind`). */
  readonly kindOf: (thread: T) => UpNextKind;
  /**
   * Optional System 1 handoff protection tier (see `domain/upNextSignals.ts`).
   * Protected threads stay awaiting the user even after BB marks them read,
   * hold a protected slot floor before escalating, and escalate above normal
   * LIFO churn once past their escalation delay.
   */
  readonly protectionOf?: (thread: T) => UpNextProtectionTier;
  /**
   * Optional unified priority score (`computeUpNextPriority(...).raw`) used to
   * sort threads within each Up Next category (tier) instead of recency alone,
   * with `latestAttentionAt` breaking ties.
   */
  readonly priorityOf?: (thread: T) => number;
  /**
   * Optional predicate marking open pending cards that should not preempt
   * blocking cards, escalated personal asks, or quick hitters (e.g., an
   * auto-opened PR review card on a general/channel-pool PR review).
   */
  readonly deferredPendingOf?: (thread: T) => boolean;
  /** The current time, for aging out stale threads (see `agedKind`). */
  readonly now: number;
  /** Focused workstream ids (`ManualOrder.focused`); none, no focus. */
  readonly focused?: ReadonlySet<string>;
  /**
   * How many rows Up Next shows before Show more, 1 through
   * {@link UP_NEXT_MAX}. {@link UP_NEXT_LIMIT} when absent.
   */
  readonly shown?: number;
  /**
   * Rank unread threads above every read thread, and within them a thread
   * awaiting the user first. Failed turns get no boost. False ranks each
   * thread by its kind alone. True when absent.
   */
  readonly unreadFirst?: boolean;
  /**
   * Threads whose turn ended within this window rank above older ones, in
   * milliseconds. `0`, the default, ranks by tier alone.
   */
  readonly freshWithinMs?: number;
  /**
   * Whether read threads that aren't awaiting the user top up the rows the
   * unread and blocked-on-you threads leave, as the most recently active of
   * them. False lists only threads that are unread or awaiting the user, so
   * Up Next can hold fewer than `shown` rows, or none. True when absent.
   */
  readonly fill?: boolean;
  /**
   * Whether threads still waiting on something else are candidates, ranked
   * after every other thread. False keeps them out, which is what the sidebar,
   * the phone Home screen, and the next Up Next command want; the queue page
   * wants them, because it watches a Waiting recap's status check. False when
   * absent.
   */
  readonly includeWaiting?: boolean;
  /**
   * Threads to leave out before ranking, such as review-only threads whose
   * linked pull requests have already merged or closed, or the thread open on
   * screen for Stream Deck.
   */
  readonly exclude?: (thread: T) => boolean;
};

/** Blocked or Needs input: the thread waits on the user. */
export function waitsOnUser(kind: UpNextKind): boolean {
  return kind === "blocked" || kind === "needs-input";
}

/**
 * `kind` once age is counted: a review or needed decision whose turn ended
 * (its latest attention) more than {@link UP_NEXT_STALE_AFTER_MS} before
 * `now` ranks as `other`, keeping its read state. A pending question card or
 * approval never ages: the agent is waiting right now, and latest attention
 * dates the previous turn's end, not the question.
 */
export function agedKind(
  thread: Pick<UpNextThread, "hasPendingInteraction" | "latestAttentionAt">,
  kind: UpNextKind,
  now: number,
): UpNextKind {
  return waitsOnUser(kind) &&
    !thread.hasPendingInteraction &&
    now - thread.latestAttentionAt > UP_NEXT_STALE_AFTER_MS
    ? "other"
    : kind;
}

function rotationDueAt(thread: UpNextThread): number {
  if (thread.lastReadAt === undefined) return Number.POSITIVE_INFINITY;
  return (thread.lastReadAt ?? thread.createdAt) + ROTATION_AGE;
}

export function rotateLastUpNextRow<T>(
  shown: T[],
  candidates: readonly T[],
  threadOf: (entry: T) => UpNextThread | undefined,
  now: number,
): string | null {
  if (shown.length < 2 || candidates.length <= shown.length) return null;
  const prefix = new Set(shown.slice(0, -1));
  const slot = Math.floor(now / ROTATION_INTERVAL);
  const cycle: { entry: T; thread: UpNextThread }[] = [];
  for (const entry of candidates) {
    if (prefix.has(entry)) continue;
    const thread = threadOf(entry);
    if (thread && rotationDueAt(thread) <= slot * ROTATION_INTERVAL)
      cycle.push({ entry, thread });
  }
  // Creation order keeps score changes from shuffling the rotation.
  cycle.sort(
    (a, b) =>
      a.thread.createdAt - b.thread.createdAt ||
      a.thread.id.localeCompare(b.thread.id),
  );
  if (!cycle.length) return null;
  const chosen = cycle[slot % cycle.length]!;
  const previousLast = shown[shown.length - 1];
  shown[shown.length - 1] = chosen.entry;
  return chosen.entry === previousLast ? null : chosen.thread.id;
}

/** The next review, decision, protection, or rotation transition in Up Next. */
export function nextUpNextDeadline<T extends UpNextThread>(
  threads: readonly T[],
  options: Pick<UpNextOptions<T>, "kindOf" | "protectionOf" | "now"> & {
    readonly snoozedUntil?: (thread: T) => number | null | undefined;
  },
): number | undefined {
  const visible = threads.filter(
    (thread) => !thread.isHidden && !thread.isArchived,
  );
  const wakeOf = options.snoozedUntil ?? (() => undefined);
  const protectionOf = options.protectionOf ?? (() => "normal");
  let next = Number.POSITIVE_INFINITY;
  let firstDue = Number.POSITIVE_INFINITY;
  for (const root of buildForest(visible).threads) {
    const thread = root.thread;
    if (wakeOf(thread) !== undefined || isRunning(thread)) continue;
    const kind = options.kindOf(thread);
    if (kind !== "waiting") {
      firstDue = Math.min(firstDue, rotationDueAt(thread));
    }
    const protection = kind === "waiting" ? "normal" : protectionOf(thread);
    if (
      !thread.hasPendingInteraction &&
      (waitsOnUser(kind) || protection !== "normal")
    ) {
      // Staleness uses a strict age comparison, so wake just after the boundary.
      const staleAt = thread.latestAttentionAt + UP_NEXT_STALE_AFTER_MS + 1;
      if (staleAt > options.now) next = Math.min(next, staleAt);
    }
    if (protection !== "normal") {
      // Escalation uses `>=`, so wake right at the escalation boundary.
      const escalateAt =
        thread.latestAttentionAt + UP_NEXT_ESCALATION_MS[protection];
      if (escalateAt > options.now) next = Math.min(next, escalateAt);
    }
  }
  if (Number.isFinite(firstDue)) {
    const tick =
      (Math.floor(options.now / ROTATION_INTERVAL) + 1) * ROTATION_INTERVAL;
    next = Math.min(
      next,
      Math.max(
        tick,
        Math.ceil(firstDue / ROTATION_INTERVAL) * ROTATION_INTERVAL,
      ),
    );
  }
  return Number.isFinite(next) ? next : undefined;
}

type UpNextSelection<T extends WorkstreamThread> = {
  /** Up Next's rows, most urgent first. */
  readonly rows: readonly Row<T>[];
  /**
   * What Show more reveals below `rows`: the trimmed threads that are
   * unread or awaiting the user, most urgent first. Read threads not
   * awaiting the user stay out; Recents and the groups list them.
   */
  readonly more: readonly Row<T>[];
  /**
   * Every ranked thread the row limit kept out, most urgent first: `more`
   * and the read threads not awaiting the user. Motion reads it to tell a
   * row the limit pushed out from one that stopped needing the user.
   */
  readonly trimmed: readonly Row<T>[];
  /** Up Next lists only focused workstreams' threads. */
  readonly focused: boolean;
  /** Thread ID swapped into the last row by overlooked-thread rotation, if any. */
  readonly rotatedThreadId: string | null;
};

/** A kind's tier when unread threads rank with their kind. */
const KIND_TIER: Record<UpNextKind, number> = {
  blocked: 0,
  "needs-input": 1,
  other: 2,
  waiting: 3,
};

/** Read threads keep their kind's order below every unread thread. */
const READ_TIER_OFFSET = 3;

/** A Waiting thread ranks after every ranked thread, read or not. */
const WAITING_TIER = 6;

/** Tier rank, 0 most urgent; see the module comment. */
function tierOf(
  kind: UpNextKind,
  unread: boolean,
  unreadFirst: boolean,
): number {
  if (kind === "waiting") return WAITING_TIER;
  if (!unreadFirst) return KIND_TIER[kind];
  if (!unread) return KIND_TIER[kind] + READ_TIER_OFFSET;
  return KIND_TIER[kind];
}

const byAttention = (a: Row<WorkstreamThread>, b: Row<WorkstreamThread>) =>
  b.thread.latestAttentionAt - a.thread.latestAttentionAt ||
  a.thread.id.localeCompare(b.thread.id);

const byOldestAttention = (
  a: Row<WorkstreamThread>,
  b: Row<WorkstreamThread>,
) =>
  a.thread.latestAttentionAt - b.thread.latestAttentionAt ||
  a.thread.id.localeCompare(b.thread.id);

const byProtectionFifo = <T extends UpNextThread>(
  a: { readonly protection: UpNextProtectionTier; readonly row: Row<T> },
  b: { readonly protection: UpNextProtectionTier; readonly row: Row<T> },
) => {
  const ra =
    a.protection === "normal"
      ? 99
      : PROTECTION_TIER_RANK[a.protection as ActiveProtectionTier];
  const rb =
    b.protection === "normal"
      ? 99
      : PROTECTION_TIER_RANK[b.protection as ActiveProtectionTier];
  return ra - rb || byOldestAttention(a.row, b.row);
};

export function selectUpNext<T extends UpNextThread>(
  projection: Projection<T>,
  options: UpNextOptions<T>,
): UpNextSelection<T> {
  const shownCount = Math.min(
    UP_NEXT_MAX,
    Math.max(1, Math.round(options.shown ?? UP_NEXT_LIMIT)),
  );
  const unreadFirst = options.unreadFirst ?? true;
  const freshWithinMs = options.freshWithinMs ?? 0;
  const fill = options.fill ?? true;
  const includeWaiting = options.includeWaiting ?? false;
  const protectionOf = options.protectionOf ?? (() => "normal");
  const priorityOf = options.priorityOf;
  const deferredPendingOf = options.deferredPendingOf;
  const focused =
    (options.focused?.size ?? 0) > 0 &&
    [...projection.groups, ...projection.dormant].some(
      (group) => group.rows.length > 0 && options.focused!.has(group.id),
    );
  const rawEntries = [
    ...projection.groups,
    projection.other,
    ...projection.dormant,
  ]
    .flatMap((group) => group.rows)
    .filter(
      (row) =>
        (!focused ||
          (row.workstreamId !== null &&
            (options.focused?.has(row.workstreamId) ?? false))) &&
        !row.thread.parentThreadId &&
        !isRunning(row.thread) &&
        !options.exclude?.(row.thread),
    )
    .map((row) => {
      const kind = agedKind(
        row.thread,
        options.kindOf(row.thread),
        options.now,
      );
      // A thread the agent reported Waiting asks nothing of the user: it stays
      // in its workstream until the turn finishes, unless the caller lists it.
      if (kind === "waiting" && !includeWaiting) return null;
      const protection: UpNextProtectionTier =
        kind === "waiting" ? "normal" : protectionOf(row.thread);
      const isProtected = protection !== "normal";
      const escalated = isEscalatedProtection(
        protection,
        row.thread.latestAttentionAt,
        options.now,
      );
      const deferredReview = deferredPendingOf?.(row.thread) ?? false;
      const urgentPending = row.thread.hasPendingInteraction && !deferredReview;
      const rankKind =
        deferredReview && kind === "needs-input" ? "other" : kind;
      const baseTier = tierOf(rankKind, row.thread.isUnread, unreadFirst);
      // Un-escalated protected threads stay above normal read tiers (or above
      // normal `other` when unreadFirst is off) so a brief glance never drops
      // them behind read filler before they escalate.
      const effectiveTier =
        isProtected && !escalated
          ? unreadFirst
            ? row.thread.isUnread
              ? baseTier
              : Math.min(baseTier, READ_TIER_OFFSET - 0.5)
            : Math.min(baseTier, KIND_TIER["needs-input"] + 0.5)
          : baseTier;
      return {
        row,
        protection,
        isProtected,
        escalated,
        urgentPending,
        priority: priorityOf ? priorityOf(row.thread) : null,
        waiting: kind === "waiting",
        onYou: waitsOnUser(kind) || isProtected,
        unread: row.thread.isUnread,
        fresh:
          freshWithinMs > 0 &&
          options.now - row.thread.latestAttentionAt <= freshWithinMs,
        tier: effectiveTier,
      };
    })
    .filter((entry) => entry !== null);

  const hasEscalated = rawEntries.some((entry) => entry.escalated);
  const rankGroup = (entry: (typeof rawEntries)[number]) => {
    if (!hasEscalated) return 2;
    if (entry.urgentPending) return 0;
    if (entry.escalated) return 1;
    return 2;
  };
  const byPriority = (
    a: (typeof rawEntries)[number],
    b: (typeof rawEntries)[number],
  ) =>
    a.priority !== null && b.priority !== null ? b.priority - a.priority : 0;
  const pool = [...rawEntries].sort((a, b) => {
    const freshDiff = Number(b.fresh) - Number(a.fresh);
    if (freshDiff !== 0) return freshDiff;
    const groupDiff = rankGroup(a) - rankGroup(b);
    if (groupDiff !== 0) return groupDiff;
    if (a.escalated && b.escalated) {
      return byPriority(a, b) || byProtectionFifo(a, b);
    }
    const tierDiff = a.tier - b.tier;
    if (tierDiff !== 0) return tierDiff;
    const priorityDiff = byPriority(a, b);
    if (priorityDiff !== 0) return priorityDiff;
    if (
      a.isProtected &&
      b.isProtected &&
      !a.escalated &&
      !b.escalated &&
      !a.unread &&
      !b.unread
    )
      return byProtectionFifo(a, b);
    return byAttention(a.row, b.row);
  });

  // Filter before taking rows: freshness can rank read filler ahead of older
  // actionable threads, even when the user has turned filler off.
  const baseCandidates = fill
    ? pool
    : pool.filter((entry) => entry.onYou || entry.unread);

  // Cap escalated protected threads per fresh partition so a burst of 4+
  // backed-up reviews still leaves room for live incoming turns.
  const maxEscalated = Math.min(3, Math.ceil(shownCount / 2));
  const capPartition = (entries: typeof baseCandidates) => {
    const escalatedCount = entries.filter(
      (entry) => entry.escalated && !entry.urgentPending,
    ).length;
    if (escalatedCount <= maxEscalated) return entries;
    const head: typeof baseCandidates = [];
    const overflowEscalated: typeof baseCandidates = [];
    const nonEscalated: typeof baseCandidates = [];
    let keptEscalated = 0;
    for (const entry of entries) {
      if (entry.escalated && !entry.urgentPending) {
        if (keptEscalated < maxEscalated) {
          head.push(entry);
          keptEscalated += 1;
        } else {
          overflowEscalated.push(entry);
        }
      } else if (entry.urgentPending) {
        head.push(entry);
      } else {
        nonEscalated.push(entry);
      }
    }
    const reserveNormal = Math.max(0, shownCount - head.length);
    return [
      ...head,
      ...nonEscalated.slice(0, reserveNormal),
      ...overflowEscalated,
      ...nonEscalated.slice(reserveNormal),
    ];
  };
  const candidates =
    freshWithinMs > 0
      ? [
          ...capPartition(baseCandidates.filter((entry) => entry.fresh)),
          ...capPartition(baseCandidates.filter((entry) => !entry.fresh)),
        ]
      : capPartition(baseCandidates);

  const shown = candidates.slice(0, shownCount);
  // Protected slot floor: up to 2 protected threads cannot be pushed behind
  // Show more before escalating by non-protected churn within the same
  // or older freshness partition (`freshWithinMs` still takes precedence).
  const protectedFloor = Math.min(2, Math.floor(shownCount / 2));
  const protectedInShown = shown.filter((entry) => entry.isProtected).length;
  const floorNeed = Math.max(0, protectedFloor - protectedInShown);
  if (floorNeed > 0) {
    const shownSetInit = new Set(shown);
    const rescuePool = candidates
      .filter((entry) => !shownSetInit.has(entry) && entry.isProtected)
      .sort(
        (a, b) =>
          Number(b.fresh) - Number(a.fresh) ||
          byPriority(a, b) ||
          byProtectionFifo(a, b),
      );
    let rescued = 0;
    for (const candidate of rescuePool) {
      if (rescued >= floorNeed) break;
      let victimIndex = -1;
      for (let i = shown.length - 1; i >= 0; i--) {
        const current = shown[i]!;
        if (
          !current.isProtected &&
          !current.urgentPending &&
          (!current.fresh || candidate.fresh)
        ) {
          victimIndex = i;
          break;
        }
      }
      if (victimIndex < 0) continue;
      shown.splice(victimIndex, 1);
      shown.push(candidate);
      rescued += 1;
    }
  }

  const rotatedThreadId = rotateLastUpNextRow(
    shown,
    includeWaiting ? candidates.filter((entry) => !entry.waiting) : candidates,
    (entry) => entry.row.thread,
    options.now,
  );
  const shownSet = new Set(shown);
  const trimmed = pool.filter((entry) => !shownSet.has(entry));
  return {
    rows: shown.map((entry) => entry.row),
    more: trimmed
      .filter((entry) => entry.unread || entry.onYou)
      .map((entry) => entry.row),
    trimmed: trimmed.map((entry) => entry.row),
    focused,
    rotatedThreadId,
  };
}

/** Top-level threads, newest first. */
function recentCandidates<T extends WorkstreamThread>(
  projection: Projection<T>,
): Row<T>[] {
  return [...projection.groups, projection.other, ...projection.dormant]
    .flatMap((group) => group.rows)
    .filter((row) => row.depth === 0)
    .sort(byAttention);
}

/**
 * Recents: the most recently active threads at the top of their trees, newest
 * first. Nothing Up Next shows or holds leaves the list, so a thread can sit in
 * both bands; Recents orders by activity alone.
 */
export function selectRecent<T extends WorkstreamThread>(
  projection: Projection<T>,
  limit: number,
): Row<T>[] {
  return recentCandidates(projection).slice(0, limit);
}

export type RecentWindow<T extends WorkstreamThread> = {
  /** Recent rows shown across `pages` batches of `pageSize`, newest first. */
  readonly rows: readonly Row<T>[];
  /** Effective batch count, clamped to what the candidates fill (at least 1). */
  readonly pages: number;
  /** Eligible recent threads still hidden past `rows`. */
  readonly remaining: number;
  /** Rows revealing one more batch will add (`Math.min(pageSize, remaining)`). */
  readonly nextCount: number;
  /** True while more than the first batch is shown. */
  readonly expanded: boolean;
};

/** One paginated window over an ordered list, revealed `pageSize` items at a time. */
export type PaginatedWindow<T> = {
  readonly rows: readonly T[];
  readonly pages: number;
  readonly remaining: number;
  readonly nextCount: number;
  readonly expanded: boolean;
};

/**
 * Slices `all` into `pages` batches of `pageSize`, clamping `pages` to the
 * candidate count so shrinking lists clear `expanded` automatically and later
 * arrivals do not jump open.
 */
export function paginateWindow<T>(
  all: readonly T[],
  pageSize: number,
  pages: number,
): PaginatedWindow<T> {
  const size = Math.max(1, Math.floor(pageSize));
  const maxPages = Math.max(1, Math.ceil(all.length / size));
  const clampedPages = Math.min(Math.max(1, Math.floor(pages)), maxPages);
  const rows = all.slice(0, clampedPages * size);
  const remaining = all.length - rows.length;
  return {
    rows,
    pages: clampedPages,
    remaining,
    nextCount: Math.min(size, remaining),
    expanded: clampedPages > 1,
  };
}

/**
 * Recents revealed one batch of `pageSize` threads at a time. Clamping `pages`
 * to the candidate count clears `expanded` when threads leave and the list
 * shrinks back into a single batch, so later arrivals do not jump open.
 */
export function selectRecentWindow<T extends WorkstreamThread>(
  projection: Projection<T>,
  pageSize: number,
  pages: number,
): RecentWindow<T> {
  return paginateWindow(recentCandidates(projection), pageSize, pages);
}

/**
 * `rows` with `held` at `index` (or last, when the list has shrunk), moved
 * there if the rows already list it. The sidebar holds the open thread's
 * row where the user found it, so reading it never moves the row out from
 * under them; a negative index or no row holds nothing.
 */
export function holdInPlace<T extends WorkstreamThread>(
  rows: readonly Row<T>[],
  held: Row<T> | undefined,
  index: number,
): Row<T>[] {
  if (!held || index < 0) return [...rows];
  const rest = rows.filter((row) => row.thread.id !== held.thread.id);
  rest.splice(Math.min(index, rest.length), 0, held);
  return rest;
}
