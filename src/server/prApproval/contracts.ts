import { z } from "zod";
import { interactionAttachmentSchema } from "../questions/contracts.ts";

export const PR_APPROVAL_RENDERER_ID = "pull-request-approval";
export const PR_APPROVAL_TOOL_NAME = "RequestPullRequestApproval";

export const MAX_PR_DRAFTS = 8;
/** GitHub caps pull request titles at 256 characters. */
export const MAX_PR_TITLE_LENGTH = 256;
export const MAX_PR_BODY_LENGTH = 40_000;
export const MAX_PR_SUMMARY_LENGTH = 1000;
export const MAX_PR_FEEDBACK_LENGTH = 4096;
export const MAX_PR_COMMITS = 30;
export const MAX_PR_FILES = 50;

const nonBlank = (value: string) => value.trim().length > 0;
const HEX_SHA = /^[0-9a-f]{4,40}$/i;

export const PR_FILE_STATUSES = [
  "added",
  "modified",
  "deleted",
  "renamed",
] as const;
export type PrFileStatus = (typeof PR_FILE_STATUSES)[number];

export const prApprovalCommitSchema = z.strictObject({
  sha: z
    .string()
    .min(4)
    .max(40)
    .refine((value) => HEX_SHA.test(value.trim()), "SHA must be hexadecimal")
    .describe("Commit hash (short or full)."),
  subject: z
    .string()
    .min(1)
    .max(300)
    .refine(nonBlank, "Commit subject cannot be blank")
    .describe("First line of the commit message."),
});
export type PrApprovalCommit = z.infer<typeof prApprovalCommitSchema>;

export const prApprovalStatsSchema = z.strictObject({
  filesChanged: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  totalCommits: z.number().int().nonnegative().optional(),
});
export type PrApprovalStats = z.infer<typeof prApprovalStatsSchema>;

export const prApprovalFileSchema = z.strictObject({
  path: z
    .string()
    .min(1)
    .max(500)
    .refine(nonBlank, "File path cannot be blank"),
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
  status: z.enum(PR_FILE_STATUSES).optional(),
});
export type PrApprovalFile = z.infer<typeof prApprovalFileSchema>;

export const prApprovalCodeEvidenceSchema = z.object({
  commits: z.array(prApprovalCommitSchema).max(MAX_PR_COMMITS).optional(),
  stats: prApprovalStatsSchema.optional(),
  files: z.array(prApprovalFileSchema).max(MAX_PR_FILES).optional(),
  pushed: z.boolean().optional(),
});
export type PrApprovalCodeEvidence = z.infer<
  typeof prApprovalCodeEvidenceSchema
>;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const PR_EDITED_FIELDS = ["title", "body", "draft"] as const;
export type PrEditedField = (typeof PR_EDITED_FIELDS)[number];

const prDraftToolItemSchema = z.strictObject({
  action: z
    .enum(["create", "update"])
    .default("create")
    .describe(
      'Whether to open a new pull request ("create") or update an existing one\'s title or body ("update").',
    ),
  repository: z
    .string()
    .min(1)
    .max(200)
    .refine(nonBlank, "Repository cannot be blank")
    .describe(
      'Destination repository in "owner/name" format, e.g. "acme/web".',
    ),
  head: z
    .string()
    .min(1)
    .max(300)
    .refine(nonBlank, "Head branch cannot be blank")
    .describe("Source branch carrying the changes (the PR head ref)."),
  base: z
    .string()
    .min(1)
    .max(300)
    .refine(nonBlank, "Base branch cannot be blank")
    .describe("Target branch to merge into (the PR base ref)."),
  title: z
    .string()
    .min(1)
    .max(MAX_PR_TITLE_LENGTH)
    .refine(nonBlank, "Title cannot be blank")
    .describe("The exact proposed pull request title."),
  body: z
    .string()
    .max(MAX_PR_BODY_LENGTH)
    .describe(
      "The exact, complete proposed pull request description in GitHub-flavored Markdown. Pass an empty string only when the PR intentionally has no description.",
    ),
  draft: z
    .boolean()
    .optional()
    .describe(
      'Whether to open as a draft pull request. Defaults to false for "create"; omit for "update" unless changing or confirming draft state.',
    ),
  number: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Existing pull request number when action is "update".'),
  url: z
    .string()
    .min(1)
    .max(2000)
    .refine(isHttpUrl, "URL must be an http or https URL")
    .optional()
    .describe(
      'Canonical GitHub URL of the pull request when action is "update".',
    ),
  commits: z
    .array(prApprovalCommitSchema)
    .max(MAX_PR_COMMITS)
    .optional()
    .describe(
      "Optional commits included in base..head. Omit to let Workstreams read them from the thread checkout.",
    ),
  stats: prApprovalStatsSchema
    .optional()
    .describe(
      "Optional diffstat summary (filesChanged, additions, deletions, totalCommits). Omit to let Workstreams read it from the thread checkout.",
    ),
  files: z
    .array(prApprovalFileSchema)
    .max(MAX_PR_FILES)
    .optional()
    .describe(
      "Optional changed file entries for base...head. Omit to let Workstreams read them from the thread checkout.",
    ),
  pushed: z
    .boolean()
    .optional()
    .describe("Optional flag indicating whether head is pushed to origin."),
});

export const prApprovalToolInputSchema = z.strictObject({
  pullRequests: z
    .array(prDraftToolItemSchema)
    .min(1)
    .max(MAX_PR_DRAFTS)
    .describe(
      "One pull request to review, or an ordered stack of pull requests (base-most first).",
    ),
  summary: z
    .string()
    .min(1)
    .max(MAX_PR_SUMMARY_LENGTH)
    .refine(nonBlank, "Summary cannot be blank")
    .optional()
    .describe(
      "Optional short note shown above the pull request (for example, stack ordering or an open caveat).",
    ),
});
export type PrApprovalToolInput = z.infer<typeof prApprovalToolInputSchema>;

export const prApprovalExistingSchema = z.object({
  title: z.string(),
  body: z.string(),
  draft: z.boolean().optional(),
});
export type PrApprovalExisting = z.infer<typeof prApprovalExistingSchema>;

export const prApprovalDraftSchema = z.object({
  id: z.string().min(1),
  action: z.enum(["create", "update"]),
  repository: z.string().min(1),
  head: z.string().min(1),
  base: z.string().min(1),
  title: z.string().min(1).max(MAX_PR_TITLE_LENGTH),
  body: z.string().max(MAX_PR_BODY_LENGTH),
  draft: z.boolean().optional(),
  number: z.number().int().positive().optional(),
  url: z.string().min(1).optional(),
  /** Current live PR snapshot on GitHub when action is "update", for diffing. */
  existing: prApprovalExistingSchema.optional(),
  commits: z.array(prApprovalCommitSchema).max(MAX_PR_COMMITS).optional(),
  stats: prApprovalStatsSchema.optional(),
  files: z.array(prApprovalFileSchema).max(MAX_PR_FILES).optional(),
  pushed: z.boolean().optional(),
});
export type PrApprovalDraft = z.infer<typeof prApprovalDraftSchema>;

export const prApprovalPayloadSchema = z.object({
  kind: z.literal("pull-request-approval"),
  pullRequests: z.array(prApprovalDraftSchema).min(1).max(MAX_PR_DRAFTS),
  summary: z.string().min(1).max(MAX_PR_SUMMARY_LENGTH).optional(),
});
export type PrApprovalPayload = z.infer<typeof prApprovalPayloadSchema>;

export const prApprovalItemResponseSchema = z.object({
  id: z.string().min(1),
  title: z
    .string()
    .min(1)
    .max(MAX_PR_TITLE_LENGTH)
    .refine(nonBlank, "Title cannot be blank"),
  body: z.string().max(MAX_PR_BODY_LENGTH),
  draft: z.boolean().optional(),
});
export type PrApprovalItemResponse = z.infer<
  typeof prApprovalItemResponseSchema
>;

export const prApprovalResponseSchema = z.object({
  kind: z.literal("pull-request-approval"),
  decision: z.enum(["approved", "changes_requested"]),
  pullRequests: z.array(prApprovalItemResponseSchema).min(1).max(MAX_PR_DRAFTS),
  feedback: z
    .string()
    .min(1)
    .max(MAX_PR_FEEDBACK_LENGTH)
    .refine(nonBlank, "Feedback cannot be blank")
    .optional(),
  /** Optional PR id when stack feedback targets one specific PR. */
  feedbackPrId: z.string().min(1).optional(),
  attachments: z.array(interactionAttachmentSchema).max(100).optional(),
});
export type PrApprovalResponse = z.infer<typeof prApprovalResponseSchema>;

export const prApprovalResultAttachmentSchema = z.object({
  type: z.enum(["localImage", "localFile"]),
  projectId: z.string(),
  path: z.string(),
  name: z.string(),
  mimeType: z.string().optional(),
  sizeBytes: z.number().optional(),
  sourceProjectId: z.string().optional(),
  sourcePath: z.string().optional(),
});
export type PrApprovalResultAttachment = z.infer<
  typeof prApprovalResultAttachmentSchema
>;

export const prApprovalResultItemSchema = z.object({
  id: z.string().min(1).optional(),
  action: z.enum(["create", "update"]),
  repository: z.string().min(1),
  head: z.string().min(1),
  base: z.string().min(1),
  number: z.number().int().positive().optional(),
  url: z.string().min(1).optional(),
  title: z.string().min(1),
  body: z.string(),
  draft: z.boolean().optional(),
  editedFields: z.array(z.enum(PR_EDITED_FIELDS)).optional(),
  original: z
    .object({
      title: z.string().optional(),
      body: z.string().optional(),
      draft: z.boolean().optional(),
    })
    .optional(),
});
export type PrApprovalResultItem = z.infer<typeof prApprovalResultItemSchema>;

export const prApprovalFeedbackTargetSchema = z.object({
  id: z.string().min(1),
  repository: z.string().min(1),
  head: z.string().min(1),
  title: z.string().min(1),
  number: z.number().int().positive().optional(),
});
export type PrApprovalFeedbackTarget = z.infer<
  typeof prApprovalFeedbackTargetSchema
>;

export const prApprovalToolResultSchema = z.object({
  kind: z.literal("pull-request-approval"),
  decision: z.enum(["approved", "changes_requested"]),
  edited: z.boolean(),
  summary: z.string().optional(),
  pullRequests: z.array(prApprovalResultItemSchema).min(1).max(MAX_PR_DRAFTS),
  feedback: z.string().optional(),
  feedbackTarget: prApprovalFeedbackTargetSchema.optional(),
  attachments: z.array(prApprovalResultAttachmentSchema).optional(),
  instruction: z.string(),
  submission: prApprovalResponseSchema.optional(),
});
export type PrApprovalToolResult = z.infer<typeof prApprovalToolResultSchema>;
