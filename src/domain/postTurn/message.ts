/**
 * The identity of the assistant message an enhanced document belongs to.
 *
 * BB names a thread's assistant message `<thread>:assistant:<key>`, where the
 * key joins the turn, the parent tool call (`root` for the thread's own turn),
 * and the provider's item id (`@bb/thread-view`'s buffered-text identity). A
 * top-level timeline row's `data-timeline-row-id` is that message id exactly;
 * a row nested under a delegation prefixes it, so an exact match finds only
 * the thread's own final message.
 *
 * This format is BB's internal one, not a public contract. The server derives
 * the id from the turn and item it read, and the app only draws beside a row
 * whose id equals it; if BB changes the format nothing matches and nothing is
 * drawn, while the original response stays as it was.
 */
import { z } from "zod";
import { itemParts, RECAP_STATES, type Recap } from "../recap.ts";
import type { EnhancedDocument } from "./document.ts";

export type AssistantMessageRef = {
  threadId: string;
  turnId: string;
  itemId: string;
};

export function assistantMessageId(ref: AssistantMessageRef): string {
  return `${ref.threadId}:assistant:kind:assistant|turn:${ref.turnId}|parent:root|item:${ref.itemId}`;
}

const ROOT_ASSISTANT_ROW =
  /^([^:|]+):assistant:kind:assistant\|turn:([^|]+)\|parent:root\|item:(.+)$/;

/** The message a top-level assistant row shows, or null for any other row. */
export function parseAssistantRowId(rowId: string): AssistantMessageRef | null {
  const match = ROOT_ASSISTANT_ROW.exec(rowId);
  return match
    ? { threadId: match[1]!, turnId: match[2]!, itemId: match[3]! }
    : null;
}

/** The workstream a document was composed under, as its header shows it. */
export const documentWorkstreamSchema = z.object({
  name: z.string().min(1).max(200),
  color: z
    .object({
      hue: z.number(),
      level: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
    })
    .nullable(),
});
export type DocumentWorkstream = z.infer<typeof documentWorkstreamSchema>;

/**
 * The turn's recap card as handed to the presentation composer so the Turn
 * Brief complements the card instead of repeating its headline, bullets,
 * links, or next actions.
 */
export const presentationRecapSchema = z
  .object({
    state: z.enum(RECAP_STATES),
    headline: z.string().min(1).max(200),
    latest: z.array(z.string().max(400)).max(10),
    review: z.array(z.string().max(400)).max(10),
    unblock: z.array(z.string().max(400)).max(10),
    links: z
      .array(
        z.object({
          title: z.string().max(200),
          location: z.string().max(2_048),
        }),
      )
      .max(10),
    next: z.array(z.string().max(240)).max(10),
  })
  .strict();
export type PresentationRecap = z.infer<typeof presentationRecapSchema>;

/** One earlier enhanced response in this thread, supplying arc context for cold reentry. */
export const presentationPriorEnhancedResponseSchema = z
  .object({
    headline: z.string().min(1).max(200),
    lead: z.string().max(400).optional(),
    label: z.string().max(60).optional(),
  })
  .strict();
export type PresentationPriorEnhancedResponse = z.infer<
  typeof presentationPriorEnhancedResponseSchema
>;

/** One tracked or task-context pull request supplied for brief orientation and PR walkthroughs. */
export const presentationPullRequestSchema = z
  .object({
    url: z.string().min(1).max(2_048),
    ref: z.string().min(1).max(160),
    title: z.string().min(1).max(200),
    summary: z.string().max(600).optional(),
    status: z.string().max(40).optional(),
    draft: z.boolean().optional(),
    role: z.string().max(40).nullable().optional(),
    author: z.string().max(100).optional(),
    baseBranch: z.string().max(160).optional(),
    headBranch: z.string().max(160).optional(),
    additions: z.number().int().min(0).optional(),
    deletions: z.number().int().min(0).optional(),
    changedFiles: z.number().int().min(0).optional(),
    files: z.array(z.string().max(200)).max(20).optional(),
  })
  .strict();
export type PresentationPullRequest = z.infer<
  typeof presentationPullRequestSchema
>;

/** Extracts a bounded plain excerpt from a PR body for brief orientation. */
export function pullRequestSummary(body: string, maxChars: number): string {
  const cleaned = body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!cleaned || cleaned.length <= maxChars) return cleaned;
  const cut = cleaned.slice(0, maxChars - 1);
  const breakAt = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  return `${(breakAt > maxChars * 0.6 ? cut.slice(0, breakAt) : cut).trimEnd()}…`;
}

/** Projects a stored `Recap` into the compact context passed to composition. */
export function toPresentationRecap(recap: Recap): PresentationRecap {
  const formatItem = (item: Recap["latest"][number]) => {
    const parts = itemParts(item);
    return parts.detail ? `${parts.text} — ${parts.detail}` : parts.text;
  };
  return {
    state: recap.state,
    headline: recap.headline,
    latest: recap.latest.map(formatItem),
    review: recap.review.map(formatItem),
    unblock: (recap.unblock ?? []).map(formatItem),
    links: recap.links.map((link) => ({
      title: link.title,
      location: link.location,
    })),
    next: recap.next.map((action) => {
      if (typeof action === "string") return action;
      return action.title === action.message
        ? action.title
        : `${action.title}: ${action.message}`;
    }),
  };
}

/**
 * Summary of an interactive form opened during the same turn so the enhanced response
 * composer knows a form renders directly beneath the brief and avoids skipping
 * or repeating the form's options verbatim.
 */
export const presentationInteractiveFormSchema = z
  .object({
    kind: z.enum([
      "question",
      "pull_request_approval",
      "pull_request_review",
      "review_triage",
    ]),
    summary: z.string().max(500),
  })
  .strict();
export type PresentationInteractiveForm = z.infer<
  typeof presentationInteractiveFormSchema
>;

/** One stored enhanced document, keyed by the message it follows. */
export type StoredPresentation = {
  messageId: string;
  threadId: string;
  turnId: string;
  workstream: DocumentWorkstream | null;
  document: EnhancedDocument;
  createdAt: number;
  /** Earlier same-turn assistant message IDs whose prose was absorbed into this document. */
  absorbedMessageIds?: readonly string[];
};

/**
 * What became of a plan document: approved, answered with one of its
 * suggested replies, or passed by a newer turn before either. A plan with no
 * outcome is open, and only an open plan offers Approve and its replies.
 */
export const planOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("approved") }),
  z.object({ kind: z.literal("replied"), message: z.string() }),
  z.object({ kind: z.literal("superseded") }),
]);
export type PlanOutcome = z.infer<typeof planOutcomeSchema>;

export const presentationIssueKindSchema = z.enum([
  "failed",
  "skipped",
  "none",
]);
export type PresentationIssueKind = z.infer<typeof presentationIssueKindSchema>;

/**
 * Recorded outcome when a finished assistant message did not produce a stored
 * enhanced response or Plan (failed, skipped before calling the model, or the model
 * chose `none`). Surfaced in debug mode beside the missing brief.
 */
export const presentationIssueSchema = z.object({
  messageId: z.string().min(1),
  turnId: z.string().min(1),
  kind: presentationIssueKindSchema,
  reason: z.string().min(1).max(600),
  traceId: z.string().min(1).nullable().optional(),
  updatedAt: z.number(),
});
export type PresentationIssue = z.infer<typeof presentationIssueSchema>;
