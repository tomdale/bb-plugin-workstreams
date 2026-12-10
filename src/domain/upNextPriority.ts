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
  UP_NEXT_STALE_AFTER_MS,
  type UpNextOptions,
  type UpNextThread,
} from "./upNext.ts";
import type { StoredAnalysis } from "./analysis.ts";
import {
  deriveProtectionTier,
  isEscalatedProtection,
  isGeneralPrReview,
  UP_NEXT_ESCALATION_MS,
  UP_NEXT_PROTECTION_STALE_AFTER_MS,
  type PendingQuestionKind,
  type StoredUpNextSignals,
  type UpNextProtectionTier,
} from "./upNextSignals.ts";

const MINUTE_MS = 60_000;

/**
 * Calibrated 0–100 priority weights:
 * - `base` anchors neutral threads above zero so completed and aged threads
 *   spread across the lower band instead of clamping at 0.
 * - Direct personal asks (`replyOwedToPerson`), quick unblocks
 *   (`midTaskUnblock`, `quickActionRemaining`), and active breakage outrank
 *   general/channel-pool PR reviews (`reviewingOthersWork` without
 *   `replyOwedToPerson`), while personally requested PR reviews sum
 *   `replyOwedToPerson + reviewingOthersWork + undeliveredHandoff + quickActionRemaining`
 *   to 42 so top reviews land in the 85–95 range instead of saturating at 100.
 * - `waitingAge` and `staleDecay` use hyperbolic saturation matched to
 *   `recency` so escalated waiting time monotonically overtakes recency across
 *   hours and age decay continues past 7 days without a hard plateau.
 */
export const UP_NEXT_PRIORITY_WEIGHTS = {
  base: 20,
  replyOwedToPerson: 18,
  reviewingOthersWork: 6,
  activelyBroken: 18,
  undeliveredHandoff: 8,
  midTaskUnblock: 14,
  quickActionRemaining: 10,
  generalPrReviewDamping: 0.4,
  alreadyCompleted: -5,
  exploratoryOrIterative: -3,
  pendingInteraction: 18,
  generalReviewCard: 6,
  blocked: 14,
  needsInput: 10,
  failed: 6,
  reviewSteps: 4,
  pinned: 6,
  recencyMax: 12,
  recencyHalfLifeMin: 90,
  colleagueWaitingMax: 16,
  colleagueWaitingHalfLifeMin: 120,
  otherProtectedMax: 11,
  otherProtectedHalfLifeMin: 120,
  staleDecayMax: -11,
  staleDecayHalfLifeDays: 3,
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
  /** Neutral starting score before variable factors are added. */
  readonly base: number;
  /** Clamped 0–100 integer score for compact display in diagnostics. */
  readonly score: number;
  /** Unclamped floating-point score used for tie-free sorting within tiers. */
  readonly raw: number;
  /** Active System One protection tier for this turn (or "normal"). */
  readonly protection: UpNextProtectionTier;
  /** Whether a protected thread has waited past its grace window. */
  readonly escalated: boolean;
  /**
   * True when a general/pool PR review (with an open pull-request-review card
   * or a `needs-input` turn asking to review its findings) is deferred so it
   * does not preempt blocking cards, escalated personal asks, or quick hitters.
   */
  readonly deferredReviewCard: boolean;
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
  /** Kind of open durable Workstreams card on this thread, if any. */
  readonly pendingKind?: PendingQuestionKind;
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
  const { thread, kind, signals, recap, pendingKind, now } = input;
  const protectWaiting = input.protectWaiting ?? true;
  const w = UP_NEXT_PRIORITY_WEIGHTS;
  const factors: UpNextPriorityFactor[] = [];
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
  // When signals expire past 7d for the same turn, positive handoff signals
  // age out with protection while completed/exploratory dampers remain so
  // threads do not jump upward on their 7th day.
  const activeSignals =
    signalsStatus === "current" && signals ? signals.probs : null;
  const generalPrReview =
    protectWaiting && isGeneralPrReview(activeSignals, pendingKind);
  const deferredReviewCard =
    generalPrReview &&
    ((thread.hasPendingInteraction && pendingKind === "pull-request-review") ||
      (!thread.hasPendingInteraction && kind === "needs-input"));

  if (activeSignals) {
    const active = Math.max(0, 1 - activeSignals.alreadyCompleted);
    const generalScale = generalPrReview ? w.generalPrReviewDamping : 1;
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
      w.undeliveredHandoff *
        activeSignals.undeliveredHandoff *
        active *
        generalScale,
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
      w.quickActionRemaining *
        activeSignals.quickActionRemaining *
        active *
        generalScale,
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
  } else if (signalsStatus === "expired" && signals) {
    add(
      "alreadyCompleted",
      "Already completed",
      w.alreadyCompleted * signals.probs.alreadyCompleted,
      signals.probs.alreadyCompleted.toFixed(2),
    );
    add(
      "exploratoryOrIterative",
      "Exploratory / iterative",
      w.exploratoryOrIterative * signals.probs.exploratoryOrIterative,
      signals.probs.exploratoryOrIterative.toFixed(2),
    );
  }

  // 2. Deterministic status, interaction, recap, and pin factors.
  // `hasPendingInteraction` already forces `upNextKind` to `needs-input`, so
  // only add `needsInput` when no pending card is open; `blocked` stays
  // additive because a blocked turn is distinct from a routine question card.
  if (thread.hasPendingInteraction) {
    if (deferredReviewCard) {
      add("pendingInteraction", "Review card", w.generalReviewCard);
    } else {
      add("pendingInteraction", "Pending card", w.pendingInteraction);
    }
  }
  if (kind === "blocked") {
    add("statusUrgency", "Blocked", w.blocked);
  } else if (
    kind === "needs-input" &&
    !thread.hasPendingInteraction &&
    !deferredReviewCard
  ) {
    add("statusUrgency", "Needs input", w.needsInput);
  } else if (thread.status === "error") {
    add("statusUrgency", "Failed turn", w.failed);
  }

  const ageMs = Math.max(0, now - thread.latestAttentionAt);
  const ageMin = ageMs / MINUTE_MS;

  if (
    recap &&
    recap.review.length > 0 &&
    ageMs <= UP_NEXT_STALE_AFTER_MS &&
    (activeSignals?.alreadyCompleted ?? 0) < 0.7 &&
    (thread.isUnread ||
      protection !== "normal" ||
      (activeSignals !== null && activeSignals.alreadyCompleted < 0.5))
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

  // 3. Time dynamics: smooth recency, hyperbolic post-grace waiting age, and
  // hyperbolic multi-day age decay.
  const recency = w.recencyMax / (1 + ageMin / w.recencyHalfLifeMin);
  add("recency", "Recency", recency, `${formatAgeMinutes(ageMin)} ago`);

  if (protection !== "normal" && escalated) {
    const pastGraceMin = Math.max(
      0,
      (ageMs - UP_NEXT_ESCALATION_MS[protection]) / MINUTE_MS,
    );
    const max =
      protection === "colleague-waiting"
        ? w.colleagueWaitingMax
        : w.otherProtectedMax;
    const halfLife =
      protection === "colleague-waiting"
        ? w.colleagueWaitingHalfLifeMin
        : w.otherProtectedHalfLifeMin;
    const waitPoints = max * (pastGraceMin / (pastGraceMin + halfLife));
    add(
      "waitingAge",
      "Waiting past grace",
      waitPoints,
      `${formatAgeMinutes(pastGraceMin)} past ${UP_NEXT_ESCALATION_MS[protection] / MINUTE_MS}m`,
    );
  }

  if (protection === "normal" && ageMs > DAY_MS) {
    const ageDays = ageMs / DAY_MS;
    const pastDay = ageDays - 1;
    const decay =
      w.staleDecayMax * (pastDay / (pastDay + w.staleDecayHalfLifeDays));
    add("staleDecay", "Age decay", decay, `${Math.floor(ageDays)}d old`);
  }

  factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));

  return {
    base: w.base,
    score: Math.max(0, Math.min(100, Math.round(exactRaw))),
    raw: exactRaw,
    protection,
    escalated,
    deferredReviewCard,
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
  readonly deferredReviewCard?: boolean;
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

  if (input.hasPendingInteraction && !input.deferredReviewCard)
    return `${freshPrefix}Pending card`;
  if (input.escalated && input.protection !== "normal")
    return `${freshPrefix}Escalated · ${input.protection}`;
  if (input.deferredReviewCard) {
    const label = input.hasPendingInteraction
      ? "Review card"
      : "General review";
    if (!input.unreadFirst) return `${freshPrefix}${label}`;
    return `${freshPrefix}${input.isUnread ? "Unread" : "Read"} · ${label}`;
  }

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
  readonly pendingQuestionKinds?: Readonly<Record<string, PendingQuestionKind>>;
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
        pendingKind: input.pendingQuestionKinds?.[thread.id],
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
              deferredReviewCard: priority.deferredReviewCard,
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
