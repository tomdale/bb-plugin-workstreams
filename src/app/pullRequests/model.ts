/**
 * What the sidebar rows and the read-only view say about a tracked pull
 * request: the sort order, the status words, durations, and which links are
 * safe to open. Pure, so a test reads every word without mounting anything.
 */
import {
  hasMergeConflicts,
  needsReReview,
  pullRequestsForThreads,
  type PullRequestCheck,
  type PullRequestReview,
  type PullRequestStatus,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import { relativeAge, relativeAgeLabel } from "../../domain/presentation.ts";

/**
 * Where a status sorts in a workstream's list: what can merge first, then what
 * needs a fix, then what is still moving, and the settled ones last.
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

/** The status as the view's heading says it. */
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

export const sortPullRequests = (items: readonly TrackedPullRequest[]) =>
  [...items].sort(comparePullRequests);

export const failingChecks = (pr: Pick<TrackedPullRequest, "checks">) =>
  pr.checks.filter((check) => check.state === "failed").length;

/** `owner/repo` without its owner: the repository name a row's second line shows. */
export const repositoryName = (repository: string) =>
  repository.split("/").at(-1) ?? repository;

/**
 * The status word on a row's second line: what the pull request needs, or
 * when a settled one merged or closed.
 */
export function statusWord(pr: TrackedPullRequest, now: number): string {
  switch (pr.status) {
    case "ready":
      return "Ready";
    case "failing": {
      const failing = failingChecks(pr);
      return failing > 0 ? `${failing} failing` : "Failing";
    }
    case "running":
      return "Running";
    case "waiting":
      return "Waiting";
    case "draft":
      return "Draft";
    case "merged":
    case "closed": {
      const verb = pr.status === "merged" ? "Merged" : "Closed";
      const at = settledAt(pr);
      if (at === null) return verb;
      const age = relativeAge(at, now);
      return age === "now" ? `${verb} just now` : `${verb} ${age} ago`;
    }
  }
}

/** The view's heading: the status, or for a settled one when it settled. */
export function statusHeading(pr: TrackedPullRequest, now: number): string {
  const at = isSettled(pr) ? settledAt(pr) : null;
  return at === null
    ? STATUS_HEADING[pr.status]
    : `${STATUS_HEADING[pr.status]} ${relativeAgeLabel(at, now)}`;
}

const sentence = (text: string) => {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

/**
 * The line under the heading: why the status is what it is, how many checks
 * passed, and for a settled pull request when it leaves the sidebar.
 */
export function statusDetail(pr: TrackedPullRequest, now: number): string {
  return [pr.reason, checkSummary(pr.checks), removalNote(pr, now)]
    .filter((part): part is string => Boolean(part?.trim()))
    .map(sentence)
    .join(" ");
}

/** Whether the last read failed, so the status shown is the last one known. */
export const isStale = (pr: Pick<TrackedPullRequest, "error">) =>
  pr.error !== null;

/** A row's accessible name: the number, title, repository, and status in words. */
export function rowLabel(pr: TrackedPullRequest, now: number): string {
  const parts = [
    `Pull request ${pr.number}`,
    pr.title,
    repositoryName(pr.repository),
    statusWord(pr, now),
  ];
  if (isStale(pr)) parts.push("can’t refresh");
  return parts.join(", ");
}

/**
 * An `http` or `https` address without embedded credentials, or null. The
 * view opens nothing else: a pull request's own fields and a check's link come
 * from GitHub and the checks' providers.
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

/** The Workstreams page's sub-path for a pull request's view. */
export const pullRequestSubPath = (id: string) =>
  `pull-request/${encodeURIComponent(id)}`;

/** `1m 08s`, `43s`, `2h 03m`: a duration in whole seconds, as a check list shows it. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  if (minutes < 60) return `${minutes}m ${rest}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/**
 * How long a check took, or has been running; null when its times are
 * unknown. A running check counts up to `now`.
 */
export function checkDuration(
  check: PullRequestCheck,
  now: number,
): string | null {
  if (!check.startedAt) return null;
  const started = Date.parse(check.startedAt);
  if (Number.isNaN(started)) return null;
  const ended = check.completedAt ? Date.parse(check.completedAt) : NaN;
  if (!Number.isNaN(ended)) return formatDuration(ended - started);
  return check.state === "running" ? formatDuration(now - started) : null;
}

const CHECK_ORDER: Readonly<Record<PullRequestCheck["state"], number>> = {
  failed: 0,
  running: 1,
  unknown: 2,
  passed: 3,
};

/** Failed checks first, then running, unknown, and passed; each in the order given. */
export const sortChecks = (checks: readonly PullRequestCheck[]) =>
  [...checks]
    .map((check, index) => ({ check, index }))
    .sort(
      (a, b) =>
        CHECK_ORDER[a.check.state] - CHECK_ORDER[b.check.state] ||
        a.index - b.index,
    )
    .map(({ check }) => check);

export const CHECK_STATE_LABEL: Readonly<
  Record<PullRequestCheck["state"], string>
> = {
  passed: "Passed",
  failed: "Failed",
  running: "Running",
  unknown: "No result",
};

/** `3 of 5 checks passed`, or `No checks` for a pull request without any. */
export function checkSummary(checks: readonly PullRequestCheck[]): string {
  if (checks.length === 0) return "No checks";
  const passed = checks.filter((check) => check.state === "passed").length;
  return `${passed} of ${checks.length} ${checks.length === 1 ? "check" : "checks"} passed`;
}

/**
 * When a settled pull request leaves the sidebar: "Leaves the sidebar in 46
 * minutes." Null once it has left, though its view still opens.
 */
export function removalNote(
  pr: TrackedPullRequest,
  now: number,
): string | null {
  if (!isSettled(pr) || pr.expiresAt === null || pr.expiresAt <= now)
    return null;
  const minutes = Math.ceil((pr.expiresAt - now) / 60_000);
  if (minutes < 60)
    return `Leaves the sidebar in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  const hours = Math.round(minutes / 60);
  return `Leaves the sidebar in ${hours} ${hours === 1 ? "hour" : "hours"}.`;
}

/**
 * The pull requests a group's threads link, once each, sorted for a list. A
 * settled one leaves an hour after it merged or closed.
 */
export const pullRequestsOf = (
  items: readonly TrackedPullRequest[],
  threadIds: Iterable<string>,
  now: number,
) => sortPullRequests(pullRequestsForThreads(items, threadIds, now));

/**
 * The color a pull request's glyph and cue take: what can merge, what fails,
 * what runs, what merged, what asks the viewer to act, and the rest muted.
 */
export type PullRequestTone =
  "ready" | "failing" | "running" | "merged" | "attention" | "muted";

/** The tone of the status alone, as the view's status glyph draws it. */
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

/** The status tone's text class, for a glyph or a word drawn in it. */
export const STATUS_TONE_CLASS: Readonly<Record<PullRequestTone, string>> = {
  ready: "text-[color:var(--ws-complete-text)]",
  failing: "text-[color:var(--ws-failed-text)]",
  running: "text-warning-text",
  merged: "text-[color:var(--ws-pr-merged)]",
  attention: "text-warning-text",
  muted: "text-muted-foreground",
};

/**
 * The short word a thread's pull request chip ends with, when the pull
 * request asks for something or has settled: a re-review the viewer owes,
 * conflicts, a failed read, or the status. Null for a draft or one waiting
 * on others, where the glyph says enough.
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

/** Why the viewer is asked to review again, as the view and hints say it. */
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

/** A review's state in words: `Approved`, `Changes requested`, … */
export function reviewStateLabel(state: string): string {
  switch (state) {
    case "APPROVED":
      return "Approved";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    case "COMMENTED":
      return "Commented";
    case "DISMISSED":
      return "Dismissed";
    case "PENDING":
      return "Pending";
    default:
      return state.charAt(0) + state.slice(1).toLowerCase().replace(/_/g, " ");
  }
}

/** Whether a review was given on a commit that is no longer the head. */
export const reviewedOlderCommit = (
  review: Pick<PullRequestReview, "commitOid">,
  pr: Pick<TrackedPullRequest, "headRefOid">,
) =>
  Boolean(
    review.commitOid && pr.headRefOid && review.commitOid !== pr.headRefOid,
  );

/** A requested reviewer as the view names it: a login, or `core team`. */
export const reviewerName = (login: string) =>
  login.startsWith("team:") ? `${login.slice(5)} team` : login;

/** `3 unresolved review threads`, or null for none. */
export function unresolvedThreadsNote(
  pr: Pick<TrackedPullRequest, "unresolvedReviewThreads">,
): string | null {
  const count = pr.unresolvedReviewThreads;
  if (count <= 0) return null;
  return `${count} unresolved review ${count === 1 ? "thread" : "threads"}`;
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
 * Whether a merged or closed pull request's hour in the sidebar is up. The
 * sidebar's lists and row badges leave it out from then on; a thread's own
 * strip, side panel, and Info row still show it.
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
