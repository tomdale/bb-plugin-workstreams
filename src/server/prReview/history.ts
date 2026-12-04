import { z } from "zod";
import {
  PR_REVIEW_DECISIONS,
  PR_REVIEW_DISPOSITIONS,
  PR_REVIEW_EVENTS,
  prReviewTargetSchema,
  prReviewToolResultSchema,
  type PrReviewSession,
  type PrReviewToolResult,
} from "./contracts.ts";

export const DELIVERED_PR_REVIEW_PREFIX =
  "The user answered the pull request review in Workstreams:\n\n";

export const prReviewHistoryFindingSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  disposition: z.enum(PR_REVIEW_DISPOSITIONS),
  decision: z.enum(PR_REVIEW_DECISIONS),
  edited: z.boolean(),
  path: z.string().optional(),
  line: z.number().int().positive().optional(),
  startLine: z.number().int().positive().optional(),
  targetKind: z.enum(["line", "file", "review_body"]).optional(),
  commentBody: z.string().optional(),
  originalBody: z.string().optional(),
  feedback: z.string().optional(),
  reply: z.string().optional(),
});
export type PrReviewHistoryFinding = z.infer<
  typeof prReviewHistoryFindingSchema
>;

export const prReviewHistorySchema = z.strictObject({
  kind: z.literal("pull-request-review"),
  status: z.enum([
    "submitted",
    "discuss",
    "dismissed",
    "cancelled",
    "superseded",
  ]),
  session: z.string(),
  pullRequest: prReviewTargetSchema,
  review: z
    .strictObject({
      event: z.enum(PR_REVIEW_EVENTS),
      body: z.string(),
      commitId: z.string(),
    })
    .optional(),
  findings: z.array(prReviewHistoryFindingSchema),
  summary: z.string().optional(),
  at: z.number().optional(),
});
export type PrReviewHistory = z.infer<typeof prReviewHistorySchema>;

export function prReviewResultRecord(
  result: PrReviewToolResult,
  session: PrReviewSession | null,
  statusOverride?: PrReviewHistory["status"],
): PrReviewHistory {
  const status: PrReviewHistory["status"] =
    statusOverride ??
    (result.outcome === "submit"
      ? "submitted"
      : result.outcome === "discuss"
        ? "discuss"
        : result.outcome === "dismissed"
          ? "dismissed"
          : "cancelled");
  const byId = new Map((session?.findings ?? []).map((f) => [f.id, f]));
  const findings: PrReviewHistoryFinding[] = result.findings.map((entry) => {
    const stored = byId.get(entry.id);
    const target = entry.comment?.target ?? stored?.comment.target;
    return {
      id: entry.id,
      title: stored?.title ?? entry.id,
      disposition: stored?.disposition ?? "non_blocking",
      decision: entry.decision,
      edited: entry.edited,
      ...(target && target.kind === "line"
        ? {
            path: target.path,
            line: target.line,
            ...(target.startLine ? { startLine: target.startLine } : {}),
            targetKind: "line" as const,
          }
        : target && target.kind === "file"
          ? { path: target.path, targetKind: "file" as const }
          : target && target.kind === "review_body"
            ? { targetKind: "review_body" as const }
            : {}),
      ...(entry.comment?.body
        ? { commentBody: entry.comment.body }
        : stored?.comment.body
          ? { commentBody: stored.comment.body }
          : {}),
      ...(entry.original?.body ? { originalBody: entry.original.body } : {}),
      ...(entry.feedback ? { feedback: entry.feedback } : {}),
      ...(stored?.reply ? { reply: stored.reply } : {}),
    };
  });
  return {
    kind: "pull-request-review",
    status,
    session: result.session,
    pullRequest: result.pullRequest,
    ...(result.review
      ? {
          review: {
            event: result.review.event,
            body: result.review.body,
            commitId: result.review.commitId,
          },
        }
      : {}),
    findings,
    ...(result.review?.body
      ? { summary: result.review.body }
      : session?.summary
        ? { summary: session.summary }
        : {}),
    at: Date.now(),
  };
}

export function deliveredPrReviewResult(
  text: string,
): PrReviewToolResult | null {
  if (!text.startsWith(DELIVERED_PR_REVIEW_PREFIX)) return null;
  const raw = text.slice(DELIVERED_PR_REVIEW_PREFIX.length).trim();
  try {
    const parsed = JSON.parse(raw) as unknown;
    const checked = prReviewToolResultSchema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}
