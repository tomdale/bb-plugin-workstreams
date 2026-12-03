import type {
  PrApprovalDraft,
  PrApprovalResponse,
  PrEditedField,
} from "../../server/prApproval/contracts.ts";
import type { QuestionAttachment } from "../question/question-form-state.ts";

export type PrBodyMode = "preview" | "edit" | "diff" | "evidence";

export function hasCodeEvidence(pr: PrApprovalDraft): boolean {
  return Boolean(
    (pr.commits && pr.commits.length > 0) ||
    (pr.files && pr.files.length > 0) ||
    pr.stats !== undefined,
  );
}

export function hasCodeEvidenceLists(pr: PrApprovalDraft): boolean {
  return Boolean(
    (pr.commits && pr.commits.length > 0) || (pr.files && pr.files.length > 0),
  );
}

export function codeEvidenceTabLabel(pr: PrApprovalDraft): string {
  const hasCommits = Boolean(pr.commits && pr.commits.length > 0);
  const hasFiles = Boolean(pr.files && pr.files.length > 0);
  if (hasCommits && hasFiles) return "Commits & files";
  if (hasCommits) return "Commits";
  return "Files";
}

export interface PrDraftEditState {
  title: string;
  body: string;
  draft: boolean | undefined;
  mode: PrBodyMode;
}

export type PrFeedbackScope = "current" | "stack";

export interface PrApprovalFormState {
  drafts: Record<string, PrDraftEditState>;
  /** PR ids the reviewer has opened during this review session. */
  viewed: Record<string, true>;
  requestingChanges: boolean;
  feedbackScope: PrFeedbackScope;
  feedback: string;
  attachments: QuestionAttachment[];
}

const GITHUB_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function hasUpdateDiff(pr: PrApprovalDraft): boolean {
  if (pr.action !== "update" || !pr.existing) return false;
  return (
    pr.existing.title !== pr.title ||
    pr.existing.body !== pr.body ||
    (pr.existing.draft !== undefined &&
      pr.draft !== undefined &&
      pr.existing.draft !== pr.draft)
  );
}

/** Stable fingerprint of the agent's proposals so stale drafts cannot override revised rounds. */
export function fingerprintPullRequests(
  pullRequests: readonly PrApprovalDraft[],
): string {
  const raw = pullRequests
    .map(
      (pr) =>
        `${pr.id}\0${pr.action}\0${pr.repository}\0${pr.head}\0${pr.base}\0${pr.title}\0${pr.body}\0${String(pr.draft)}`,
    )
    .join("\u001f");
  // Simple FNV-1a 32-bit hash for compact sessionStorage matching.
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

export function createInitialPrApprovalState(
  pullRequests: readonly PrApprovalDraft[],
): PrApprovalFormState {
  const drafts: Record<string, PrDraftEditState> = {};
  for (const pr of pullRequests) {
    drafts[pr.id] = {
      title: pr.title,
      body: pr.body,
      draft: pr.draft,
      mode: hasUpdateDiff(pr) ? "diff" : "preview",
    };
  }
  const firstId = pullRequests[0]?.id;
  return {
    drafts,
    viewed: firstId ? { [firstId]: true } : {},
    requestingChanges: false,
    feedbackScope: pullRequests.length > 1 ? "current" : "stack",
    feedback: "",
    attachments: [],
  };
}

export function draftStateFor(
  state: PrApprovalFormState,
  pr: PrApprovalDraft,
): PrDraftEditState {
  return (
    state.drafts[pr.id] ?? {
      title: pr.title,
      body: pr.body,
      draft: pr.draft,
      mode: hasUpdateDiff(pr) ? "diff" : "preview",
    }
  );
}

export function editedFieldsFor(
  original: PrApprovalDraft,
  current: PrDraftEditState,
): PrEditedField[] {
  const edited: PrEditedField[] = [];
  if (current.title.trim() !== original.title) edited.push("title");
  if (current.body !== original.body) edited.push("body");
  if (original.draft !== undefined && current.draft !== original.draft)
    edited.push("draft");
  return edited;
}

export function isPrEdited(
  original: PrApprovalDraft,
  current: PrDraftEditState,
): boolean {
  return editedFieldsFor(original, current).length > 0;
}

export function anyPrEdited(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): boolean {
  return pullRequests.some((pr) => isPrEdited(pr, draftStateFor(state, pr)));
}

export function editedPrCount(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): number {
  return pullRequests.filter((pr) => isPrEdited(pr, draftStateFor(state, pr)))
    .length;
}

export function viewedPrCount(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): number {
  return pullRequests.filter((pr) => state.viewed[pr.id] === true).length;
}

export function firstUnviewedPrIndex(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): number {
  return pullRequests.findIndex((pr) => state.viewed[pr.id] !== true);
}

export function allPrTitlesValid(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): boolean {
  return (
    pullRequests.length > 0 &&
    pullRequests.every((pr) => draftStateFor(state, pr).title.trim().length > 0)
  );
}

export function canSubmitChanges(state: PrApprovalFormState): boolean {
  return state.feedback.trim().length > 0 || state.attachments.length > 0;
}

/** Whether PR `index` in a same-repo stack does not chain from the previous PR's head branch. */
export function isStackChainBroken(
  pullRequests: readonly PrApprovalDraft[],
  index: number,
): boolean {
  if (index <= 0 || index >= pullRequests.length) return false;
  const prev = pullRequests[index - 1]!;
  const curr = pullRequests[index]!;
  if (prev.repository.toLowerCase() !== curr.repository.toLowerCase())
    return false;
  return curr.base !== prev.head;
}

/** Builds a GitHub compare URL for new pull requests with a standard owner/name repo slug. */
export function githubCompareUrl(pr: PrApprovalDraft): string | null {
  if (pr.action !== "create" || !GITHUB_SLUG.test(pr.repository)) return null;
  const encodeRef = (ref: string) =>
    ref
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
  return `https://github.com/${pr.repository}/compare/${encodeRef(pr.base)}...${encodeRef(pr.head)}`;
}

export function buildPrApprovalResponse(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
  decision: PrApprovalResponse["decision"],
  currentPrId?: string,
): PrApprovalResponse {
  const feedback = state.feedback.trim();
  const feedbackPrId =
    decision === "changes_requested" &&
    pullRequests.length > 1 &&
    state.feedbackScope === "current" &&
    currentPrId
      ? currentPrId
      : undefined;
  return {
    kind: "pull-request-approval",
    decision,
    pullRequests: pullRequests.map((pr) => {
      const current = draftStateFor(state, pr);
      const title = current.title.trim() || pr.title;
      return {
        id: pr.id,
        title,
        body: current.body,
        ...(pr.draft !== undefined ? { draft: current.draft ?? pr.draft } : {}),
      };
    }),
    ...(decision === "changes_requested" && feedback ? { feedback } : {}),
    ...(feedbackPrId ? { feedbackPrId } : {}),
    ...(decision === "changes_requested" && state.attachments.length > 0
      ? { attachments: state.attachments }
      : {}),
  };
}

export function serializePrApprovalState(
  state: PrApprovalFormState,
  pullRequests: readonly PrApprovalDraft[],
): string {
  return JSON.stringify({
    fingerprint: fingerprintPullRequests(pullRequests),
    state,
  });
}

export function restorePrApprovalState(
  raw: string | null,
  pullRequests: readonly PrApprovalDraft[],
): PrApprovalFormState {
  const fallback = createInitialPrApprovalState(pullRequests);
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    const envelope = parsed as Record<string, unknown>;
    const expected = fingerprintPullRequests(pullRequests);
    // Reject mismatched fingerprints so revised proposals are never clobbered by old drafts.
    if (envelope.fingerprint !== expected) return fallback;
    const record = envelope.state as Record<string, unknown> | undefined;
    if (
      !record ||
      typeof record !== "object" ||
      typeof record.requestingChanges !== "boolean" ||
      typeof record.feedback !== "string" ||
      !Array.isArray(record.attachments) ||
      !record.drafts ||
      typeof record.drafts !== "object"
    ) {
      return fallback;
    }
    const rawDrafts = record.drafts as Record<string, unknown>;
    const drafts: Record<string, PrDraftEditState> = {};
    for (const pr of pullRequests) {
      const saved = rawDrafts[pr.id];
      if (
        saved &&
        typeof saved === "object" &&
        typeof (saved as { title?: unknown }).title === "string" &&
        typeof (saved as { body?: unknown }).body === "string" &&
        ((saved as { mode?: unknown }).mode === "preview" ||
          (saved as { mode?: unknown }).mode === "edit" ||
          (saved as { mode?: unknown }).mode === "diff" ||
          (saved as { mode?: unknown }).mode === "evidence")
      ) {
        const entry = saved as {
          title: string;
          body: string;
          draft?: unknown;
          mode: PrBodyMode;
        };
        drafts[pr.id] = {
          title: entry.title,
          body: entry.body,
          draft:
            pr.draft !== undefined && typeof entry.draft === "boolean"
              ? entry.draft
              : pr.draft,
          mode: entry.mode,
        };
      } else {
        drafts[pr.id] = fallback.drafts[pr.id]!;
      }
    }
    const viewed: Record<string, true> = { ...fallback.viewed };
    if (record.viewed && typeof record.viewed === "object") {
      for (const pr of pullRequests) {
        if ((record.viewed as Record<string, unknown>)[pr.id] === true) {
          viewed[pr.id] = true;
        }
      }
    }
    const feedbackScope: PrFeedbackScope =
      record.feedbackScope === "current" || record.feedbackScope === "stack"
        ? record.feedbackScope
        : fallback.feedbackScope;
    return {
      drafts,
      viewed,
      requestingChanges: record.requestingChanges,
      feedbackScope,
      feedback: record.feedback,
      attachments: record.attachments as QuestionAttachment[],
    };
  } catch {
    return fallback;
  }
}

export function actionHeading(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): string {
  const count = pullRequests.length;
  if (count === 1) {
    const pr = pullRequests[0]!;
    const current = draftStateFor(state, pr);
    if (pr.action === "update") {
      return pr.number !== undefined
        ? `Update pull request #${pr.number}`
        : "Update pull request";
    }
    return current.draft ? "New draft pull request" : "New pull request";
  }
  const allUpdates = pullRequests.every((pr) => pr.action === "update");
  if (allUpdates) return `Review ${count} pull request updates`;
  return `Review ${count} pull requests`;
}

export function approveButtonLabel(
  pullRequests: readonly PrApprovalDraft[],
  state: PrApprovalFormState,
): string {
  const count = pullRequests.length;
  const edited = anyPrEdited(pullRequests, state);
  if (count === 1) {
    const pr = pullRequests[0]!;
    const current = draftStateFor(state, pr);
    if (pr.action === "update")
      return edited ? "Approve update with edits" : "Approve update";
    if (current.draft)
      return edited ? "Approve draft with edits" : "Approve draft PR";
    return edited ? "Approve PR with edits" : "Approve PR";
  }
  const allUpdates = pullRequests.every((pr) => pr.action === "update");
  if (allUpdates)
    return edited
      ? `Approve ${count} updates with edits`
      : `Approve ${count} updates`;
  const allDrafts = pullRequests.every(
    (pr) => draftStateFor(state, pr).draft === true,
  );
  if (allDrafts)
    return edited
      ? `Approve ${count} drafts with edits`
      : `Approve ${count} draft PRs`;
  const anyUpdates = pullRequests.some((pr) => pr.action === "update");
  const base = anyUpdates
    ? `Approve ${count} PR changes`
    : `Approve ${count} PRs`;
  return edited ? `${base} with edits` : base;
}

export function formatEditedFieldLabel(field: PrEditedField): string {
  switch (field) {
    case "title":
      return "title";
    case "body":
      return "description";
    case "draft":
      return "Ready/Draft";
  }
}
