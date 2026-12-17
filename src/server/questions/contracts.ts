import { z } from "zod";

export const ASK_USER_QUESTION_RENDERER_ID = "ask-user-question";

const MAX_QUESTIONS = 4;
export const MAX_OPTIONS = 4;
const MAX_SELECTED = MAX_OPTIONS;
const MAX_FREE_TEXT_LENGTH = 4096;
export const MAX_OPTION_PREVIEW_LENGTH = 4096;
export const MAX_ARTIFACTS = 4;
/** One artifact's content. The interaction payload's byte limit also bounds the card as a whole. */
export const MAX_ARTIFACT_LENGTH = 40_000;

/**
 * How a question card draws an artifact: `markdown` in BB's chat renderer,
 * `diff` in BB's diff viewer (one viewer per file of a unified patch), `code`
 * in BB's source viewer, and `text` as preformatted text.
 */
export const ARTIFACT_FORMATS = ["markdown", "diff", "code", "text"] as const;

/** Unified diffs carry line-numbered hunk headers that break under raw edits. */
export function isArtifactEditable(artifact: {
  format: (typeof ARTIFACT_FORMATS)[number];
}): boolean {
  return artifact.format !== "diff";
}

const nonBlank = (value: string) => value.trim().length > 0;

const interactionOptionSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1).optional(),
  preview: z.string().min(1).optional(),
});

const interactionArtifactSchema = z.object({
  title: z.string().min(1),
  format: z.enum(ARTIFACT_FORMATS),
  content: z.string().min(1),
  path: z.string().min(1).optional(),
});
export type InteractionArtifact = z.infer<typeof interactionArtifactSchema>;

const interactionQuestionSchema = z.object({
  id: z.string().min(1),
  prompt: z.string().min(1),
  details: z.string().min(1).optional(),
  artifacts: z.array(interactionArtifactSchema).max(MAX_ARTIFACTS).optional(),
  shortLabel: z.string().min(1),
  multiSelect: z.boolean(),
  options: z.array(interactionOptionSchema).max(MAX_OPTIONS),
  allowFreeText: z.boolean(),
});
export type InteractionQuestion = z.infer<typeof interactionQuestionSchema>;

export const interactionPayloadSchema = z.object({
  questions: z.array(interactionQuestionSchema).min(1).max(MAX_QUESTIONS),
});
export type InteractionPayload = z.infer<typeof interactionPayloadSchema>;

export const interactionAttachmentSchema = z.object({
  type: z.enum(["localImage", "localFile"]),
  projectId: z.string().min(1),
  path: z.string().min(1),
  name: z.string().min(1).optional(),
  mimeType: z.string().min(1).optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  sourceProjectId: z.string().min(1).optional(),
  sourcePath: z.string().min(1).optional(),
});
export type InteractionAttachment = z.infer<typeof interactionAttachmentSchema>;

export const interactionArtifactEditSchema = z.object({
  index: z
    .number()
    .int()
    .nonnegative()
    .max(MAX_ARTIFACTS - 1),
  content: z
    .string()
    .min(1)
    .max(MAX_ARTIFACT_LENGTH)
    .refine(nonBlank, "Edited artifact content cannot be blank"),
});
export type InteractionArtifactEdit = z.infer<
  typeof interactionArtifactEditSchema
>;

const interactionAnswerSchema = z.object({
  selected: z.array(z.string().min(1)).max(MAX_SELECTED),
  freeText: z
    .string()
    .min(1)
    .max(MAX_FREE_TEXT_LENGTH)
    .refine(nonBlank, "Free text cannot be blank")
    .optional(),
  attachments: z.array(interactionAttachmentSchema).max(100).optional(),
  artifactEdits: z
    .array(interactionArtifactEditSchema)
    .max(MAX_ARTIFACTS)
    .optional(),
});
export type InteractionAnswer = z.infer<typeof interactionAnswerSchema>;

export const interactionResponseSchema = z.object({
  answers: z.record(z.string().min(1), interactionAnswerSchema),
});
export type InteractionResponse = z.infer<typeof interactionResponseSchema>;

const toolOptionSchema = z.strictObject({
  label: z
    .string()
    .min(1)
    .refine(nonBlank, "Option labels cannot be blank")
    .describe(
      "Concise option label (1-6 words) that names a choice explained in your timeline message.",
    ),
  description: z
    .string()
    .min(1)
    .refine(nonBlank, "Option descriptions cannot be blank")
    .optional()
    .describe(
      "Optional brief distinguishing phrase (a few words, not a paragraph). Omit when the label and your timeline message already explain the choice.",
    ),
  preview: z
    .string()
    .max(MAX_OPTION_PREVIEW_LENGTH)
    .optional()
    .describe(
      "Optional preview content rendered when this option is selected. Use for mockups, code snippets, or visual comparisons that help users compare concrete artifacts.",
    ),
});

const toolArtifactSchema = z.strictObject({
  title: z
    .string()
    .min(1)
    .refine(nonBlank, "Artifact titles cannot be blank")
    .describe(
      'Short name shown above the artifact, such as "PR body", "Review comment" or "global/projects/workstream.tf".',
    ),
  format: z
    .enum(ARTIFACT_FORMATS)
    .describe(
      "How to render the content: markdown (rendered like a chat message; use for PR bodies, comments, docs), diff (a unified patch, one or more files, shown in BB's diff viewer), code (a whole file or snippet with syntax highlighting), or text (preformatted as written).",
    ),
  content: z
    .string()
    .min(1)
    .max(MAX_ARTIFACT_LENGTH)
    .refine(nonBlank, "Artifact content cannot be blank")
    .describe(
      "The exact, complete content the user is deciding about, as it would be published or applied. Not a summary.",
    ),
  path: z
    .string()
    .min(1)
    .optional()
    .describe(
      "File path or name for code and diff artifacts. It sets syntax highlighting and names the file of a patch without a `diff --git` header.",
    ),
});

const toolQuestionSchema = z.strictObject({
  question: z
    .string()
    .min(1)
    .refine(nonBlank, "Questions cannot be blank")
    .describe(
      'One short, focused question ending with a question mark. Build on the context in your preceding timeline message instead of repeating it. Example: "Which layout should we use?"',
    ),
  details: z
    .string()
    .min(1)
    .refine(nonBlank, "Details cannot be blank")
    .optional()
    .describe(
      "Omit by default; put background, findings, and trade-offs in your timeline message before calling. Use only for a brief one-line anchor or constraint the user needs next to the options (for example, a target repo or branch). Content the user is approving verbatim goes in artifacts.",
    ),
  artifacts: z
    .array(toolArtifactSchema)
    .max(MAX_ARTIFACTS)
    .optional()
    .describe(
      "Up to 4 verbatim artifacts shown between the question and the options when the user is approving or reviewing exact content (an issue title and body, a review comment, a commit message, a patch, or a file). Leave empty for ordinary decisions; put explanation and trade-offs in your timeline message before calling.",
    ),
  header: z
    .string()
    .min(1)
    .refine(nonBlank, "Headers cannot be blank")
    .describe(
      'Very short label displayed as a chip/tag (max 12 chars). Examples: "Auth method", "Library", "Approach".',
    ),
  options: z
    .array(toolOptionSchema)
    .max(MAX_OPTIONS)
    .describe(
      "Up to 4 meaningful suggested answers. Use an empty array for a genuinely freeform answer. Each suggestion should be distinct and mutually exclusive unless multiSelect is enabled. Freeform input is always provided automatically; omit an 'Other' option.",
    ),
  multiSelect: z
    .boolean()
    .default(false)
    .describe(
      "Set to true to allow the user to select multiple options instead of just one. Use when choices are not mutually exclusive.",
    ),
});

export const toolInputSchema = z.strictObject({
  questions: z
    .array(toolQuestionSchema)
    .min(1)
    .max(MAX_QUESTIONS)
    .describe("Questions to ask the user (1-4 questions)"),
});
export type ToolInput = z.infer<typeof toolInputSchema>;

interface ToolResultQuestion {
  question: string;
  details?: string;
  /** The artifacts as shown, the record of exactly what the user answered about. */
  artifacts?: InteractionArtifact[];
  header: string;
  options: Array<{ label: string; description?: string; preview?: string }>;
  multiSelect: boolean;
}

export interface ToolResultEditedArtifact {
  index: number;
  title: string;
  format: (typeof ARTIFACT_FORMATS)[number];
  path?: string;
  content: string;
  originalContent: string;
}

export interface ToolResultAnnotation {
  preview?: string;
  notes?: string;
  editedArtifacts?: ToolResultEditedArtifact[];
  attachments?: Array<{
    type: "localImage" | "localFile";
    projectId: string;
    path: string;
    name: string;
    mimeType?: string;
    sizeBytes?: number;
    sourceProjectId?: string;
    sourcePath?: string;
  }>;
}

export interface ToolResult {
  questions: ToolResultQuestion[];
  answers: Record<string, string>;
  response?: string;
  annotations?: Record<string, ToolResultAnnotation>;
  /** Exact selections and free text; answer strings alone are ambiguous. */
  submission?: InteractionResponse;
}
