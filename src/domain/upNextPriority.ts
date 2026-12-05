/**
 * Unified Up Next priority score for sorting threads within each Up Next
 * category (tier), combining System One factual predicates with deterministic
 * thread status, interaction, pin, recency, and waiting-age factors.
 *
 * Pure and zero-I/O so the sidebar, phone Home, queue, Stream Deck, next-Up-Next
 * navigation, and the Workstreams debug panel always compute the exact same
 * score and factor breakdown.
 */
import {
  DAY_MS,
  withPendingQuestions,
  type Projection,
  type WorkstreamThread,
} from "./project.ts";
import type { Recap } from "./recap.ts";
import { isSnoozed, type ThreadSnooze } from "./snooze.ts";
import { upNextKind, workView, type UpNextKind } from "./status.ts";
import {
  agedKind,
  selectUpNext,
  type UpNextOptions,
  type UpNextThread,
} from "./upNext.ts";
import type { StoredAnalysis } from "./analysis.ts";
import {
  deriveProtectionTier,
  isEscalatedProtection,
  UP_NEXT_ESCALATION_MS,
  UP_NEXT_PROTECTION_STALE_AFTER_MS,
  type StoredUpNextSignals,
  type UpNextProtectionTier,
} from "./upNextSignals.ts";

const MINUTE_MS = 60_000;

export const UP_NEXT_PRIORITY_WEIGHTS = {
  reviewingOthersWork: 28,
  replyOwedToPerson: 22,
  activelyBroken: 20,
  undeliveredHandoff: 18,
  midTaskUnblock: 14,
  quickActionRemaining: 12,
  alreadyCompleted: -18,
  exploratoryOrIterative: -10,
  pendingInteraction: 25,
  blocked: 18,
  needsInput: 12,
  failed: 6,
  reviewSteps: 6,
  pinned: 8,
  recencyMax: 16,
  recencyHalfLifeMin: 30,
  colleagueWaitingPerMin: 0.3,
  colleagueWaitingMax: 24,
  otherProtectedPerMin: 0.2,
  otherProtectedMax: 16,
  staleDecayMax: -8,
} as const;

export type UpNextPriorityFactor = {
  readonly id: string;
  readonly label: string;
  readonly points: number;
  readonly detail?: string;
};

export type UpNextPrioritySignalsStatus =
  "current" | "missing" | "stale" | "dismissed" | "expired" | "disabled";

export type UpNextPriority = {
  /** Clamped 0–100 integer score for compact display in diagnostics. */
  readonly score: number;
  /** Unclamped floating-point score used for tie-free sorting within tiers. */
  readonly raw: number;
  /** Active System One protection tier for this turn (or "normal"). */
  readonly protection: UpNextProtectionTier;
  /** Whether a protected thread has waited past its grace window. */
  readonly escalated: boolean;
  /** Why System One signal factors were applied or skipped. */
  readonly signalsStatus: UpNextPrioritySignalsStatus;
  /** Every non-zero contributing factor, sorted by absolute impact descending. */
  readonly factors: readonly UpNextPriorityFactor[];
};

export type UpNextPriorityInput = {
  readonly thread: {
    readonly latestAttentionAt: number;
    readonly isUnread: boolean;
    readonly isPinned?: boolean;
    readonly status: string;
    readonly hasPendingInteraction: boolean;
  };
  /** Aged Up Next kind (`agedKind(thread, upNextKind(...), now)`). */
  readonly kind: UpNextKind;
  readonly signals?: StoredUpNextSignals;
  readonly recap?: Recap;
  /** Whether System One handoff signals are enabled (`prefs.upNext.protectWaiting`). */
  readonly protectWaiting?: boolean;
  readonly now: number;
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatAgeMinutes(minutes: number): string {
  const whole = Math.max(0, Math.floor(minutes));
  if (whole < 1) return "<1m";
  if (whole < 60) return `${whole}m`;
  const hours = Math.floor(whole / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function signalsStatusOf(
  stored: StoredUpNextSignals | undefined,
  thread: { readonly latestAttentionAt: number },
  protectWaiting: boolean,
  now: number,
): UpNextPrioritySignalsStatus {
  if (!protectWaiting) return "disabled";
  if (!stored) return "missing";
  if (stored.revision < thread.latestAttentionAt) return "stale";
  if (
    stored.dismissedRevision !== undefined &&
    stored.dismissedRevision !== null &&
    stored.dismissedRevision >= thread.latestAttentionAt
  )
    return "dismissed";
  if (now - thread.latestAttentionAt > UP_NEXT_PROTECTION_STALE_AFTER_MS)
    return "expired";
  return "current";
}

/**
 * Calculates a single transparent priority score and factor ledger for a
 * thread at `now`. Used to sort threads within each Up Next category rather
 * than recency alone, and rendered verbatim in Workstreams debug diagnostics.
 */
export function computeUpNextPriority(
  input: UpNextPriorityInput,
): UpNextPriority {
  const { thread, kind, signals, recap, now } = input;
  const protectWaiting = input.protectWaiting ?? true;
  const w = UP_NEXT_PRIORITY_WEIGHTS;
  const factors: UpNextPriorityFactor[] = [];
  let exactRaw = 0;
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

  const signalsStatus = signalsStatusOf(signals, thread, protectWaiting, now);
  const protection: UpNextProtectionTier =
    kind === "waiting" || !protectWaiting
      ? "normal"
      : deriveProtectionTier(signals, thread, now);
  const escalated = isEscalatedProtection(
    protection,
    thread.latestAttentionAt,
    now,
  );

  // 1. System One factual predicate contributions (damped by alreadyCompleted).
  const activeSignals =
    signalsStatus === "current" && signals ? signals.probs : null;
  if (activeSignals) {
    const active = Math.max(0, 1 - activeSignals.alreadyCompleted);
    add(
      "reviewingOthersWork",
      "Colleague review",
      w.reviewingOthersWork * activeSignals.reviewingOthersWork * active,
      activeSignals.reviewingOthersWork.toFixed(2),
    );
    add(
      "replyOwedToPerson",
      "Reply owed",
      w.replyOwedToPerson * activeSignals.replyOwedToPerson * active,
      activeSignals.replyOwedToPerson.toFixed(2),
    );
    add(
      "activelyBroken",
      "Active breakage",
      w.activelyBroken * activeSignals.activelyBroken * active,
      activeSignals.activelyBroken.toFixed(2),
    );
    add(
      "undeliveredHandoff",
      "Undelivered handoff",
      w.undeliveredHandoff * activeSignals.undeliveredHandoff * active,
      activeSignals.undeliveredHandoff.toFixed(2),
    );
    add(
      "midTaskUnblock",
      "Mid-task unblock",
      w.midTaskUnblock * activeSignals.midTaskUnblock * active,
      activeSignals.midTaskUnblock.toFixed(2),
    );
    add(
      "quickActionRemaining",
      "Quick action",
      w.quickActionRemaining * activeSignals.quickActionRemaining * active,
      activeSignals.quickActionRemaining.toFixed(2),
    );
    add(
      "alreadyCompleted",
      "Already completed",
      w.alreadyCompleted * activeSignals.alreadyCompleted,
      activeSignals.alreadyCompleted.toFixed(2),
    );
    add(
      "exploratoryOrIterative",
      "Exploratory / iterative",
      w.exploratoryOrIterative * activeSignals.exploratoryOrIterative,
      activeSignals.exploratoryOrIterative.toFixed(2),
    );
  }

  // 2. Deterministic status, interaction, recap, and pin factors.
  if (thread.hasPendingInteraction) {
    add("pendingInteraction", "Pending card", w.pendingInteraction);
  }
  if (kind === "blocked") {
    add("statusUrgency", "Blocked", w.blocked);
  } else if (kind === "needs-input") {
    add("statusUrgency", "Needs input", w.needsInput);
  } else if (thread.status === "error") {
    add("statusUrgency", "Failed turn", w.failed);
  }
  if (
    recap &&
    recap.review.length > 0 &&
    (activeSignals?.alreadyCompleted ?? 0) < 0.7
  ) {
    add(
      "reviewSteps",
      "Review steps",
      w.reviewSteps,
      `${recap.review.length} ${recap.review.length === 1 ? "step" : "steps"}`,
    );
  }
  // Pinned threads already sit in the Pinned card; boost them in Up Next only
  // when they are unread or awaiting action so quiet reference pins don't
  // crowd out newer read threads.
  if (
    thread.isPinned &&
    (thread.isUnread ||
      kind === "blocked" ||
      kind === "needs-input" ||
      protection !== "normal")
  ) {
    add("pinned", "Pinned", w.pinned);
  }

  // 3. Time dynamics: smooth recency, post-grace waiting age, and multi-day decay.
  const ageMs = Math.max(0, now - thread.latestAttentionAt);
  const ageMin = ageMs / MINUTE_MS;
  const recency = w.recencyMax / (1 + ageMin / w.recencyHalfLifeMin);
  add("recency", "Recency", recency, `${formatAgeMinutes(ageMin)} ago`);

  if (protection !== "normal" && escalated) {
    const pastGraceMin = Math.max(
      0,
      (ageMs - UP_NEXT_ESCALATION_MS[protection]) / MINUTE_MS,
    );
    const rate =
      protection === "colleague-waiting"
        ? w.colleagueWaitingPerMin
        : w.otherProtectedPerMin;
    const cap =
      protection === "colleague-waiting"
        ? w.colleagueWaitingMax
        : w.otherProtectedMax;
    const waitPoints = Math.min(cap, pastGraceMin * rate);
    add(
      "waitingAge",
      "Waiting past grace",
      waitPoints,
      `${formatAgeMinutes(pastGraceMin)} past ${UP_NEXT_ESCALATION_MS[protection] / MINUTE_MS}m`,
    );
  }

  if (protection === "normal" && ageMs > DAY_MS) {
    const ageDays = ageMs / DAY_MS;
    const decay = w.staleDecayMax * Math.min(1, (ageDays - 1) / 6);
    add("staleDecay", "Age decay", decay, `${Math.floor(ageDays)}d old`);
  }

  factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));

  return {
    score: Math.max(0, Math.min(100, Math.round(exactRaw))),
    raw: exactRaw,
    protection,
    escalated,
    signalsStatus,
    factors,
  };
}

/** Human-readable Up Next category label for the Workstreams debug panel. */
export function describeUpNextCategory(input: {
  readonly status: string;
  readonly isArchived?: boolean;
  readonly isHidden?: boolean;
  readonly parentThreadId?: string | null;
  readonly snoozed?: boolean;
  readonly hasPendingInteraction: boolean;
  readonly isUnread: boolean;
  readonly kind: UpNextKind;
  readonly protection: UpNextProtectionTier;
  readonly escalated: boolean;
  readonly unreadFirst: boolean;
  readonly fresh: boolean;
  readonly freshWithinMs: number;
  readonly latestAttentionAt: number;
  readonly now: number;
}): string {
  if (input.isArchived) return "Excluded · Archived";
  if (input.isHidden) return "Excluded · Hidden";
  if (input.parentThreadId) return "Excluded · Child thread";
  if (input.snoozed) return "Excluded · Snoozed";
  if (
    !input.hasPendingInteraction &&
    (input.status === "pending" ||
      input.status === "starting" ||
      input.status === "active" ||
      input.status === "stopping")
  )
    return "Excluded · Running";
  if (input.kind === "waiting") return "Excluded · Waiting";

  const freshPrefix =
    input.freshWithinMs > 0 ? (input.fresh ? "Recent · " : "Older · ") : "";

  if (input.hasPendingInteraction) return `${freshPrefix}Pending card`;
  if (input.escalated && input.protection !== "normal")
    return `${freshPrefix}Escalated · ${input.protection}`;

  const kindLabel =
    input.kind === "blocked"
      ? "Blocked"
      : input.kind === "needs-input"
        ? "Needs input"
        : "Complete";

  if (input.protection !== "normal") {
    const remainingMin = Math.max(
      1,
      Math.ceil(
        (input.latestAttentionAt +
          UP_NEXT_ESCALATION_MS[input.protection] -
          input.now) /
          MINUTE_MS,
      ),
    );
    const readLabel = input.isUnread ? "Unread" : "Read";
    return `${freshPrefix}${readLabel} · ${input.protection} (${remainingMin}m to escalate)`;
  }

  if (!input.unreadFirst) return `${freshPrefix}${kindLabel}`;
  return `${freshPrefix}${input.isUnread ? "Unread" : "Read"} · ${kindLabel}`;
}

export type UpNextPlacement = "up-next" | "more" | "trimmed" | "excluded";

export type UpNextPriorityRow<T extends UpNextThread = UpNextThread> = {
  readonly thread: T;
  readonly workstreamId: string | null;
  readonly placement: UpNextPlacement;
  /** 1-based position across `up-next` and `more`, or null for `trimmed` / `excluded`. */
  readonly rank: number | null;
  readonly kind: UpNextKind;
  readonly category: string;
  readonly priority: UpNextPriority;
  readonly signals: StoredUpNextSignals | undefined;
};

/**
 * Builds the full active-thread priority diagnostics list for the Workstreams
 * debug Priority view, tagging each visible top-level thread with its exact
 * live Up Next placement, category, computed score, and factor breakdown.
 */
export function buildUpNextPriorityRows<
  T extends UpNextThread & WorkstreamThread,
>(input: {
  readonly threads: readonly T[];
  readonly projection: Projection<T>;
  readonly upNextOptions: UpNextOptions<T>;
  readonly focused?: ReadonlySet<string>;
  readonly analysis: Readonly<Record<string, StoredAnalysis>>;
  readonly upNextSignals?: Readonly<Record<string, StoredUpNextSignals>>;
  readonly recaps: Readonly<Record<string, Recap>>;
  readonly snoozes: Readonly<Record<string, ThreadSnooze>>;
  readonly pendingQuestions?: readonly string[];
  readonly protectWaiting: boolean;
  readonly unreadFirst: boolean;
  readonly freshWithinMs: number;
  readonly sort?: "up-next" | "score";
}): {
  readonly rows: readonly UpNextPriorityRow<T>[];
  readonly focused: boolean;
  readonly shownCount: number;
  readonly moreCount: number;
  readonly protectedCount: number;
} {
  const { now } = input.upNextOptions;
  const selection = selectUpNext(input.projection, {
    ...input.upNextOptions,
    focused: input.focused,
  });
  const placementById = new Map<
    string,
    { placement: UpNextPlacement; rank: number | null; order: number }
  >();
  let order = 0;
  selection.rows.forEach((row, index) => {
    placementById.set(row.thread.id, {
      placement: "up-next",
      rank: index + 1,
      order: order++,
    });
  });
  selection.more.forEach((row, index) => {
    placementById.set(row.thread.id, {
      placement: "more",
      rank: selection.rows.length + index + 1,
      order: order++,
    });
  });
  for (const row of selection.trimmed) {
    if (!placementById.has(row.thread.id)) {
      placementById.set(row.thread.id, {
        placement: "trimmed",
        rank: null,
        order: order++,
      });
    }
  }

  const enriched = withPendingQuestions(input.threads, input.pendingQuestions);
  const topLevel = enriched.filter(
    (thread) =>
      !thread.isArchived && !thread.isHidden && !thread.parentThreadId,
  );

  const built: (UpNextPriorityRow<T> & { readonly upNextOrder: number })[] =
    topLevel.map((thread) => {
      const work = workView(
        thread,
        input.analysis[thread.id],
        input.recaps[thread.id],
      );
      const kind = agedKind(thread, upNextKind(thread, work), now);
      const signals = input.upNextSignals?.[thread.id];
      const priority = computeUpNextPriority({
        thread,
        kind,
        signals,
        recap: input.recaps[thread.id],
        protectWaiting: input.protectWaiting,
        now,
      });
      const snoozed = isSnoozed(input.snoozes[thread.id], now);
      const place = placementById.get(thread.id);
      const category =
        !place && selection.focused && !snoozed && kind !== "waiting"
          ? "Excluded · Outside focus"
          : describeUpNextCategory({
              status: thread.status,
              isArchived: thread.isArchived,
              isHidden: thread.isHidden,
              parentThreadId: thread.parentThreadId,
              snoozed,
              hasPendingInteraction: thread.hasPendingInteraction,
              isUnread: thread.isUnread,
              kind,
              protection: priority.protection,
              escalated: priority.escalated,
              unreadFirst: input.unreadFirst,
              fresh:
                input.freshWithinMs > 0 &&
                now - thread.latestAttentionAt <= input.freshWithinMs,
              freshWithinMs: input.freshWithinMs,
              latestAttentionAt: thread.latestAttentionAt,
              now,
            });
      return {
        thread,
        workstreamId:
          input.projection.rowOf.get(thread.id)?.workstreamId ?? null,
        placement: place?.placement ?? "excluded",
        rank: place?.rank ?? null,
        kind,
        category,
        priority,
        signals,
        upNextOrder: place?.order ?? Number.POSITIVE_INFINITY,
      };
    });

  const sortMode = input.sort ?? "up-next";
  built.sort((a, b) => {
    if (sortMode === "score") {
      return (
        b.priority.raw - a.priority.raw ||
        b.thread.latestAttentionAt - a.thread.latestAttentionAt ||
        a.thread.id.localeCompare(b.thread.id)
      );
    }
    if (a.upNextOrder !== b.upNextOrder) return a.upNextOrder - b.upNextOrder;
    return (
      b.priority.raw - a.priority.raw ||
      b.thread.latestAttentionAt - a.thread.latestAttentionAt ||
      a.thread.id.localeCompare(b.thread.id)
    );
  });

  const rows: UpNextPriorityRow<T>[] = built.map(
    ({ upNextOrder: _ignored, ...row }) => row,
  );
  return {
    rows,
    focused: selection.focused,
    shownCount: selection.rows.length,
    moreCount: selection.more.length,
    protectedCount: rows.filter((row) => row.priority.protection !== "normal")
      .length,
  };
}
