/**
 * Pure rules behind the pull request review stepper: how a finding's
 * effective decision is read from local edits and the server's saved drafts,
 * how comment anchors step across GitHub-commentable lines, how suggestion
 * blocks are built and previewed, the cross-family verification gate on
 * Request changes, and the exact response sent back to the agent.
 */
import type {
  ExistingPendingReview,
  PrReviewCode,
  PrReviewComment,
  PrReviewCommentTarget,
  PrReviewDecision,
  PrReviewDisposition,
  PrReviewEvent,
  PrReviewFindingDecision,
  PrReviewResponse,
  PrReviewResponseFinding,
  PrReviewSession,
  PrReviewSide,
  PrReviewStoredFinding,
  PrReviewTarget,
} from "../../server/prReview/contracts.ts";
import type {
  PrReviewHistory,
  PrReviewHistoryFinding,
} from "../../server/prReview/history.ts";
import {
  isPendingSnapshotComplete,
  matchPendingDrafts,
} from "../../server/prReview/pending-snapshot.ts";
import {
  clampRangeToHunk,
  hunksFromCode,
  isTargetCommentableInHunks,
} from "../../domain/prReviewAnchor.ts";
import {
  parsePullRequestUrl,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";

export type FeedbackScope = "finding" | "undecided";

/** What the reviewer has decided for one finding, as the card shows it. */
export interface FindingDraft {
  decision: PrReviewDecision;
  comment: PrReviewComment;
  feedback: string;
  feedbackScope: FeedbackScope;
  /** The finding revision this draft was made against. */
  revision: number;
  /** The reviewer restored a finding the agent withdrew. */
  restored?: boolean;
}

export type LocalDrafts = Readonly<Record<string, FindingDraft>>;

export type ReviewStep = { kind: "finding"; id: string } | { kind: "submit" };

export function shortSha(sha: string): string {
  return sha.trim().slice(0, 7);
}

export function sameTarget(
  a: PrReviewCommentTarget,
  b: PrReviewCommentTarget,
): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "review_body") return true;
  if (a.kind === "file") return a.path === (b as typeof a).path;
  const other = b as typeof a;
  return (
    a.path === other.path &&
    a.side === other.side &&
    a.line === other.line &&
    (a.startLine ?? a.line) === (other.startLine ?? other.line)
  );
}

export function sameComment(a: PrReviewComment, b: PrReviewComment): boolean {
  return a.body === b.body && sameTarget(a.target, b.target);
}

/**
 * The server's saved draft for a finding. A decision pinned to an earlier
 * revision of the finding no longer applies, so the reviewer decides the
 * revision again; a decision saved without a revision falls back to
 * comparing its save time with the revision's arrival. A body that still
 * matches the agent's previous text takes the revised one.
 */
export function serverDraft(
  session: PrReviewSession,
  finding: PrReviewStoredFinding,
): FindingDraft {
  const saved: PrReviewFindingDecision | undefined =
    session.decisions[finding.id];
  const base: FindingDraft = {
    decision: finding.withdrawn ? "skip" : "undecided",
    comment: finding.comment,
    feedback: "",
    feedbackScope: "finding",
    revision: finding.revision,
  };
  if (!saved) return base;
  const stale =
    saved.revision !== undefined
      ? saved.revision !== finding.revision
      : saved.updatedAt !== undefined && saved.updatedAt < finding.addedAt;
  if (stale) return base;
  const comment =
    saved.comment &&
    !(
      finding.previousBody !== undefined &&
      saved.comment.body === finding.previousBody
    )
      ? saved.comment
      : finding.comment;
  return {
    decision: saved.decision,
    comment,
    feedback: saved.feedback ?? "",
    feedbackScope: saved.feedbackScope ?? "finding",
    revision: finding.revision,
    ...(saved.restored === true ? { restored: true } : {}),
  };
}

/** The draft the card shows: a local edit for the current revision wins. */
export function effectiveDraft(
  local: LocalDrafts,
  session: PrReviewSession,
  finding: PrReviewStoredFinding,
): FindingDraft {
  const edit = local[finding.id];
  if (edit && edit.revision === finding.revision) return edit;
  return serverDraft(session, finding);
}

export function draftsFor(
  local: LocalDrafts,
  session: PrReviewSession,
): Record<string, FindingDraft> {
  const out: Record<string, FindingDraft> = {};
  for (const finding of session.findings)
    out[finding.id] = effectiveDraft(local, session, finding);
  return out;
}

export function isWithdrawn(
  finding: PrReviewStoredFinding,
  draft: FindingDraft,
): boolean {
  return finding.withdrawn === true && !draft.restored;
}

export function isCommentEdited(
  finding: PrReviewStoredFinding,
  draft: FindingDraft,
): boolean {
  return !sameComment(finding.comment, draft.comment);
}

/** The agent rewrote the comment after a Discuss round. */
export function isRevised(finding: PrReviewStoredFinding): boolean {
  return (
    finding.previousBody !== undefined &&
    finding.previousBody !== finding.comment.body
  );
}

export function toDecisionInput(
  findingId: string,
  draft: FindingDraft,
  finding: PrReviewStoredFinding,
  now = Date.now(),
): PrReviewFindingDecision {
  const feedback = draft.feedback.trim();
  return {
    findingId,
    decision: draft.decision,
    revision: finding.revision,
    ...(draft.restored ? { restored: true } : {}),
    ...(isCommentEdited(finding, draft) ? { comment: draft.comment } : {}),
    ...(feedback ? { feedback, feedbackScope: draft.feedbackScope } : {}),
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------

export const DISPOSITION_HEADING: Record<PrReviewDisposition, string> = {
  blocking: "Blocking",
  non_blocking: "Non-blocking",
  question: "Questions",
};

const SEVERITY: Record<PrReviewDisposition, string> = {
  blocking: "Blocking.",
  non_blocking: "Non-blocking.",
  question: "Question.",
};

/**
 * The finding's assessment as one sentence under its title, such as
 * "Blocking. Introduced in 3f9c2e1." The SHA comes back separately so the
 * card can set it in monospace.
 */
export function dispositionSentence(finding: PrReviewStoredFinding): {
  severity: string;
  origin: string | null;
  sha: string | null;
} {
  const severity = SEVERITY[finding.disposition];
  const sha = finding.originCommit ? shortSha(finding.originCommit) : null;
  switch (finding.origin) {
    case "introduced":
      return sha
        ? { severity, origin: "Introduced in", sha }
        : { severity, origin: "Introduced by this pull request.", sha: null };
    case "inherited":
      return sha
        ? { severity, origin: "Inherited from", sha }
        : { severity, origin: "Existed before this pull request.", sha: null };
    default:
      return { severity, origin: null, sha: null };
  }
}

export interface FindingGroup {
  disposition: PrReviewDisposition;
  heading: string;
  findings: PrReviewStoredFinding[];
}

export function groupFindings(
  findings: readonly PrReviewStoredFinding[],
): FindingGroup[] {
  const order: PrReviewDisposition[] = ["blocking", "non_blocking", "question"];
  return order
    .map((disposition) => ({
      disposition,
      heading: DISPOSITION_HEADING[disposition],
      findings: findings.filter((f) => f.disposition === disposition),
    }))
    .filter((group) => group.findings.length > 0);
}

export interface DispositionCount {
  disposition: PrReviewDisposition;
  count: number;
  label: string;
}

/** Non-zero finding counts in display order (blocking, non-blocking, questions). */
export function dispositionBreakdown(
  findings: readonly PrReviewStoredFinding[],
): DispositionCount[] {
  return groupFindings(findings).map((group) => ({
    disposition: group.disposition,
    count: group.findings.length,
    label:
      group.disposition === "blocking"
        ? `${group.findings.length} blocking`
        : group.disposition === "non_blocking"
          ? `${group.findings.length} non-blocking`
          : plural(group.findings.length, "question"),
  }));
}

export function decidedCount(counts: ReviewCounts): number {
  return counts.posted + counts.skipped + counts.discuss + counts.withdrawn;
}

/**
 * Concise plain-English decision summary once the reviewer has acted on at
 * least one finding, or null before any finding is decided.
 */
export function decisionSummary(counts: ReviewCounts): string | null {
  if (counts.total === 0) return null;
  const parts: string[] = [];
  if (counts.posted > 0) parts.push(`${counts.posted} approved`);
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
  if (counts.discuss > 0) parts.push(`${counts.discuss} discussing`);
  if (counts.withdrawn > 0) parts.push(`${counts.withdrawn} withdrawn`);
  if (parts.length === 0) return null;
  if (counts.undecided > 0) parts.push(`${counts.undecided} undecided`);
  return parts.join(", ");
}

/** Primary button label on the collapsed card that opens the review modal. */
export function openReviewLabel(
  counts: ReviewCounts,
  streaming: boolean,
): string {
  if (counts.total === 0) return streaming ? "Open review" : "Review & submit";
  if (counts.undecided === 0) return "Review & submit";
  if (decidedCount(counts) > 0) return "Continue review";
  return `Review ${plural(counts.total, "finding")}`;
}

/** Matches a review's target pull request against Workstreams' tracked PRs. */
export function findTrackedPullRequest(
  items: readonly TrackedPullRequest[],
  target: PrReviewTarget | null | undefined,
): TrackedPullRequest | null {
  if (!target || items.length === 0) return null;
  const repo = target.repository.trim().toLowerCase();
  const parsed = target.url ? parsePullRequestUrl(target.url) : null;
  const hostname =
    parsed && parsed.ok ? parsed.target.hostname.toLowerCase() : null;
  return (
    items.find((pr) => {
      if (pr.number !== target.number) return false;
      if (pr.repository.toLowerCase() !== repo) return false;
      if (hostname && pr.hostname.toLowerCase() !== hostname) return false;
      return true;
    }) ?? null
  );
}

export function lineRangeLabel(line: number, startLine?: number): string {
  return startLine !== undefined && startLine !== line
    ? `Lines ${Math.min(startLine, line)}–${Math.max(startLine, line)}`
    : `Line ${line}`;
}

/** `path:211` or `path:205-211`; `path` for a file comment; null for the review body. */
export function targetLocation(target: PrReviewCommentTarget): string | null {
  switch (target.kind) {
    case "line":
      return target.startLine !== undefined && target.startLine !== target.line
        ? `${target.path}:${target.startLine}-${target.line}`
        : `${target.path}:${target.line}`;
    case "file":
      return target.path;
    case "review_body":
      return null;
  }
}

const GITHUB_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function encodePath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** GitHub blob URL at the reviewed commit, anchored to a line or range. */
export function githubBlobUrl(
  pullRequest: PrReviewTarget,
  path: string,
  line?: number,
  startLine?: number,
  side: PrReviewSide = "RIGHT",
): string | null {
  if (!GITHUB_SLUG.test(pullRequest.repository)) return null;
  const parsed = pullRequest.url ? parsePullRequestUrl(pullRequest.url) : null;
  if (parsed && !parsed.ok) return null;
  const hostname = parsed?.target.hostname ?? "github.com";
  const sha =
    side === "LEFT" && pullRequest.baseSha
      ? pullRequest.baseSha
      : pullRequest.headSha;
  const anchor =
    line === undefined
      ? ""
      : startLine !== undefined && startLine !== line
        ? `#L${Math.min(startLine, line)}-L${Math.max(startLine, line)}`
        : `#L${line}`;
  return `https://${hostname}/${pullRequest.repository}/blob/${encodeURIComponent(sha.trim())}/${encodePath(path)}${anchor}`;
}

export function pullRequestLabel(pullRequest: PrReviewTarget): string {
  return `${pullRequest.repository}#${pullRequest.number}`;
}

export function pullRequestUrl(pullRequest: PrReviewTarget): string {
  if (pullRequest.url) return pullRequest.url;
  return `https://github.com/${pullRequest.repository}/pull/${pullRequest.number}`;
}

/**
 * Inline Markdown as plain text for single-line previews: code spans keep
 * their contents, emphasis markers drop, and links keep their label.
 */
export function stripInlineMarkdown(text: string): string {
  const plain = (part: string) =>
    part
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
      .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\w)/g, "$1$2")
      .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1$2")
      .replace(/\*\*/g, "");
  let out = "";
  let last = 0;
  for (const match of text.matchAll(/(`+)([\s\S]*?[^`])\1(?!`)/g)) {
    const index = match.index ?? 0;
    out += plain(text.slice(last, index)) + (match[2] ?? "").trim();
    last = index + match[0].length;
  }
  return (out + plain(text.slice(last))).replace(/`/g, "");
}

export function firstLine(text: string): string {
  const line =
    text
      .split("\n")
      .map((value) => value.trim())
      .find((value) => value.length > 0 && !value.startsWith("```")) ?? "";
  return line.replace(/^#+\s*/, "");
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------
// Anchors
// ---------------------------------------------------------------------------

/** The line target a finding falls back to when the reviewer switches to Line. */
export function defaultLineTarget(
  finding: PrReviewStoredFinding,
): Extract<PrReviewCommentTarget, { kind: "line" }> {
  if (finding.comment.target.kind === "line") return finding.comment.target;
  const { path, side, line, startLine } = finding.orientation;
  return {
    kind: "line",
    path,
    side,
    line,
    ...(startLine !== undefined && startLine !== line ? { startLine } : {}),
  };
}

/** The lines a draft's comment covers, or the finding's own lines when it isn't a line comment. */
export function anchorRange(
  finding: PrReviewStoredFinding,
  draft: FindingDraft,
): { side: PrReviewSide; start: number; end: number } {
  const target = draft.comment.target;
  const anchor = target.kind === "line" ? target : finding.orientation;
  const start = anchor.startLine ?? anchor.line;
  return {
    side: anchor.side,
    start: Math.min(start, anchor.line),
    end: Math.max(start, anchor.line),
  };
}

/** Whether GitHub accepts a line comment on every line the target spans. */
export function isCommentableTarget(
  target: Extract<PrReviewCommentTarget, { kind: "line" }>,
  commentable: readonly number[],
): boolean {
  return (
    commentable.includes(target.line) &&
    commentable.includes(target.startLine ?? target.line)
  );
}

/** The commentable line closest to `line`, preferring the earlier on a tie. */
export function nearestCommentable(
  line: number,
  commentable: readonly number[],
): number | null {
  let best: number | null = null;
  for (const candidate of commentable) {
    if (
      best === null ||
      Math.abs(candidate - line) < Math.abs(best - line) ||
      (Math.abs(candidate - line) === Math.abs(best - line) && candidate < best)
    )
      best = candidate;
  }
  return best;
}

/**
 * A loaded line or file target GitHub would reject because the diff doesn't
 * show it (or a multi-line range spans separate hunks). Code whose diff
 * couldn't be read can't say, so it never blocks.
 */
export function isTargetOutsideDiff(
  target: PrReviewCommentTarget,
  code: PrReviewCode | null,
): boolean {
  if (target.kind === "review_body" || !code || code.error) return false;
  if (target.kind === "file") {
    return code.patch !== null && code.patch.trim().length === 0;
  }
  if (code.anchor.status === "unavailable") return false;
  return !isTargetCommentableInHunks(target, hunksFromCode(code));
}

/**
 * Closest in-diff line target for an out-of-diff line anchor: preserves the
 * overlapping portion of a range when it overlaps one hunk, otherwise falls
 * back to the nearest single commentable line.
 */
export function suggestedInDiffTarget(
  target: Extract<PrReviewCommentTarget, { kind: "line" }>,
  code: PrReviewCode,
): Extract<PrReviewCommentTarget, { kind: "line" }> | null {
  const clamped = clampRangeToHunk(target, hunksFromCode(code));
  if (clamped) return clamped;
  const nearest = nearestCommentable(
    target.line,
    code.commentable[target.side],
  );
  if (nearest === null) return null;
  const { startLine: _startLine, startSide: _startSide, ...single } = target;
  return { ...single, line: nearest };
}

/** Why the reviewer can't approve this comment yet, or null when they can. */
export function approveBlockedReason(
  draft: FindingDraft,
  code: PrReviewCode | null,
): string | null {
  if (draft.comment.body.trim().length === 0)
    return "Write a comment before approving.";
  if (isTargetOutsideDiff(draft.comment.target, code)) {
    return draft.comment.target.kind === "file"
      ? "This file isn't in the diff. Add the comment to the review body."
      : "Move the comment onto a line in the diff, or comment on the file.";
  }
  return null;
}

export type AnchorMove = "up" | "down" | "extendUp" | "extendDown";

function sortedUnique(lines: readonly number[]): number[] {
  return [...new Set(lines)].sort((a, b) => a - b);
}

/**
 * Moves or extends a line anchor across GitHub-commentable lines only. `up`
 * and `down` shift the whole range; `extendUp` grows the range's start and
 * `extendDown` its end. Returns the target unchanged when no commentable
 * line lies in that direction.
 */
export function moveAnchor(
  target: Extract<PrReviewCommentTarget, { kind: "line" }>,
  commentable: readonly number[],
  move: AnchorMove,
): Extract<PrReviewCommentTarget, { kind: "line" }> {
  const lines = sortedUnique(commentable);
  if (lines.length === 0) return target;
  const end = target.line;
  const start = target.startLine ?? target.line;
  const after = (value: number) => lines.find((line) => line > value);
  const before = (value: number) =>
    [...lines].reverse().find((line) => line < value);
  const make = (
    nextStart: number,
    nextEnd: number,
  ): Extract<PrReviewCommentTarget, { kind: "line" }> => {
    const { startLine: _startLine, startSide: _startSide, ...rest } = target;
    return nextStart === nextEnd
      ? { ...rest, line: nextEnd }
      : {
          ...rest,
          line: nextEnd,
          startLine: nextStart,
          ...(target.startSide ? { startSide: target.startSide } : {}),
        };
  };
  switch (move) {
    case "extendUp": {
      const next = before(start);
      return next === undefined ? target : make(next, end);
    }
    case "extendDown": {
      const next = after(end);
      return next === undefined ? target : make(start, next);
    }
    case "up":
    case "down": {
      const width = lines.indexOf(end) - lines.indexOf(start);
      const step = move === "up" ? before(start) : after(end);
      if (step === undefined) return target;
      if (start === end || width <= 0 || !lines.includes(start)) {
        return make(step, step);
      }
      const startIndex = lines.indexOf(start) + (move === "up" ? -1 : 1);
      const nextStart = lines[startIndex];
      const nextEnd = lines[startIndex + width];
      if (nextStart === undefined || nextEnd === undefined) return target;
      return make(nextStart, nextEnd);
    }
  }
}

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

export function fileLines(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split("\n");
}

export function anchoredLines(
  text: string,
  line: number,
  startLine?: number,
): string[] {
  const lines = fileLines(text);
  const start = Math.max(1, Math.min(startLine ?? line, line));
  const end = Math.max(startLine ?? line, line);
  return lines.slice(start - 1, end);
}

/** A backtick fence longer than any backtick run in the lines it wraps. */
export function suggestionFence(lines: readonly string[]): string {
  let longest = 0;
  for (const line of lines)
    for (const run of line.match(/`+/g) ?? [])
      longest = Math.max(longest, run.length);
  return "`".repeat(Math.max(3, longest + 1));
}

/** A GitHub suggestion block prefilled with the anchored lines. */
export function suggestionBlock(lines: readonly string[]): string {
  const fence = suggestionFence(lines);
  return [`${fence}suggestion`, ...lines, fence].join("\n");
}

/** Appends a suggestion block after a blank line; returns the body and the caret offset inside the block. */
export function insertSuggestion(
  body: string,
  lines: readonly string[],
): { body: string; caret: number } {
  const trimmed = body.replace(/\s+$/, "");
  const prefix = trimmed.length > 0 ? `${trimmed}\n\n` : "";
  const block = suggestionBlock(lines);
  const next = `${prefix}${block}\n`;
  return {
    body: next,
    caret: prefix.length + `${suggestionFence(lines)}suggestion\n`.length,
  };
}

export type BodySegment =
  { kind: "markdown"; text: string } | { kind: "suggestion"; text: string };

/** Splits a comment body into Markdown and ```suggestion fenced segments. */
export function splitSuggestions(source: string): BodySegment[] {
  const body = source.replace(/\r\n?/g, "\n");
  const segments: BodySegment[] = [];
  const pattern = /^(`{3,}|~{3,})suggestion[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm;
  let last = 0;
  for (const match of body.matchAll(pattern)) {
    const index = match.index ?? 0;
    const before = body.slice(last, index);
    if (before.trim()) segments.push({ kind: "markdown", text: before });
    segments.push({
      kind: "suggestion",
      text: (match[2] ?? "").replace(/\n$/, ""),
    });
    last = index + match[0].length;
  }
  const rest = body.slice(last);
  if (rest.trim()) segments.push({ kind: "markdown", text: rest });
  return segments;
}

/** A one-hunk unified patch replacing the anchored lines with the suggestion. */
export function suggestionPatch(
  path: string,
  original: readonly string[],
  replacement: string,
  startLine: number,
): string {
  const next = replacement.length === 0 ? [] : replacement.split("\n");
  const out = [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${startLine},${original.length} +${startLine},${next.length} @@`,
    ...original.map((line) => `-${line}`),
    ...next.map((line) => `+${line}`),
  ];
  return `${out.join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// Review envelope
// ---------------------------------------------------------------------------

export interface ReviewCounts {
  total: number;
  posted: number;
  /** Posted line and file comments (review-body findings fold into the summary). */
  inline: number;
  /** Posted inline comments the existing pending review already holds, which are not added again. */
  alreadyPending: number;
  skipped: number;
  discuss: number;
  undecided: number;
  withdrawn: number;
}

export function reviewCounts(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
): ReviewCounts {
  const counts: ReviewCounts = {
    total: session.findings.length,
    posted: 0,
    inline: 0,
    alreadyPending: 0,
    skipped: 0,
    discuss: 0,
    undecided: 0,
    withdrawn: 0,
  };
  for (const finding of session.findings) {
    const draft = drafts[finding.id]!;
    if (isWithdrawn(finding, draft)) {
      counts.withdrawn += 1;
      continue;
    }
    switch (draft.decision) {
      case "post":
        counts.posted += 1;
        if (draft.comment.target.kind !== "review_body") counts.inline += 1;
        break;
      case "skip":
        counts.skipped += 1;
        break;
      case "discuss":
        counts.discuss += 1;
        break;
      default:
        counts.undecided += 1;
    }
  }
  counts.alreadyPending =
    pendingReviewView(session, drafts)?.approvedInDraft.size ?? 0;
  return counts;
}

/** What the reviewer's existing pending review holds, against the card's decisions. */
export interface PendingReviewView {
  review: ExistingPendingReview;
  /** Whether the card read the pending review's summary and every draft. */
  complete: boolean;
  /** Approved comments a draft already holds, which are not added again. */
  approvedInDraft: ReadonlySet<string>;
  /** Findings not posting whose comment a draft already holds, which still publishes. */
  skippedInDraft: ReadonlySet<string>;
  /** Drafts that hold one of the card's comments, by index. */
  matchedDrafts: ReadonlySet<number>;
}

export function pendingReviewView(
  session: Pick<PrReviewSession, "existingPendingReview" | "findings">,
  drafts: Readonly<Record<string, FindingDraft>>,
): PendingReviewView | null {
  const review = session.existingPendingReview;
  if (!review) return null;
  const posting = (finding: PrReviewStoredFinding) => {
    const draft = drafts[finding.id];
    return !!draft && !isWithdrawn(finding, draft) && draft.decision === "post";
  };
  // Approved comments claim their drafts first, as the GitHub plan does; a
  // finding left out can still match a draft nobody claimed.
  const approved = session.findings.filter(posting);
  const others = session.findings.filter((f) => !posting(f));
  const ordered = [...approved, ...others];
  const matches = matchPendingDrafts(
    review,
    ordered.map((finding) => drafts[finding.id]?.comment ?? finding.comment),
  );
  const approvedInDraft = new Set<string>();
  const skippedInDraft = new Set<string>();
  const matchedDrafts = new Set<number>();
  ordered.forEach((finding, i) => {
    const match = matches[i];
    if (match === null || match === undefined) return;
    matchedDrafts.add(match);
    (i < approved.length ? approvedInDraft : skippedInDraft).add(finding.id);
  });
  return {
    review,
    complete: isPendingSnapshotComplete(review),
    approvedInDraft,
    skippedInDraft,
    matchedDrafts,
  };
}

export function firstUndecidedId(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
  afterId?: string,
): string | null {
  const findings = session.findings;
  const start = afterId
    ? findings.findIndex((finding) => finding.id === afterId) + 1
    : 0;
  const ordered = [...findings.slice(start), ...findings.slice(0, start)];
  const match = ordered.find((finding) => {
    const draft = drafts[finding.id]!;
    return !isWithdrawn(finding, draft) && draft.decision === "undecided";
  });
  return match?.id ?? null;
}

function postedBlocking(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
): PrReviewStoredFinding[] {
  return session.findings.filter((finding) => {
    const draft = drafts[finding.id]!;
    return (
      finding.disposition === "blocking" &&
      !isWithdrawn(finding, draft) &&
      draft.decision === "post"
    );
  });
}

/**
 * Posted blocking findings with no independent verification yet. Request
 * changes waits until an independent verifier checks each one.
 */
export function unverifiedBlocking(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
): PrReviewStoredFinding[] {
  return postedBlocking(session, drafts).filter(
    (finding) => !finding.assessment.verification.verifierOutcome,
  );
}

/**
 * Posted blocking findings an independent verifier refuted. Request changes
 * cannot submit while any refuted blocking comment is still set to post.
 */
export function refutedBlocking(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
): PrReviewStoredFinding[] {
  return postedBlocking(session, drafts).filter(
    (finding) => finding.assessment.verification.verifierOutcome === "refuted",
  );
}

/**
 * Posted blocking findings an independent verifier partly confirmed. Request
 * changes can submit, with a reminder to inspect the verifier's caveats.
 */
export function partlyConfirmedBlocking(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
): PrReviewStoredFinding[] {
  return postedBlocking(session, drafts).filter(
    (finding) =>
      finding.assessment.verification.verifierOutcome === "partly_confirmed",
  );
}

export const VERIFY_NOTE =
  "Verify this finding with an independent model from a different family before I request changes.";

export const EVENT_LABEL: Record<PrReviewEvent, string> = {
  COMMENT: "Comment",
  REQUEST_CHANGES: "Request changes",
  APPROVE: "Approve",
  PENDING: "Save as pending",
};

export const EVENT_DESCRIPTION: Record<PrReviewEvent, string> = {
  COMMENT: "Post the comments without approving.",
  REQUEST_CHANGES: "Ask the author to address the comments before merging.",
  APPROVE: "Approve the pull request with these comments.",
  PENDING: "Save a draft review on GitHub that only you can see.",
};

export const EVENT_ORDER: readonly PrReviewEvent[] = [
  "COMMENT",
  "REQUEST_CHANGES",
  "APPROVE",
  "PENDING",
];

/**
 * Comments the submit button's label counts. Every event but Save as pending
 * publishes the joined pending review, so its existing draft comments are
 * published too; comments it already holds are counted once.
 */
export function submitCommentCount(
  event: PrReviewEvent,
  counts: ReviewCounts,
  session: Pick<PrReviewSession, "existingPendingReview">,
): number {
  const added = counts.inline - counts.alreadyPending;
  if (event === "PENDING") return added;
  return added + (session.existingPendingReview?.commentCount ?? 0);
}

/** The primary button's exact effect, such as "Request changes with 4 comments". */
export function submitLabel(event: PrReviewEvent, inline: number): string {
  const comments = plural(inline, "comment");
  switch (event) {
    case "COMMENT":
      return inline > 0 ? `Post ${comments}` : "Post review";
    case "REQUEST_CHANGES":
      return inline > 0
        ? `Request changes with ${comments}`
        : "Request changes";
    case "APPROVE":
      return inline > 0 ? `Approve with ${comments}` : "Approve pull request";
    case "PENDING":
      return inline > 0 ? `Save ${comments} as pending` : "Save pending review";
  }
}

export function notesLabel(count: number): string {
  return `Send ${plural(count, "note")} to agent`;
}

/** GitHub needs a body or a comment for every event but Approve. */
export function submitBlockedReason(
  event: PrReviewEvent,
  counts: ReviewCounts,
  summary: string,
  session?: Pick<PrReviewSession, "existingPendingReview">,
): string | null {
  const pending = session?.existingPendingReview;
  if (pending && !isPendingSnapshotComplete(pending))
    return "This card couldn't read all of your pending review. Submit or discard it on GitHub, or ask the agent to reopen the card.";
  if (event === "APPROVE" || event === "PENDING") return null;
  if (counts.posted > 0 || summary.trim().length > 0) return null;
  if (pending && (pending.commentCount > 0 || pending.body?.trim()))
    return null;
  return "Approve a comment or write a summary first.";
}

function responseFinding(
  finding: PrReviewStoredFinding,
  draft: FindingDraft,
  decision: PrReviewResponseFinding["decision"],
): PrReviewResponseFinding {
  const feedback = draft.feedback.trim();
  return {
    id: finding.id,
    decision,
    edited: isCommentEdited(finding, draft),
    ...(decision === "post" ? { comment: draft.comment } : {}),
    ...(decision === "discuss" && feedback
      ? { feedback, feedbackScope: draft.feedbackScope }
      : {}),
  };
}

export interface EnvelopeState {
  event: PrReviewEvent;
  summary: string;
  pendingReviewStrategy?: "append" | "separate";
}

/** Submits the review: undecided and withdrawn findings are skipped. */
export function buildSubmitResponse(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
  envelope: EnvelopeState,
): PrReviewResponse {
  return {
    kind: "pull-request-review",
    session: session.session,
    outcome: "submit",
    findings: session.findings.map((finding) => {
      const draft = drafts[finding.id]!;
      const decision =
        !isWithdrawn(finding, draft) && draft.decision === "post"
          ? "post"
          : "skip";
      return responseFinding(finding, draft, decision);
    }),
    review: {
      event: envelope.event,
      body: envelope.summary,
      // GitHub allows one pending review per reviewer, so approved comments
      // always join an existing one.
      ...(session.existingPendingReview
        ? { pendingReviewStrategy: "append" as const }
        : {}),
    },
  };
}

/**
 * Sends Discuss notes back to the agent. Every decided finding rides along
 * so the agent's next round keeps those decisions; undecided ones stay open.
 */
export function buildDiscussResponse(
  session: PrReviewSession,
  drafts: Readonly<Record<string, FindingDraft>>,
): PrReviewResponse {
  const findings: PrReviewResponseFinding[] = [];
  for (const finding of session.findings) {
    const draft = drafts[finding.id]!;
    if (draft.decision === "undecided") continue;
    if (isWithdrawn(finding, draft)) continue;
    findings.push(responseFinding(finding, draft, draft.decision));
  }
  return {
    kind: "pull-request-review",
    session: session.session,
    outcome: "discuss",
    findings,
  };
}

// ---------------------------------------------------------------------------
// History receipts
// ---------------------------------------------------------------------------

export function historyDisposition(record: PrReviewHistory): string {
  switch (record.status) {
    case "submitted":
      switch (record.review?.event) {
        case "REQUEST_CHANGES":
          return "Requested changes";
        case "APPROVE":
          return "Approved";
        case "PENDING":
          return "Saved as pending";
        default:
          return "Commented";
      }
    case "discuss": {
      const notes = record.findings.filter((f) => f.decision === "discuss");
      return `Sent ${plural(notes.length, "note")}`;
    }
    case "dismissed":
      return "Dismissed";
    case "cancelled":
      return "Cancelled";
    case "superseded":
      return "Superseded";
  }
}

export function historyCountLine(record: PrReviewHistory): string {
  const posted = record.findings.filter((f) => f.decision === "post");
  const skipped = record.findings.filter((f) => f.decision === "skip");
  const notes = record.findings.filter((f) => f.decision === "discuss");
  const sha = record.review?.commitId ?? record.pullRequest.headSha;
  const parts: string[] = [];
  if (record.status === "submitted") {
    const verb = record.review?.event === "PENDING" ? "saved" : "posted";
    parts.push(
      posted.length > 0
        ? `${plural(posted.length, "comment")} ${verb} at ${shortSha(sha)}.`
        : `Review ${verb} at ${shortSha(sha)}.`,
    );
  } else if (record.status === "discuss") {
    parts.push(`${plural(notes.length, "note")} sent to the agent.`);
    if (posted.length > 0)
      parts.push(`${plural(posted.length, "comment")} approved so far.`);
  } else if (record.findings.length > 0) {
    parts.push(`${plural(record.findings.length, "finding")} not posted.`);
  }
  if (record.status === "submitted" && skipped.length > 0)
    parts.push(`${plural(skipped.length, "finding")} skipped.`);
  return parts.join(" ");
}

export function historyLocation(
  finding: PrReviewHistoryFinding,
): string | null {
  if (finding.targetKind === "review_body") return null;
  if (!finding.path) return null;
  if (finding.line === undefined) return finding.path;
  return finding.startLine !== undefined && finding.startLine !== finding.line
    ? `${finding.path}:${finding.startLine}-${finding.line}`
    : `${finding.path}:${finding.line}`;
}

export interface PriorReviewNotice {
  /** Whether the prior review was submitted against the same head commit. */
  sameCommit: boolean;
  /** Plain-English summary shown in the card header and Submit step. */
  message: string;
  /** GitHub URL of the prior submitted review. */
  url: string;
}

function sameCommitSha(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || !right) return false;
  return left.startsWith(right) || right.startsWith(left);
}

/** Describes the reviewer's latest submitted GitHub review on this PR, if any. */
export function priorReviewNotice(
  session: Pick<PrReviewSession, "priorReview" | "pullRequest">,
): PriorReviewNotice | null {
  const prior = session.priorReview;
  if (!prior) return null;
  const commit = prior.commitOid ? shortSha(prior.commitOid) : null;
  const sameCommit =
    prior.commitOid != null &&
    sameCommitSha(prior.commitOid, session.pullRequest.headSha);
  if (sameCommit) {
    const action =
      prior.state === "APPROVED"
        ? "approved"
        : prior.state === "CHANGES_REQUESTED"
          ? "requested changes on"
          : prior.state === "COMMENTED"
            ? "commented on"
            : prior.state === "DISMISSED"
              ? "had a review dismissed on"
              : "reviewed";
    return {
      sameCommit: true,
      message: `You already ${action} this commit (${commit}).`,
      url: prior.url,
    };
  }
  const label =
    prior.state === "APPROVED"
      ? "approved review"
      : prior.state === "CHANGES_REQUESTED"
        ? "change request"
        : prior.state === "COMMENTED"
          ? "commented review"
          : prior.state === "DISMISSED"
            ? "dismissed review"
            : "previous review";
  return {
    sameCommit: false,
    message: commit
      ? `Follow-up to your ${label} on ${commit}.`
      : `Follow-up to your ${label}.`,
    url: prior.url,
  };
}

/**
 * Identifies one receipt across the timeline renderer and the delivered
 * message overlay, so the overlay can hide its duplicate.
 */
export function historySignature(record: PrReviewHistory): string {
  return JSON.stringify({
    session: record.session,
    status: record.status,
    event: record.review?.event ?? null,
    findings: record.findings.map((f) => [f.id, f.decision]),
  });
}
