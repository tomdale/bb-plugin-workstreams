/**
 * Server-side store for thread arrival crowns (see `domain/arrival.ts`).
 *
 * Persists active arrivals in `ws_meta` alongside snoozes, plus a bounded set
 * of thread IDs whose initial unseen state is already settled (either because
 * the user created the thread in BB's UI, already read it before upgrade, or
 * cleared its arrival via interaction or the 5-second dwell rule).
 */
import {
  STALE_RESURFACE_MS,
  deriveUnseenOrigin,
  shouldReplaceArrival,
  threadArrivalSchema,
  type ThreadArrival,
  type UnseenOrigin,
  type UnseenOriginInput,
} from "../domain/arrival.ts";
import type { ThreadSnooze } from "../domain/snooze.ts";
import { getMeta, setMeta, type Database } from "./db.ts";

const ARRIVALS_KEY = "thread-arrivals";
const SEEN_KEY = "thread-arrivals-seen";
const MAX_SEEN_IDS = 2_000;
/** Window in which a UI new-thread submit claims the matching `thread.created`. */
const USER_SUBMIT_WINDOW_MS = 15_000;
/** How long a PR watch trigger summary stays attached to a subsequent turn end. */
const WAKE_SUMMARY_TTL_MS = 30 * 60_000;

export type CreatedThreadMeta = {
  readonly id: string;
  readonly createdAt: number;
  readonly latestAttentionAt?: number | null;
  readonly lastReadAt?: number | null;
  readonly originPluginId?: string | null;
  readonly originKind?: string | null;
  readonly parentThreadId?: string | null;
  readonly sourceThreadId?: string | null;
  readonly senderThreadId?: string | null;
  readonly automationName?: string | null;
};

function loadArrivals(db: Database): Record<string, ThreadArrival> {
  const out: Record<string, ThreadArrival> = {};
  try {
    const raw: unknown = JSON.parse(getMeta(db, ARRIVALS_KEY) ?? "null");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    for (const [id, value] of Object.entries(raw)) {
      const parsed = threadArrivalSchema.safeParse(value);
      if (parsed.success) out[id] = parsed.data;
    }
  } catch {
    return out;
  }
  return out;
}

function loadSeenIds(db: Database): string[] {
  try {
    const raw: unknown = JSON.parse(getMeta(db, SEEN_KEY) ?? "null");
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export class ThreadArrivals {
  private arrivals: Record<string, ThreadArrival>;
  /** Ordered oldest-first so trimming keeps the most recent thread IDs. */
  private readonly seenOrder: string[];
  private readonly seenSet: Set<string>;
  private pendingUserSubmits: number[] = [];
  private readonly wakeSummaries = new Map<
    string,
    { summary: string; at: number }
  >();

  constructor(private readonly db: Database) {
    this.arrivals = loadArrivals(db);
    this.seenOrder = loadSeenIds(db);
    this.seenSet = new Set(this.seenOrder);
  }

  all(): Readonly<Record<string, ThreadArrival>> {
    return this.arrivals;
  }

  get(threadId: string): ThreadArrival | undefined {
    return this.arrivals[threadId];
  }

  private saveArrivals(): void {
    setMeta(this.db, ARRIVALS_KEY, JSON.stringify(this.arrivals));
  }

  private saveSeen(): void {
    setMeta(this.db, SEEN_KEY, JSON.stringify(this.seenOrder));
  }

  private rememberSeen(threadId: string): boolean {
    if (this.seenSet.has(threadId)) return false;
    this.seenSet.add(threadId);
    this.seenOrder.push(threadId);
    while (this.seenOrder.length > MAX_SEEN_IDS) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenSet.delete(oldest);
    }
    this.saveSeen();
    return true;
  }

  private setArrival(threadId: string, incoming: ThreadArrival): boolean {
    const existing = this.arrivals[threadId];
    if (!shouldReplaceArrival(existing, incoming)) return false;
    this.arrivals = { ...this.arrivals, [threadId]: incoming };
    this.saveArrivals();
    return true;
  }

  /**
   * Called by the frontend `NewThreadRouting` banner right as the user submits
   * BB's `new-thread` composer, so the resulting `thread.created` event is
   * recognized as user-initiated rather than background-spawned.
   */
  noteUserNewThreadSubmit(now = Date.now()): void {
    this.pruneSubmits(now);
    this.pendingUserSubmits.push(now);
  }

  private pruneSubmits(now: number): void {
    this.pendingUserSubmits = this.pendingUserSubmits.filter(
      (at) => now - at <= USER_SUBMIT_WINDOW_MS,
    );
  }

  private consumeUserSubmit(now: number): boolean {
    this.pruneSubmits(now);
    if (this.pendingUserSubmits.length === 0) return false;
    this.pendingUserSubmits.shift();
    return true;
  }

  /** Marks a thread as explicitly started by the user in the UI. */
  markUserStarted(threadId: string): boolean {
    this.rememberSeen(threadId);
    if (this.arrivals[threadId]?.kind !== "unseen") return false;
    const next = { ...this.arrivals };
    delete next[threadId];
    this.arrivals = next;
    this.saveArrivals();
    return true;
  }

  /**
   * Handles a newly created thread event. Claims a pending UI new-thread
   * submission when the thread has no explicit plugin/parent/fork origin;
   * otherwise records an `"unseen"` arrival.
   */
  onThreadCreated(
    thread: CreatedThreadMeta,
    options?: {
      readonly now?: number;
      readonly resolveThreadTitle?: UnseenOriginInput["resolveThreadTitle"];
    },
  ): boolean {
    if (this.seenSet.has(thread.id)) return false;
    const now = options?.now ?? Date.now();
    const hasNonUserOrigin = Boolean(
      thread.originPluginId ||
      thread.originKind ||
      thread.parentThreadId ||
      thread.sourceThreadId ||
      thread.senderThreadId,
    );
    if (!hasNonUserOrigin && this.consumeUserSubmit(now)) {
      this.rememberSeen(thread.id);
      return false;
    }
    if (thread.lastReadAt !== null && thread.lastReadAt !== undefined) {
      this.rememberSeen(thread.id);
      return false;
    }
    const origin = deriveUnseenOrigin({
      originPluginId: thread.originPluginId,
      originKind: thread.originKind,
      parentThreadId: thread.parentThreadId,
      sourceThreadId: thread.sourceThreadId,
      senderThreadId: thread.senderThreadId,
      automationName: thread.automationName,
      resolveThreadTitle: options?.resolveThreadTitle,
    });
    const updatedAt =
      thread.latestAttentionAt && thread.latestAttentionAt > thread.createdAt
        ? thread.latestAttentionAt
        : undefined;
    return this.setArrival(thread.id, {
      kind: "unseen",
      at: thread.createdAt,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
      origin,
    });
  }

  /**
   * Reconciles active inventory on startup and refresh: marks already-read or
   * previously-viewed threads as settled (so existing threads never get false
   * unseen crowns) and surfaces any out-of-band threads that were created while
   * Workstreams was offline.
   */
  reconcileInventory(
    threads: readonly CreatedThreadMeta[],
    lastViewedAt: Readonly<Record<string, number>>,
    resolveThreadTitle?: UnseenOriginInput["resolveThreadTitle"],
  ): string[] {
    const changed: string[] = [];
    let arrivalsDirty = false;
    let seenDirty = false;
    const nextArrivals = { ...this.arrivals };

    for (const thread of threads) {
      const alreadyRead =
        lastViewedAt[thread.id] !== undefined ||
        (thread.lastReadAt !== null && thread.lastReadAt !== undefined);
      if (alreadyRead) {
        if (!this.seenSet.has(thread.id)) {
          this.seenSet.add(thread.id);
          this.seenOrder.push(thread.id);
          seenDirty = true;
        }
        continue;
      }

      const existing = nextArrivals[thread.id];
      if (existing?.kind === "unseen") {
        const latest = thread.latestAttentionAt ?? undefined;
        if (
          latest !== undefined &&
          latest > existing.at &&
          latest !== existing.updatedAt
        ) {
          nextArrivals[thread.id] = { ...existing, updatedAt: latest };
          arrivalsDirty = true;
          changed.push(thread.id);
        }
        continue;
      }

      if (this.seenSet.has(thread.id) || existing) continue;

      const origin = deriveUnseenOrigin({
        originPluginId: thread.originPluginId,
        originKind: thread.originKind,
        parentThreadId: thread.parentThreadId,
        sourceThreadId: thread.sourceThreadId,
        senderThreadId: thread.senderThreadId,
        automationName: thread.automationName,
        resolveThreadTitle,
      });
      const updatedAt =
        thread.latestAttentionAt && thread.latestAttentionAt > thread.createdAt
          ? thread.latestAttentionAt
          : undefined;
      nextArrivals[thread.id] = {
        kind: "unseen",
        at: thread.createdAt,
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        origin,
      };
      arrivalsDirty = true;
      changed.push(thread.id);
    }

    if (seenDirty) {
      while (this.seenOrder.length > MAX_SEEN_IDS) {
        const oldest = this.seenOrder.shift();
        if (oldest) this.seenSet.delete(oldest);
      }
      this.saveSeen();
    }
    if (arrivalsDirty) {
      this.arrivals = nextArrivals;
      this.saveArrivals();
    }
    return changed;
  }

  /** Updates an active unseen arrival's origin after async metadata lookup. */
  enrichUnseenOrigin(threadId: string, origin: UnseenOrigin): boolean {
    const existing = this.arrivals[threadId];
    if (!existing || existing.kind !== "unseen") return false;
    if (JSON.stringify(existing.origin) === JSON.stringify(origin)) {
      return false;
    }
    this.arrivals = {
      ...this.arrivals,
      [threadId]: { ...existing, origin },
    };
    this.saveArrivals();
    return true;
  }

  /** Records that a snoozed thread automatically woke (by timer or wake event). */
  recordUnsnoozed(
    threadId: string,
    snooze: Pick<ThreadSnooze, "at" | "reason">,
    trigger: "timer" | "event",
    now = Date.now(),
  ): boolean {
    return this.setArrival(threadId, {
      kind: "unsnoozed",
      at: now,
      snoozedAt: snooze.at,
      reason: snooze.reason?.trim() || null,
      trigger,
    });
  }

  /** Remembers a PR watch wake summary to attach when the woken turn settles. */
  recordWakeSummary(threadId: string, summary: string, at = Date.now()): void {
    const trimmed = summary.trim();
    if (!trimmed) return;
    this.wakeSummaries.set(threadId, { summary: trimmed, at });
  }

  private takeWakeSummary(threadId: string, now: number): string | null {
    const entry = this.wakeSummaries.get(threadId);
    if (!entry) return null;
    this.wakeSummaries.delete(threadId);
    if (now - entry.at > WAKE_SUMMARY_TTL_MS) return null;
    return entry.summary;
  }

  /**
   * Called when a thread finishes a turn (`thread.idle`):
   * - Updates `updatedAt` on an active `unseen` arrival.
   * - Records a `stale-active` arrival when a thread that has not been viewed
   *   for at least `STALE_RESURFACE_MS` gets new activity while not currently open.
   */
  onThreadActivity(
    threadId: string,
    options: {
      readonly now?: number;
      readonly lastViewedAt?: number;
      readonly lastReadAt?: number | null;
      readonly isCurrentlyViewing: boolean;
      readonly staleMs?: number;
      readonly summary?: string | null;
      readonly actorThreadId?: string | null;
      readonly actorTitle?: string | null;
    },
  ): boolean {
    const now = options.now ?? Date.now();
    const existing = this.arrivals[threadId];
    if (existing?.kind === "unseen") {
      if (now <= existing.at || existing.updatedAt === now) return false;
      this.arrivals = {
        ...this.arrivals,
        [threadId]: { ...existing, updatedAt: now },
      };
      this.saveArrivals();
      return true;
    }

    const wakeSummary = this.takeWakeSummary(threadId, now);
    if (options.isCurrentlyViewing) return false;

    const priorView = options.lastViewedAt ?? options.lastReadAt ?? null;
    if (priorView === null) return false;
    const staleMs = options.staleMs ?? STALE_RESURFACE_MS;
    if (now - priorView < staleMs) return false;

    const summary = options.summary?.trim() || wakeSummary || null;
    return this.setArrival(threadId, {
      kind: "stale-active",
      at: now,
      lastViewedAt: priorView,
      ...(summary ? { summary } : {}),
      ...(options.actorThreadId
        ? { actorThreadId: options.actorThreadId }
        : {}),
      ...(options.actorTitle ? { actorTitle: options.actorTitle } : {}),
    });
  }

  /** Clears an active arrival after user interaction, Dismiss, or ≥5s dwell on leave. */
  clear(threadId: string): boolean {
    this.rememberSeen(threadId);
    if (!Object.hasOwn(this.arrivals, threadId)) return false;
    const next = { ...this.arrivals };
    delete next[threadId];
    this.arrivals = next;
    this.saveArrivals();
    return true;
  }

  /** Removes all arrival state when a thread is archived or deleted. */
  forget(threadId: string): boolean {
    this.wakeSummaries.delete(threadId);
    const hadArrival = Object.hasOwn(this.arrivals, threadId);
    if (hadArrival) {
      const next = { ...this.arrivals };
      delete next[threadId];
      this.arrivals = next;
      this.saveArrivals();
    }
    if (this.seenSet.has(threadId)) {
      this.seenSet.delete(threadId);
      const idx = this.seenOrder.indexOf(threadId);
      if (idx !== -1) this.seenOrder.splice(idx, 1);
      this.saveSeen();
    }
    return hadArrival;
  }
}
