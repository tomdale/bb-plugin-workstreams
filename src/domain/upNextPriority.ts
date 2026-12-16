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
  isRunning,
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
  UP_NEXT_SIGNAL_THRESHOLD,
  type ActiveProtectionTier,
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
  /** Whether a protected thread has waited past its escalation delay. */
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

  // 3. Time dynamics: smooth recency, hyperbolic post-escalation waiting age,
  // and hyperbolic multi-day age decay.
  const recency = w.recencyMax / (1 + ageMin / w.recencyHalfLifeMin);
  add("recency", "Recency", recency, `${formatAgeMinutes(ageMin)} ago`);

  if (protection !== "normal" && escalated) {
    const pastEscalationMin = Math.max(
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
    const waitPoints =
      max * (pastEscalationMin / (pastEscalationMin + halfLife));
    add(
      "waitingAge",
      "Waiting past escalation",
      waitPoints,
      `${formatAgeMinutes(pastEscalationMin)} past ${UP_NEXT_ESCALATION_MS[protection] / MINUTE_MS}m`,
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

export type UpNextCounterfactual = {
  readonly placement: UpNextPlacement;
  readonly rank: number | null;
  /** Short inline badge text when protection changed rank or placement, else null. */
  readonly deltaLabel: string | null;
  /** Plain-English counterfactual comparison against ranking without protection. */
  readonly summary: string;
  /** True when the 2-row protected floor kept an un-escalated thread inside `shown`. */
  readonly floorRescued: boolean;
  /** True when an escalated thread overflowed the 3-row escalation cap into `more`. */
  readonly cappedOut: boolean;
};

export type UpNextEscalationExplanation = {
  readonly tier: ActiveProtectionTier;
  readonly escalated: boolean;
  /** Exact System One predicate rule that qualified this thread. */
  readonly origin: string;
  /** Turn age relative to the tier's escalation delay. */
  readonly timing: string;
  /** Concrete ranking effects currently applying to this thread. */
  readonly impacts: readonly string[];
  /** Counterfactual comparison when evaluated across all active threads. */
  readonly counterfactual?: UpNextCounterfactual;
};

function describePlacement(
  placement: UpNextPlacement,
  rank: number | null,
): string {
  if (placement === "up-next" && rank !== null) return `#${rank}`;
  if (placement === "more" && rank !== null) return `More #${rank}`;
  if (placement === "trimmed") return "Trimmed";
  return "Excluded";
}

/**
 * Explains why a protected or escalated thread qualified (exact System One
 * predicates and escalation timing) and how it impacts Up Next ranking.
 * Returns null for `normal` threads.
 */
export function explainUpNextEscalation(input: {
  readonly priority: UpNextPriority;
  readonly signals: StoredUpNextSignals | undefined;
  readonly isUnread: boolean;
  readonly hasPendingInteraction: boolean;
  readonly latestAttentionAt: number;
  readonly now: number;
  readonly shownLimit?: number;
  readonly counterfactual?: UpNextCounterfactual;
}): UpNextEscalationExplanation | null {
  const { priority, signals, isUnread, hasPendingInteraction, now } = input;
  if (priority.protection === "normal") return null;
  const tier = priority.protection;
  const t = UP_NEXT_SIGNAL_THRESHOLD;
  const escalationMin = Math.round(UP_NEXT_ESCALATION_MS[tier] / MINUTE_MS);
  const ageMin = Math.max(0, (now - input.latestAttentionAt) / MINUTE_MS);
  const shown = Math.max(1, Math.round(input.shownLimit ?? 5));
  const floorSlots = Math.min(2, Math.floor(shown / 2));
  const maxEscalated = Math.min(3, Math.ceil(shown / 2));
  const urgentPending = hasPendingInteraction && !priority.deferredReviewCard;

  let origin = `Classified as ${tier} from System One signals.`;
  if (signals) {
    const p = signals.probs;
    if (tier === "colleague-waiting") {
      origin = `Direct personal ask: replyOwedToPerson (${p.replyOwedToPerson.toFixed(2)} >= ${t.toFixed(2)}) + quickActionRemaining (${p.quickActionRemaining.toFixed(2)} >= ${t.toFixed(2)}), with alreadyCompleted (${p.alreadyCompleted.toFixed(2)} < ${t.toFixed(2)}).`;
    } else if (tier === "staged-handoff") {
      origin = `Own staged handoff: undeliveredHandoff (${p.undeliveredHandoff.toFixed(2)} >= ${t.toFixed(2)}) + quickActionRemaining (${p.quickActionRemaining.toFixed(2)} >= ${t.toFixed(2)}), with reviewingOthersWork (${p.reviewingOthersWork.toFixed(2)} < ${t.toFixed(2)}) and alreadyCompleted (${p.alreadyCompleted.toFixed(2)} < ${t.toFixed(2)}).`;
    } else {
      origin = `Mid-task unblock: midTaskUnblock (${p.midTaskUnblock.toFixed(2)} >= ${t.toFixed(2)}) with alreadyCompleted (${p.alreadyCompleted.toFixed(2)} < ${t.toFixed(2)}).`;
    }
  }

  let timing: string;
  if (priority.escalated) {
    const pastMin = Math.max(0, ageMin - escalationMin);
    timing = `Turn ended ${formatAgeMinutes(ageMin)} ago (${formatAgeMinutes(pastMin)} past the ${escalationMin}m escalation delay; expires after 7d).`;
  } else {
    const remainingMin = Math.max(1, Math.ceil(escalationMin - ageMin));
    timing = `Turn ended ${formatAgeMinutes(ageMin)} ago (escalates after ${escalationMin}m; ${formatAgeMinutes(remainingMin)} remaining).`;
  }

  const impacts: string[] = [];
  if (urgentPending) {
    impacts.push(
      "Currently sits in the Pending card tier above escalated threads while its interactive card is open.",
    );
  } else if (priority.escalated) {
    impacts.push(
      `Promoted into the Escalated tier above normal unread and read threads (below live pending cards and within Prioritize recent threads; up to ${maxEscalated} escalated slots in Up Next).`,
    );
    const waitFactor = priority.factors.find((f) => f.id === "waitingAge");
    if (waitFactor) {
      impacts.push(
        `Gains +${waitFactor.points.toFixed(1)} waiting-age points past escalation so longer-waiting threads rise inside the Escalated tier.`,
      );
    }
    if (input.counterfactual?.cappedOut) {
      impacts.push(
        `Overflowed the ${maxEscalated}-row escalation cap into Show more so incoming live turns keep room in Up Next.`,
      );
    }
  } else {
    if (input.counterfactual?.floorRescued) {
      impacts.push(
        `Rescued into a protected floor slot (${floorSlots}-row floor) so newer churn could not push it behind Show more before escalating.`,
      );
    } else if (floorSlots > 0) {
      impacts.push(
        `Protected by a ${floorSlots}-row floor during the ${escalationMin}m escalation delay so newer churn cannot push it behind Show more.`,
      );
    }
    if (!isUnread) {
      impacts.push(
        "Ranks above normal read tiers before escalating instead of sinking behind unread filler.",
      );
    }
  }

  if (!isUnread) {
    impacts.push(
      "Counts as needing you even after BB marked it read (stays eligible when Show read threads is off).",
    );
  }

  return {
    tier,
    escalated: priority.escalated,
    origin,
    timing,
    impacts,
    ...(input.counterfactual ? { counterfactual: input.counterfactual } : {}),
  };
}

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
  readonly escalation: UpNextEscalationExplanation | null;
};

/**
 * Builds the full active-thread priority diagnostics list for the Workstreams
 * debug Priority view, tagging each visible top-level thread with its exact
 * live Up Next placement, category, computed score, factor breakdown, and
 * counterfactual escalation impact.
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
  readonly escalatedCount: number;
} {
  const { now } = input.upNextOptions;
  const shownLimit = Math.max(1, Math.round(input.upNextOptions.shown ?? 5));
  const maxEscalated = Math.min(3, Math.ceil(shownLimit / 2));

  const selection = selectUpNext(input.projection, {
    ...input.upNextOptions,
    focused: input.focused,
  });

  // Counterfactual selection with handoff protection and System One signals
  // disabled, showing each protected/escalated thread's exact rank impact.
  const baselineSelection = selectUpNext(input.projection, {
    ...input.upNextOptions,
    protectionOf: undefined,
    priorityOf: (thread) => {
      const work = workView(
        thread,
        input.analysis[thread.id],
        input.recaps[thread.id],
      );
      const kind = agedKind(thread, upNextKind(thread, work), now);
      return computeUpNextPriority({
        thread,
        kind,
        recap: input.recaps[thread.id],
        pendingKind: input.pendingQuestionKinds?.[thread.id],
        protectWaiting: false,
        now,
      }).raw;
    },
    focused: input.focused,
  });

  const indexSelection = (sel: typeof selection) => {
    const map = new Map<
      string,
      { placement: UpNextPlacement; rank: number | null; order: number }
    >();
    let order = 0;
    sel.rows.forEach((row, index) => {
      map.set(row.thread.id, {
        placement: "up-next",
        rank: index + 1,
        order: order++,
      });
    });
    sel.more.forEach((row, index) => {
      map.set(row.thread.id, {
        placement: "more",
        rank: sel.rows.length + index + 1,
        order: order++,
      });
    });
    for (const row of sel.trimmed) {
      if (!map.has(row.thread.id)) {
        map.set(row.thread.id, {
          placement: "trimmed",
          rank: null,
          order: order++,
        });
      }
    }
    return map;
  };

  const placementById = indexSelection(selection);
  const baselineById = indexSelection(baselineSelection);

  const enriched = withPendingQuestions(input.threads, input.pendingQuestions);
  const topLevel = enriched.filter(
    (thread) =>
      !thread.isArchived && !thread.isHidden && !thread.parentThreadId,
  );

  const escalatedInShown = selection.rows.filter((row) => {
    const protection =
      input.upNextOptions.protectionOf?.(row.thread) ?? "normal";
    const deferredPending =
      row.thread.hasPendingInteraction &&
      (input.upNextOptions.deferredPendingOf?.(row.thread) ?? false);
    const urgentPending = row.thread.hasPendingInteraction && !deferredPending;
    return (
      !urgentPending &&
      isEscalatedProtection(protection, row.thread.latestAttentionAt, now)
    );
  }).length;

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
      const placement: UpNextPlacement = place?.placement ?? "excluded";
      const rank = place?.rank ?? null;

      let counterfactual: UpNextCounterfactual | undefined;
      if (priority.protection !== "normal") {
        const basePlace = baselineById.get(thread.id);
        const basePlacement: UpNextPlacement =
          basePlace?.placement ?? "excluded";
        const baseRank = basePlace?.rank ?? null;
        const baseLabel = describePlacement(basePlacement, baseRank);
        const urgentPending =
          thread.hasPendingInteraction && !priority.deferredReviewCard;
        const floorRescued =
          !priority.escalated &&
          placement === "up-next" &&
          basePlacement !== "up-next";
        const cappedOut =
          priority.escalated &&
          !urgentPending &&
          placement === "more" &&
          escalatedInShown >= maxEscalated;

        let deltaLabel: string | null = null;
        let summary: string;
        if (placement === basePlacement && rank === baseRank) {
          summary = `Without protection: ${baseLabel} (same position).`;
        } else if (floorRescued) {
          deltaLabel = `Floor rescue (from ${baseLabel})`;
          summary = `Without protection: ${baseLabel} — rescued into Up Next by the protected floor.`;
        } else if (rank !== null && baseRank !== null && rank < baseRank) {
          const spots = baseRank - rank;
          deltaLabel = `↑ from ${baseLabel}`;
          summary = `Without protection: ${baseLabel} (moved up ${spots} ${spots === 1 ? "spot" : "spots"}).`;
        } else if (
          (placement === "up-next" || placement === "more") &&
          (basePlacement === "trimmed" || basePlacement === "excluded")
        ) {
          deltaLabel = `↑ from ${baseLabel}`;
          summary = `Without protection: ${baseLabel} (kept in Up Next by handoff protection).`;
        } else {
          summary = `Without protection: ${baseLabel}.`;
        }

        counterfactual = {
          placement: basePlacement,
          rank: baseRank,
          deltaLabel,
          summary,
          floorRescued,
          cappedOut,
        };
      }

      const escalation = explainUpNextEscalation({
        priority,
        signals,
        isUnread: thread.isUnread,
        hasPendingInteraction: thread.hasPendingInteraction,
        latestAttentionAt: thread.latestAttentionAt,
        now,
        shownLimit,
        counterfactual,
      });

      const workstreamId =
        input.projection.rowOf.get(thread.id)?.workstreamId ?? null;
      const outsideFocus =
        selection.focused &&
        (workstreamId === null || !(input.focused?.has(workstreamId) ?? false));
      const category =
        !place &&
        outsideFocus &&
        !snoozed &&
        !isRunning(thread) &&
        kind !== "waiting"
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
        workstreamId,
        placement,
        rank,
        kind,
        category,
        priority,
        signals,
        escalation,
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
    escalatedCount: rows.filter((row) => row.priority.escalated).length,
  };
}

/** Maximum total factors shown across higher/lower groups in the Why panel. */
const MAX_SUMMARY_FACTORS = 5;

/** Minimum absolute point contribution before a factor counts as noise. */
const MIN_SUMMARY_FACTOR_POINTS = 0.5;

/**
 * Only surface recency as a positive boost when the turn actually finished
 * recently (within 3 hours, where the hyperbolic recency score is >= 4 pts).
 * Showing "Finished 19h ago" as a positive boost confuses users.
 */
const MAX_RECENCY_BOOST_MIN = 180;

/** Qualitative strength bucket (3 = strong, 2 = moderate, 1 = light). */
export type UpNextFactorStrength = 1 | 2 | 3;

export type UpNextBoostFactor = {
  readonly id: string;
  readonly label: string;
  readonly strength: UpNextFactorStrength;
};

export type UpNextLowerFactor = {
  readonly id: string;
  readonly label: string;
};

export type UpNextPrioritySummary = {
  /** One plain-English sentence explaining why this thread is in Up Next. */
  readonly headline: string;
  /** Plain-English rule explanation shown at the top of the expanded Why panel. */
  readonly placementNote: string;
  /** Factors pushing this thread higher within its Up Next group. */
  readonly higher: readonly UpNextBoostFactor[];
  /** Factors pushing this thread lower within its Up Next group. */
  readonly lower: readonly UpNextLowerFactor[];
  /** Internal ranking machinery shown only when the debug UI is enabled. */
  readonly debug: {
    readonly score: number;
    readonly label: string;
    readonly signalsStatus: UpNextPrioritySignalsStatus;
  };
};

function pendingCardNoun(pendingKind?: PendingQuestionKind): string {
  if (pendingKind === "pull-request-approval") return "PR approval card";
  if (pendingKind === "review-triage") return "review triage card";
  if (pendingKind === "pull-request-review") return "PR review card";
  return "question card";
}

function factorStrength(points: number): UpNextFactorStrength {
  if (points >= 11) return 3;
  if (points >= 5.5) return 2;
  return 1;
}

function humanizeHigherFactor(
  factor: UpNextPriorityFactor,
  context: {
    readonly ageMin: number;
    readonly deferredReviewCard: boolean;
    readonly pendingKind?: PendingQuestionKind;
  },
): UpNextBoostFactor | null {
  if (factor.id === "recency" && context.ageMin > MAX_RECENCY_BOOST_MIN) {
    return null;
  }

  let label = factor.label;
  switch (factor.id) {
    case "pendingInteraction":
      label = context.deferredReviewCard
        ? "Open review card"
        : `Open ${pendingCardNoun(context.pendingKind)}`;
      break;
    case "replyOwedToPerson":
      label = "Reply owed to colleague";
      break;
    case "reviewingOthersWork":
      label = "Reviewing someone else's work";
      break;
    case "activelyBroken":
      label = "Active breakage";
      break;
    case "undeliveredHandoff":
      label = "Unsent work waiting";
      break;
    case "midTaskUnblock":
      label = "Paused mid-task for input";
      break;
    case "quickActionRemaining":
      label = "Quick action closes it";
      break;
    case "statusUrgency":
      label =
        factor.label === "Blocked"
          ? "Blocked on you"
          : factor.label === "Needs input"
            ? "Needs your input"
            : "Failed turn";
      break;
    case "reviewSteps":
      label = factor.detail
        ? factor.detail.replace(/step(s)?$/, "review step$1")
        : "Review steps";
      break;
    case "pinned":
      label = "Pinned";
      break;
    case "recency":
      label = context.ageMin < 15 ? "Just finished" : "Recent activity";
      break;
    case "waitingAge":
      label = `Waiting ${formatAgeMinutes(context.ageMin)}`;
      break;
  }

  return {
    id: factor.id,
    label,
    strength: factorStrength(factor.points),
  };
}

function humanizeLowerFactor(
  factor: UpNextPriorityFactor,
  ageMs: number,
): UpNextLowerFactor {
  if (factor.id === "staleDecay") {
    const days = Math.max(1, Math.floor(ageMs / DAY_MS));
    return {
      id: factor.id,
      label: `${days} ${days === 1 ? "day" : "days"} old`,
    };
  }
  if (factor.id === "alreadyCompleted") {
    return { id: factor.id, label: "Work looks complete" };
  }
  if (factor.id === "exploratoryOrIterative") {
    return { id: factor.id, label: "Exploratory thread" };
  }
  return { id: factor.id, label: factor.label };
}

/**
 * Produces a plain-English Up Next ranking explanation and grouped qualitative
 * signals for hover cards: leads with why the thread is in Up Next at all,
 * explains the placement rule on expand, and separates signals raising vs.
 * lowering priority without raw point math or internal protection jargon.
 */
export function summarizeUpNextPriority(input: {
  readonly thread: {
    readonly latestAttentionAt: number;
    readonly isUnread: boolean;
    readonly hasPendingInteraction: boolean;
    readonly lastReadAt?: number | null;
    readonly createdAt?: number;
  };
  readonly kind: UpNextKind;
  readonly priority: UpNextPriority;
  readonly pendingKind?: PendingQuestionKind;
  readonly unreadFirst: boolean;
  readonly freshWithinMs?: number;
  readonly freshWindowLabel?: string | null;
  readonly rotatedOverlooked?: boolean;
  readonly now: number;
}): UpNextPrioritySummary {
  const {
    thread,
    kind,
    priority,
    pendingKind,
    unreadFirst,
    freshWithinMs = 0,
    freshWindowLabel = null,
    rotatedOverlooked = false,
    now,
  } = input;

  const ageMs = Math.max(0, now - thread.latestAttentionAt);
  const ageMin = ageMs / MINUTE_MS;
  const ageText = formatAgeMinutes(ageMin);
  const isFresh = freshWithinMs > 0 && ageMs <= freshWithinMs;
  const urgentPending =
    thread.hasPendingInteraction && !priority.deferredReviewCard;
  const hasActiveBreakage = priority.factors.some(
    (factor) => factor.id === "activelyBroken" && factor.points >= 6,
  );
  const reviewStepsFactor = priority.factors.find(
    (factor) => factor.id === "reviewSteps" && factor.points > 0,
  );

  let headline: string;
  let placementNote: string;

  if (rotatedOverlooked) {
    const anchorAt =
      thread.lastReadAt !== undefined
        ? (thread.lastReadAt ?? thread.createdAt)
        : undefined;
    if (anchorAt !== undefined) {
      const unseenMin = Math.max(0, (now - anchorAt) / MINUTE_MS);
      const unseenText = formatAgeMinutes(unseenMin);
      headline =
        thread.lastReadAt === null
          ? `Never opened (${unseenText} old). Rotated into the last slot.`
          : `Not opened in ${unseenText}. Rotated into the last slot.`;
    } else {
      headline =
        "Rotated into the last slot so overlooked threads don't get buried.";
    }
    placementNote =
      "When more threads qualify than fit, Up Next cycles the last row every 5m through threads you haven't opened in at least an hour.";
  } else if (urgentPending) {
    const noun = pendingCardNoun(pendingKind);
    headline = `Waiting on your open ${noun}.`;
    placementNote =
      isFresh && freshWindowLabel
        ? `Open decision cards stay at the top inside your ${freshWindowLabel} recent window until you respond.`
        : "Open decision cards stay at the top of Up Next until you respond.";
  } else if (priority.escalated && priority.protection !== "normal") {
    const delayMin = Math.round(
      UP_NEXT_ESCALATION_MS[priority.protection] / MINUTE_MS,
    );
    if (priority.protection === "colleague-waiting") {
      headline = `Colleague waiting on a reply (${ageText}). Promoted near the top.`;
    } else if (priority.protection === "staged-handoff") {
      headline = `Finished work ready to send (${ageText}). Promoted near the top.`;
    } else {
      headline = `Waiting on your input (${ageText}). Promoted near the top.`;
    }
    placementNote =
      isFresh && freshWindowLabel
        ? `Waiting handoffs move above unread threads after ${delayMin}m inside your ${freshWindowLabel} recent window, below open cards.`
        : `Waiting handoffs move above unread threads after ${delayMin}m so new activity doesn't bury them.`;
  } else if (priority.protection !== "normal") {
    const delayMin = Math.round(
      UP_NEXT_ESCALATION_MS[priority.protection] / MINUTE_MS,
    );
    const remainingMin = Math.max(
      1,
      Math.ceil(
        (thread.latestAttentionAt +
          UP_NEXT_ESCALATION_MS[priority.protection] -
          now) /
          MINUTE_MS,
      ),
    );
    const remainingText = formatAgeMinutes(remainingMin);
    if (priority.protection === "colleague-waiting") {
      headline = `Colleague waiting on a quick reply. Moves higher in ${remainingText}.`;
    } else if (priority.protection === "staged-handoff") {
      headline = `Ready to send. Moves higher in ${remainingText}.`;
    } else {
      headline = `Paused waiting for your input. Moves higher in ${remainingText}.`;
    }
    placementNote = !thread.isUnread
      ? `Waiting handoffs stay in Up Next even after you glance at them, and move above unread threads after ${delayMin}m.`
      : `Held in Up Next and moves above other unread threads after ${delayMin}m.`;
  } else if (priority.deferredReviewCard) {
    headline = thread.hasPendingInteraction
      ? "General PR review with an open card, kept below direct asks."
      : "General PR review, kept below direct asks.";
    placementNote =
      "Channel PR reviews stay below direct colleague asks and open decision cards.";
  } else if (kind === "blocked") {
    if (isFresh && freshWindowLabel) {
      headline = hasActiveBreakage
        ? `Blocked on active breakage inside your ${freshWindowLabel} recent window.`
        : `Blocked on you inside your ${freshWindowLabel} recent window.`;
      placementNote = `Your ${freshWindowLabel} recent window puts newer turns ahead of older ones, with blocked threads first inside each group.`;
    } else if (unreadFirst && thread.isUnread) {
      headline = hasActiveBreakage
        ? "Unread and blocked on active breakage."
        : "Unread thread blocked on you.";
      placementNote =
        "Up Next lists unread blocked threads first, ahead of needs-input and completed threads.";
    } else if (unreadFirst && !thread.isUnread) {
      headline = hasActiveBreakage
        ? "Read thread still blocked on active breakage."
        : "Read thread still blocked on you.";
      placementNote =
        "Ranks behind unread threads because Prioritize unread threads is on, ahead of other read threads.";
    } else {
      headline = hasActiveBreakage
        ? "Blocked on active breakage."
        : "Blocked waiting on you.";
      placementNote =
        "Up Next lists blocked threads first, ahead of needs-input and completed threads.";
    }
  } else if (kind === "needs-input") {
    if (isFresh && freshWindowLabel) {
      headline = `Needs your input inside your ${freshWindowLabel} recent window.`;
      placementNote = `Your ${freshWindowLabel} recent window puts newer turns ahead of older ones, ordered by urgency inside each group.`;
    } else if (unreadFirst && thread.isUnread) {
      headline = "Unread thread waiting for your input.";
      placementNote =
        "Ranks below blocked threads and ahead of completed unread threads.";
    } else if (unreadFirst && !thread.isUnread) {
      headline = "Read thread still waiting for your input.";
      placementNote =
        "Ranks behind unread threads because Prioritize unread threads is on, ahead of completed read threads.";
    } else {
      headline = "Waiting for your input.";
      placementNote =
        "Ranks below blocked threads and ahead of completed threads.";
    }
  } else if (thread.isUnread) {
    if (reviewStepsFactor?.detail) {
      const stepsText = reviewStepsFactor.detail.replace(
        /step(s)?$/,
        "review step$1",
      );
      headline = `Unread turn with ${stepsText} to check.`;
    } else if (isFresh && freshWindowLabel) {
      headline = `Unread turn inside your ${freshWindowLabel} recent window.`;
    } else {
      headline = "Unread turn you haven't checked yet.";
    }
    placementNote = unreadFirst
      ? "Unread turns stay ahead of already-read threads so finished work doesn't slip past you."
      : "Completed turns rank below blocked and needs-input threads, ordered by priority.";
  } else {
    headline = "Filling an open slot because nothing more urgent needed it.";
    placementNote =
      "No blocked, needs-input, or higher-priority threads filled every row, so extra slots show read threads (controlled by Show read threads).";
  }

  const significant = priority.factors.filter(
    (factor) => Math.abs(factor.points) >= MIN_SUMMARY_FACTOR_POINTS,
  );

  const higherAll: UpNextBoostFactor[] = [];
  const lowerAll: UpNextLowerFactor[] = [];

  for (const factor of significant) {
    if (factor.points > 0) {
      const item = humanizeHigherFactor(factor, {
        ageMin,
        deferredReviewCard: priority.deferredReviewCard,
        pendingKind,
      });
      if (item) higherAll.push(item);
    } else if (factor.points < 0) {
      lowerAll.push(humanizeLowerFactor(factor, ageMs));
    }
  }

  if (priority.deferredReviewCard) {
    lowerAll.push({
      id: "generalPrReview",
      label: "Not requested directly",
    });
  }

  // Keep both groups visible within the 5-item cap when both exist.
  let higher = higherAll;
  let lower = lowerAll;
  if (higher.length + lower.length > MAX_SUMMARY_FACTORS) {
    const reserveLower = Math.min(lower.length, 2);
    const maxHigher = Math.max(0, MAX_SUMMARY_FACTORS - reserveLower);
    higher = higher.slice(0, maxHigher);
    lower = lower.slice(0, MAX_SUMMARY_FACTORS - higher.length);
  }

  const debugLabel = rotatedOverlooked
    ? "Rotated slot"
    : priority.protection !== "normal"
      ? `${priority.escalated ? "Escalated" : "Protected"} (${priority.protection})`
      : priority.deferredReviewCard
        ? "Deferred review"
        : "Normal";

  return {
    headline,
    placementNote,
    higher,
    lower,
    debug: {
      score: priority.score,
      label: debugLabel,
      signalsStatus: priority.signalsStatus,
    },
  };
}
