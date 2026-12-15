/**
 * What sidebar thread row badges, thread chips, Info rows, Overview links, and
 * their shared hover popover say about a tracked pull request: urgency order,
 * status words, check breakdowns, and which links are safe to open. Pure, so a
 * test reads every word without mounting anything.
 */
import type { PrWatchEvent } from "../../domain/prWatch.ts";
import { formatRelativeSchedule } from "../../domain/pullRequestDebug.ts";
import {
  hasMergeConflicts,
  needsReReview,
  type PullRequestCheck,
  type PullRequestDetail,
  type PullRequestLinkRole,
  type PullRequestLinkSource,
  type PullRequestStatus,
  type PullRequestViewerRole,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import { relativeAgeLabel } from "../../domain/presentation.ts";
import type { PrWatchSummary } from "../../server/contract.ts";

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

/** The status as a short heading says it. */
export const STATUS_HEADING: Readonly<Record<PullRequestStatus, string>> = {
  ready: "Ready to merge",
  failing: "Checks failing",
  running: "Checks running",
  waiting: "Waiting",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

/** Plain-English event labels for WatchPullRequest subscriptions. */
export const PR_WATCH_EVENT_LABEL: Readonly<Record<PrWatchEvent, string>> = {
  checks_settled: "completed checks",
  checks_failed: "failed checks",
  checks_passed: "passing checks",
  merge_conflicts: "merge conflicts",
  conflicts_resolved: "resolved conflicts",
  new_commits: "new commits",
  review_submitted: "new reviews",
  review_requested: "review requests",
  new_comments: "new comments",
  re_review_needed: "re-review needed",
  ready_to_merge: "merge readiness",
  state_changed: "PR state changes",
  any_change: "any PR change",
};

export function formatPrWatchEvents(events: readonly PrWatchEvent[]): string {
  return events.map((event) => PR_WATCH_EVENT_LABEL[event]).join(", ");
}

/** Plain-English summary of a watch's automatic thread-archiving triggers, or null when off. */
export function prWatchAutoArchiveLabel(watch: {
  archiveOnClose?: boolean;
  archiveOnTimeout?: boolean;
}): string | null {
  if (watch.archiveOnClose && watch.archiveOnTimeout) {
    return "Archives thread on close or timeout";
  }
  if (watch.archiveOnClose) return "Archives thread on close";
  if (watch.archiveOnTimeout) return "Archives thread on timeout";
  return null;
}

/** Finds the active pull request watch armed by `threadId` for `pr`, if any. */
export function activeWatchForPullRequest(
  watches: readonly PrWatchSummary[] | undefined,
  threadId: string,
  pr: Pick<TrackedPullRequest, "id" | "url">,
): PrWatchSummary | null {
  if (!watches?.length) return null;
  return (
    watches.find(
      (watch) =>
        watch.status === "active" &&
        watch.threadId === threadId &&
        (watch.prId === pr.id || watch.url === pr.url),
    ) ?? null
  );
}

/** Visual severity of an active pull request watch indicator. */
export type PullRequestWatchTone = "active" | "warning" | "error";

export function prWatchTone(
  watch: Pick<PrWatchSummary, "waitingForSpendCap" | "readError">,
): PullRequestWatchTone {
  if (watch.waitingForSpendCap) return "warning";
  if (watch.readError) return "error";
  return "active";
}

export type PullRequestWatchStatus = {
  readonly tone: PullRequestWatchTone;
  /** Short heading explaining what the watch icon means and its current state. */
  readonly heading: string;
  /** Additional status line when wake delivery or polling is degraded. */
  readonly notice: string | null;
  /** Plain-English summary of the events that will wake this thread. */
  readonly events: string;
  /** Optional watch note describing what the thread will do on wake. */
  readonly note: string | null;
  /** Automatic thread-archiving policy when enabled, or null. */
  readonly autoArchive: string | null;
  /** Short accessible phrase appended to a pull request row's screen-reader label. */
  readonly ariaLabel: string;
};

/** Countdown label until a watch expires, or null when it has no expiry. */
export function prWatchExpiresLabel(
  expiresAt: number | null,
  now: number,
): string | null {
  if (expiresAt === null) return null;
  return expiresAt <= now
    ? "Expiring soon"
    : `Expires ${formatRelativeSchedule(expiresAt, now)}`;
}

/**
 * Plain-English watch explanation for the context card tooltip and PR popover.
 * Keeps raw transport errors out of non-debug copy.
 */
export function prWatchStatus(
  watch: Pick<
    PrWatchSummary,
    | "events"
    | "note"
    | "archiveOnClose"
    | "archiveOnTimeout"
    | "waitingForSpendCap"
    | "readError"
  >,
): PullRequestWatchStatus {
  const tone = prWatchTone(watch);
  const eventsList = formatPrWatchEvents(watch.events);
  const note = watch.note?.trim() || null;
  const autoArchive = prWatchAutoArchiveLabel(watch);

  if (tone === "warning") {
    return {
      tone,
      heading: "PR watch paused by spend cap",
      notice:
        "A watched event matched; this thread will wake when the spend cap lifts.",
      events: `Watching for ${eventsList}`,
      note,
      autoArchive,
      ariaLabel: "PR watch paused by spend cap",
    };
  }
  if (tone === "error") {
    return {
      tone,
      heading: "PR watch couldn’t refresh",
      notice:
        "Couldn’t read this pull request from GitHub; retrying automatically.",
      events: `Watching for ${eventsList}`,
      note,
      autoArchive,
      ariaLabel: "PR watch couldn’t refresh",
    };
  }
  return {
    tone,
    heading: "Watching pull request",
    notice: null,
    events: `Wakes thread on ${eventsList}`,
    note,
    autoArchive,
    ariaLabel: "Watching",
  };
}

/** Plain-English description of how a thread became linked to a pull request. */
export const LINK_SOURCE_PHRASE: Readonly<
  Record<PullRequestLinkSource, string>
> = {
  explicit: "Tracked explicitly",
  prompt: "Mentioned in prompt",
  approval: "From approval card",
};

/** Plain-English label for a thread's recorded role on a pull request. */
export const LINK_ROLE_LABEL: Readonly<Record<PullRequestLinkRole, string>> = {
  author: "Author",
  review: "Review",
  related: "Related",
};

/** Plain-English label for the viewer's GitHub-derived role on a pull request. */
export const VIEWER_ROLE_LABEL: Readonly<
  Record<Exclude<PullRequestViewerRole, "other">, string>
> = {
  author: "author",
  "review-requested": "review requested",
  reviewer: "reviewer",
};

/** Plain-English label for a GitHub detail field a read could not obtain. */
export const PULL_REQUEST_DETAIL_LABEL: Readonly<
  Record<PullRequestDetail, string>
> = {
  author: "author",
  autoMerge: "auto-merge",
  reviews: "reviews",
  recentReviews: "recent reviews",
  reviewRequests: "review requests",
  reviewThreads: "review threads",
  comments: "comments",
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

/**
 * The popover's status verdict: for settled PRs, when it settled; for waiting
 * PRs, the concrete blocker (conflicts, changes requested, behind base, review
 * required) rather than generic "Waiting"; otherwise the status heading.
 */
export function statusHeading(pr: TrackedPullRequest, now: number): string {
  if (isSettled(pr)) {
    const at = settledAt(pr);
    return at === null
      ? STATUS_HEADING[pr.status]
      : `${STATUS_HEADING[pr.status]} ${relativeAgeLabel(at, now)}`;
  }
  if (pr.status === "waiting") {
    if (hasMergeConflicts(pr))
      return pr.baseRefName
        ? `Conflicts with ${pr.baseRefName}`
        : "Merge conflicts";
    if (pr.reviewDecision === "CHANGES_REQUESTED") return "Changes requested";
    if (pr.mergeStateStatus === "BEHIND")
      return pr.baseRefName ? `Behind ${pr.baseRefName}` : "Behind base";
    const reason = pr.reason?.trim();
    if (reason) return reason;
  }
  return STATUS_HEADING[pr.status];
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
 * Plain-language freshness notice when a pull request could not be refreshed,
 * using `lastSuccessAt` so the reader can judge how old the cached status is
 * without exposing raw worker or transport errors.
 */
export function staleNotice(
  pr: Pick<TrackedPullRequest, "error" | "lastSuccessAt">,
  now: number,
): string | null {
  if (!isStale(pr)) return null;
  if (pr.lastSuccessAt > 0)
    return `Couldn’t refresh; status from ${relativeAgeLabel(pr.lastSuccessAt, now)}.`;
  return "Couldn’t refresh.";
}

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
    (normalized === "merge conflicts" ||
      normalizeLabel(heading).startsWith("conflicts with "))
  )
    return null;
  if (
    pr.status === "failing" &&
    pr.checks.some((check) => check.state === "failed") &&
    normalized.endsWith("failing")
  )
    return null;
  if (
    pr.status === "running" &&
    pr.checks.some((check) => check.state === "running") &&
    normalized.endsWith("running")
  )
    return null;
  return reason;
}

/**
 * Non-zero check counts in priority order (`2 failing, 1 running, 115 passed`,
 * or `24 passed` when all pass), or `No checks` for a pull request without any.
 */
export function checkSummary(checks: readonly PullRequestCheck[]): string {
  if (checks.length === 0) return "No checks";
  let failed = 0;
  let running = 0;
  let unknown = 0;
  let passed = 0;
  for (const check of checks) {
    if (check.state === "failed") failed++;
    else if (check.state === "running") running++;
    else if (check.state === "passed") passed++;
    else unknown++;
  }
  const parts: string[] = [];
  if (failed > 0) parts.push(`${failed} failing`);
  if (running > 0) parts.push(`${running} running`);
  if (unknown > 0) parts.push(`${unknown} pending`);
  if (passed > 0) parts.push(`${passed} passed`);
  return parts.join(", ");
}

/**
 * The color a pull request's glyph and status take: what can merge, what fails,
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

/**
 * The status tone, promoted to `attention` while the viewer owes a re-review
 * or an open waiting pull request has merge conflicts, and `failing` when a
 * waiting pull request has changes requested.
 */
export function pullRequestTone(pr: TrackedPullRequest): PullRequestTone {
  if (needsReReview(pr)) return "attention";
  if (!isSettled(pr) && pr.status === "waiting") {
    if (hasMergeConflicts(pr)) return "attention";
    if (pr.reviewDecision === "CHANGES_REQUESTED") return "failing";
  }
  return statusTone(pr.status);
}

/**
 * Short status label for accessible names on compact pull request badges,
 * thread chips, Info rows, and Overview links when the pull request asks for
 * something or has settled: a re-review the viewer owes, conflicts, a failed
 * read, or the status. Null for a draft or one waiting on others.
 */
export function pullRequestCue(pr: TrackedPullRequest): string | null {
  if (needsReReview(pr)) return "Re-review";
  if (!isSettled(pr) && hasMergeConflicts(pr)) return "Conflicts";
  if (isStale(pr)) return "Can’t refresh";
  switch (pr.status) {
    case "ready":
      return "Ready";
    case "failing": {
      const failing = failingChecks(pr);
      return failing > 0 ? `${failing} failing` : "Failing";
    }
    case "running":
      return "Running";
    case "merged":
      return "Merged";
    case "closed":
      return "Closed";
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

/** Short value for the Review row, avoiding repeating the word "Review". */
export function reviewRowValue(decision: string | null): string | null {
  switch (decision) {
    case "APPROVED":
      return "Approved";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    case "REVIEW_REQUIRED":
      return "Required";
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
      cue ?? STATUS_HEADING[primary.status],
      ...(more > 0 ? [`and ${more} more`] : []),
    ].join(", "),
  };
}
