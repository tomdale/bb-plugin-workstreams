import { z } from "zod";

export const REVIEW_TRIAGE_RENDERER_ID = "review-triage";
export const REVIEW_TRIAGE_TOOL_NAME = "RequestReviewTriage";

export const MAX_REVIEW_TRIAGE_ITEMS = 25;
export const MAX_TRIAGE_TITLE_LENGTH = 180;
export const MAX_TRIAGE_SUMMARY_LENGTH = 2000;
export const MAX_TRIAGE_RATIONALE_LENGTH = 2000;
export const MAX_TRIAGE_SOURCE_BODY_LENGTH = 65_536;
export const MAX_TRIAGE_REPLY_BODY_LENGTH = 65_536;
export const MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH = 4096;
export const MAX_TRIAGE_AGENT_REPLY_LENGTH = 4000;

const nonBlank = (value: string) => value.trim().length > 0;
const HEX_SHA = /^[0-9a-f]{7,40}$/i;
const REPO_SLUG = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const REVIEW_TRIAGE_SEVERITIES = [
  "blocking",
  "non_blocking",
  "question",
] as const;
export type ReviewTriageSeverity = (typeof REVIEW_TRIAGE_SEVERITIES)[number];

export const REVIEW_TRIAGE_SIDES = ["RIGHT", "LEFT"] as const;
export type ReviewTriageSide = (typeof REVIEW_TRIAGE_SIDES)[number];

export const REVIEW_TRIAGE_ACTIONS = ["fix", "reply", "defer", "skip"] as const;
export type ReviewTriageAction = (typeof REVIEW_TRIAGE_ACTIONS)[number];

export const REVIEW_TRIAGE_DECISIONS = [
  "fix",
  "reply",
  "defer",
  "skip",
  "discuss",
  "undecided",
] as const;
export type ReviewTriageDecision = (typeof REVIEW_TRIAGE_DECISIONS)[number];

export const reviewTriagePullRequestSchema = z.strictObject({
  repository: z
    .string()
    .min(1)
    .max(200)
    .refine(
      (value) => REPO_SLUG.test(value.trim()),
      'Repository must be in "owner/name" format',
    )
    .describe('Pull request repository in "owner/name" format.'),
  number: z
    .number()
    .int()
    .positive()
    .describe("Pull request number on GitHub."),
  headSha: z
    .string()
    .min(7)
    .max(40)
    .refine((value) => HEX_SHA.test(value.trim()), "headSha must be hex")
    .optional()
    .describe("Current pull request head commit SHA, when available."),
  baseSha: z
    .string()
    .min(7)
    .max(40)
    .refine((value) => HEX_SHA.test(value.trim()), "baseSha must be hex")
    .optional()
    .describe("Pull request base commit SHA, when available."),
  url: z
    .string()
    .min(1)
    .max(2000)
    .refine(isHttpUrl, "URL must be http or https")
    .optional()
    .describe("Canonical GitHub URL of the pull request."),
  title: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe("Optional pull request title shown for context."),
});
export type ReviewTriagePullRequest = z.infer<
  typeof reviewTriagePullRequestSchema
>;

export const reviewTriageLocationSchema = z.strictObject({
  path: z
    .string()
    .min(1)
    .max(500)
    .refine(nonBlank, "File path cannot be blank")
    .describe("Repository-relative path of the file being discussed."),
  side: z
    .enum(REVIEW_TRIAGE_SIDES)
    .default("RIGHT")
    .describe('Diff side ("RIGHT" for current code, "LEFT" for removed code).'),
  line: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Primary 1-based line number in the file."),
  startLine: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Optional inclusive starting 1-based line for multi-line range."),
  symbol: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Function, component, class, or config key near the anchor."),
});
export type ReviewTriageLocation = z.infer<typeof reviewTriageLocationSchema>;

export const reviewTriageThreadReplySchema = z.strictObject({
  author: z
    .string()
    .min(1)
    .max(120)
    .refine(nonBlank, "Reply author cannot be blank"),
  body: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_SOURCE_BODY_LENGTH)
    .refine(nonBlank, "Reply body cannot be blank"),
  createdAt: z.string().min(1).max(80).optional(),
});
export type ReviewTriageThreadReply = z.infer<
  typeof reviewTriageThreadReplySchema
>;

export const reviewTriageSourceSchema = z.strictObject({
  author: z
    .string()
    .min(1)
    .max(120)
    .refine(nonBlank, "Author cannot be blank")
    .describe("Reviewer, bot, or tool that raised this comment or issue."),
  body: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_SOURCE_BODY_LENGTH)
    .refine(nonBlank, "Comment body cannot be blank")
    .describe("Original review comment or issue text in Markdown."),
  createdAt: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe("Optional ISO timestamp for the original comment."),
  url: z
    .string()
    .min(1)
    .max(2000)
    .refine(isHttpUrl, "URL must be http or https")
    .optional()
    .describe("Link to the comment, review thread, or issue."),
  threadId: z
    .string()
    .min(1)
    .max(160)
    .refine(nonBlank, "threadId cannot be blank")
    .optional()
    .describe(
      "GitHub GraphQL review thread node ID (e.g. PRRT_...) for posting replies and resolving the thread.",
    ),
  commentId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "GitHub REST pull request review comment ID, used to post a reply when threadId is unavailable.",
    ),
  outdated: z
    .boolean()
    .optional()
    .describe("True when GitHub marks this review thread as outdated."),
  resolved: z
    .boolean()
    .optional()
    .describe("True when this review thread is already resolved on GitHub."),
  replies: z
    .array(reviewTriageThreadReplySchema)
    .max(20)
    .optional()
    .describe("Subsequent replies already posted on this thread."),
});
export type ReviewTriageSource = z.infer<typeof reviewTriageSourceSchema>;

export const reviewTriageAssessmentSchema = z.strictObject({
  summary: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_SUMMARY_LENGTH)
    .refine(nonBlank, "Assessment summary cannot be blank")
    .describe(
      "Plain-English summary of what the comment or issue points out and what the code currently does.",
    ),
  rationale: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_RATIONALE_LENGTH)
    .optional()
    .describe("Why the recommended action (fix, reply, defer, or skip) fits."),
  effort: z
    .string()
    .min(1)
    .max(240)
    .optional()
    .describe('Concise scope or risk note (e.g. "5 lines + 1 test").'),
  proposedFix: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_RATIONALE_LENGTH)
    .optional()
    .describe("Concise description of the planned or applied code change."),
  fixedInCommit: z
    .string()
    .min(7)
    .max(40)
    .refine((value) => HEX_SHA.test(value.trim()), "fixedInCommit must be hex")
    .optional()
    .describe("Commit SHA on the branch that already fixed this item."),
});
export type ReviewTriageAssessment = z.infer<
  typeof reviewTriageAssessmentSchema
>;

export const reviewTriageReplyDraftSchema = z.strictObject({
  body: z
    .string()
    .max(MAX_TRIAGE_REPLY_BODY_LENGTH)
    .describe("Exact GitHub-flavored Markdown reply to post on the thread."),
  resolveThread: z
    .boolean()
    .default(false)
    .describe(
      "Whether to resolve the GitHub review thread after posting the reply (requires source.threadId).",
    ),
});
export type ReviewTriageReplyDraft = z.infer<
  typeof reviewTriageReplyDraftSchema
>;

export const reviewTriageItemInputSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(120)
    .refine(nonBlank, "Item id cannot be blank")
    .describe(
      'Stable slug identifying this item (e.g. "script-flag-collision").',
    ),
  title: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_TITLE_LENGTH)
    .refine(nonBlank, "Item title cannot be blank")
    .describe("Short one-line summary of the comment or issue."),
  severity: z
    .enum(REVIEW_TRIAGE_SEVERITIES)
    .default("non_blocking")
    .describe('Severity: "blocking", "non_blocking", or "question".'),
  source: reviewTriageSourceSchema.optional(),
  location: reviewTriageLocationSchema.optional(),
  assessment: reviewTriageAssessmentSchema,
  recommendedAction: z
    .enum(REVIEW_TRIAGE_ACTIONS)
    .describe(
      'Recommended decision: "fix" (change code now), "reply" (post drafted GitHub reply), "defer" (track as follow-up), or "skip" (leave untouched).',
    ),
  reply: reviewTriageReplyDraftSchema.optional(),
  discussionReply: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_AGENT_REPLY_LENGTH)
    .optional()
    .describe("Agent answer to the user's previous Discuss note on this item."),
  withdrawn: z
    .boolean()
    .optional()
    .describe("Set true when discussion resolved or invalidated this item."),
  withdrawnReason: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe("Short explanation when withdrawing an item."),
});
export type ReviewTriageItemInput = z.infer<typeof reviewTriageItemInputSchema>;

export const reviewTriageStoredItemSchema = reviewTriageItemInputSchema.extend({
  previousReplyBody: z.string().max(MAX_TRIAGE_REPLY_BODY_LENGTH).optional(),
  lastUserNote: z.string().max(MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH).optional(),
  addedAt: z.number(),
  revision: z.number().int().positive(),
});
export type ReviewTriageStoredItem = z.infer<
  typeof reviewTriageStoredItemSchema
>;

export const reviewTriageItemDecisionSchema = z.strictObject({
  itemId: z.string().min(1).max(120),
  decision: z.enum(REVIEW_TRIAGE_DECISIONS),
  revision: z.number().int().positive().optional(),
  restored: z.boolean().optional(),
  reply: reviewTriageReplyDraftSchema.optional(),
  feedback: z.string().max(MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH).optional(),
  feedbackScope: z.enum(["item", "undecided"]).optional(),
  updatedAt: z.number().optional(),
});
export type ReviewTriageItemDecision = z.infer<
  typeof reviewTriageItemDecisionSchema
>;

export const reviewTriageSessionStatusSchema = z.enum([
  "awaiting_review",
  "submitted",
  "dismissed",
]);
export type ReviewTriageSessionStatus = z.infer<
  typeof reviewTriageSessionStatusSchema
>;

export const reviewTriageGithubOperationSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("graphql"),
    itemId: z.string().min(1),
    action: z.enum(["reply_thread", "resolve_thread"]),
    query: z.string().min(1),
    variables: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    kind: z.literal("rest"),
    itemId: z.string().min(1),
    action: z.enum(["reply_comment", "issue_comment"]),
    method: z.literal("POST"),
    endpoint: z.string().min(1),
    body: z.record(z.string(), z.unknown()),
  }),
]);
export type ReviewTriageGithubOperation = z.infer<
  typeof reviewTriageGithubOperationSchema
>;

export const reviewTriageGithubPlanSchema = z.strictObject({
  hostname: z.string().min(1),
  operations: z.array(reviewTriageGithubOperationSchema),
});
export type ReviewTriageGithubPlan = z.infer<
  typeof reviewTriageGithubPlanSchema
>;

export const reviewTriageSessionSchema = z.strictObject({
  session: z.string().min(1),
  threadId: z.string().min(1),
  title: z.string().min(1).max(MAX_TRIAGE_TITLE_LENGTH),
  summary: z.string().max(MAX_TRIAGE_SUMMARY_LENGTH).optional(),
  pullRequest: reviewTriagePullRequestSchema.optional(),
  status: reviewTriageSessionStatusSchema,
  items: z.array(reviewTriageStoredItemSchema),
  decisions: z.record(z.string(), reviewTriageItemDecisionSchema),
  submissionError: z.string().max(4000).optional(),
  /** Approval token behind `githubPlan`; cleared when the card reopens. */
  approval: z.string().optional(),
  /** Approved GitHub operations exported on demand by `bb workstreams pr triage-plan`. */
  githubPlan: reviewTriageGithubPlanSchema.optional(),
  hidden: z.boolean().default(false),
  updatedAt: z.number(),
});
export type ReviewTriageSession = z.infer<typeof reviewTriageSessionSchema>;

// ---------------------------------------------------------------------------
// Agent tool input
// ---------------------------------------------------------------------------

export const reviewTriageToolInputSchema = z.strictObject({
  session: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe(
      "Session ID from a previous RequestReviewTriage call to preserve existing decisions across Discuss rounds, post-fix reply approvals, or retry after a GitHub error.",
    ),
  title: z
    .string()
    .min(1)
    .max(MAX_TRIAGE_TITLE_LENGTH)
    .refine(nonBlank, "Title cannot be blank")
    .optional()
    .describe(
      'Card title (required on a new session; e.g. "Triage Sam\'s review comments" or "Pre-ship audit findings").',
    ),
  summary: z
    .string()
    .max(MAX_TRIAGE_SUMMARY_LENGTH)
    .optional()
    .describe(
      "Optional brief context shown on the summary card and confirmation step.",
    ),
  pullRequest: reviewTriagePullRequestSchema.optional(),
  items: z
    .array(reviewTriageItemInputSchema)
    .min(1)
    .max(MAX_REVIEW_TRIAGE_ITEMS)
    .optional()
    .describe(
      "Items to triage or approve replies for. Required on a new session; on an existing session pass only the items that changed.",
    ),
  submissionError: z
    .string()
    .max(4000)
    .optional()
    .describe(
      "Error message when reopening the card after a failed GitHub reply or resolve call.",
    ),
});
export type ReviewTriageToolInput = z.infer<typeof reviewTriageToolInputSchema>;

// ---------------------------------------------------------------------------
// Pending-interaction wire contracts
// ---------------------------------------------------------------------------

export const reviewTriagePayloadSchema = z.strictObject({
  kind: z.literal("review-triage"),
  session: z.string().min(1),
  title: z.string().min(1).max(MAX_TRIAGE_TITLE_LENGTH),
  pullRequest: reviewTriagePullRequestSchema.optional(),
  itemCount: z.number().int().positive(),
  durableId: z.string().optional(),
});
export type ReviewTriagePayload = z.infer<typeof reviewTriagePayloadSchema>;

export const reviewTriageResponseItemSchema = z.strictObject({
  id: z.string().min(1),
  decision: z.enum(["fix", "reply", "defer", "skip", "discuss"]),
  edited: z.boolean(),
  reply: reviewTriageReplyDraftSchema.optional(),
  feedback: z.string().max(MAX_TRIAGE_DISCUSS_FEEDBACK_LENGTH).optional(),
  feedbackScope: z.enum(["item", "undecided"]).optional(),
});
export type ReviewTriageResponseItem = z.infer<
  typeof reviewTriageResponseItemSchema
>;

export const reviewTriageResponseSchema = z.strictObject({
  kind: z.literal("review-triage"),
  session: z.string().min(1),
  outcome: z.enum(["confirm", "discuss"]),
  items: z.array(reviewTriageResponseItemSchema),
});
export type ReviewTriageResponse = z.infer<typeof reviewTriageResponseSchema>;

export const reviewTriageResultItemSchema =
  reviewTriageResponseItemSchema.extend({
    originalReply: reviewTriageReplyDraftSchema.optional(),
    threadId: z.string().optional(),
    commentId: z.number().int().positive().optional(),
  });
export type ReviewTriageResultItem = z.infer<
  typeof reviewTriageResultItemSchema
>;

export const reviewTriageCountsSchema = z.strictObject({
  fix: z.number().int().nonnegative(),
  reply: z.number().int().nonnegative(),
  resolve: z.number().int().nonnegative(),
  defer: z.number().int().nonnegative(),
  skip: z.number().int().nonnegative(),
  discuss: z.number().int().nonnegative(),
});
export type ReviewTriageCounts = z.infer<typeof reviewTriageCountsSchema>;

export const reviewTriageToolResultSchema = z.strictObject({
  kind: z.literal("review-triage"),
  session: z.string(),
  outcome: z.enum(["confirm", "discuss", "dismissed", "cancelled"]),
  title: z.string(),
  pullRequest: reviewTriagePullRequestSchema.optional(),
  items: z.array(reviewTriageResultItemSchema),
  counts: reviewTriageCountsSchema,
  github: reviewTriageGithubPlanSchema.optional(),
  /** Names this approval for `bb workstreams pr triage-plan`. */
  approval: z.string().optional(),
  instruction: z.string(),
});
export type ReviewTriageToolResult = z.infer<
  typeof reviewTriageToolResultSchema
>;
