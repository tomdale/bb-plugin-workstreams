/**
 * Rules for joining the reviewer's pending GitHub review. GitHub allows one
 * pending review per reviewer, so a card submitted while one exists adds to it,
 * and submitting publishes every draft it holds. The card plans against a
 * snapshot of that review read from GitHub; these rules decide whether the
 * snapshot is whole, which approved comments it already holds, what summary
 * the joined review ends with, and whether GitHub still matches the snapshot
 * when the agent is about to post. Pure, so the card and the server agree.
 */
import type {
  ExistingPendingReview,
  PrReviewCommentTarget,
  PrReviewSession,
} from "./contracts.ts";

export type PendingDraft = NonNullable<
  ExistingPendingReview["comments"]
>[number];

/** The reviewer's latest submitted review on the pull request. */
export interface SubmittedReview {
  id: string;
  submittedAt: string;
  url: string;
  /** GitHub review state (`APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`, `DISMISSED`). */
  state?: string;
  /** Head commit OID the review was submitted against, when GitHub reports it. */
  commitOid?: string | null;
}

/** What a fresh read of the pull request's reviews returned. */
export interface ReviewContext {
  currentHeadSha?: string | null;
  /** Whether `currentHeadSha` came from a live GitHub read or the local tracker cache. */
  headSource?: "github" | "cache";
  /** The GitHub account gh read as. */
  reviewer?: { id: string; login: string };
  /** Absent when GitHub could not be read. */
  existingPendingReview?: ExistingPendingReview | null;
  /** Absent when GitHub could not be read or could not say. */
  latestSubmittedReview?: SubmittedReview | null;
}

/** Clock difference allowed between this server and GitHub. */
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * GitHub stores CRLF as sent and may drop trailing whitespace; leading
 * indentation is Markdown (an indented code block), so it stays.
 */
const normalized = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");

/** A line target's end line and start line as GitHub stores them. */
export function lineRange(
  target: Extract<PrReviewCommentTarget, { kind: "line" }>,
) {
  const { line, side, startLine, startSide = side } = target;
  if (startLine === undefined || line === startLine) return { line, side };
  return startLine < line
    ? { line, side, startLine, startSide }
    : { line: startLine, side: startSide, startLine: line, startSide: side };
}

/**
 * Whether the snapshot holds the pending review's summary and every draft.
 * Sessions stored before the reader fetched them, and pending reviews with
 * more drafts than one read returns, are partial: the card cannot show what
 * submitting would publish, so it does not submit into them.
 */
export function isPendingSnapshotComplete(
  pending: ExistingPendingReview,
): boolean {
  return (
    pending.body !== undefined &&
    pending.comments !== undefined &&
    pending.comments.length === pending.commentCount
  );
}

/**
 * Whether a draft is this comment: same file, anchor and wording. A draft on
 * an unchanged line both sides number alike matches either side; one whose
 * side GitHub's hunk does not give matches no line comment, so a comment is
 * posted again rather than silently dropped.
 */
export function isSameComment(
  draft: PendingDraft,
  comment: { target: PrReviewCommentTarget; body: string },
): boolean {
  const { target } = comment;
  if (target.kind === "review_body" || draft.path !== target.path) return false;
  if (normalized(draft.body) !== normalized(comment.body)) return false;
  if (target.kind === "file") return draft.subjectType === "FILE";
  const range = lineRange(target);
  return (
    draft.subjectType !== "FILE" &&
    draft.line === range.line &&
    (draft.startLine ?? undefined) === range.startLine &&
    (draft.side === "BOTH" || draft.side === range.side)
  );
}

/**
 * Pairs comments with the drafts that already hold them, each draft at most
 * once, in comment order. A failed submit leaves its comments in the pending
 * review, so the retry adds only the comments that have no draft.
 */
export function matchPendingDrafts(
  pending: ExistingPendingReview | null | undefined,
  comments: readonly ({
    target: PrReviewCommentTarget;
    body: string;
  } | null)[],
): (number | null)[] {
  const drafts = pending?.comments ?? [];
  const used = new Set<number>();
  return comments.map((comment) => {
    if (!comment) return null;
    const index = drafts.findIndex(
      (draft, i) => !used.has(i) && isSameComment(draft, comment),
    );
    if (index === -1) return null;
    used.add(index);
    return index;
  });
}

/**
 * The summary a joined pending review ends with. GitHub replaces a review's
 * text on submit, so the pending review's own summary is kept and the approved
 * one added after it, once: a retry whose summary already landed adds nothing.
 */
export function pendingReviewBody(
  pending: ExistingPendingReview,
  body: string,
): string {
  const kept = pending.body?.trim() ? pending.body : "";
  if (!kept) return body;
  const before = normalized(kept);
  const added = normalized(body);
  if (!added || before === added || before.endsWith(`\n\n${added}`))
    return kept;
  return `${kept}\n\n${body}`;
}

const CANNOT_READ =
  "Could not read the pull request's reviews on GitHub. Do not post; retry once the thread's machine is connected and GitHub is reachable";

/**
 * Why reopening a card after a failed submit would be unsafe, or null. The
 * retry plans against GitHub as it is now, so it needs a whole snapshot. A
 * submitted review other than the one GitHub showed when the card last opened
 * means the earlier attempt may have published even though the agent saw an
 * error; planning again would post a second review.
 */
export function retryRefusal(
  context: ReviewContext | undefined,
  session: Pick<PrReviewSession, "priorReviewId" | "updatedAt" | "reviewer">,
): string | null {
  const pending = context?.existingPendingReview;
  const latest = context?.latestSubmittedReview;
  if (pending === undefined || latest === undefined) return CANNOT_READ;
  const switched = accountSwitch(session, context);
  if (switched) return switched;
  if (pending && !isPendingSnapshotComplete(pending))
    return `Could not read every draft in the user's pending review on GitHub (it has ${pending.commentCount}). Do not post; ask the user to submit or discard it on GitHub first`;
  // Sessions opened before the card recorded the prior review compare times:
  // a session's last update is its submit.
  const published =
    session.priorReviewId !== undefined
      ? latest !== null && latest.id !== session.priorReviewId
      : latest !== null &&
        Date.parse(latest.submittedAt) >= session.updatedAt - CLOCK_SKEW_MS;
  if (published && latest)
    return `GitHub shows a review the user submitted at ${latest.submittedAt} (${latest.url}) after this card opened, so the failed attempt may have published. Do not post again; ask the user to check that review`;
  return null;
}

/**
 * Why the account gh reads as is not the one the card read as, or null. Each
 * account has its own pending and submitted reviews, so another account's
 * empty history says nothing about whether this review published.
 */
function accountSwitch(
  session: Pick<PrReviewSession, "reviewer">,
  context: ReviewContext | undefined,
): string | null {
  const was = session.reviewer;
  const now = context?.reviewer;
  if (!was || now?.id === was.id) return null;
  return `gh on the thread's machine is signed in to GitHub as ${now?.login ?? "an unknown account"}, but the card read the reviews as ${was.login}. Post nothing; switch gh back to ${was.login} (gh auth switch) and run this again`;
}

const draftKey = (d: PendingDraft) =>
  JSON.stringify([
    d.id,
    d.path,
    d.subjectType,
    d.line,
    d.startLine,
    d.side,
    d.body,
  ]);

/**
 * How GitHub differs from what the user approved, or null when it matches:
 * the pull request's head and the pending review, its summary and every
 * draft. The agent checks this right before posting.
 */
export function reviewDrift(
  session: Pick<
    PrReviewSession,
    "pullRequest" | "existingPendingReview" | "currentHeadSha" | "reviewer"
  >,
  context: ReviewContext | undefined,
): string | null {
  const pendingNow = context?.existingPendingReview;
  if (!context?.currentHeadSha || pendingNow === undefined)
    return "Could not read the pull request on GitHub. Post nothing; run this check again once the thread's machine is connected and GitHub is reachable";
  // Without the account the card read as, nothing ties a later read to the
  // reviews the user saw, or a retry to the account that posted.
  if (!session.reviewer)
    return "The card could not read GitHub when it opened. Post nothing; reopen this session with submissionError quoting this output so the card reads the pull request's reviews";
  const switched = accountSwitch(session, context);
  if (switched) return switched;
  // The card accepts an abbreviated head in either case; GitHub returns it
  // whole. The head read when the card opened pins an abbreviation.
  const requested = session.pullRequest.headSha.toLowerCase();
  const opened = session.currentHeadSha?.toLowerCase();
  const current = context.currentHeadSha.toLowerCase();
  if (
    opened?.startsWith(requested)
      ? current !== opened
      : !current.startsWith(requested)
  )
    return `The pull request's head moved to ${context.currentHeadSha}; the user approved comments on ${session.pullRequest.headSha}. Post nothing; the comments need a new review of the new head, requested without this session`;
  const reopen =
    "Post nothing; reopen this session with submissionError quoting this output so the user sees the pending review as it is now";
  const joined = session.existingPendingReview ?? null;
  if (!joined && pendingNow)
    return `The user started a pending review on GitHub after approving this one. ${reopen}`;
  if (joined && !pendingNow)
    return `The pending review the user approved joining was submitted or discarded on GitHub. ${reopen}`;
  if (!joined || !pendingNow) return null;
  const same =
    isPendingSnapshotComplete(joined) &&
    joined.nodeId === pendingNow.nodeId &&
    joined.body === pendingNow.body &&
    joined.commentCount === pendingNow.commentCount &&
    joined.comments!.map(draftKey).sort().join("\n") ===
      (pendingNow.comments ?? []).map(draftKey).sort().join("\n");
  return same
    ? null
    : `The user's pending review on GitHub differs from what the card showed: its summary or drafts changed. ${reopen}`;
}
