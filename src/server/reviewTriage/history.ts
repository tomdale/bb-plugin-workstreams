import { z } from "zod";
import {
  REVIEW_TRIAGE_DECISIONS,
  REVIEW_TRIAGE_SEVERITIES,
  reviewTriageCountsSchema,
  reviewTriagePullRequestSchema,
  reviewTriageToolResultSchema,
  type ReviewTriageSession,
  type ReviewTriageToolResult,
} from "./contracts.ts";

export const DELIVERED_REVIEW_TRIAGE_PREFIX =
  "The user completed the review triage in Workstreams:\n\n";

export const reviewTriageHistoryItemSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  severity: z.enum(REVIEW_TRIAGE_SEVERITIES),
  decision: z.enum(REVIEW_TRIAGE_DECISIONS),
  edited: z.boolean(),
  author: z.string().optional(),
  path: z.string().optional(),
  line: z.number().int().positive().optional(),
  startLine: z.number().int().positive().optional(),
  replyBody: z.string().optional(),
  originalReplyBody: z.string().optional(),
  resolveThread: z.boolean().optional(),
  feedback: z.string().optional(),
  discussionReply: z.string().optional(),
});
export type ReviewTriageHistoryItem = z.infer<
  typeof reviewTriageHistoryItemSchema
>;

export const reviewTriageHistorySchema = z.strictObject({
  kind: z.literal("review-triage"),
  status: z.enum([
    "confirmed",
    "discuss",
    "dismissed",
    "cancelled",
    "superseded",
  ]),
  session: z.string(),
  title: z.string(),
  summary: z.string().optional(),
  pullRequest: reviewTriagePullRequestSchema.optional(),
  counts: reviewTriageCountsSchema,
  items: z.array(reviewTriageHistoryItemSchema),
  at: z.number().optional(),
});
export type ReviewTriageHistory = z.infer<typeof reviewTriageHistorySchema>;

export function reviewTriageResultRecord(
  result: ReviewTriageToolResult,
  session: ReviewTriageSession | null,
  statusOverride?: ReviewTriageHistory["status"],
): ReviewTriageHistory {
  const status: ReviewTriageHistory["status"] =
    statusOverride ??
    (result.outcome === "confirm"
      ? "confirmed"
      : result.outcome === "discuss"
        ? "discuss"
        : result.outcome === "dismissed"
          ? "dismissed"
          : "cancelled");
  const byId = new Map((session?.items ?? []).map((item) => [item.id, item]));
  const items: ReviewTriageHistoryItem[] = result.items.map((entry) => {
    const stored = byId.get(entry.id);
    const location = stored?.location;
    const replyBody = entry.reply?.body ?? stored?.reply?.body;
    const resolveThread =
      entry.reply?.resolveThread ?? stored?.reply?.resolveThread;
    return {
      id: entry.id,
      title: stored?.title ?? entry.id,
      severity: stored?.severity ?? "non_blocking",
      decision: entry.decision,
      edited: entry.edited,
      ...(stored?.source?.author ? { author: stored.source.author } : {}),
      ...(location?.path ? { path: location.path } : {}),
      ...(location?.line ? { line: location.line } : {}),
      ...(location?.startLine ? { startLine: location.startLine } : {}),
      ...(replyBody ? { replyBody } : {}),
      ...(entry.originalReply?.body
        ? { originalReplyBody: entry.originalReply.body }
        : {}),
      ...(resolveThread !== undefined ? { resolveThread } : {}),
      ...(entry.feedback ? { feedback: entry.feedback } : {}),
      ...(stored?.discussionReply
        ? { discussionReply: stored.discussionReply }
        : {}),
    };
  });
  return {
    kind: "review-triage",
    status,
    session: result.session,
    title: result.title,
    ...(session?.summary ? { summary: session.summary } : {}),
    ...(result.pullRequest ? { pullRequest: result.pullRequest } : {}),
    counts: result.counts,
    items,
    at: Date.now(),
  };
}

export function deliveredReviewTriageResult(
  text: string,
): ReviewTriageToolResult | null {
  if (!text.startsWith(DELIVERED_REVIEW_TRIAGE_PREFIX)) return null;
  const raw = text.slice(DELIVERED_REVIEW_TRIAGE_PREFIX.length).trim();
  try {
    const parsed = JSON.parse(raw) as unknown;
    const checked = reviewTriageToolResultSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}
