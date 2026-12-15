/**
 * Wire shapes and pure lifecycle helpers for the GitHub / pull request debug
 * surface. Keeps every PR integration's runtime state, polling cadence, watch
 * lifecycle, review session state, approval card state, GitHub context cache,
 * and snooze / Waiting recap interactions inspectable from one snapshot.
 */
import { z } from "zod";
import { prWatchBaselineSchema, prWatchEventSchema } from "./prWatch.ts";
import {
  isTerminalStatus,
  pullRequestPollDelayMs,
  PULL_REQUEST_FAST_POLL_MS,
  PULL_REQUEST_LINK_ROLES,
  PULL_REQUEST_LINK_SOURCES,
  trackedPullRequestSchema,
  type TrackedPullRequest,
} from "./pullRequests.ts";

export const PULL_REQUEST_POLL_STATES = [
  "in-flight",
  "polling",
  "error-backoff",
  "paused-archived",
  "terminal",
  "idle",
] as const;
export type PullRequestPollState = (typeof PULL_REQUEST_POLL_STATES)[number];

export const pullRequestDebugLinkSchema = z.object({
  threadId: z.string(),
  source: z.enum(PULL_REQUEST_LINK_SOURCES),
  role: z.enum(PULL_REQUEST_LINK_ROLES).nullable(),
  position: z.number(),
  createdAt: z.number(),
  threadActive: z.boolean(),
});
export type PullRequestDebugLink = z.infer<typeof pullRequestDebugLinkSchema>;

export const pullRequestDebugTrackedSchema = z.object({
  item: trackedPullRequestSchema,
  nextPollAt: z.number().nullable(),
  failures: z.number(),
  pollState: z.enum(PULL_REQUEST_POLL_STATES),
  pollCadence: z.string(),
  inFlight: z.boolean(),
  activeWatchCount: z.number(),
  hasLeftSidebar: z.boolean(),
  links: z.array(pullRequestDebugLinkSchema),
});
export type PullRequestDebugTracked = z.infer<
  typeof pullRequestDebugTrackedSchema
>;

export const pullRequestDebugWatchSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  prId: z.string(),
  url: z.string(),
  repository: z.string().nullable(),
  number: z.number().nullable(),
  status: z.enum(["active", "triggered", "cancelled", "expired", "failed"]),
  events: z.array(prWatchEventSchema),
  note: z.string().nullable(),
  createdAt: z.number(),
  expiresAt: z.number().nullable(),
  archiveOnTimeout: z.boolean().default(false),
  archiveOnClose: z.boolean().default(false),
  triggeredAt: z.number().nullable(),
  triggerSummary: z.string().nullable(),
  supersededAt: z.number().nullable(),
  hasPendingWake: z.boolean(),
  pendingWakeSummary: z.string().nullable(),
  waitingForSpendCap: z.boolean(),
  pausesStatusCheck: z.boolean(),
  readError: z.string().nullable(),
  baseline: prWatchBaselineSchema,
});
export type PullRequestDebugWatch = z.infer<typeof pullRequestDebugWatchSchema>;

export const pullRequestDebugReviewSessionSchema = z.object({
  session: z.string(),
  threadId: z.string(),
  status: z.enum(["streaming", "awaiting_review", "submitted", "dismissed"]),
  pullRequest: z.object({
    repository: z.string(),
    number: z.number(),
    headSha: z.string(),
    baseSha: z.string().nullable(),
    title: z.string().nullable(),
    url: z.string().nullable(),
  }),
  currentHeadSha: z.string().nullable(),
  headMoved: z.boolean(),
  reviewerLogin: z.string().nullable(),
  proposedEvent: z.string(),
  envelopeEvent: z.string(),
  pendingReviewStrategy: z.string().nullable(),
  expectedCount: z.number().nullable(),
  findingsTotal: z.number(),
  dispositions: z.object({
    blocking: z.number(),
    nonBlocking: z.number(),
    question: z.number(),
  }),
  decisions: z.object({
    post: z.number(),
    skip: z.number(),
    discuss: z.number(),
    undecided: z.number(),
  }),
  existingPendingReview: z
    .object({
      id: z.number().nullable(),
      commentCount: z.number(),
      url: z.string().nullable(),
    })
    .nullable(),
  priorReview: z
    .object({
      id: z.string(),
      state: z.string().nullable(),
      commitOid: z.string().nullable(),
      submittedAt: z.string(),
    })
    .nullable(),
  submissionError: z.string().nullable(),
  approval: z.string().nullable(),
  hidden: z.boolean(),
  orphaned: z.boolean(),
  updatedAt: z.number(),
});
export type PullRequestDebugReviewSession = z.infer<
  typeof pullRequestDebugReviewSessionSchema
>;

export const pullRequestDebugApprovalCardSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  turnId: z.string().nullable(),
  status: z.enum(["pending", "sending", "resolved"]),
  outcome: z
    .enum(["answered", "dismissed", "superseded", "unknown"])
    .nullable(),
  recoverable: z.boolean(),
  hidden: z.boolean(),
  createdAt: z.number().nullable(),
  decision: z.enum(["approved", "changes_requested", "cancelled"]).nullable(),
  feedback: z.string().nullable(),
  pullRequests: z.array(
    z.object({
      action: z.enum(["create", "update"]),
      repository: z.string(),
      number: z.number().nullable(),
      head: z.string(),
      base: z.string(),
      title: z.string(),
      draft: z.boolean().nullable(),
      pushed: z.boolean().nullable(),
      url: z.string().nullable(),
      editedFields: z.array(z.string()),
    }),
  ),
});
export type PullRequestDebugApprovalCard = z.infer<
  typeof pullRequestDebugApprovalCardSchema
>;

export const pullRequestDebugContextEntrySchema = z.object({
  url: z.string(),
  kind: z.enum(["pull-request", "issue"]).nullable(),
  repository: z.string().nullable(),
  number: z.number().nullable(),
  outcome: z.enum(["found", "failed"]),
  title: z.string().nullable(),
  state: z.string().nullable(),
  isDraft: z.boolean().nullable(),
  failure: z.string().nullable(),
  message: z.string().nullable(),
  expiresAt: z.number(),
});
export type PullRequestDebugContextEntry = z.infer<
  typeof pullRequestDebugContextEntrySchema
>;

export const pullRequestDebugHostSchema = z.object({
  hostId: z.string(),
  name: z.string().nullable(),
  status: z.string(),
  lifecyclePhase: z.string().nullable(),
  availableForReads: z.boolean(),
  trackedPrCount: z.number(),
  activePolledPrCount: z.number(),
  ghMissingUntil: z.number().nullable(),
});
export type PullRequestDebugHost = z.infer<typeof pullRequestDebugHostSchema>;

export const pullRequestDebugSnoozeCheckSchema = z.object({
  threadId: z.string(),
  snoozedAt: z.number(),
  until: z.number().nullable(),
  lastAttention: z.string().nullable(),
  recorded: z.boolean(),
  lastCheckedAt: z.number().nullable(),
  nextCheckAt: z.number().nullable(),
});
export type PullRequestDebugSnoozeCheck = z.infer<
  typeof pullRequestDebugSnoozeCheckSchema
>;

export const pullRequestDebugWaitingCoverageSchema = z.object({
  threadId: z.string(),
  recapId: z.string(),
  headline: z.string(),
  watchesCover: z.boolean(),
  waitingNextAt: z.number().nullable(),
  waitingCancelled: z.boolean(),
  waitingChecks: z.number(),
  waitingSendFailures: z.number(),
  linkedPrIds: z.array(z.string()),
  activeWatchIds: z.array(z.string()),
});
export type PullRequestDebugWaitingCoverage = z.infer<
  typeof pullRequestDebugWaitingCoverageSchema
>;

export const pullRequestDebugSnapshotSchema = z.object({
  capturedAt: z.number(),
  settings: z.object({
    showSidebarBadges: z.boolean(),
    watchByDefault: z.boolean(),
    snoozeEvents: z.object({
      changesRequested: z.boolean(),
      checksFailed: z.boolean(),
      readyToMerge: z.boolean(),
    }),
  }),
  runtime: z.object({
    trackerStarting: z.boolean(),
    trackerTicking: z.boolean(),
    trackerNotBefore: z.number(),
    trackerNextTimerAt: z.number().nullable(),
    trackerInFlightUrls: z.array(z.string()),
    watchNextExpiryAt: z.number().nullable(),
    watchDeliveringCount: z.number(),
    watchDeferredCount: z.number(),
    spendPaused: z.boolean(),
    githubContextInFlightUrls: z.array(z.string()),
  }),
  hosts: z.array(pullRequestDebugHostSchema),
  tracked: z.array(pullRequestDebugTrackedSchema),
  watches: z.array(pullRequestDebugWatchSchema),
  reviewSessions: z.array(pullRequestDebugReviewSessionSchema),
  approvalCards: z.array(pullRequestDebugApprovalCardSchema),
  githubContextCache: z.array(pullRequestDebugContextEntrySchema),
  snoozePrChecks: z.array(pullRequestDebugSnoozeCheckSchema),
  waitingRecapCoverage: z.array(pullRequestDebugWaitingCoverageSchema),
});
export type PullRequestDebugSnapshot = z.infer<
  typeof pullRequestDebugSnapshotSchema
>;

/**
 * Classifies one tracked pull request's current polling lifecycle and cadence
 * label from its stored snapshot, active links, watch override, and in-flight
 * read state.
 */
export function deriveTrackedPollState(input: {
  item: TrackedPullRequest;
  nextPollAt: number | null;
  failures: number;
  inFlight: boolean;
  hasActiveLink: boolean;
  watchPollOverrideMs: number | null;
}): { pollState: PullRequestPollState; pollCadence: string } {
  if (input.inFlight) return { pollState: "in-flight", pollCadence: "Reading" };
  if (isTerminalStatus(input.item.status)) {
    return {
      pollState: "terminal",
      pollCadence: input.item.status === "merged" ? "Merged" : "Closed",
    };
  }
  if (!input.hasActiveLink) {
    return { pollState: "paused-archived", pollCadence: "Paused" };
  }
  if (input.item.error !== null) {
    return {
      pollState: "error-backoff",
      pollCadence:
        input.failures > 0
          ? `Retry (${input.failures} ${input.failures === 1 ? "failure" : "failures"})`
          : "Offline retry",
    };
  }
  if (input.nextPollAt === null) {
    return { pollState: "idle", pollCadence: "Unscheduled" };
  }
  const baseDelay = pullRequestPollDelayMs({ ...input.item, state: "OPEN" });
  if (baseDelay === PULL_REQUEST_FAST_POLL_MS) {
    return { pollState: "polling", pollCadence: "30s fast" };
  }
  if (
    input.watchPollOverrideMs !== null &&
    (baseDelay === null || input.watchPollOverrideMs < baseDelay)
  ) {
    return { pollState: "polling", pollCadence: "60s watch" };
  }
  return { pollState: "polling", pollCadence: "5m quiet" };
}

/** Human-readable countdown or elapsed duration relative to `now`. */
export function formatRelativeSchedule(targetMs: number, now: number): string {
  const deltaSec = Math.round((targetMs - now) / 1000);
  if (Math.abs(deltaSec) < 2) return "now";
  const future = deltaSec > 0;
  const abs = Math.abs(deltaSec);
  let text: string;
  if (abs < 60) text = `${abs}s`;
  else if (abs < 3600) {
    const mins = Math.floor(abs / 60);
    const secs = abs % 60;
    text = secs > 0 && mins < 10 ? `${mins}m ${secs}s` : `${mins}m`;
  } else if (abs < 86_400) {
    const hours = Math.floor(abs / 3600);
    const mins = Math.floor((abs % 3600) / 60);
    text = mins > 0 && hours < 12 ? `${hours}h ${mins}m` : `${hours}h`;
  } else {
    const days = Math.floor(abs / 86_400);
    text = `${days}d`;
  }
  return future ? `in ${text}` : `${text} ago`;
}

export type DebugBadgeTone =
  "complete" | "waiting" | "needsInput" | "failed" | "muted";

export function watchLifecycleLabel(
  watch: Pick<
    PullRequestDebugWatch,
    "status" | "hasPendingWake" | "waitingForSpendCap" | "supersededAt"
  >,
): string {
  if (watch.status === "active") {
    if (watch.waitingForSpendCap) return "Deferred (spend cap)";
    if (watch.hasPendingWake) return "Wake queued";
    return "Watching";
  }
  if (watch.status === "triggered") {
    return watch.supersededAt !== null ? "Superseded" : "Triggered";
  }
  if (watch.status === "cancelled") return "Cancelled";
  if (watch.status === "expired") return "Expired";
  return "Failed";
}

export function watchLifecycleTone(
  watch: Pick<
    PullRequestDebugWatch,
    "status" | "hasPendingWake" | "waitingForSpendCap" | "supersededAt"
  >,
): DebugBadgeTone {
  if (watch.status === "active") {
    if (watch.waitingForSpendCap) return "needsInput";
    return "waiting";
  }
  if (watch.status === "triggered") {
    return watch.supersededAt !== null ? "muted" : "complete";
  }
  if (watch.status === "failed") return "failed";
  return "muted";
}

export function reviewSessionStatusLabel(
  session: Pick<PullRequestDebugReviewSession, "status" | "orphaned">,
): string {
  if (session.orphaned) return "Orphaned";
  switch (session.status) {
    case "streaming":
      return "Streaming";
    case "awaiting_review":
      return "Awaiting review";
    case "submitted":
      return "Submitted";
    case "dismissed":
      return "Dismissed";
  }
}

export function reviewSessionStatusTone(
  session: Pick<PullRequestDebugReviewSession, "status" | "orphaned">,
): DebugBadgeTone {
  if (session.orphaned) return "failed";
  switch (session.status) {
    case "streaming":
      return "waiting";
    case "awaiting_review":
      return "needsInput";
    case "submitted":
      return "complete";
    case "dismissed":
      return "muted";
  }
}

export function approvalCardStatusLabel(
  card: Pick<PullRequestDebugApprovalCard, "status" | "outcome" | "decision">,
): string {
  if (card.status === "pending") return "Pending";
  if (card.status === "sending") return "Sending";
  if (card.decision === "approved") return "Approved";
  if (card.decision === "changes_requested") return "Changes requested";
  if (card.outcome === "superseded") return "Superseded";
  if (card.outcome === "dismissed") return "Dismissed";
  if (card.outcome === "answered") return "Answered";
  return "Resolved";
}

export function approvalCardStatusTone(
  card: Pick<PullRequestDebugApprovalCard, "status" | "outcome" | "decision">,
): DebugBadgeTone {
  if (card.status === "pending") return "needsInput";
  if (card.status === "sending") return "waiting";
  if (card.decision === "approved") return "complete";
  if (card.decision === "changes_requested") return "needsInput";
  return "muted";
}
