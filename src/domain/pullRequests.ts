/**
 * Tracked pull requests: the wire shapes the server and app share, URL
 * validation, and the rules that turn GitHub's facts into one status, a poll
 * cadence, an expiry, and the viewer's relationship to the pull request.
 * Everything here is pure.
 *
 * A pull request is tracked once per URL. Threads link to it, many to many:
 * one thread can link several pull requests, and one pull request can be
 * linked from several threads. No pull request belongs to a workstream; every
 * tracked pull request is linked to at least one thread.
 */
import { z } from "zod";

export const PULL_REQUEST_STATUSES = [
  "ready",
  "failing",
  "running",
  "waiting",
  "draft",
  "merged",
  "closed",
] as const;
export const pullRequestStatusSchema = z.enum(PULL_REQUEST_STATUSES);
export type PullRequestStatus = z.infer<typeof pullRequestStatusSchema>;

export const pullRequestCheckSchema = z.object({
  id: z.string(),
  name: z.string(),
  state: z.enum(["passed", "failed", "running", "unknown"]),
  url: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type PullRequestCheck = z.infer<typeof pullRequestCheckSchema>;

/**
 * How a thread came to link a pull request: a `pr track` call, a URL in a
 * person's prompt, or a `RequestPullRequestApproval` update card.
 */
export const PULL_REQUEST_LINK_SOURCES = [
  "explicit",
  "prompt",
  "approval",
] as const;
export type PullRequestLinkSource = (typeof PULL_REQUEST_LINK_SOURCES)[number];
/** What the thread does with the pull request, when someone said. */
export const PULL_REQUEST_LINK_ROLES = ["author", "review", "related"] as const;
export type PullRequestLinkRole = (typeof PULL_REQUEST_LINK_ROLES)[number];

export const pullRequestThreadLinkSchema = z.object({
  threadId: z.string(),
  source: z.enum(PULL_REQUEST_LINK_SOURCES),
  role: z.enum(PULL_REQUEST_LINK_ROLES).nullable(),
  /** Order among the thread's own pull requests, oldest link first. */
  position: z.number(),
  createdAt: z.number(),
});
export type PullRequestThreadLink = z.infer<typeof pullRequestThreadLinkSchema>;

/** A review's latest verdict from one reviewer. */
export const pullRequestReviewSchema = z.object({
  id: z.string(),
  author: z.string().nullable(),
  /** GitHub's review state: `APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`, … */
  state: z.string(),
  submittedAt: z.string().nullable(),
  /** The head commit the review was submitted against. */
  commitOid: z.string().nullable(),
});
export type PullRequestReview = z.infer<typeof pullRequestReviewSchema>;

/** A conversation or review-thread comment, its body clipped. */
export const pullRequestCommentSchema = z.object({
  id: z.string(),
  author: z.string().nullable(),
  /** GitHub reports the author as a Bot; its login carries no `[bot]` suffix. */
  authorIsBot: z.boolean().default(false),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  body: z.string(),
});
export type PullRequestComment = z.infer<typeof pullRequestCommentSchema>;

export const pullRequestReviewThreadSchema = z.object({
  id: z.string(),
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  path: z.string().nullable(),
  line: z.number().nullable(),
  /** Every comment in the thread; `comments` holds only the latest few. */
  commentsCount: z.number(),
  comments: z.array(pullRequestCommentSchema),
});
export type PullRequestReviewThread = z.infer<
  typeof pullRequestReviewThreadSchema
>;

export const pullRequestAutoMergeSchema = z.object({
  enabledAt: z.string(),
  mergeMethod: z.string().nullable(),
});

/**
 * Detail fields a read can come back without (a token without `read:org`
 * asking for a team reviewer, say). One listed in a read's `unavailable` holds
 * an empty value that says nothing about GitHub.
 */
export const PULL_REQUEST_DETAILS = [
  "author",
  "autoMerge",
  "reviews",
  "recentReviews",
  "reviewRequests",
  "reviewThreads",
  "comments",
] as const;
export type PullRequestDetail = (typeof PULL_REQUEST_DETAILS)[number];

/**
 * The review, merge, and conversation facts GitHub gives beside the status.
 * Each has a default, so a snapshot or a machine's read from before a field
 * existed still decodes.
 */
const pullRequestDetailFields = {
  author: z.string().nullable().default(null),
  /** The login of the `gh` account that read the pull request. */
  viewerLogin: z.string().nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  headRefOid: z.string().default(""),
  mergeable: z.string().nullable().default(null),
  mergeStateStatus: z.string().nullable().default(null),
  reviewDecision: z.string().nullable().default(null),
  autoMerge: pullRequestAutoMergeSchema.nullable().default(null),
  commitsCount: z.number().default(0),
  latestCommitAt: z.string().nullable().default(null),
  /** Each reviewer's latest approval or change request. */
  reviews: z.array(pullRequestReviewSchema).default([]),
  /** The latest submitted reviews of any verdict, comments included, oldest first. */
  recentReviews: z.array(pullRequestReviewSchema).default([]),
  /** Every submitted review; `recentReviews` holds only the latest few. */
  reviewsTotal: z.number().default(0),
  /** Requested reviewers: user logins, and teams as `team:<slug>`. */
  reviewRequests: z.array(z.string()).default([]),
  reviewThreadsTotal: z.number().default(0),
  /** Unresolved threads among the latest `reviewThreads` read. */
  unresolvedReviewThreads: z.number().default(0),
  reviewThreads: z.array(pullRequestReviewThreadSchema).default([]),
  commentsTotal: z.number().default(0),
  /** The latest conversation comments, oldest first. */
  comments: z.array(pullRequestCommentSchema).default([]),
  /** Details the read could not get; see {@link PULL_REQUEST_DETAILS}. */
  unavailable: z.array(z.enum(PULL_REQUEST_DETAILS)).default([]),
};

/** The fields that carry each detail. */
const DETAIL_FIELDS: Record<PullRequestDetail, readonly string[]> = {
  author: ["author"],
  autoMerge: ["autoMerge"],
  reviews: ["reviews"],
  recentReviews: ["recentReviews", "reviewsTotal"],
  reviewRequests: ["reviewRequests"],
  reviewThreads: ["reviewThreads", "reviewThreadsTotal"],
  comments: ["comments", "commentsTotal"],
};

/**
 * Marks unavailable the details a stored row or a machine's read lacks
 * because its writer predates them: their defaults are placeholders, not
 * GitHub's answer. Apply before parsing either.
 */
export function markMissingDetails(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  const missing = PULL_REQUEST_DETAILS.filter((detail) =>
    DETAIL_FIELDS[detail].some((field) => !(field in record)),
  );
  if (!missing.length) return raw;
  const listed = Array.isArray(record.unavailable) ? record.unavailable : [];
  return { ...record, unavailable: [...new Set([...listed, ...missing])] };
}

/** What the database stores for a pull request; its links live beside it. */
export const pullRequestSnapshotSchema = z.object({
  id: z.string(),
  url: z.string(),
  hostname: z.string(),
  /** `owner/repo`. */
  repository: z.string(),
  number: z.number(),
  title: z.string(),
  body: z.string(),
  /** The machine whose `gh` login reads it. */
  hostId: z.string(),
  status: pullRequestStatusSchema,
  isDraft: z.boolean().optional(),
  /** Why the status is what it is, in a few words. */
  reason: z.string(),
  checks: z.array(pullRequestCheckSchema),
  headRefName: z.string(),
  baseRefName: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  /** When GitHub last answered for this pull request, in epoch ms. */
  lastSuccessAt: z.number(),
  /** Why the latest read failed; the rest of the row is from `lastSuccessAt`. */
  error: z.string().nullable(),
  /**
   * Epoch ms an hour after a merged or closed pull request ended, when it
   * leaves the sidebar; null while open. The row and its links stay.
   */
  expiresAt: z.number().nullable(),
  closedAt: z.string().nullable(),
  mergedAt: z.string().nullable(),
  ...pullRequestDetailFields,
});
export type PullRequestSnapshot = z.infer<typeof pullRequestSnapshotSchema>;

export const trackedPullRequestSchema = pullRequestSnapshotSchema.extend({
  /** The threads that link it, oldest link first. */
  links: z.array(pullRequestThreadLinkSchema),
});
export type TrackedPullRequest = z.infer<typeof trackedPullRequestSchema>;

/** What the machine reads from GitHub for one pull request, before it is a row. */
export const PULL_REQUEST_MAX_CHECKS = 5000;
export const pullRequestReadSchema = z.object({
  ...pullRequestDetailFields,
  number: z.number(),
  title: z.string(),
  body: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  baseRefName: z.string(),
  headRefName: z.string(),
  headRefOid: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  mergedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  mergeStateStatus: z.string().nullable(),
  mergeable: z.string().nullable(),
  reviewDecision: z.string().nullable(),
  checks: z.array(pullRequestCheckSchema).max(PULL_REQUEST_MAX_CHECKS),
});
export type PullRequestRead = z.infer<typeof pullRequestReadSchema>;

/** Why a machine could not read a pull request; none of these means it closed. */
export const PULL_REQUEST_FAILURES = [
  "gh_missing",
  "auth",
  "not_found",
  "rate_limit",
  "unavailable",
] as const;
export type PullRequestFailure = (typeof PULL_REQUEST_FAILURES)[number];

export const pullRequestLookupSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("found"),
    url: z.string(),
    pullRequest: z.preprocess(markMissingDetails, pullRequestReadSchema),
  }),
  z.object({
    outcome: z.literal("failed"),
    url: z.string(),
    failure: z.enum(PULL_REQUEST_FAILURES),
    message: z.string().max(500),
    /** How long GitHub asked a caller to wait, when it said. */
    retryAfterMs: z.number().nullable(),
  }),
]);
export type PullRequestLookup = z.infer<typeof pullRequestLookupSchema>;

/** Most pull requests one GraphQL document reads. */
export const PULL_REQUEST_BATCH_SIZE = 15;
export const PULL_REQUEST_FAST_POLL_MS = 30_000;
export const PULL_REQUEST_QUIET_POLL_MS = 5 * 60_000;
export const PULL_REQUEST_RETRY_MAX_MS = 10 * 60_000;
/**
 * How long a merged or closed pull request stays in the sidebar after GitHub
 * says it ended. Its row and thread links stay after that.
 */
export const PULL_REQUEST_TERMINAL_TTL_MS = 60 * 60_000;
/** A machine that is not connected is asked about again this often. */
export const PULL_REQUEST_OFFLINE_RECHECK_MS = 60_000;

// --- URLs -------------------------------------------------------------------

export type PullRequestTarget = {
  /** The canonical form: `https://<host>/<owner>/<repo>/pull/<number>`. */
  url: string;
  hostname: string;
  repository: string;
  number: number;
};

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PR_TAB = new Set(["files", "commits", "checks", "conflicts"]);

/**
 * Reads a full `https` pull request URL. Any DNS hostname passes (GitHub
 * Enterprise included); the machine's `gh` decides whether it has a login for
 * it. A tab (`/files`), query, or fragment is dropped. Anything else is
 * refused with a reason an agent can act on.
 */
export function parsePullRequestUrl(
  input: string,
): { ok: true; target: PullRequestTarget } | { ok: false; message: string } {
  const text = input.trim();
  const refuse = (message: string) => ({ ok: false as const, message });
  if (!text || text.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(text))
    return refuse("Give one full pull request URL.");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return refuse(
      `"${text.slice(0, 80)}" is not a URL. Use https://github.com/<owner>/<repo>/pull/<number>.`,
    );
  }
  if (url.protocol !== "https:")
    return refuse("The pull request URL must use https.");
  if (url.username || url.password)
    return refuse("The pull request URL must not contain credentials.");
  if (url.port) return refuse("The pull request URL must not name a port.");
  const hostname = url.hostname.toLowerCase();
  const labels = hostname.split(".");
  if (
    labels.length < 2 ||
    !labels.every((label) => HOST_LABEL.test(label)) ||
    /^[0-9.]+$/.test(hostname)
  )
    return refuse(`"${hostname}" is not a GitHub hostname.`);
  const path = url.pathname.endsWith("/")
    ? url.pathname.slice(0, -1)
    : url.pathname;
  const parts = path.split("/").slice(1);
  const [owner, repo, kind, rawNumber, tab, ...rest] = parts;
  if (
    !owner ||
    !repo ||
    kind !== "pull" ||
    !rawNumber ||
    rest.length > 0 ||
    (tab !== undefined && !PR_TAB.has(tab)) ||
    !NAME.test(owner) ||
    !NAME.test(repo) ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".." ||
    !/^[1-9][0-9]{0,8}$/.test(rawNumber)
  )
    return refuse(
      "Use a pull request URL like https://github.com/<owner>/<repo>/pull/<number>.",
    );
  const number = Number(rawNumber);
  return {
    ok: true,
    target: {
      url: `https://${hostname}/${owner}/${repo}/pull/${number}`,
      hostname,
      repository: `${owner}/${repo}`,
      number,
    },
  };
}

// --- Status -----------------------------------------------------------------

type StatusFacts = Pick<
  PullRequestRead,
  | "state"
  | "isDraft"
  | "checks"
  | "mergeStateStatus"
  | "reviewDecision"
  | "mergedAt"
  | "closedAt"
>;

const clip = (text: string) =>
  text.length <= 60 ? text : `${text.slice(0, 59)}…`;
const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Why an open pull request that is not ready is waiting. */
function waitingReason(facts: StatusFacts): string {
  if (facts.reviewDecision === "CHANGES_REQUESTED") return "Changes requested";
  switch (facts.mergeStateStatus) {
    case "DIRTY":
      return "Merge conflicts";
    case "BEHIND":
      return "Behind the base branch";
    case "HAS_HOOKS":
      return "Waiting on merge hooks";
    case "UNSTABLE":
      return "Checks unstable";
    case "BLOCKED":
      return facts.reviewDecision === "REVIEW_REQUIRED"
        ? "Review required"
        : "Blocked by required reviews or checks";
    default:
      return facts.reviewDecision === "REVIEW_REQUIRED"
        ? "Review required"
        : "Mergeability unavailable";
  }
}

/**
 * One status for a pull request. Merged or closed comes first, then draft
 * whatever its checks say, then failing checks, then running checks, then
 * GitHub's own verdict: `CLEAN` is ready, even for a repository with no
 * checks, and anything else is waiting on something the reason names.
 */
export function derivePullRequestStatus(facts: StatusFacts): {
  status: PullRequestStatus;
  reason: string;
} {
  if (facts.state === "MERGED") return { status: "merged", reason: "Merged" };
  if (facts.state === "CLOSED")
    return { status: "closed", reason: "Closed without merging" };
  if (facts.isDraft) return { status: "draft", reason: "Draft" };
  const failed = facts.checks.filter((c) => c.state === "failed");
  if (failed.length > 0)
    return {
      status: "failing",
      reason:
        failed.length === 1
          ? `${clip(failed[0]!.name)} failing`
          : `${plural(failed.length, "check")} failing`,
    };
  const running = facts.checks.filter((c) => c.state === "running");
  if (running.length > 0)
    return {
      status: "running",
      reason: `${plural(running.length, "check")} running`,
    };
  if (facts.mergeStateStatus === "CLEAN")
    return { status: "ready", reason: "Ready to merge" };
  return { status: "waiting", reason: waitingReason(facts) };
}

/** Whether a status ends the pull request's tracking. */
export const isTerminalStatus = (status: PullRequestStatus): boolean =>
  status === "merged" || status === "closed";

/** When a merged or closed pull request leaves the list; null while open. */
export function terminalExpiry(
  read: Pick<PullRequestRead, "state" | "mergedAt" | "closedAt">,
  now: number,
): number | null {
  if (read.state === "OPEN") return null;
  const ended = Date.parse(
    (read.state === "MERGED" ? read.mergedAt : null) ?? read.closedAt ?? "",
  );
  return (Number.isFinite(ended) ? ended : now) + PULL_REQUEST_TERMINAL_TTL_MS;
}

/** How long to wait before reading an open pull request again; null if it ended. */
export function pullRequestPollDelayMs(
  read: Pick<
    PullRequestRead,
    "state" | "checks" | "mergeStateStatus" | "mergeable"
  >,
): number | null {
  if (read.state !== "OPEN") return null;
  const pending = read.checks.some((check) => check.state === "running");
  const unknownMergeability =
    read.mergeStateStatus === null ||
    read.mergeStateStatus === "UNKNOWN" ||
    read.mergeable === null ||
    read.mergeable === "UNKNOWN";
  return pending || unknownMergeability
    ? PULL_REQUEST_FAST_POLL_MS
    : PULL_REQUEST_QUIET_POLL_MS;
}

/**
 * How long to wait after the `failures`th read in a row failed: doubling from
 * the fast cadence to a ceiling, or the wait GitHub asked for when longer.
 */
export function pullRequestRetryDelayMs(
  failures: number,
  retryAfterMs: number | null,
): number {
  const backoff = Math.min(
    PULL_REQUEST_FAST_POLL_MS * 2 ** Math.max(0, failures - 1),
    PULL_REQUEST_RETRY_MAX_MS,
  );
  return Math.max(backoff, Math.min(retryAfterMs ?? 0, 60 * 60_000));
}

/** The row a read makes, for the pull request tracked as `identity`. */
export function trackedFromRead(
  identity: Pick<
    TrackedPullRequest,
    "id" | "url" | "hostname" | "repository" | "number" | "hostId" | "links"
  >,
  read: PullRequestRead,
  now: number,
): TrackedPullRequest {
  const { status, reason } = derivePullRequestStatus(read);
  return {
    ...identity,
    title: read.title,
    body: read.body,
    status,
    isDraft: read.isDraft,
    reason,
    checks: read.checks,
    headRefName: read.headRefName,
    baseRefName: read.baseRefName,
    additions: read.additions,
    deletions: read.deletions,
    changedFiles: read.changedFiles,
    lastSuccessAt: now,
    error: null,
    expiresAt: terminalExpiry(read, now),
    closedAt: read.closedAt,
    mergedAt: read.mergedAt,
    author: read.author,
    viewerLogin: read.viewerLogin,
    updatedAt: read.updatedAt,
    headRefOid: read.headRefOid,
    mergeable: read.mergeable,
    mergeStateStatus: read.mergeStateStatus,
    reviewDecision: read.reviewDecision,
    autoMerge: read.autoMerge,
    commitsCount: read.commitsCount,
    latestCommitAt: read.latestCommitAt,
    reviews: read.reviews,
    recentReviews: read.recentReviews,
    reviewsTotal: read.reviewsTotal,
    reviewRequests: read.reviewRequests,
    reviewThreadsTotal: read.reviewThreadsTotal,
    unresolvedReviewThreads: read.unresolvedReviewThreads,
    reviewThreads: read.reviewThreads,
    commentsTotal: read.commentsTotal,
    comments: read.comments,
    unavailable: read.unavailable,
  };
}

// --- The viewer -------------------------------------------------------------

/**
 * Where the `gh` account that reads a pull request stands on it.
 * `review-requested` outranks `reviewer`: a pending request is the newer ask.
 */
export type PullRequestViewerRole =
  "author" | "review-requested" | "reviewer" | "other";

const sameLogin = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.toLowerCase() === b.toLowerCase();

type ViewerFacts = Pick<
  TrackedPullRequest,
  "viewerLogin" | "author" | "reviews" | "reviewRequests" | "links"
>;

/**
 * The viewer's role from GitHub's facts. When GitHub does not name the viewer
 * in any of them, the role a thread gave its link stands in: `author` for
 * author, and `review` as a review the viewer means to give.
 */
export function viewerRole(pr: ViewerFacts): PullRequestViewerRole {
  const viewer = pr.viewerLogin;
  if (sameLogin(viewer, pr.author)) return "author";
  if (pr.reviewRequests.some((login) => sameLogin(viewer, login)))
    return "review-requested";
  if (pr.reviews.some((review) => sameLogin(viewer, review.author)))
    return "reviewer";
  if (viewer === null || pr.author === null) {
    if (pr.links.some((link) => link.role === "author")) return "author";
  }
  if (pr.links.some((link) => link.role === "review"))
    return "review-requested";
  return "other";
}

/**
 * Whether the viewer is asked to review again: GitHub has a pending review
 * request for them, or their latest verdict requested changes on a commit
 * that is no longer the head. A merged or closed pull request needs nothing.
 */
export function needsReReview(
  pr: Pick<
    TrackedPullRequest,
    "viewerLogin" | "reviews" | "reviewRequests" | "headRefOid" | "status"
  >,
): boolean {
  const viewer = pr.viewerLogin;
  if (viewer === null || isTerminalStatus(pr.status)) return false;
  if (pr.reviewRequests.some((login) => sameLogin(viewer, login))) return true;
  const latest = pr.reviews
    .filter((review) => sameLogin(viewer, review.author))
    .sort(
      (a, b) =>
        (Date.parse(b.submittedAt ?? "") || 0) -
        (Date.parse(a.submittedAt ?? "") || 0),
    )[0];
  return (
    latest?.state === "CHANGES_REQUESTED" &&
    latest.commitOid !== null &&
    pr.headRefOid !== "" &&
    latest.commitOid !== pr.headRefOid
  );
}

/** Whether GitHub says the branch conflicts with its base. */
export const hasMergeConflicts = (
  pr: Pick<TrackedPullRequest, "mergeable" | "mergeStateStatus">,
): boolean => pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY";

export const isEndedPullRequestStatus = (status: PullRequestStatus): boolean =>
  status === "merged" || status === "closed";

/**
 * Whether `threadId` is a review-only thread whose linked pull requests have
 * all merged or closed. Authored pull requests and casual prompt/related
 * mentions on non-review threads never qualify, so Up Next drops finished
 * review threads without hiding a user's own PRs or follow-up work.
 */
export function isEndedReviewThread(
  linked: readonly TrackedPullRequest[],
  threadId: string,
  hasPendingReviewCard = false,
): boolean {
  if (linked.length === 0) return false;
  let hasReviewLink = false;
  for (const pr of linked) {
    if (!isEndedPullRequestStatus(pr.status)) return false;
    const link = pr.links.find((entry) => entry.threadId === threadId);
    if (!link) return false;
    const role = viewerRole(pr);
    if (link.role === "author" || role === "author") return false;
    if (
      link.role === "review" ||
      (link.source === "explicit" &&
        link.role !== "related" &&
        (role === "reviewer" || role === "review-requested"))
    ) {
      hasReviewLink = true;
    }
  }
  return hasReviewLink || hasPendingReviewCard;
}

const EMPTY_THREAD_IDS: readonly string[] = Object.freeze([]);

/**
 * Sorted thread ids whose linked pull requests qualify as ended review threads
 * (see {@link isEndedReviewThread}). Returning a sorted list lets app
 * selectors reuse the prior array reference via structural sharing when open
 * PR checks change without ending any review thread.
 */
export function endedReviewThreadIds(
  items: readonly TrackedPullRequest[],
  pendingReviewCardThreadIds: readonly string[] = [],
): readonly string[] {
  if (items.length === 0) return EMPTY_THREAD_IDS;
  const reviewCards = new Set(pendingReviewCardThreadIds);
  const byThreadId = new Map<string, TrackedPullRequest[]>();
  for (const pr of items) {
    for (const link of pr.links) {
      const list = byThreadId.get(link.threadId);
      if (list) {
        if (!list.some((existing) => existing.id === pr.id)) list.push(pr);
      } else {
        byThreadId.set(link.threadId, [pr]);
      }
    }
  }
  const ended: string[] = [];
  for (const [threadId, linked] of byThreadId) {
    if (isEndedReviewThread(linked, threadId, reviewCards.has(threadId))) {
      ended.push(threadId);
    }
  }
  return ended.length === 0 ? EMPTY_THREAD_IDS : ended.sort();
}

// --- Threads ----------------------------------------------------------------

export function comparePullRequestLinks<
  T extends Pick<TrackedPullRequest, "id">,
>(
  a: { readonly pr: T; readonly link: PullRequestThreadLink },
  b: { readonly pr: T; readonly link: PullRequestThreadLink },
): number {
  return (
    a.link.position - b.link.position ||
    a.link.createdAt - b.link.createdAt ||
    a.pr.id.localeCompare(b.pr.id)
  );
}

/** The pull requests a thread links, in the order it linked them. */
export function pullRequestsForThread<T extends TrackedPullRequest>(
  items: readonly T[],
  threadId: string,
): T[] {
  const linked: { pr: T; link: PullRequestThreadLink }[] = [];
  for (const pr of items) {
    const link = pr.links.find((l) => l.threadId === threadId);
    if (link) linked.push({ pr, link });
  }
  return linked.sort(comparePullRequestLinks).map(({ pr }) => pr);
}

// --- Order ------------------------------------------------------------------

const STATUS_ORDER: Record<PullRequestStatus, number> = {
  ready: 0,
  failing: 1,
  running: 2,
  waiting: 3,
  draft: 4,
  merged: 5,
  closed: 5,
};

/** Ready, failing, running, waiting, draft, then merged and closed. */
export function compareTrackedPullRequests(
  a: Pick<TrackedPullRequest, "status" | "repository" | "number" | "id">,
  b: Pick<TrackedPullRequest, "status" | "repository" | "number" | "id">,
): number {
  return (
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    a.repository.localeCompare(b.repository) ||
    a.number - b.number ||
    a.id.localeCompare(b.id)
  );
}

export function sortTrackedPullRequests<
  T extends Pick<TrackedPullRequest, "status" | "repository" | "number" | "id">,
>(items: readonly T[]): T[] {
  return [...items].sort(compareTrackedPullRequests);
}

/** Whether two rows say the same thing to a reader; `lastSuccessAt` is ignored. */
export function sameTrackedContent(
  a: TrackedPullRequest,
  b: TrackedPullRequest,
): boolean {
  // Parsing puts both in the schema's key order, whoever built them.
  const canonical = (row: TrackedPullRequest) =>
    JSON.stringify(
      trackedPullRequestSchema.parse({ ...row, lastSuccessAt: 0 }),
    );
  return canonical(a) === canonical(b);
}
