/**
 * Thread snoozes (see domain/snooze.ts), shared by every client. Kept as one
 * `ws_meta` value, like the manual order: there are at most a few dozen, and
 * every read wants all of them.
 */
import {
  MAX_SNOOZE_MS,
  applySnoozePrefsPatch,
  describeWake,
  isSnoozed,
  parseSnoozePrefs,
  validateSnoozeReason,
  type SnoozePrefs,
  type SnoozePrefsPatch,
  type ThreadSnooze,
} from "../domain/snooze.ts";
import { isRunningStatus, wakesOnEvents } from "../domain/wake.ts";
import { getMeta, setMeta, type Database } from "./db.ts";
import { UserError } from "./service.ts";

const KEY = "thread-snoozes";
const PREFS_KEY = "snooze-prefs";

export function loadSnoozePrefs(db: Database): SnoozePrefs {
  try {
    return parseSnoozePrefs(JSON.parse(getMeta(db, PREFS_KEY) ?? "null"));
  } catch {
    return parseSnoozePrefs(null);
  }
}

/**
 * Merges `patch` into the stored preferences. A new default must name one of
 * the presets; a preset list that drops the default moves it to the first.
 * Wake events not named in the patch keep their setting.
 */
export function saveSnoozePrefs(
  db: Database,
  patch: SnoozePrefsPatch,
): SnoozePrefs {
  const stored = loadSnoozePrefs(db);
  const presets = patch.presets ?? stored.presets;
  if (
    patch.default !== undefined &&
    !presets.some((preset) => preset.id === patch.default)
  )
    throw new UserError("That snooze preset no longer exists.");
  const saved = applySnoozePrefsPatch(stored, patch);
  setMeta(db, PREFS_KEY, JSON.stringify(saved));
  return saved;
}

export type StoredSnoozes = Record<string, ThreadSnooze>;

/** Client-facing snooze view with internal turn-bookkeeping fields omitted. */
export type PublicThreadSnooze = Omit<
  ThreadSnooze,
  "setDuringTurn" | "turnSince"
>;

export function publicSnooze(snooze: ThreadSnooze): PublicThreadSnooze {
  const { setDuringTurn: _set, turnSince: _since, ...rest } = snooze;
  return rest;
}

export function publicSnoozes(
  all: Readonly<Record<string, ThreadSnooze>>,
): Record<string, PublicThreadSnooze> {
  return Object.fromEntries(
    Object.entries(all).map(([id, snooze]) => [id, publicSnooze(snooze)]),
  );
}

/** Structured snooze summary for CLI `--json` output. */
export function formatSnoozeRecord(snooze: ThreadSnooze, now: number) {
  const events = wakesOnEvents(snooze);
  return {
    until: snooze.until === null ? null : new Date(snooze.until).toISOString(),
    untilMs: snooze.until,
    wake: describeWake(snooze.until, now, events),
    wakeOnEvents: events,
    reason: snooze.reason ?? null,
    snoozedAt: new Date(snooze.at).toISOString(),
  };
}

/** Resolved snooze state for a thread, including one inherited from an active parent. */
export type EffectiveSnooze = {
  readonly snooze: ThreadSnooze;
  readonly inheritedFrom: string | null;
};

/** Shared server-side snooze operations used by RPC and the CLI. */
export type SnoozeController = {
  prefs(): SnoozePrefs;
  get(threadId: string): ThreadSnooze | undefined;
  all(): Readonly<Record<string, ThreadSnooze>>;
  effective(threadId: string, now?: number): Promise<EffectiveSnooze | null>;
  snooze(input: {
    threadIds: readonly string[];
    until: number | null;
    events?: boolean;
    reason?: string;
    /**
     * Thread whose own active turn is setting this snooze. When that thread is
     * currently running and wakes on events, its current turn completion is
     * ignored so it does not immediately wake itself.
     */
    selfThreadId?: string;
  }): Promise<StoredSnoozes>;
  unsnooze(threadIds: readonly string[]): Promise<string[]>;
};

type SnoozeLookupThread = {
  readonly id: string;
  readonly status: string;
  readonly archivedAt: number | null;
  readonly deletedAt?: number | null;
  readonly visibility?: string;
  readonly parentThreadId?: string | null;
  readonly latestAttentionAt?: number | null;
  readonly updatedAt: number;
};

const isActiveVisibleThread = (
  thread: SnoozeLookupThread | null | undefined,
): thread is SnoozeLookupThread =>
  Boolean(
    thread &&
    thread.archivedAt === null &&
    !thread.deletedAt &&
    thread.visibility !== "hidden",
  );

export function createSnoozeController(deps: {
  readonly db: Database;
  readonly snoozes: ThreadSnoozes;
  readonly getThread: (threadId: string) => Promise<SnoozeLookupThread | null>;
  readonly notify: () => void;
  readonly checkWakeEvents: () => void;
  readonly markUnread: (threadIds: readonly string[]) => Promise<void>;
  readonly now?: () => number;
}): SnoozeController {
  const nowOf = () => (deps.now ? deps.now() : Date.now());

  return {
    prefs: () => loadSnoozePrefs(deps.db),
    get: (threadId) => deps.snoozes.get(threadId),
    all: () => deps.snoozes.all(),
    effective: async (threadId, now = nowOf()) => {
      const all = deps.snoozes.all();
      const own = all[threadId];
      if (isSnoozed(own, now)) return { snooze: own!, inheritedFrom: null };
      const thread = await deps.getThread(threadId);
      if (!isActiveVisibleThread(thread)) return null;
      let parentId = thread.parentThreadId ?? null;
      const seen = new Set<string>([thread.id]);
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        const parent = await deps.getThread(parentId);
        if (!isActiveVisibleThread(parent)) break;
        const ancestorSnooze = all[parent.id];
        if (isSnoozed(ancestorSnooze, now)) {
          return { snooze: ancestorSnooze!, inheritedFrom: parent.id };
        }
        parentId = parent.parentThreadId ?? null;
      }
      return null;
    },
    snooze: async ({ threadIds, until, events, reason, selfThreadId }) => {
      const now = nowOf();
      if (until !== null && until <= now)
        throw new UserError("Pick a time in the future.");
      if (until !== null && until > now + MAX_SNOOZE_MS)
        throw new UserError("Pick a time in the next year.");
      const normalizedReason = validateSnoozeReason(reason);
      if (!normalizedReason.ok) throw new UserError(normalizedReason.message);
      // A batch comes from a sidebar row, which can list a thread that was
      // archived or deleted a moment ago; that one is left out.
      const threads = await Promise.all(
        [...new Set(threadIds)].map((threadId) => deps.getThread(threadId)),
      );
      const stored: StoredSnoozes = {};
      for (const thread of threads) {
        if (!isActiveVisibleThread(thread)) continue;
        const eventWaking = until === null || Boolean(events);
        const setDuringTurn =
          eventWaking &&
          selfThreadId === thread.id &&
          isRunningStatus(thread.status);
        stored[thread.id] = {
          until,
          ...(until !== null && events ? { events: true } : {}),
          ...(normalizedReason.reason
            ? { reason: normalizedReason.reason }
            : {}),
          ...(setDuringTurn ? { setDuringTurn: true } : {}),
          attentionAt: thread.latestAttentionAt ?? thread.updatedAt,
          at: now,
        };
      }
      if (!Object.keys(stored).length)
        throw new UserError("Only active threads can be snoozed.");
      deps.snoozes.set(stored);
      deps.notify();
      // Records each new snooze's pull request state right away, so a
      // change soon after counts.
      deps.checkWakeEvents();
      return stored;
    },
    unsnooze: async (threadIds) => {
      const now = nowOf();
      const all = deps.snoozes.all();
      const unique = [...new Set(threadIds)];
      const expired: string[] = [];
      const active: string[] = [];
      for (const id of unique) {
        const snooze = all[id];
        if (!snooze) continue;
        if (isSnoozed(snooze, now)) active.push(id);
        else expired.push(id);
      }
      const cleared = deps.snoozes.clearAll([...expired, ...active]);
      if (cleared.length) deps.notify();
      if (expired.length) await deps.markUnread(expired);
      return active.filter((id) => cleared.includes(id));
    },
  };
}

const isSnooze = (value: unknown): value is ThreadSnooze => {
  const v = value as Partial<ThreadSnooze> | null;
  return (
    !!v &&
    (v.until === null || typeof v.until === "number") &&
    (v.events === undefined || typeof v.events === "boolean") &&
    (v.reason === undefined || typeof v.reason === "string") &&
    (v.pr === undefined || v.pr === null || typeof v.pr === "string") &&
    (v.setDuringTurn === undefined || typeof v.setDuringTurn === "boolean") &&
    (v.turnSince === undefined || typeof v.turnSince === "number") &&
    typeof v.attentionAt === "number" &&
    typeof v.at === "number"
  );
};

export class ThreadSnoozes {
  constructor(private readonly db: Database) {}

  all(): StoredSnoozes {
    try {
      const parsed = JSON.parse(getMeta(this.db, KEY) ?? "{}") as Record<
        string,
        unknown
      >;
      return Object.fromEntries(
        Object.entries(parsed ?? {}).filter(([, v]) => isSnooze(v)),
      ) as StoredSnoozes;
    } catch {
      return {};
    }
  }

  get(threadId: string): ThreadSnooze | undefined {
    return this.all()[threadId];
  }

  /** Stores these snoozes, each replacing its thread's earlier one. */
  set(snoozes: StoredSnoozes): void {
    this.save({ ...this.all(), ...snoozes });
  }

  /** Records the pull request state a snooze last saw (see `ThreadSnooze.pr`). */
  setPullRequest(threadId: string, pr: string | null): void {
    const all = this.all();
    const snooze = all[threadId];
    if (!snooze || snooze.pr === pr) return;
    this.save({ ...all, [threadId]: { ...snooze, pr } });
  }

  /**
   * Ends turn-suppression for the active turn that set this snooze so only a
   * later turn outcome can wake the thread.
   */
  absorbCurrentTurn(
    threadId: string,
    snoozedAt: number,
    turnSince: number,
  ): ThreadSnooze | undefined {
    const all = this.all();
    const snooze = all[threadId];
    if (!snooze || snooze.at !== snoozedAt || !snooze.setDuringTurn)
      return snooze;
    const { setDuringTurn: _ignored, ...rest } = snooze;
    const updated: ThreadSnooze = {
      ...rest,
      turnSince: Math.max(snooze.at, turnSince),
    };
    this.save({ ...all, [threadId]: updated });
    return updated;
  }

  /**
   * Ends these snoozes, each only while it is still the one set at `at`, so
   * a check that started before a thread was snoozed again can't end the
   * newer snooze. Returns the threads woken.
   */
  clearSet(snoozes: readonly { id: string; at: number }[]): string[] {
    const all = this.all();
    return this.clearAll(
      snoozes.filter(({ id, at }) => all[id]?.at === at).map(({ id }) => id),
    );
  }

  /** Ends a thread's snooze; returns whether it had one. */
  clear(threadId: string): boolean {
    return this.clearAll([threadId]).length > 0;
  }

  /** Ends these threads' snoozes; returns the threads that had one. */
  clearAll(threadIds: readonly string[]): string[] {
    const all = this.all();
    const woke = [...new Set(threadIds)].filter((id) => id in all);
    if (!woke.length) return [];
    for (const id of woke) delete all[id];
    this.save(all);
    return woke;
  }

  /**
   * Drops snoozes that ended: past their wake time, or on a thread that is
   * no longer active (archived, hidden, deleted). Wake events end snoozes
   * through `SnoozeWaker` instead. Returns the threads whose wake time came,
   * which the caller marks unread so they stand out when they return.
   */
  sweep(
    threads: readonly { id: string }[],
    now: number,
  ): { ended: string[]; timed: string[] } {
    const all = this.all();
    const live = new Set(threads.map((t) => t.id));
    const ended: string[] = [];
    const timed: string[] = [];
    for (const [threadId, snooze] of Object.entries(all)) {
      const thread = live.has(threadId);
      if (thread && isSnoozed(snooze, now)) continue;
      ended.push(threadId);
      if (thread) timed.push(threadId);
      delete all[threadId];
    }
    if (ended.length) this.save(all);
    return { ended, timed };
  }

  private save(all: StoredSnoozes): void {
    setMeta(this.db, KEY, JSON.stringify(all));
  }
}
