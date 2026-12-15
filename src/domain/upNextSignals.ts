/**
 * System 1 drop-sensitivity signals for Up Next: eight independent factual
 * predicates evaluated over a thread's finished turn by a zero-output-token
 * decision model (`openai/gpt-6-luna-decisions`), plus pure rules that derive
 * a protection tier, escalation boundary, and row detail cue.
 *
 * Pure and zero-I/O so the server, app surfaces, Stream Deck, and evals share
 * one definition. Every threshold is corroborated across independent factual
 * predicates gated by `alreadyCompleted` so single-predicate topic leaks never
 * promote completed, exploratory, or read-only threads.
 */
import { z } from "zod";
import { excerpt, redact, type AgentReport } from "./analysis.ts";
import { DAY_MS } from "./project.ts";

/** Default AI Gateway System One decision model used for Up Next signals. */
export const UP_NEXT_SIGNAL_MODEL = "openai/gpt-6-luna-decisions";

/** How long a protected tier stays active before aging out (matches Up Next). */
export const UP_NEXT_PROTECTION_STALE_AFTER_MS = 7 * DAY_MS;

const MINUTE_MS = 60_000;

/**
 * Grace window before a protected thread escalates above normal LIFO churn.
 * During the grace window it holds a protected floor slot without preempting
 * fresh active turns; once past this age it promotes to the top, oldest first.
 */
export const UP_NEXT_ESCALATION_MS = {
  "colleague-waiting": 15 * MINUTE_MS,
  "staged-handoff": 30 * MINUTE_MS,
  "mid-task-unblock": 30 * MINUTE_MS,
} as const;

export const UP_NEXT_PROTECTION_TIERS = [
  "colleague-waiting",
  "staged-handoff",
  "mid-task-unblock",
  "normal",
] as const;

export type UpNextProtectionTier = (typeof UP_NEXT_PROTECTION_TIERS)[number];

/** Active (non-normal) protection tiers, in urgency order. */
export type ActiveProtectionTier = Exclude<UpNextProtectionTier, "normal">;

export const PROTECTION_TIER_RANK: Readonly<
  Record<ActiveProtectionTier, number>
> = {
  "colleague-waiting": 0,
  "staged-handoff": 1,
  "mid-task-unblock": 2,
};

export const UP_NEXT_SIGNAL_NAMES = [
  "reviewingOthersWork",
  "replyOwedToPerson",
  "undeliveredHandoff",
  "activelyBroken",
  "quickActionRemaining",
  "midTaskUnblock",
  "alreadyCompleted",
  "exploratoryOrIterative",
] as const;

export type UpNextSignalName = (typeof UP_NEXT_SIGNAL_NAMES)[number];

export type UpNextSignalProbs = Readonly<Record<UpNextSignalName, number>>;

export type SystemOnePredicate = {
  readonly type: "noul";
  readonly instructions: string;
  readonly criteria: { readonly true: string; readonly false: string };
};

/**
 * Eight independent factual predicates for AI Gateway's System One API
 * (`/typesafe/v1/systemone`). Each asks an observable fact about the finished
 * turn so probabilities stay sharp and bimodal.
 */
export const UP_NEXT_PREDICATES: Readonly<
  Record<UpNextSignalName, SystemOnePredicate>
> = {
  reviewingOthersWork: {
    type: "noul",
    instructions:
      "Is the user reviewing or giving feedback on someone else's pull request, code, or proposal, AND is that review or approval still unposted or unresolved?",
    criteria: {
      true: "The thread is reviewing someone else's PR/doc/proposal and the review, approval, or blocking-review clearance has NOT yet been submitted externally.",
      false:
        "Not reviewing someone else's work (e.g., user's own PR or design discussion about PR workflows), OR the review was already posted with no new action required.",
    },
  },
  replyOwedToPerson: {
    type: "noul",
    instructions:
      "Is a specific teammate or colleague directly waiting on the user for a reply, DM, review, approval, decision, or unblock?",
    criteria: {
      true: "A named teammate sent a 1:1 DM, @mentioned the user, pinged them to re-review or unblock, or directly requested the user's review or decision, and is waiting on an unsent reply, review, or approval.",
      false:
        "No colleague is waiting on the user specifically (general team-channel PR review queues, unsolicited reviews without a direct ask, read-only lookups of a past DM, already-replied threads, self-directed work, or waiting on someone else instead).",
    },
  },
  undeliveredHandoff: {
    type: "noul",
    instructions:
      "Did the agent produce a finished external artifact or action that is STILL sitting in this thread waiting for the user to post, send, open, or merge externally?",
    criteria: {
      true: "A finished PR review, inline comments, Slack/email reply, GitHub comment/issue, or ready-to-open/merge PR is staged here and has NOT yet been posted, sent, opened, or merged.",
      false:
        "Already posted/sent/opened/merged externally, OR purely local/internal work (investigations, summaries, explanations, or local edits not yet ready to publish).",
    },
  },
  activelyBroken: {
    type: "noul",
    instructions:
      "Is something currently broken in production, staging, shared CI/main, or a live environment/tool that needs the user's action now?",
    criteria: {
      true: "An active outage, live breakage, verified defect on shared main, or broken shared CI/tooling needing user intervention now.",
      false:
        "Routine feature work, branch-only fixes, already-merged fixes, or external CI waiting on another maintainer.",
    },
  },
  quickActionRemaining: {
    type: "noul",
    instructions:
      "Is there a concrete uncompleted user action left where one quick pass (~1-5 min: sending a short reply, answering a quick choice, approving a small/clean PR, or clearing a simple blocker) finishes and closes this thread?",
    criteria: {
      true: "The heavy work is done and one short pass (~1-5 min: send a drafted reply, approve a small/clean PR, answer a concise decision, or clear a quick blocker) closes the thread.",
      false:
        "Already finished/merged/posted/read-only (just reading a recap doesn't count), ongoing multi-turn feature development/exploration, OR a large or multi-finding PR review that takes substantial review time rather than a quick pass.",
    },
  },
  midTaskUnblock: {
    type: "noul",
    instructions:
      "Is the agent paused BEFORE finishing its implementation or task, waiting on a small user choice, preference, or clarification so it can continue working?",
    criteria: {
      true: "The agent stopped mid-task (before implementing or completing the work) to ask a specific choice, preference, or clarification needed to proceed.",
      false:
        "The agent already finished the deliverable (including asking final confirmation to post/open a finished review or PR), or only offered optional follow-ups.",
    },
  },
  alreadyCompleted: {
    type: "noul",
    instructions:
      "Has the user's request already been completed and delivered (PR merged, review already posted, fix pushed/deployed, or read-only lookup/explanation answered) with no uncompleted action owed by the user right now?",
    criteria: {
      true: "The user's work for this turn is done with no action owed by the user right now: deliverable already merged/posted/deployed, read-only lookup/audit answered, review thread resolved, or a PR watch re-check found no new commits or replies and is simply waiting on the PR author or external CI.",
      false:
        "A required deliverable from the user is still unposted/unopened/unsent, a teammate is waiting on the user, or the agent is paused mid-task awaiting user input.",
    },
  },
  exploratoryOrIterative: {
    type: "noul",
    instructions:
      "Is this thread primarily brainstorming, design/architecture exploration, Q&A, or an ongoing self-directed multi-turn build with no external handoff staged?",
    criteria: {
      true: "Open-ended design discussion, brainstorming, informational Q&A, self-directed cleanup/polish, or iterative feature development without a staged external handoff.",
      false:
        "A focused external handoff (PR review, Slack reply, ready PR to open/merge), active breakage, or colleague waiting on a specific unblock.",
    },
  },
};

const prob = z.number().finite().min(0).max(1);

export const upNextSignalProbsSchema = z.object({
  reviewingOthersWork: prob,
  replyOwedToPerson: prob,
  undeliveredHandoff: prob,
  activelyBroken: prob,
  quickActionRemaining: prob,
  midTaskUnblock: prob,
  alreadyCompleted: prob,
  exploratoryOrIterative: prob,
});

export const storedUpNextSignalsSchema = z.object({
  probs: upNextSignalProbsSchema,
  /** The thread's `latestAttentionAt` when this turn was classified. */
  revision: z.number(),
  at: z.number(),
  model: z.string(),
  traceId: z.string().nullable().default(null),
  /**
   * When set to `>= thread.latestAttentionAt`, the user explicitly dismissed
   * Up Next protection for this turn without replying, snoozing, or archiving.
   */
  dismissedRevision: z.number().nullable().optional(),
});

export type StoredUpNextSignals = z.infer<typeof storedUpNextSignalsSchema>;

export type UpNextSignalPullRequest = {
  readonly repository: string;
  readonly number: number;
  readonly role: "author" | "review" | "related" | null;
  readonly status: string;
  readonly reviewDecision: string | null;
  /** True when the viewer's own GitHub login (not only a team) is in reviewRequests. */
  readonly viewerRequested: boolean;
  /** True when another reviewer has already submitted an APPROVED review. */
  readonly approvedByOther: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
};

export type UpNextSignalsInput = {
  readonly title: string;
  readonly workstream: string | null;
  readonly turnState: string;
  readonly requests: readonly {
    readonly text: string;
    readonly initial: boolean;
  }[];
  readonly goal: string | null;
  readonly digest: string | null;
  readonly lastAssistantText: string | null;
  readonly report: AgentReport | null;
  readonly pullRequests?: readonly UpNextSignalPullRequest[];
};

/**
 * Redacted, bounded JSON state passed to the System One decision model.
 * Separates historical `threadContext` (opening prompt, goal, digest) from
 * `latestTurn` so an old opening PR-review prompt does not override a later
 * cleanup or completion turn.
 */
export function upNextSignalsState(
  input: UpNextSignalsInput,
): Record<string, unknown> {
  const opening = input.requests.find((request) => request.initial) ?? null;
  const followups = input.requests.filter((request) => !request.initial);
  const reportText = input.report
    ? [
        `state: ${input.report.state}`,
        redact(input.report.headline),
        ...input.report.latest.map((line) => `- ${redact(line)}`),
      ].join("\n")
    : null;
  return {
    title: redact(input.title),
    workstream: input.workstream ? redact(input.workstream) : null,
    turnState: input.turnState,
    userRequestCount: input.requests.length,
    ...(input.pullRequests && input.pullRequests.length > 0
      ? { linkedPullRequests: input.pullRequests }
      : {}),
    threadContext: {
      goal: input.goal ? redact(input.goal) : null,
      digest: input.digest ? redact(input.digest) : null,
      openingRequest: opening ? excerpt(redact(opening.text), 1400) : null,
    },
    latestTurn: {
      recentRequests: followups
        .slice(-4)
        .map((request) => excerpt(redact(request.text), 900)),
      lastAssistantMessage: input.lastAssistantText
        ? excerpt(redact(input.lastAssistantText), 2200)
        : null,
      agentReport: reportText ? excerpt(reportText, 1200) : null,
    },
  };
}

/** Probability threshold for corroborated factual predicates. */
export const UP_NEXT_SIGNAL_THRESHOLD = 0.7;

/** Kind of durable Workstreams card open on a thread. */
export type PendingQuestionKind =
  | "question"
  | "pull-request-approval"
  | "pull-request-review"
  | "review-triage";

/**
 * True when a thread represents a general or team-channel PR review not
 * specifically requested from the user (`reviewingOthersWork >= 0.7` without
 * `replyOwedToPerson >= 0.7`), or an open PR review card before signals load.
 */
export function isGeneralPrReview(
  probs: UpNextSignalProbs | null | undefined,
  pendingKind?: PendingQuestionKind,
): boolean {
  const t = UP_NEXT_SIGNAL_THRESHOLD;
  if (probs) {
    return (
      probs.alreadyCompleted < t &&
      probs.reviewingOthersWork >= t &&
      probs.replyOwedToPerson < t
    );
  }
  return pendingKind === "pull-request-review";
}

/**
 * Pure corroborated tier classification from raw probabilities alone.
 * Gated by `alreadyCompleted < 0.70` so completed, merged, already-posted,
 * or read-only threads never qualify even if one topic predicate leaks.
 * General/pool PR reviews without `replyOwedToPerson >= 0.70` stay `normal`
 * so direct personal asks and quick hitters lead Up Next.
 */
export function classifyUpNextSignals(
  probs: UpNextSignalProbs,
): UpNextProtectionTier {
  const t = UP_NEXT_SIGNAL_THRESHOLD;
  if (probs.alreadyCompleted >= t) return "normal";
  if (probs.replyOwedToPerson >= t && probs.quickActionRemaining >= t)
    return "colleague-waiting";
  if (
    probs.undeliveredHandoff >= t &&
    probs.quickActionRemaining >= t &&
    probs.reviewingOthersWork < t
  )
    return "staged-handoff";
  if (probs.midTaskUnblock >= t) return "mid-task-unblock";
  return "normal";
}

/**
 * A thread's active protection tier at `now`, checking currency, dismissal,
 * and expiry against the thread's latest turn.
 */
export function deriveProtectionTier(
  stored: StoredUpNextSignals | undefined,
  thread: { readonly latestAttentionAt: number; readonly status: string },
  now: number,
): UpNextProtectionTier {
  if (!stored || thread.status !== "idle") return "normal";
  if (stored.revision < thread.latestAttentionAt) return "normal";
  if (
    stored.dismissedRevision !== undefined &&
    stored.dismissedRevision !== null &&
    stored.dismissedRevision >= thread.latestAttentionAt
  )
    return "normal";
  if (now - thread.latestAttentionAt > UP_NEXT_PROTECTION_STALE_AFTER_MS)
    return "normal";
  return classifyUpNextSignals(stored.probs);
}

/** Whether a protected tier has waited past its grace window and escalates. */
export function isEscalatedProtection(
  tier: UpNextProtectionTier,
  latestAttentionAt: number,
  now: number,
): boolean {
  if (tier === "normal") return false;
  return now - latestAttentionAt >= UP_NEXT_ESCALATION_MS[tier];
}

/** Short plain-text reason shown on an Up Next row holding a protected thread. */
export const PROTECTION_TIER_LABEL: Readonly<
  Record<ActiveProtectionTier, string>
> = {
  "colleague-waiting": "Colleague waiting",
  "staged-handoff": "Ready to send",
  "mid-task-unblock": "Waiting on your input",
};
