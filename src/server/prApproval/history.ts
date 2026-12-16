import { z } from "zod";
import {
  prApprovalPayloadSchema,
  prApprovalToolResultSchema,
  type PrApprovalDraft,
  type PrApprovalPayload,
  type PrApprovalToolResult,
} from "./contracts.ts";

export const prApprovalHistorySchema = z.object({
  kind: z.literal("pull-request-approval"),
  id: z.string(),
  at: z.number().nullable(),
  status: z.enum(["answered", "dismissed", "superseded", "pending", "unknown"]),
  payload: prApprovalPayloadSchema,
  result: prApprovalToolResultSchema.nullable(),
});
export type PrApprovalHistory = z.infer<typeof prApprovalHistorySchema>;

export const DELIVERED_PR_APPROVAL_PREFIX =
  "Your earlier RequestPullRequestApproval tool call has finished. Its result:";

/** Rebuilds the proposed payload from a saved tool result (for recovered/retained rows). */
export function payloadFromPrApprovalResult(
  result: PrApprovalToolResult,
): PrApprovalPayload {
  return {
    kind: "pull-request-approval",
    ...(result.summary !== undefined ? { summary: result.summary } : {}),
    pullRequests: result.pullRequests.map((pr, index): PrApprovalDraft => {
      const originalDraft =
        pr.original && "draft" in pr.original ? pr.original.draft : pr.draft;
      return {
        id: pr.id ?? `pr${index}`,
        action: pr.action,
        repository: pr.repository,
        head: pr.head,
        base: pr.base,
        title: pr.original?.title ?? pr.title,
        body: pr.original?.body ?? pr.body,
        ...(originalDraft !== undefined ? { draft: originalDraft } : {}),
        ...(pr.number !== undefined ? { number: pr.number } : {}),
        ...(pr.url !== undefined ? { url: pr.url } : {}),
      };
    }),
  };
}

export function prApprovalResultRecordFromParsed(
  parsed: PrApprovalToolResult,
  id: string,
  at: number | null,
): PrApprovalHistory {
  return {
    kind: "pull-request-approval",
    id,
    at,
    status: "answered",
    payload: payloadFromPrApprovalResult(parsed),
    result: parsed,
  };
}

export function prApprovalResultRecord(
  value: unknown,
  id: string,
  at: number | null,
): PrApprovalHistory | null {
  const parsed = prApprovalToolResultSchema.safeParse(value);
  if (!parsed.success) return null;
  return prApprovalResultRecordFromParsed(parsed.data, id, at);
}

export function deliveredPrApprovalResult(
  text: string,
): PrApprovalToolResult | null {
  if (!text.startsWith(DELIVERED_PR_APPROVAL_PREFIX)) return null;
  const raw = text.slice(DELIVERED_PR_APPROVAL_PREFIX.length);
  try {
    const parsed = prApprovalToolResultSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
