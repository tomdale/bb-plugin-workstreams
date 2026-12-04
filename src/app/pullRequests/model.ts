/**
 * What sidebar thread row badges, thread chips, Info rows, Overview links, and
 * their shared hover popover say about a tracked pull request: urgency order,
 * status words, and which links are safe to open. Pure, so a test reads every
 * word without mounting anything.
 */
import {
  hasMergeConflicts,
  needsReReview,
  type PullRequestCheck,
  type PullRequestStatus,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import { relativeAgeLabel } from "../../domain/presentation.ts";

/**
 * Urgency order for picking a thread's primary pull request badge: what can
 * merge first, then what needs a fix, then what is still moving, and the
 * settled ones last.
 */
export const PULL_REQUEST_RANK: Readonly<Record<PullRequestStatus, number>> = {
  ready: 0,
  failing: 1,
  running: 2,
  waiting: 3,
  draft: 4,
  merged: 5,
  closed: 5,
};

/** The octicon shape a status draws: GitHub's open, draft, merged, closed. */
export type PullRequestShape = "open" | "draft" | "merged" | "closed";

export const pullRequestShape = (
  status: PullRequestStatus,
): PullRequestShape =>
  status === "draft" || status === "merged" || status === "closed"
    ? status
    : "open";

/** The status as the popover's status line says it. */
export const STATUS_HEADING: Readonly<Record<PullRequestStatus, string>> = {
  ready: "Ready to merge",
  failing: "Checks failing",
  running: "Checks running",
  waiting: "Waiting",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

/** A settled pull request: it merged or closed and will leave the sidebar. */
export const isSettled = (pr: Pick<TrackedPullRequest, "status">) =>
  pr.status === "merged" || pr.status === "closed";

/** When a settled pull request merged or closed, in milliseconds; null if unknown. */
export function settledAt(pr: TrackedPullRequest): number | null {
  const iso = pr.status === "merged" ? pr.mergedAt : pr.closedAt;
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : at;
}

/**
 * Ready, failing, running, waiting, draft, then merged and closed together;
 * within a status the one that settled last, then the higher number.
 */
export function comparePullRequests(
  a: TrackedPullRequest,
  b: TrackedPullRequest,
): number {
  return (
    PULL_REQUEST_RANK[a.status] - PULL_REQUEST_RANK[b.status] ||
    (settledAt(b) ?? 0) - (settledAt(a) ?? 0) ||
    b.number - a.number ||
    a.id.localeCompare(b.id)
  );
}

export const failingChecks = (pr: Pick<TrackedPullRequest, "checks">) =>
  pr.checks.filter((check) => check.state === "failed").length;

/** The popover's status line: the status, or for a settled one when it settled. */
export function statusHeading(pr: TrackedPullRequest, now: number): string {
  const at = isSettled(pr) ? settledAt(pr) : null;
  return at === null
    ? STATUS_HEADING[pr.status]
    : `${STATUS_HEADING[pr.status]} ${relativeAgeLabel(at, now)}`;
}

const normalizeLabel = (text: string) =>
  text.trim().replace(/\.$/, "").toLowerCase();

/**
 * `pr.reason` when it adds information beyond `heading`, or null when it is
 * empty or repeats the status heading (such as `"Merged"` under `"Merged 14
 * minutes ago"`, `"Ready to merge"`, or `"Draft"`).
 */
export function statusReason(
  pr: Pick<TrackedPullRequest, "status" | "reason">,
  heading: string,
): string | null {
  const reason = pr.reason?.trim() || null;
  if (!reason) return null;
  const normalized = normalizeLabel(reason);
  const normalizedHeading = normalizeLabel(heading);
  const baseHeading = normalizeLabel(STATUS_HEADING[pr.status]);
  if (
    normalized === normalizedHeading ||
    (normalized === baseHeading &&
      (normalizedHeading === baseHeading ||
        normalizedHeading.startsWith(`${baseHeading} `)))
  )
    return null;
  return reason;
}

/** Whether the last read failed, so the status shown is the last one known. */
export const isStale = (pr: Pick<TrackedPullRequest, "error">) =>
  pr.error !== null;

/**
 * An `http` or `https` address without embedded credentials, or null. Clicks
 * open nothing else: a pull request's URL comes from GitHub.
 */
export function safeExternalUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  return url.href;
}

/** Names of failing checks, capped for compact display, plus any overflow count. */
export function failingCheckNames(
  checks: readonly PullRequestCheck[],
  limit = 2,
): { names: string[]; more: number } {
  const failed = checks.filter((check) => check.state === "failed");
  return {
    names: failed.slice(0, limit).map((check) => check.name),
    more: Math.max(0, failed.length - limit),
  };
}

/** Short label for GitHub auto-merge settings, or null when off. */
export function autoMergeLabel(
  autoMerge: TrackedPullRequest["autoMerge"],
): string | null {
  if (!autoMerge) return null;
  switch (autoMerge.mergeMethod) {
    case "SQUASH":
      return "Squash when ready";
    case "REBASE":
      return "Rebase when ready";
    case "MERGE":
      return "Merge when ready";
    default:
      return "Enabled";
  }
}

/**
 * `pr.reason` when it adds information beyond `heading` and the structured
 * Checks, Review, and Conflicts rows shown beside it.
 */
export function popoverReason(
  pr: Pick<
    TrackedPullRequest,
    | "status"
    | "reason"
    | "checks"
    | "reviewDecision"
    | "mergeable"
    | "mergeStateStatus"
  >,
  heading: string,
): string | null {
  const reason = statusReason(pr, heading);
  if (!reason) return null;
  const normalized = normalizeLabel(reason);
  const review = reviewDecisionLabel(pr.reviewDecision);
  if (review && normalized === normalizeLabel(review)) return null;
  if (
    !isSettled(pr) &&
    hasMergeConflicts(pr) &&
    normalized === "merge conflicts"
  )
    return null;
  if (
    pr.status === "failing" &&
    pr.checks.some((check) => check.state === "failed") &&
    normalized.endsWith("failing")
  )
    return null;
  return reason;
}

/** `3 of 5 checks passed`, or `No checks` for a pull request without any. */
export function checkSummary(checks: readonly PullRequestCheck[]): string {
  if (checks.length === 0) return "No checks";
  const passed = checks.filter((check) => check.state === "passed").length;
  return `${passed} of ${checks.length} ${checks.length === 1 ? "check" : "checks"} passed`;
}

/**
 * The color a pull request's glyph and cue take: what can merge, what fails,
 * what runs, what merged, what asks the viewer to act, and the rest muted.
 */
export type PullRequestTone =
  "ready" | "failing" | "running" | "merged" | "attention" | "muted";

/** The tone of the status alone. */
export function statusTone(status: PullRequestStatus): PullRequestTone {
  switch (status) {
    case "ready":
    case "failing":
    case "running":
    case "merged":
      return status;
    default:
      return "muted";
  }
}

/** The status tone, or attention while the viewer owes a re-review. */
export const pullRequestTone = (pr: TrackedPullRequest): PullRequestTone =>
  needsReReview(pr) ? "attention" : statusTone(pr.status);

/**
 * Short status label for accessible names on compact pull request badges,
 * thread chips, Info rows, and Overview links when the pull request asks for
 * something or has settled: a re-review the viewer owes, conflicts, a failed
 * read, or the status. Null for a draft or one waiting on others.
 */
export function pullRequestCue(
  pr: TrackedPullRequest,
): { text: string; tone: PullRequestTone } | null {
  if (needsReReview(pr)) return { text: "Re-review", tone: "attention" };
  if (!isSettled(pr) && hasMergeConflicts(pr))
    return { text: "Conflicts", tone: "attention" };
  if (isStale(pr)) return { text: "Can’t refresh", tone: "attention" };
  switch (pr.status) {
    case "ready":
      return { text: "Ready", tone: "ready" };
    case "failing": {
      const failing = failingChecks(pr);
      return {
        text: failing > 0 ? `${failing} failing` : "Failing",
        tone: "failing",
      };
    }
    case "running":
      return { text: "Running", tone: "running" };
    case "merged":
      return { text: "Merged", tone: "merged" };
    case "closed":
      return { text: "Closed", tone: "muted" };
    default:
      return null;
  }
}

/** Why the viewer is asked to review again, as the popover says it. */
export function reReviewReason(pr: TrackedPullRequest): string | null {
  if (!needsReReview(pr)) return null;
  const viewer = pr.viewerLogin?.toLowerCase();
  return pr.reviewRequests.some((login) => login.toLowerCase() === viewer)
    ? "Your review was requested"
    : "Updated since your review";
}

/** GitHub's review decision in words; null when GitHub gives none. */
export function reviewDecisionLabel(decision: string | null): string | null {
  switch (decision) {
    case "APPROVED":
      return "Approved";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    case "REVIEW_REQUIRED":
      return "Review required";
    default:
      return null;
  }
}

/**
 * The thread's pull request a compact badge stands for: the one most worth
 * attention. A re-review the viewer owes comes first, then status order.
 */
export function primaryPullRequest<T extends TrackedPullRequest>(
  items: readonly T[],
): T | null {
  let best: T | null = null;
  for (const pr of items) {
    if (!best) {
      best = pr;
      continue;
    }
    const a = needsReReview(pr) ? 0 : 1;
    const b = needsReReview(best) ? 0 : 1;
    if (a < b || (a === b && comparePullRequests(pr, best) < 0)) best = pr;
  }
  return best;
}

/** What a sidebar thread row's pull request badge draws. */
export type ThreadPullRequestBadge = {
  readonly number: number;
  readonly shape: PullRequestShape;
  readonly tone: PullRequestTone;
  /** How many more pull requests the thread links. */
  readonly more: number;
  /** The badge in words: `Pull request 46, Ready, and 2 more`. */
  readonly label: string;
};

/**
 * Whether a merged or closed pull request's hour in the sidebar is up. Thread
 * row badges leave it out from then on; a thread's own strip and Info row
 * still show it.
 */
export const hasLeftSidebar = (
  pr: Pick<TrackedPullRequest, "status" | "expiresAt">,
  now: number,
) => isSettled(pr) && pr.expiresAt !== null && pr.expiresAt <= now;

/**
 * The badge for a thread's linked pull requests (`linked`, in link order):
 * the one most worth attention, by its glyph and number, and how many more
 * there are. Null when there are none.
 */
export function threadPullRequestBadge(
  linked: readonly TrackedPullRequest[],
): ThreadPullRequestBadge | null {
  const primary = primaryPullRequest(linked);
  if (!primary) return null;
  const more = linked.length - 1;
  const cue = pullRequestCue(primary);
  return {
    number: primary.number,
    shape: pullRequestShape(primary.status),
    tone: pullRequestTone(primary),
    more,
    label: [
      `Pull request ${primary.number}`,
      cue?.text ?? STATUS_HEADING[primary.status],
      ...(more > 0 ? [`and ${more} more`] : []),
    ].join(", "),
  };
}
