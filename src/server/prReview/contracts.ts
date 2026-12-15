import { z } from "zod";

export const PR_REVIEW_RENDERER_ID = "pull-request-review";
export const PR_REVIEW_ADD_FINDING_TOOL_NAME = "AddPullRequestReviewFinding";
export const PR_REVIEW_APPROVAL_TOOL_NAME = "RequestPullRequestReviewApproval";

export const MAX_PR_REVIEW_FINDINGS = 25;
export const MAX_FINDING_TITLE_LENGTH = 180;
export const MAX_FINDING_CONTEXT_LENGTH = 1200;
export const MAX_FINDING_IMPACT_LENGTH = 2000;
export const MAX_FINDING_FIX_LENGTH = 2000;
export const MAX_FINDING_REPLY_LENGTH = 4000;
export const MAX_COMMENT_BODY_LENGTH = 65_536;
export const MAX_REVIEW_SUMMARY_LENGTH = 65_536;
export const MAX_DISCUSS_FEEDBACK_LENGTH = 4096;

const nonBlank = (value: string) => value.trim().length > 0;
const HEX_SHA = /^[0-9a-f]{7,40}$/i;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const PR_REVIEW_DISPOSITIONS = [
  "blocking",
  "non_blocking",
  "question",
] as const;
export type PrReviewDisposition = (typeof PR_REVIEW_DISPOSITIONS)[number];

export const PR_REVIEW_ORIGINS = [
  "introduced",
  "inherited",
  "unknown",
] as const;
export type PrReviewOrigin = (typeof PR_REVIEW_ORIGINS)[number];

export const PR_REVIEW_SIDES = ["RIGHT", "LEFT"] as const;
export type PrReviewSide = (typeof PR_REVIEW_SIDES)[number];

export const PR_REVIEW_EVENTS = [
  "COMMENT",
  "APPROVE",
  "REQUEST_CHANGES",
  "PENDING",
] as const;
export type PrReviewEvent = (typeof PR_REVIEW_EVENTS)[number];

export const PR_REVIEW_DECISIONS = [
  "post",
  "skip",
  "discuss",
  "undecided",
] as const;
export type PrReviewDecision = (typeof PR_REVIEW_DECISIONS)[number];

export const PR_REVIEW_VERIFIER_OUTCOMES = [
  "confirmed",
  "partly_confirmed",
  "refuted",
] as const;
export type PrReviewVerifierOutcome =
  (typeof PR_REVIEW_VERIFIER_OUTCOMES)[number];

export const prReviewTargetSchema = z.strictObject({
  repository: z
    .string()
    .min(1)
    .max(200)
    .refine(nonBlank, "Repository cannot be blank")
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
    .describe("Reviewed pull request head commit SHA."),
  baseSha: z
    .string()
    .min(7)
    .max(40)
    .refine((value) => HEX_SHA.test(value.trim()), "baseSha must be hex")
    .optional()
    .describe("Reviewed pull request base commit SHA."),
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
export type PrReviewTarget = z.infer<typeof prReviewTargetSchema>;

export const prReviewOrientationSchema = z.strictObject({
  path: z
    .string()
    .min(1)
    .max(500)
    .refine(nonBlank, "File path cannot be blank")
    .describe("Repo-relative path of the file being discussed."),
  side: z
    .enum(PR_REVIEW_SIDES)
    .default("RIGHT")
    .describe('Diff side ("RIGHT" for new code, "LEFT" for removed code).'),
  line: z
    .number()
    .int()
    .positive()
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
  context: z
    .string()
    .min(1)
    .max(MAX_FINDING_CONTEXT_LENGTH)
    .refine(nonBlank, "Orientation context cannot be blank")
    .describe(
      "One or two plain-English sentences explaining what this code does and what the PR changed here.",
    ),
});
export type PrReviewOrientation = z.infer<typeof prReviewOrientationSchema>;

export const prReviewExplanationStepSchema = z.strictObject({
  text: z
    .string()
    .min(1)
    .max(800)
    .refine(nonBlank, "Explanation step cannot be blank")
    .describe("One concrete step in how the issue manifests."),
  path: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe("Optional repo-relative file path for this step."),
  line: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      "Optional 1-based line number highlighted in the code viewer when hovering or focusing this step.",
    ),
});
export type PrReviewExplanationStep = z.infer<
  typeof prReviewExplanationStepSchema
>;

export const prReviewVerificationSchema = z.strictObject({
  method: z
    .enum(["executed", "static"])
    .describe("Whether the finding was checked by running code or statically."),
  command: z
    .string()
    .min(1)
    .max(600)
    .optional()
    .describe(
      "Command executed to verify the finding, when method is executed.",
    ),
  result: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe("Observed outcome of verification."),
  finderModel: z
    .string()
    .min(1)
    .max(160)
    .describe("Model or reviewer that raised this finding."),
  verifierModel: z
    .string()
    .min(1)
    .max(160)
    .optional()
    .describe("Independent cross-family model that verified this finding."),
  verifierOutcome: z
    .enum(PR_REVIEW_VERIFIER_OUTCOMES)
    .optional()
    .describe(
      'Outcome reported by the independent verifier: "confirmed" when the finding as written holds, "partly_confirmed" when the core issue holds with caveats, or "refuted" when disproved.',
    ),
});
export type PrReviewVerification = z.infer<typeof prReviewVerificationSchema>;

export const prReviewAssessmentSchema = z.strictObject({
  impact: z
    .string()
    .min(1)
    .max(MAX_FINDING_IMPACT_LENGTH)
    .refine(nonBlank, "Impact cannot be blank")
    .describe("Why this matters (or why it is non-blocking / caveated)."),
  verification: prReviewVerificationSchema,
  fix: z
    .string()
    .min(1)
    .max(MAX_FINDING_FIX_LENGTH)
    .optional()
    .describe("Concise suggested fix or trade-off analysis."),
});
export type PrReviewAssessment = z.infer<typeof prReviewAssessmentSchema>;

export const prReviewCommentTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("line"),
    path: z.string().min(1).max(500).refine(nonBlank),
    side: z.enum(PR_REVIEW_SIDES).default("RIGHT"),
    line: z.number().int().positive(),
    startLine: z.number().int().positive().optional(),
    startSide: z.enum(PR_REVIEW_SIDES).optional(),
  }),
  z.strictObject({
    kind: z.literal("file"),
    path: z.string().min(1).max(500).refine(nonBlank),
  }),
  z.strictObject({
    kind: z.literal("review_body"),
  }),
]);
export type PrReviewCommentTarget = z.infer<typeof prReviewCommentTargetSchema>;

export const prReviewCommentSchema = z.strictObject({
  target: prReviewCommentTargetSchema,
  body: z
    .string()
    .min(1)
    .max(MAX_COMMENT_BODY_LENGTH)
    .refine(nonBlank, "Comment body cannot be blank")
    .describe("Exact GitHub-flavored Markdown comment body to post."),
});
export type PrReviewComment = z.infer<typeof prReviewCommentSchema>;

export const prReviewFindingInputSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(120)
    .refine(nonBlank, "Finding id cannot be blank")
    .describe('Stable slug identifying this finding (e.g. "flag-cache-key").'),
  title: z
    .string()
    .min(1)
    .max(MAX_FINDING_TITLE_LENGTH)
    .refine(nonBlank, "Finding title cannot be blank")
    .describe("One-sentence claim summarizing the finding."),
  disposition: z
    .enum(PR_REVIEW_DISPOSITIONS)
    .describe('Severity: "blocking", "non_blocking", or "question".'),
  origin: z
    .enum(PR_REVIEW_ORIGINS)
    .default("introduced")
    .describe("Whether the PR introduced this behavior or inherited it."),
  originCommit: z
    .string()
    .min(7)
    .max(40)
    .refine((value) => HEX_SHA.test(value.trim()), "originCommit must be hex")
    .optional()
    .describe("Optional commit SHA associated with this finding."),
  orientation: prReviewOrientationSchema,
  explanation: z.strictObject({
    steps: z
      .array(prReviewExplanationStepSchema)
      .min(1)
      .max(10)
      .describe("Ordered concrete trace steps showing how the issue happens."),
  }),
  assessment: prReviewAssessmentSchema,
  comment: prReviewCommentSchema,
  reply: z
    .string()
    .min(1)
    .max(MAX_FINDING_REPLY_LENGTH)
    .optional()
    .describe(
      "Agent answer to the user's previous Discuss note on this finding.",
    ),
  withdrawn: z
    .boolean()
    .optional()
    .describe("Set true when discussion disproved or resolved this finding."),
  withdrawnReason: z
    .string()
    .min(1)
    .max(1000)
    .optional()
    .describe("Short explanation when withdrawing a finding."),
});
export type PrReviewFindingInput = z.infer<typeof prReviewFindingInputSchema>;

export const prReviewStoredFindingSchema = prReviewFindingInputSchema.extend({
  previousBody: z.string().max(MAX_COMMENT_BODY_LENGTH).optional(),
  lastUserNote: z.string().max(MAX_DISCUSS_FEEDBACK_LENGTH).optional(),
  addedAt: z.number(),
  revision: z.number().int().positive(),
});
export type PrReviewStoredFinding = z.infer<typeof prReviewStoredFindingSchema>;

export const prReviewFindingDecisionSchema = z.strictObject({
  findingId: z.string().min(1).max(120),
  decision: z.enum(PR_REVIEW_DECISIONS),
  revision: z.number().int().positive().optional(),
  restored: z.boolean().optional(),
  comment: prReviewCommentSchema.optional(),
  feedback: z.string().max(MAX_DISCUSS_FEEDBACK_LENGTH).optional(),
  feedbackScope: z.enum(["finding", "undecided"]).optional(),
  updatedAt: z.number().optional(),
});
export type PrReviewFindingDecision = z.infer<
  typeof prReviewFindingDecisionSchema
>;

export const prReviewEnvelopeDraftSchema = z.strictObject({
  event: z.enum(PR_REVIEW_EVENTS),
  summary: z.string().max(MAX_REVIEW_SUMMARY_LENGTH),
  pendingReviewStrategy: z.enum(["append", "separate"]).optional(),
});
export type PrReviewEnvelopeDraft = z.infer<typeof prReviewEnvelopeDraftSchema>;

/** Draft comments one read of a pending review returns. */
export const MAX_PENDING_REVIEW_COMMENTS = 100;

export const pendingReviewDraftSchema = z.strictObject({
  id: z.string(),
  path: z.string(),
  body: z.string(),
  subjectType: z.enum(["LINE", "FILE"]).nullable(),
  /** End line in the current diff; null when the draft is outdated or on a file. */
  line: z.number().int().positive().nullable(),
  startLine: z.number().int().positive().nullable(),
  /**
   * Diff side of the end line: BOTH on an unchanged line both sides number
   * alike, null when GitHub's hunk does not say (and on file drafts).
   */
  side: z.enum([...PR_REVIEW_SIDES, "BOTH"]).nullable(),
});

/**
 * The signed-in reviewer's pending review on GitHub. Submitting the card joins
 * it, so the card shows its summary and drafts. `body` and `comments` are
 * absent on sessions stored before the reader fetched them.
 */
export type PendingReviewDraft = z.infer<typeof pendingReviewDraftSchema>;

export const existingPendingReviewSchema = z.strictObject({
  id: z.number().int().positive(),
  nodeId: z.string().optional(),
  commentCount: z.number().int().nonnegative(),
  url: z.string().optional(),
  body: z.string().optional(),
  comments: z
    .array(pendingReviewDraftSchema)
    .max(MAX_PENDING_REVIEW_COMMENTS)
    .optional(),
});
export type ExistingPendingReview = z.infer<typeof existingPendingReviewSchema>;

export const prReviewSessionStatusSchema = z.enum([
  "streaming",
  "awaiting_review",
  "submitted",
  "dismissed",
]);
export type PrReviewSessionStatus = z.infer<typeof prReviewSessionStatusSchema>;

export const priorSubmittedReviewSchema = z.strictObject({
  id: z.string(),
  submittedAt: z.string(),
  url: z.string(),
  state: z.string().optional(),
  commitOid: z.string().nullable().optional(),
});
export type PriorSubmittedReview = z.infer<typeof priorSubmittedReviewSchema>;

export const prReviewGithubPlanSchema = z.strictObject({
  /** GitHub host every call targets (`gh api --hostname`); absent on records stored before it was added. */
  hostname: z.string().optional(),
  createReview: z
    .strictObject({
      endpoint: z.string(),
      method: z.literal("POST"),
      body: z.record(z.string(), z.unknown()),
    })
    .optional(),
  addThreads: z
    .array(
      z.strictObject({
        query: z.string(),
        variables: z.record(z.string(), z.unknown()),
      }),
    )
    .optional(),
  submit: z
    .strictObject({
      query: z.string(),
      variables: z.record(z.string(), z.unknown()),
    })
    .optional(),
});
export type PrReviewGithubPlan = z.infer<typeof prReviewGithubPlanSchema>;

export const prReviewSessionSchema = z.strictObject({
  session: z.string().min(1),
  threadId: z.string().min(1),
  pullRequest: prReviewTargetSchema,
  status: prReviewSessionStatusSchema,
  expectedCount: z
    .number()
    .int()
    .positive()
    .max(MAX_PR_REVIEW_FINDINGS)
    .optional(),
  findings: z.array(prReviewStoredFindingSchema),
  decisions: z.record(z.string(), prReviewFindingDecisionSchema),
  summary: z.string().max(MAX_REVIEW_SUMMARY_LENGTH),
  proposedEvent: z.enum(PR_REVIEW_EVENTS),
  envelope: prReviewEnvelopeDraftSchema,
  submissionError: z.string().max(4000).optional(),
  existingPendingReview: existingPendingReviewSchema.nullable().optional(),
  currentHeadSha: z.string().nullable().optional(),
  /**
   * The reviewer's latest submitted review when the card last opened (null:
   * none), to recognize a review that published despite a reported failure.
   */
  priorReviewId: z.string().nullable().optional(),
  /**
   * Details of the reviewer's latest submitted review when the card last
   * opened (null: none), so follow-up reviews clearly distinguish themselves
   * from fresh reviews.
   */
  priorReview: priorSubmittedReviewSchema.nullable().optional(),
  /** The GitHub account the card read the reviews as, so a switched gh login is caught. */
  reviewer: z.strictObject({ id: z.string(), login: z.string() }).optional(),
  /** The approval behind the GitHub plan the agent holds; cleared when the card reopens. */
  approval: z.string().optional(),
  /** Approved GitHub operations exported on demand by `bb workstreams pr review-check --plan`. */
  githubPlan: prReviewGithubPlanSchema.optional(),
  hidden: z.boolean().default(false),
  updatedAt: z.number(),
});
export type PrReviewSession = z.infer<typeof prReviewSessionSchema>;

export const prReviewThreadCommentSchema = z.strictObject({
  id: z.string(),
  author: z.string(),
  body: z.string(),
  createdAt: z.string(),
  line: z.number().int().positive().nullable(),
  side: z.enum(PR_REVIEW_SIDES).nullable(),
  url: z.string().optional(),
  resolved: z.boolean().optional(),
});
export type PrReviewThreadComment = z.infer<typeof prReviewThreadCommentSchema>;

export const prReviewAnchorStatusSchema = z.strictObject({
  status: z.enum(["current", "moved", "changed", "not_in_diff", "unavailable"]),
  movedTo: z.number().int().positive().optional(),
  changedIn: z.string().optional(),
  message: z.string().optional(),
});
export type PrReviewAnchorStatus = z.infer<typeof prReviewAnchorStatusSchema>;

export const prReviewCodeSchema = z.strictObject({
  path: z.string(),
  patch: z.string().nullable(),
  files: z.strictObject({
    old: z.string().nullable(),
    new: z.string().nullable(),
  }),
  commentable: z.strictObject({
    LEFT: z.array(z.number().int().positive()),
    RIGHT: z.array(z.number().int().positive()),
  }),
  threads: z.array(prReviewThreadCommentSchema),
  anchor: prReviewAnchorStatusSchema,
  error: z.string().optional(),
});
export type PrReviewCode = z.infer<typeof prReviewCodeSchema>;

// ---------------------------------------------------------------------------
// Agent tool inputs
// ---------------------------------------------------------------------------

export const addPrReviewFindingToolInputSchema = z.strictObject({
  pullRequest: prReviewTargetSchema,
  session: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe(
      "Session ID returned by an earlier AddPullRequestReviewFinding or RequestPullRequestReviewApproval call. Omit on the first finding to open a new live stepper card.",
    ),
  expectedCount: z
    .number()
    .int()
    .positive()
    .max(MAX_PR_REVIEW_FINDINGS)
    .optional()
    .describe(
      "Total number of findings planned for this review so the stepper rail shows live progress while findings stream in.",
    ),
  finding: prReviewFindingInputSchema,
});
export type AddPrReviewFindingToolInput = z.infer<
  typeof addPrReviewFindingToolInputSchema
>;

export const addPrReviewFindingToolResultSchema = z.strictObject({
  kind: z.literal("pull-request-review-finding-added"),
  session: z.string(),
  findingId: z.string(),
  findingCount: z.number().int().nonnegative(),
  expectedCount: z.number().int().positive().optional(),
  decidedCount: z.number().int().nonnegative(),
  pendingDiscussCount: z.number().int().nonnegative(),
  adjusted: z.string().optional(),
  instruction: z.string(),
});
export type AddPrReviewFindingToolResult = z.infer<
  typeof addPrReviewFindingToolResultSchema
>;

export const prReviewApprovalToolInputSchema = z.strictObject({
  pullRequest: prReviewTargetSchema,
  session: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe(
      "Session ID from AddPullRequestReviewFinding (to finish streaming and unlock submission) or from a previous RequestPullRequestReviewApproval discuss result (to patch only changed findings).",
    ),
  findings: z
    .array(prReviewFindingInputSchema)
    .max(MAX_PR_REVIEW_FINDINGS)
    .optional()
    .describe(
      "Findings to add or update. Omit when all findings were already streamed with AddPullRequestReviewFinding; include only changed/replied findings after a discuss round; or pass all findings for a single-shot review.",
    ),
  summary: z
    .string()
    .max(MAX_REVIEW_SUMMARY_LENGTH)
    .optional()
    .describe("Draft opening top-level GitHub review comment in Markdown."),
  proposedEvent: z
    .enum(PR_REVIEW_EVENTS)
    .optional()
    .describe(
      'Recommended GitHub review event ("COMMENT", "APPROVE", "REQUEST_CHANGES", or "PENDING").',
    ),
  submissionError: z
    .string()
    .max(4000)
    .optional()
    .describe(
      "GitHub rejection message when reopening the card after a failed post.",
    ),
});
export type PrReviewApprovalToolInput = z.infer<
  typeof prReviewApprovalToolInputSchema
>;

// ---------------------------------------------------------------------------
// Pending-interaction wire contracts (compact payload, full typed response)
// ---------------------------------------------------------------------------

export const prReviewPayloadSchema = z.strictObject({
  kind: z.literal("pull-request-review"),
  session: z.string().min(1),
  pullRequest: prReviewTargetSchema,
  findingCount: z.number().int().nonnegative(),
  durableId: z.string().optional(),
});
export type PrReviewPayload = z.infer<typeof prReviewPayloadSchema>;

export const prReviewResponseFindingSchema = z.strictObject({
  id: z.string().min(1),
  decision: z.enum(["post", "skip", "discuss"]),
  edited: z.boolean(),
  comment: prReviewCommentSchema.optional(),
  feedback: z.string().max(MAX_DISCUSS_FEEDBACK_LENGTH).optional(),
  feedbackScope: z.enum(["finding", "undecided"]).optional(),
});
export type PrReviewResponseFinding = z.infer<
  typeof prReviewResponseFindingSchema
>;

export const prReviewResponseSchema = z.strictObject({
  kind: z.literal("pull-request-review"),
  session: z.string().min(1),
  outcome: z.enum(["submit", "discuss"]),
  findings: z.array(prReviewResponseFindingSchema),
  review: z
    .strictObject({
      event: z.enum(PR_REVIEW_EVENTS),
      body: z.string().max(MAX_REVIEW_SUMMARY_LENGTH),
      pendingReviewStrategy: z.enum(["append", "separate"]).optional(),
    })
    .optional(),
});
export type PrReviewResponse = z.infer<typeof prReviewResponseSchema>;

export const prReviewResultFindingSchema = prReviewResponseFindingSchema.extend(
  {
    original: prReviewCommentSchema.optional(),
  },
);
export type PrReviewResultFinding = z.infer<typeof prReviewResultFindingSchema>;

export const prReviewToolResultSchema = z.strictObject({
  kind: z.literal("pull-request-review"),
  session: z.string(),
  outcome: z.enum(["submit", "discuss", "dismissed", "cancelled"]),
  pullRequest: prReviewTargetSchema,
  findings: z.array(prReviewResultFindingSchema),
  review: z
    .strictObject({
      event: z.enum(PR_REVIEW_EVENTS),
      body: z.string(),
      commitId: z.string(),
      pendingReviewStrategy: z.enum(["append", "separate"]).optional(),
    })
    .optional(),
  github: prReviewGithubPlanSchema.optional(),
  /** Names this approval for `bb workstreams pr review-check`. */
  approval: z.string().optional(),
  instruction: z.string(),
});
export type PrReviewToolResult = z.infer<typeof prReviewToolResultSchema>;
