import type {
  ReviewTriageAction,
  ReviewTriageDecision,
  ReviewTriageItemDecision,
  ReviewTriagePullRequest,
  ReviewTriageReplyDraft,
  ReviewTriageResponse,
  ReviewTriageSession,
  ReviewTriageSeverity,
  ReviewTriageStoredItem,
} from "../../server/reviewTriage/contracts.ts";
import type { ReviewTriageHistory } from "../../server/reviewTriage/history.ts";
import { safeExternalUrl } from "../pullRequests/model.ts";

export type TriageStep = { kind: "item"; id: string } | { kind: "confirm" };
export type TriageFeedbackScope = "item" | "undecided";

export interface TriageItemDraft {
  decision: ReviewTriageDecision;
  reply: ReviewTriageReplyDraft;
  feedback: string;
  feedbackScope: TriageFeedbackScope;
  restored: boolean;
}

export interface TriageDraftCounts {
  fix: number;
  reply: number;
  resolve: number;
  defer: number;
  skip: number;
  discuss: number;
  undecided: number;
}

export const SEVERITY_ORDER: readonly ReviewTriageSeverity[] = [
  "blocking",
  "non_blocking",
  "question",
];

export const SEVERITY_LABEL: Record<ReviewTriageSeverity, string> = {
  blocking: "Blocking",
  non_blocking: "Non-blocking",
  question: "Question",
};

export const ACTION_LABEL: Record<ReviewTriageAction, string> = {
  fix: "Fix",
  reply: "Post reply",
  defer: "Defer",
  skip: "Skip",
};

export const DECISION_LABEL: Record<ReviewTriageDecision, string> = {
  fix: "Fix",
  reply: "Post reply",
  defer: "Defer",
  skip: "Skip",
  discuss: "Discuss",
  undecided: "Undecided",
};

export function plural(count: number, singular: string, pluralWord?: string) {
  return `${count} ${count === 1 ? singular : (pluralWord ?? `${singular}s`)}`;
}

export function canReplyToItem(session: ReviewTriageSession): boolean {
  return Boolean(session.pullRequest);
}

export function canResolveItem(
  session: ReviewTriageSession,
  item: ReviewTriageStoredItem,
): boolean {
  return Boolean(session.pullRequest && item.source?.threadId);
}

export function isWithdrawn(
  item: ReviewTriageStoredItem,
  draft?: TriageItemDraft,
): boolean {
  return Boolean(item.withdrawn) && !draft?.restored;
}

export function normalizedReply(
  reply: ReviewTriageReplyDraft | undefined,
  allowResolve: boolean,
): ReviewTriageReplyDraft {
  return {
    body: reply?.body ?? "",
    resolveThread: Boolean(allowResolve && reply?.resolveThread),
  };
}

export function effectiveDraft(
  session: ReviewTriageSession,
  item: ReviewTriageStoredItem,
  saved?: ReviewTriageItemDecision,
): TriageItemDraft {
  const allowResolve = canResolveItem(session, item);
  const current =
    saved && (saved.revision === undefined || saved.revision === item.revision)
      ? saved
      : undefined;
  return {
    decision: current?.decision ?? (item.withdrawn ? "skip" : "undecided"),
    reply: normalizedReply(current?.reply ?? item.reply, allowResolve),
    feedback: current?.feedback ?? "",
    feedbackScope: current?.feedbackScope ?? "item",
    restored: Boolean(current?.restored),
  };
}

export function draftsFor(
  session: ReviewTriageSession,
): Record<string, TriageItemDraft> {
  const out: Record<string, TriageItemDraft> = {};
  for (const item of session.items) {
    out[item.id] = effectiveDraft(session, item, session.decisions[item.id]);
  }
  return out;
}

export function toDecisionInput(
  item: ReviewTriageStoredItem,
  draft: TriageItemDraft,
): ReviewTriageItemDecision {
  return {
    itemId: item.id,
    decision: draft.decision,
    revision: item.revision,
    ...(draft.restored ? { restored: true } : {}),
    ...(draft.reply.body.length > 0 ||
    draft.reply.resolveThread ||
    item.reply !== undefined
      ? { reply: draft.reply }
      : {}),
    ...(draft.feedback.trim().length > 0
      ? { feedback: draft.feedback, feedbackScope: draft.feedbackScope }
      : {}),
  };
}

export function isReplyEdited(
  session: ReviewTriageSession,
  item: ReviewTriageStoredItem,
  draft: TriageItemDraft,
): boolean {
  const allowResolve = canResolveItem(session, item);
  const current = normalizedReply(draft.reply, allowResolve);
  const original = normalizedReply(item.reply, allowResolve);
  return (
    current.body !== original.body ||
    current.resolveThread !== original.resolveThread
  );
}

export function replyBlockedReason(
  session: ReviewTriageSession,
  item: ReviewTriageStoredItem,
  draft: TriageItemDraft,
): string | null {
  if (!canReplyToItem(session)) {
    return "Add pull request context to post a GitHub reply.";
  }
  const allowResolve = canResolveItem(session, item);
  const hasBody = draft.reply.body.trim().length > 0;
  const willResolve = allowResolve && draft.reply.resolveThread;
  if (!hasBody && !willResolve) {
    return allowResolve
      ? "Write a reply or check Resolve thread before posting."
      : "Write a reply before posting.";
  }
  return null;
}

export function triageCounts(
  session: ReviewTriageSession,
  drafts: Readonly<Record<string, TriageItemDraft>>,
): TriageDraftCounts {
  const counts: TriageDraftCounts = {
    fix: 0,
    reply: 0,
    resolve: 0,
    defer: 0,
    skip: 0,
    discuss: 0,
    undecided: 0,
  };
  for (const item of session.items) {
    const draft = drafts[item.id] ?? effectiveDraft(session, item);
    if (isWithdrawn(item, draft)) {
      counts.skip += 1;
      continue;
    }
    switch (draft.decision) {
      case "fix":
        counts.fix += 1;
        break;
      case "reply":
        counts.reply += 1;
        if (canResolveItem(session, item) && draft.reply.resolveThread) {
          counts.resolve += 1;
        }
        break;
      case "defer":
        counts.defer += 1;
        break;
      case "skip":
        counts.skip += 1;
        break;
      case "discuss":
        counts.discuss += 1;
        break;
      case "undecided":
        counts.undecided += 1;
        break;
    }
  }
  return counts;
}

export function decidedCount(counts: TriageDraftCounts): number {
  return (
    counts.fix + counts.reply + counts.defer + counts.skip + counts.discuss
  );
}

export function firstUndecidedId(
  session: ReviewTriageSession,
  drafts: Readonly<Record<string, TriageItemDraft>>,
): string | null {
  for (const item of session.items) {
    const draft = drafts[item.id] ?? effectiveDraft(session, item);
    if (!isWithdrawn(item, draft) && draft.decision === "undecided") {
      return item.id;
    }
  }
  return null;
}

export function groupItems(
  items: readonly ReviewTriageStoredItem[],
): Array<{ severity: ReviewTriageSeverity; items: ReviewTriageStoredItem[] }> {
  return SEVERITY_ORDER.map((severity) => ({
    severity,
    items: items.filter((item) => item.severity === severity),
  })).filter((group) => group.items.length > 0);
}

export function recommendedPhrase(
  item: ReviewTriageStoredItem,
  session: ReviewTriageSession,
): string {
  if (item.recommendedAction === "reply") {
    if (canResolveItem(session, item) && item.reply?.resolveThread) {
      return "reply and resolve thread";
    }
    return "post reply";
  }
  if (item.recommendedAction === "fix") return "fix in code";
  if (item.recommendedAction === "defer") return "defer as follow-up";
  return "skip";
}

export function triageCommitUrl(
  pr: ReviewTriagePullRequest | undefined,
  sha: string,
): string | null {
  if (!pr) return null;
  const origin = safeExternalUrl(triagePrUrl(pr));
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    return `${parsed.origin}/${pr.repository}/commit/${sha}`;
  } catch {
    return null;
  }
}

export function triageSubtitleParts(
  item: ReviewTriageStoredItem,
  session: ReviewTriageSession,
): {
  severity: string;
  blockingUnfixed: boolean;
  fixedSha: string | null;
  fixedUrl: string | null;
  statusNote: string | null;
  recommended: string;
} {
  const severity = `${SEVERITY_LABEL[item.severity]}.`;
  const fixedFull = item.assessment.fixedInCommit ?? null;
  const fixedSha = fixedFull ? fixedFull.slice(0, 7) : null;
  const fixedUrl = fixedFull
    ? triageCommitUrl(session.pullRequest, fixedFull)
    : null;
  const statusParts: string[] = [];
  if (item.source?.resolved) statusParts.push("Already resolved on GitHub.");
  if (item.source?.outdated) statusParts.push("Outdated.");
  const statusNote = statusParts.length > 0 ? statusParts.join(" ") : null;
  const recommended = `Recommended: ${recommendedPhrase(item, session)}.`;
  return {
    severity,
    blockingUnfixed: item.severity === "blocking" && !fixedFull,
    fixedSha,
    fixedUrl,
    statusNote,
    recommended,
  };
}

export function recommendationBreakdown(session: ReviewTriageSession): string {
  const counts = { fix: 0, reply: 0, resolve: 0, defer: 0, skip: 0 };
  for (const item of session.items) {
    if (item.withdrawn) continue;
    counts[item.recommendedAction] += 1;
    if (
      item.recommendedAction === "reply" &&
      canResolveItem(session, item) &&
      item.reply?.resolveThread
    ) {
      counts.resolve += 1;
    }
  }
  const parts: string[] = [];
  if (counts.fix > 0) parts.push(`${counts.fix} to fix`);
  if (counts.reply > 0) {
    parts.push(
      counts.resolve > 0
        ? `${plural(counts.reply, "reply", "replies")} (${counts.resolve} resolving)`
        : plural(counts.reply, "reply", "replies"),
    );
  }
  if (counts.defer > 0) parts.push(`${counts.defer} to defer`);
  if (counts.skip > 0) parts.push(`${counts.skip} to skip`);
  if (parts.length === 0) return plural(session.items.length, "item");
  return `Recommended: ${parts.join(", ")}.`;
}

export function decisionSummary(counts: TriageDraftCounts): string {
  const parts: string[] = [];
  if (counts.fix > 0) parts.push(`${counts.fix} to fix`);
  if (counts.reply > 0) {
    parts.push(
      counts.resolve > 0
        ? `${plural(counts.reply, "reply", "replies")} (${counts.resolve} resolving)`
        : plural(counts.reply, "reply", "replies"),
    );
  }
  if (counts.defer > 0) parts.push(`${counts.defer} deferred`);
  if (counts.skip > 0) parts.push(`${counts.skip} skipped`);
  if (counts.discuss > 0) parts.push(`${counts.discuss} to discuss`);
  if (counts.undecided > 0) parts.push(`${counts.undecided} undecided`);
  return parts.length > 0 ? `${parts.join(", ")}.` : "";
}

export function openTriageLabel(
  session: ReviewTriageSession,
  counts: TriageDraftCounts,
): string {
  const total = session.items.length;
  const done = decidedCount(counts);
  if (done > 0 && done < total) {
    return `Continue (${done} of ${total})`;
  }
  if (done === total && total > 0) {
    return counts.discuss > 0 ? "Review notes" : "Review and confirm";
  }
  return session.pullRequest
    ? `Review ${plural(total, "comment")}`
    : `Triage ${plural(total, "item")}`;
}

export function confirmHasGithubWork(counts: TriageDraftCounts): boolean {
  return counts.reply > 0;
}

export function confirmLabel(counts: TriageDraftCounts): string {
  if (counts.discuss > 0) {
    return `Send ${plural(counts.discuss, "note")} to agent`;
  }
  const parts: string[] = [];
  if (counts.fix > 0) parts.push(`Fix ${counts.fix}`);
  if (counts.reply > 0) {
    parts.push(
      counts.resolve > 0
        ? `post ${plural(counts.reply, "reply", "replies")} (${counts.resolve} resolve)`
        : `post ${plural(counts.reply, "reply", "replies")}`,
    );
  }
  if (counts.defer > 0 && parts.length < 2) {
    parts.push(`defer ${counts.defer}`);
  }
  if (parts.length === 0) return "Confirm decisions";
  const joined = parts.join(" and ");
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function confirmBlockedReason(
  session: ReviewTriageSession,
  drafts: Readonly<Record<string, TriageItemDraft>>,
): string | null {
  for (const item of session.items) {
    const draft = drafts[item.id] ?? effectiveDraft(session, item);
    if (isWithdrawn(item, draft)) continue;
    if (draft.decision === "reply") {
      const reason = replyBlockedReason(session, item, draft);
      if (reason) return `${item.title}: ${reason}`;
    }
  }
  return null;
}

export function buildDiscussResponse(
  session: ReviewTriageSession,
  drafts: Readonly<Record<string, TriageItemDraft>>,
): ReviewTriageResponse {
  return {
    kind: "review-triage",
    session: session.session,
    outcome: "discuss",
    items: session.items
      .filter((item) => {
        const draft = drafts[item.id] ?? effectiveDraft(session, item);
        return !isWithdrawn(item, draft) && draft.decision === "discuss";
      })
      .map((item) => {
        const draft = drafts[item.id] ?? effectiveDraft(session, item);
        const allowResolve = canResolveItem(session, item);
        const reply = canReplyToItem(session)
          ? normalizedReply(draft.reply, allowResolve)
          : undefined;
        return {
          id: item.id,
          decision: "discuss" as const,
          edited: reply ? isReplyEdited(session, item, draft) : false,
          ...(reply && (reply.body.trim().length > 0 || reply.resolveThread)
            ? { reply }
            : {}),
          ...(draft.feedback.trim().length > 0
            ? {
                feedback: draft.feedback.trim(),
                feedbackScope: draft.feedbackScope,
              }
            : {}),
        };
      }),
  };
}

export function buildConfirmResponse(
  session: ReviewTriageSession,
  drafts: Readonly<Record<string, TriageItemDraft>>,
): ReviewTriageResponse {
  return {
    kind: "review-triage",
    session: session.session,
    outcome: "confirm",
    items: session.items.map((item) => {
      const draft = drafts[item.id] ?? effectiveDraft(session, item);
      const decision =
        isWithdrawn(item, draft) ||
        draft.decision === "undecided" ||
        draft.decision === "discuss"
          ? "skip"
          : draft.decision;
      const allowResolve = canResolveItem(session, item);
      const reply =
        decision === "reply" && canReplyToItem(session)
          ? normalizedReply(draft.reply, allowResolve)
          : undefined;
      return {
        id: item.id,
        decision,
        edited: reply ? isReplyEdited(session, item, draft) : false,
        ...(reply ? { reply } : {}),
      };
    }),
  };
}

export function triagePrLabel(pr: ReviewTriagePullRequest): string {
  return `${pr.repository}#${pr.number}`;
}

export function triagePrUrl(pr: ReviewTriagePullRequest): string {
  return pr.url ?? `https://github.com/${pr.repository}/pull/${pr.number}`;
}

export function triageGithubBlobUrl(
  pr: ReviewTriagePullRequest | undefined,
  path: string,
  line?: number,
  startLine?: number,
): string | null {
  if (!pr || !pr.headSha) return null;
  const origin = safeExternalUrl(triagePrUrl(pr));
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    const encodedPath = path
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    const hash =
      line !== undefined
        ? startLine !== undefined && startLine !== line
          ? `#L${Math.min(startLine, line)}-L${Math.max(startLine, line)}`
          : `#L${line}`
        : "";
    return `${parsed.origin}/${pr.repository}/blob/${pr.headSha}/${encodedPath}${hash}`;
  } catch {
    return null;
  }
}

export function lineRangeLabel(line?: number, startLine?: number): string {
  if (line === undefined) return "";
  if (startLine !== undefined && startLine !== line) {
    return `Lines ${Math.min(startLine, line)}-${Math.max(startLine, line)}`;
  }
  return `Line ${line}`;
}

export function firstLine(text: string): string {
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0);
  return line ?? "";
}

export function historyDisposition(record: ReviewTriageHistory): string {
  switch (record.status) {
    case "confirmed":
      return "Confirmed";
    case "discuss":
      return "Discussion requested";
    case "dismissed":
      return "Dismissed";
    case "superseded":
      return "Superseded";
    default:
      return "Cancelled";
  }
}

export function historyCountLine(record: ReviewTriageHistory): string {
  const { counts } = record;
  const parts: string[] = [];
  if (counts.fix > 0) parts.push(`${counts.fix} to fix`);
  if (counts.reply > 0) {
    parts.push(
      counts.resolve > 0
        ? `${plural(counts.reply, "reply", "replies")} (${counts.resolve} resolving)`
        : plural(counts.reply, "reply", "replies"),
    );
  }
  if (counts.defer > 0) parts.push(`${counts.defer} deferred`);
  if (counts.skip > 0) parts.push(`${counts.skip} skipped`);
  if (counts.discuss > 0) parts.push(plural(counts.discuss, "note"));
  return parts.length > 0
    ? parts.join(", ")
    : plural(record.items.length, "item");
}

export function historySignature(record: ReviewTriageHistory): string {
  return `${record.kind}:${record.session}:${record.status}:${record.items.length}`;
}
