/**
 * The enhanced response document: typed data a presentation model composes
 * after a turn ends, which Workstreams validates and draws below the original
 * response. It is data only. Every string renders as text, and links are
 * validated file paths or HTTP(S) URLs, so a document cannot carry markup,
 * styles, scripts, links that run commands, or event handlers; unknown fields
 * are rejected rather than ignored.
 *
 * The same validator runs on every preview candidate and again on the final
 * document before it is stored. `documentText` is the document's complete
 * text form: Copy writes it, and the preview tool returns it so the model can
 * check that nothing it wrote is hidden from a reader of the text.
 */
import { z } from "zod";
import { computeLineDiff } from "../prDiff.ts";
import { RECAP_STATES } from "../recap.ts";
import { extractResponseCodeBlocks } from "./codeBlocks.ts";

export const DOCUMENT_VERSION = 1;
export const ENHANCED_RESPONSE_VERSION = 2;

/**
 * Hard bounds on one document, checked before rendering anything.
 *
 * These are safety ceilings, not editorial targets: the presentation prompt
 * steers the model toward tighter scannability targets so minor character-count
 * overshoot or dense technical content still validates on the first call.
 */
export const DOCUMENT_LIMITS = {
  /** Serialized JSON size, in characters. */
  chars: 48_000,
  /** Blocks counted at every depth. */
  blocks: 40,
  /** A section may hold one more level of sections, no deeper. */
  sectionDepth: 2,
  /** Characters in one paragraph, note, list item, callout body, or plan step detail. */
  text: 4_000,
  /** Characters in a title, label, check name, or column heading. */
  title: 300,
  /** Characters in one row's gutter label. */
  rowLabel: 100,
  /** Characters in one link chip's label. */
  linkLabel: 140,
  /** Characters in one table cell. */
  cell: 600,
  /** Characters in one code block. */
  codeBlock: 8_000,
  /** Characters in a file path. */
  filePath: 1_024,
  /** Characters in a URL. */
  url: 2_048,
  /** Spans in one rich-text value. */
  spans: 250,
  listItems: 20,
  rowItems: 20,
  links: 16,
  checks: 24,
  columns: 6,
  rows: 30,
  /** Steps in a plan. */
  steps: 20,
  /** Structured paragraph/list blocks inside one plan step. */
  stepBlocks: 8,
  /** Notes in a plan. */
  notes: 12,
  /** Suggested replies under a plan. */
  replies: 4,
} as const;

/**
 * Hard bounds for an enhanced response (`version: 2`, `kind: "brief"`).
 *
 * Surface geometry fields (headlines, labels, gutter titles, collapsed finding
 * rows, table cells, diagram labels) stay tight to protect scannability.
 * Progressively disclosed and verbatim payload fields (code/diff/quote
 * excerpts, expanded finding sheets, discussion, and multi-paragraph prose)
 * carry generous safety ceilings so the model never drops or truncates content
 * just to satisfy a character budget.
 */
export const ENHANCED_RESPONSE_LIMITS = {
  /** Serialized JSON size safety ceiling, in characters. */
  chars: 200_000,
  /** Composable modules per brief. */
  modules: 12,
  /** Optional short plain-English result label above the headline. */
  verdictLabel: 32,
  /** Declarative headline at the top of the brief. */
  verdictHeadline: 120,
  /** Optional 1–2 sentence plain-English context framing under the headline. */
  lead: 700,
  /** Optional concise orientation bullets under `lead` instead of compound prose. */
  leadPoints: 4,
  leadPointText: 500,
  rowItems: 12,
  rowLabel: 80,
  rowText: 700,
  rowDetail: 1_500,
  listItems: 24,
  listItemText: 1_200,
  listItemDetail: 3_000,
  proseTitle: 120,
  proseBlocks: 24,
  proseParagraph: 4_000,
  proseListItems: 24,
  findingSections: 6,
  findingGroups: 12,
  findingItems: 24,
  findingItemsTotal: 60,
  findingLabel: 48,
  findingSummary: 400,
  findingGlance: 600,
  findingDetail: 4_000,
  findingAction: 1_600,
  findingSources: 12,
  findingBlocks: 10,
  findingBlockTitle: 120,
  findingFlag: 64,
  findingFlagNote: 1_600,
  findingVerificationSummary: 320,
  findingProof: 10_000,
  findingGroupSummary: 500,
  findingAppendices: 4,
  findingAppendixLabel: 96,
  findingAppendixItems: 100,
  findingAppendixParagraphs: 16,
  checks: 20,
  checkDetail: 600,
  comparisonColumns: 5,
  comparisonRows: 12,
  comparisonCell: 500,
  comparisonNote: 1_000,
  excerptLabel: 160,
  excerptCode: 60_000,
  excerptLanguage: 32,
  excerptAnnotations: 10,
  excerptAnnotationText: 800,
  excerptQuoteParagraphs: 60,
  excerptQuoteParagraph: 8_000,
  caveatText: 1_200,
  caveats: 2,
  reviewItems: 6,
  reviewItemText: 600,
  discussionParagraphs: 20,
  discussionParagraph: 4_000,
  discussionItems: 24,
  decisionTitle: 120,
  decisionIntro: 500,
  decisionItems: 3,
  decisionOptions: 3,
  decisionPrompt: 240,
  decisionOptionLabel: 140,
  decisionOptionDescription: 500,
  decisionReplyText: 500,
  flowTitle: 120,
  flowIntro: 500,
  flowLanes: 2,
  flowLaneLabel: 120,
  flowSteps: 5,
  flowStepLabel: 80,
  flowExits: 4,
  flowExitLabel: 80,
  flowExitDetail: 140,
  barsTitle: 120,
  barsIntro: 500,
  barsItems: 4,
  barsItemLabel: 80,
  barsItemSummary: 60,
  barsItemCaption: 320,
  barsSegments: 6,
  barsSegmentLabel: 60,
  links: 12,
  images: 6,
  imageCaption: 120,
  imageAlt: 320,
  slackChannel: 120,
  slackAuthor: 80,
  slackTimestamp: 48,
  slackMessages: 12,
  slackMessageText: 2_000,
  slackSelfHandles: 4,
  slackHandle: 60,
  prRepository: 120,
  prTitle: 200,
  prAuthor: 80,
  prBranch: 160,
  prLabels: 8,
  prLabel: 48,
  prCreatedAt: 48,
  prBody: 2_500,
  artifacts: 6,
  linkLabel: 140,
} as const;

export const IMAGE_MIME_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

/** Safe raster image MIME type for a file path, or null when unsupported. */
export function imageMimeType(filePath: string): string | null {
  const trimmed = filePath.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = trimmed.slice(dot).toLowerCase();
  return IMAGE_MIME_TYPES[ext] ?? null;
}

/** Same-origin plugin HTTP route serving a verified brief image file. */
export function enhancedResponseImageUrl(
  messageId: string,
  file: string,
): string {
  const params = new URLSearchParams({ messageId, file });
  return `/api/v1/plugins/workstreams/http/enhanced-response-image?${params.toString()}`;
}

const lineNumber = z.number().int().min(1).max(10_000_000);

/** A literal code span: drawn in the code face, copied inside backticks. */
const codeSpan = z.strictObject({ code: z.string().min(1) });

/** A bold inline emphasis span (`**...**`). */
const boldSpan = z.strictObject({ bold: z.string().min(1) });

/** An italic inline emphasis span (`*...*`). */
const italicSpan = z.strictObject({ italic: z.string().min(1) });

/**
 * An inline file link: opens BB's file preview (workspace-relative or host
 * absolute path, with optional line range). When `label` is omitted, the
 * file's basename (with line range) is shown.
 */
const fileSpan = z.strictObject({
  file: z.string().min(1),
  label: z.string().min(1).optional(),
  line: lineNumber.optional(),
  endLine: lineNumber.optional(),
});
export type FileSpan = z.infer<typeof fileSpan>;

/** An inline web link (`https://` or `http://` only). */
const urlSpan = z.strictObject({
  url: z.string().min(1),
  label: z.string().min(1),
});
export type UrlSpan = z.infer<typeof urlSpan>;

export type TextSpan =
  | string
  | { code: string }
  | { bold: string }
  | { italic: string }
  | FileSpan
  | UrlSpan;

/**
 * Text with optional code, bold, italic, file-link, and URL spans. Plain
 * strings are literal text: backticks, asterisks, and angle brackets render as
 * typed.
 */
const richText = z.union([
  z.string(),
  z
    .array(
      z.union([z.string(), codeSpan, boldSpan, italicSpan, fileSpan, urlSpan]),
    )
    .min(1),
]);
export type RichText = z.infer<typeof richText>;

/** A list entry: either plain rich text or a primary line with muted detail. */
const listItem = z.union([
  richText,
  z.strictObject({ text: richText, detail: richText.optional() }),
]);
export type ListItem = z.infer<typeof listItem>;

/** One labelled row in a `rows` block: short gutter label, primary text, optional muted detail. */
const rowItem = z.strictObject({
  label: richText,
  text: richText,
  detail: richText.optional(),
});
export type RowItem = z.infer<typeof rowItem>;

/** One interactive pill chip in a `links` block: a file path or a web URL. */
const linkItem = z.union([
  z.strictObject({
    label: z.string().min(1),
    file: z.string().min(1),
    line: lineNumber.optional(),
    endLine: lineNumber.optional(),
  }),
  z.strictObject({
    label: z.string().min(1),
    url: z.string().min(1),
  }),
]);
export type LinkItem = z.infer<typeof linkItem>;

export const CHECK_RESULTS = [
  "passed",
  "failed",
  "skipped",
  "blocked",
  "untested",
] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

const count = z.number().int().min(0).max(10_000_000);

const checkItem = z.strictObject({
  name: richText,
  result: z.enum(CHECK_RESULTS),
  detail: richText.optional(),
  /** Counts reported for this row. CI can report checks or individual tests. */
  totals: z
    .strictObject({
      passed: count.optional(),
      failed: count.optional(),
      skipped: count.optional(),
    })
    .optional(),
});
export type CheckItem = z.infer<typeof checkItem>;

const cell = z.union([richText, z.number().finite()]);

type BlockShape =
  | { type: "paragraph"; text: RichText }
  | { type: "list"; ordered?: boolean; items: ListItem[] }
  | { type: "rows"; title?: RichText; items: RowItem[] }
  | { type: "links"; title?: RichText; items: LinkItem[] }
  | { type: "code"; label?: RichText; code: string }
  | { type: "note"; text: RichText }
  | { type: "callout"; label?: RichText; title: RichText; text?: RichText }
  | {
      type: "checks";
      title?: RichText;
      scope?: RichText;
      items: CheckItem[];
    }
  | {
      type: "table";
      title?: RichText;
      caption?: RichText;
      columns: RichText[];
      rows: (RichText | number)[][];
    }
  | { type: "section"; title: RichText; blocks: BlockShape[] };

const block: z.ZodType<BlockShape> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("paragraph"), text: richText }),
    z.strictObject({
      type: z.literal("list"),
      ordered: z.boolean().optional(),
      items: z.array(listItem).min(1),
    }),
    z.strictObject({
      type: z.literal("rows"),
      title: richText.optional(),
      items: z.array(rowItem).min(1),
    }),
    z.strictObject({
      type: z.literal("links"),
      title: richText.optional(),
      items: z.array(linkItem).min(1),
    }),
    z.strictObject({
      type: z.literal("code"),
      label: richText.optional(),
      code: z.string().min(1),
    }),
    z.strictObject({ type: z.literal("note"), text: richText }),
    z.strictObject({
      type: z.literal("callout"),
      label: richText.optional(),
      title: richText,
      text: richText.optional(),
    }),
    z.strictObject({
      type: z.literal("checks"),
      title: richText.optional(),
      scope: richText.optional(),
      items: z.array(checkItem).min(1),
    }),
    z.strictObject({
      type: z.literal("table"),
      title: richText.optional(),
      caption: richText.optional(),
      columns: z.array(richText).min(1),
      rows: z.array(z.array(cell)),
    }),
    z.strictObject({
      type: z.literal("section"),
      title: richText,
      blocks: z.array(block).min(1),
    }),
  ]),
);
export type Block = BlockShape;

const proseBlockSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("paragraph"),
    text: richText,
  }),
  z.strictObject({
    type: z.literal("list"),
    ordered: z.boolean().optional(),
    items: z.array(listItem).min(1),
  }),
]);
export type ProseBlock = z.infer<typeof proseBlockSchema>;

const planStepSchema = z.strictObject({
  title: richText,
  detail: richText.optional(),
  blocks: z.array(proseBlockSchema).min(1).optional(),
});
export type PlanStep = z.infer<typeof planStepSchema>;

/**
 * A plan that waits for the user's approval. It draws as its own form rather
 * than as blocks: numbered steps (with optional prose detail and structured
 * paragraph/list blocks), then risks and notes, then Approve, with the replies
 * the user might send instead of approving beside it. Each reply is the exact
 * message a click sends; inline code spans render as code on the button while
 * sending the original string.
 */
const planSchema = z.strictObject({
  title: richText,
  summary: richText.optional(),
  steps: z.array(planStepSchema).min(1),
  risks: z.array(richText).min(1).optional(),
  notes: z
    .array(z.strictObject({ label: richText.optional(), text: richText }))
    .min(1)
    .optional(),
  replies: z.array(z.string()).min(1).optional(),
});
export type Plan = z.infer<typeof planSchema>;

export const FINDING_KINDS = [
  "note",
  "change",
  "fixed",
  "cause",
  "bug",
  "risk",
  "gap",
  "question",
  "win",
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** Color-tone group each finding kind renders in (`DocumentView`). */
export const FINDING_KIND_TONE_GROUP: Readonly<
  Record<FindingKind, "red" | "amber" | "accent" | "green" | "muted">
> = {
  bug: "red",
  risk: "amber",
  question: "accent",
  fixed: "green",
  win: "green",
  cause: "muted",
  gap: "muted",
  change: "muted",
  note: "muted",
};

/** Default visible label shown when a finding omits a custom `label`. */
export const DEFAULT_FINDING_LABEL: Readonly<Record<FindingKind, string>> = {
  bug: "Defect",
  risk: "Risk",
  question: "Question",
  fixed: "Fixed",
  win: "Verified",
  cause: "Cause",
  gap: "Gap",
  change: "Changed",
  note: "Note",
};

export const FINDING_SEVERITIES = ["high", "medium", "low"] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

const findingLocation = z.union([fileSpan, urlSpan]);
export type FindingLocation = z.infer<typeof findingLocation>;

const comparisonRow = z.strictObject({
  cells: z.array(cell).min(1),
  recommended: z.boolean().optional(),
});
export type ComparisonRow = z.infer<typeof comparisonRow>;

export const EXCERPT_FORMATS = ["code", "diff", "quote"] as const;
export type ExcerptFormat = (typeof EXCERPT_FORMATS)[number];

export const EXCERPT_ANNOTATION_TONES = [
  "info",
  "warning",
  "bug",
  "win",
] as const;
export type ExcerptAnnotationTone = (typeof EXCERPT_ANNOTATION_TONES)[number];

const excerptAnnotation = z.strictObject({
  line: lineNumber,
  endLine: lineNumber.optional(),
  tone: z.enum(EXCERPT_ANNOTATION_TONES).optional(),
  text: richText,
});
export type ExcerptAnnotation = z.infer<typeof excerptAnnotation>;

const excerptModuleSchema = z.strictObject({
  type: z.literal("excerpt"),
  format: z.enum(EXCERPT_FORMATS).optional(),
  label: richText,
  language: z.string().min(1).optional(),
  startLine: lineNumber.optional(),
  code: z.string().min(1).optional(),
  before: z.string().optional(),
  after: z.string().optional(),
  paragraphs: z.array(richText).min(1).optional(),
  annotations: z.array(excerptAnnotation).min(1).optional(),
  source: findingLocation.optional(),
  collapsed: z.boolean().optional(),
});
export type ExcerptEnhancedResponseModule = z.infer<typeof excerptModuleSchema>;

const findingBlockSchema = z.discriminatedUnion("type", [
  excerptModuleSchema,
  z.strictObject({
    type: z.literal("paragraph"),
    title: richText.optional(),
    text: richText,
  }),
  z.strictObject({
    type: z.literal("list"),
    title: richText.optional(),
    ordered: z.boolean().optional(),
    items: z.array(listItem).min(1),
  }),
  z.strictObject({
    type: z.literal("rows"),
    title: richText.optional(),
    items: z.array(rowItem).min(1),
  }),
]);
export type FindingBlock = z.infer<typeof findingBlockSchema>;

const findingVerificationSchema = z.strictObject({
  flag: z.string().min(1).optional(),
  note: richText.optional(),
  summary: z.string().min(1).optional(),
  proof: richText.optional(),
});
export type FindingVerification = z.infer<typeof findingVerificationSchema>;

const findingItem = z.strictObject({
  kind: z.enum(FINDING_KINDS),
  severity: z.enum(FINDING_SEVERITIES).optional(),
  label: z.string().min(1).optional(),
  summary: richText,
  glance: richText.optional(),
  detail: richText.optional(),
  blocks: z.array(findingBlockSchema).min(1).optional(),
  action: richText.optional(),
  sources: z.array(findingLocation).min(1).optional(),
  verification: findingVerificationSchema.optional(),
});
export type FindingItem = z.infer<typeof findingItem>;

const findingGroupSchema = z.strictObject({
  title: richText,
  summary: richText.optional(),
  collapsed: z.boolean().optional(),
  items: z.array(findingItem).min(1),
});
export type FindingGroup = z.infer<typeof findingGroupSchema>;

const findingSectionSchema = z.strictObject({
  title: richText.optional(),
  severity: z.enum(FINDING_SEVERITIES).optional(),
  ordered: z.boolean().optional(),
  items: z.array(findingItem).min(1).optional(),
  groups: z.array(findingGroupSchema).min(1).optional(),
});
export type FindingSection = z.infer<typeof findingSectionSchema>;

const findingAppendixItemSchema = z.strictObject({
  text: richText,
  detail: richText.optional(),
  source: findingLocation.optional(),
});
export type FindingAppendixItem = z.infer<typeof findingAppendixItemSchema>;

const findingAppendixSchema = z.strictObject({
  label: z.string().min(1),
  summary: richText.optional(),
  items: z.array(findingAppendixItemSchema).min(1).optional(),
  paragraphs: z.array(richText).min(1).optional(),
});
export type FindingAppendix = z.infer<typeof findingAppendixSchema>;

const findingDistributionSchema = z.strictObject({
  high: count,
  medium: count,
  low: count,
});
export type FindingDistribution = z.infer<typeof findingDistributionSchema>;

const findingsModuleSchema = z.strictObject({
  type: z.literal("findings"),
  distribution: findingDistributionSchema.optional(),
  sections: z.array(findingSectionSchema).min(1),
  appendices: z.array(findingAppendixSchema).min(1).optional(),
});
export type FindingsEnhancedResponseModule = z.infer<
  typeof findingsModuleSchema
>;

/** Every `FindingItem` across flat `items` and grouped `groups` in a findings module. */
export function allFindingItems(
  mod: FindingsEnhancedResponseModule,
): FindingItem[] {
  const out: FindingItem[] = [];
  for (const section of mod.sections) {
    if (section.items) out.push(...section.items);
    if (section.groups) {
      for (const group of section.groups) out.push(...group.items);
    }
  }
  return out;
}

const imageItem = z.strictObject({
  file: z.string().min(1),
  caption: z.string().min(1),
  alt: z.string().min(1).optional(),
});
export type ImageItem = z.infer<typeof imageItem>;

export const SLACK_CHANNEL_KINDS = [
  "channel",
  "private_channel",
  "dm",
  "group_dm",
] as const;
export type SlackChannelKind = (typeof SLACK_CHANNEL_KINDS)[number];

export const ENHANCED_RESPONSE_PULL_REQUEST_STATES = [
  "open",
  "draft",
  "merged",
  "closed",
] as const;
export type EnhancedResponsePullRequestState =
  (typeof ENHANCED_RESPONSE_PULL_REQUEST_STATES)[number];

const slackMessageItem = z.strictObject({
  author: z.string().min(1),
  bot: z.boolean().optional(),
  timestamp: z.string().min(1).optional(),
  url: z.string().min(1).optional(),
  reply: z.boolean().optional(),
  text: z.string().min(1),
});
export type SlackMessageItem = z.infer<typeof slackMessageItem>;

export const VISUAL_TONES = [
  "neutral",
  "accent",
  "attention",
  "complete",
  "failed",
] as const;
export type VisualTone = (typeof VISUAL_TONES)[number];

const flowExitSchema = z.strictObject({
  label: richText,
  detail: richText.optional(),
});
export type FlowExit = z.infer<typeof flowExitSchema>;

const flowLaneSchema = z.strictObject({
  label: richText,
  tone: z.enum(VISUAL_TONES).optional(),
  steps: z.array(richText).min(2),
  exits: z.array(flowExitSchema).min(1).optional(),
});
export type FlowLane = z.infer<typeof flowLaneSchema>;

const barSegmentSchema = z.strictObject({
  label: richText,
  count: z.number().finite().positive(),
  tone: z.enum(VISUAL_TONES).optional(),
});
export type BarSegment = z.infer<typeof barSegmentSchema>;

const barItemSchema = z.strictObject({
  label: richText,
  summary: richText.optional(),
  caption: richText.optional(),
  segments: z.array(barSegmentSchema).min(2),
});
export type BarItem = z.infer<typeof barItemSchema>;

const decisionOptionSchema = z.strictObject({
  label: richText,
  description: richText.optional(),
  recommended: z.boolean().optional(),
  replyText: z.string().min(1),
});
export type DecisionOption = z.infer<typeof decisionOptionSchema>;

const decisionItemSchema = z.strictObject({
  prompt: richText,
  options: z.array(decisionOptionSchema).min(2),
});
export type DecisionItem = z.infer<typeof decisionItemSchema>;

const enhancedResponseModuleSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("prose"),
    title: richText.optional(),
    blocks: z.array(proseBlockSchema).min(1),
  }),
  z.strictObject({
    type: z.literal("rows"),
    title: richText.optional(),
    items: z.array(rowItem).min(1),
  }),
  z.strictObject({
    type: z.literal("list"),
    title: richText.optional(),
    ordered: z.boolean().optional(),
    items: z.array(listItem).min(1),
  }),
  findingsModuleSchema,
  z.strictObject({
    type: z.literal("checks"),
    title: richText.optional(),
    scope: richText.optional(),
    items: z.array(checkItem).min(1),
  }),
  z.strictObject({
    type: z.literal("comparison"),
    title: richText.optional(),
    columns: z.array(richText).min(2),
    rows: z.array(comparisonRow).min(1),
    note: richText.optional(),
  }),
  excerptModuleSchema,
  z.strictObject({
    type: z.literal("caveat"),
    tone: z.enum(["warning", "info"]),
    title: richText.optional(),
    text: richText,
  }),
  z.strictObject({
    type: z.literal("review"),
    title: richText.optional(),
    items: z.array(richText).min(1),
  }),
  z.strictObject({
    type: z.literal("discussion"),
    title: richText.optional(),
    paragraphs: z.array(richText).min(1).optional(),
    items: z.array(rowItem).min(1).optional(),
  }),
  z.strictObject({
    type: z.literal("decisions"),
    title: richText.optional(),
    intro: richText.optional(),
    items: z.array(decisionItemSchema).min(1),
  }),
  z.strictObject({
    type: z.literal("flow"),
    title: richText.optional(),
    intro: richText.optional(),
    lanes: z.array(flowLaneSchema).min(1),
  }),
  z.strictObject({
    type: z.literal("bars"),
    title: richText.optional(),
    intro: richText.optional(),
    items: z.array(barItemSchema).min(1),
  }),
  z.strictObject({
    type: z.literal("links"),
    title: richText.optional(),
    items: z.array(linkItem).min(1),
  }),
  z.strictObject({
    type: z.literal("images"),
    title: richText.optional(),
    items: z.array(imageItem).min(1),
  }),
  z.strictObject({
    type: z.literal("slack"),
    channel: z.string().min(1).optional(),
    channelKind: z.enum(SLACK_CHANNEL_KINDS).optional(),
    isThread: z.boolean().optional(),
    url: z.string().min(1).optional(),
    selfHandles: z.array(z.string().min(1)).min(1).optional(),
    messages: z.array(slackMessageItem).min(1),
  }),
  z.strictObject({
    type: z.literal("pull_request"),
    repository: z.string().min(1),
    number: z.number().int().min(1).max(10_000_000),
    url: z.string().min(1),
    title: z.string().min(1),
    state: z.enum(ENHANCED_RESPONSE_PULL_REQUEST_STATES).optional(),
    author: z.string().min(1).optional(),
    baseBranch: z.string().min(1).optional(),
    headBranch: z.string().min(1).optional(),
    additions: count.optional(),
    deletions: count.optional(),
    changedFiles: count.optional(),
    labels: z.array(z.string().min(1)).min(1).optional(),
    createdAt: z.string().min(1).optional(),
    body: z.string().min(1).optional(),
    collapsed: z.boolean().optional(),
  }),
]);
export type EnhancedResponseModule = z.infer<
  typeof enhancedResponseModuleSchema
>;
export type ProseEnhancedResponseModule = Extract<
  EnhancedResponseModule,
  { type: "prose" }
>;
export type DecisionsEnhancedResponseModule = Extract<
  EnhancedResponseModule,
  { type: "decisions" }
>;
export type FlowEnhancedResponseModule = Extract<
  EnhancedResponseModule,
  { type: "flow" }
>;
export type BarsEnhancedResponseModule = Extract<
  EnhancedResponseModule,
  { type: "bars" }
>;
export type SlackEnhancedResponseModule = Extract<
  EnhancedResponseModule,
  { type: "slack" }
>;
export type PullRequestEnhancedResponseModule = Extract<
  EnhancedResponseModule,
  { type: "pull_request" }
>;

const LEGACY_ENHANCED_RESPONSE_STATES = [...RECAP_STATES, "review"] as const;

const enhancedResponseVerdictSchema = z.strictObject({
  /** Legacy stored brief field; no longer emitted or rendered. */
  state: z.enum(LEGACY_ENHANCED_RESPONSE_STATES).optional(),
  /** Optional short plain-English result label shown above the headline. */
  label: z.string().min(1).optional(),
  headline: richText,
});
export type EnhancedResponseVerdict = z.infer<
  typeof enhancedResponseVerdictSchema
>;

const enhancedResponseDocumentSchema = z.strictObject({
  version: z.literal(ENHANCED_RESPONSE_VERSION),
  kind: z.literal("brief"),
  verdict: enhancedResponseVerdictSchema.optional(),
  lead: richText.optional(),
  leadPoints: z.array(richText).min(1).optional(),
  modules: z.array(enhancedResponseModuleSchema).min(1),
  artifacts: z.array(linkItem).min(1).optional(),
});
export type EnhancedResponseDocument = z.infer<
  typeof enhancedResponseDocumentSchema
>;

const blocksDocumentSchema = z.strictObject({
  version: z.literal(DOCUMENT_VERSION),
  blocks: z.array(block).min(1),
});
const planDocumentSchema = z.strictObject({
  version: z.literal(DOCUMENT_VERSION),
  plan: planSchema,
});
export type BlocksDocument = { version: 1; blocks: Block[] };
export type PlanDocument = { version: 1; plan: Plan };
export type EnhancedDocument =
  EnhancedResponseDocument | BlocksDocument | PlanDocument;

export function isPlanDocument(
  document: EnhancedDocument,
): document is PlanDocument {
  return "plan" in document;
}

export function isEnhancedResponseDocument(
  document: EnhancedDocument,
): document is EnhancedResponseDocument {
  return "kind" in document && document.kind === "brief";
}

/** The message Approve sends to the thread. */
export const PLAN_APPROVAL_MESSAGE = "Approved.";

/** One problem with a candidate, at a field path such as `blocks[2].items[0].totals`. */
export type DocumentIssue = { path: string; message: string };

export type DocumentValidation =
  | { ok: true; document: EnhancedDocument }
  | { ok: false; issues: DocumentIssue[] };

/** Issues past this many are summarized, so a broken candidate stays readable. */
const MAX_ISSUES = 20;

function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const key of path) {
    if (typeof key === "number") out += `[${key}]`;
    else out += out ? `.${String(key)}` : String(key);
  }
  return out || "(document)";
}

/**
 * Tags that a reader would mistake for markup Workstreams renders. Text stays
 * literal either way; the issue tells the model to put markup in a code span.
 */
const HTML_TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i;
// Control characters other than tab and newline.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
const ANY_CONTROL = /[\u0000-\u001f\u007f]/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HASH_LINES = /#L\d+(?:-L?\d+)?$/;

function spansOf(text: RichText): TextSpan[] {
  return typeof text === "string" ? [text] : text;
}

/** Splits a list entry into its primary text and optional muted detail. */
export function listItemParts(item: ListItem): {
  text: RichText;
  detail?: RichText;
} {
  if (typeof item === "object" && !Array.isArray(item)) {
    return item.detail !== undefined
      ? { text: item.text, detail: item.detail }
      : { text: item.text };
  }
  return { text: item };
}

/** Readable label for a file link when no explicit `label` was given. */
export function fileDisplayLabel(
  file: string,
  line?: number,
  endLine?: number,
): string {
  const clean = file.replace(/\/+$/, "");
  const slash = clean.lastIndexOf("/");
  const base =
    slash >= 0 && slash < clean.length - 1 ? clean.slice(slash + 1) : clean;
  if (!line) return base;
  return endLine && endLine > line
    ? `${base}:${line}-${endLine}`
    : `${base}:${line}`;
}

/** The text a rich-text value shows, without code-span marks or link targets. */
export function plainText(text: RichText): string {
  return spansOf(text)
    .map((span) => {
      if (typeof span === "string") return span;
      if ("code" in span) return span.code;
      if ("bold" in span) return span.bold;
      if ("italic" in span) return span.italic;
      if ("url" in span) return span.label;
      return span.label ?? fileDisplayLabel(span.file, span.line, span.endLine);
    })
    .join("");
}

/** Validates an untrusted candidate: shape, bounds, then content rules. */
export function validateDocument(candidate: unknown): DocumentValidation {
  const issues: DocumentIssue[] = [];
  const add = (path: string, message: string) => {
    if (issues.length < MAX_ISSUES) issues.push({ path, message });
  };
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(candidate);
  } catch {
    // Cyclic or otherwise unserializable values cannot have come from JSON.
  }
  if (serialized === undefined)
    return {
      ok: false,
      issues: [{ path: "(document)", message: "Not a JSON value." }],
    };
  const isEnhancedResponseCandidate =
    !!candidate &&
    typeof candidate === "object" &&
    ("kind" in candidate
      ? (candidate as { kind?: unknown }).kind === "brief"
      : "modules" in candidate && !("blocks" in candidate));
  const charLimit = isEnhancedResponseCandidate
    ? ENHANCED_RESPONSE_LIMITS.chars
    : DOCUMENT_LIMITS.chars;
  if (serialized.length > charLimit)
    return {
      ok: false,
      issues: [
        {
          path: "(document)",
          message: `The document is ${serialized.length.toLocaleString("en-US")} characters as JSON; the limit is ${charLimit.toLocaleString("en-US")}. Shorten it.`,
        },
      ],
    };
  // Pick the schema by discriminant so issues name the fields the candidate
  // meant rather than a union's "no shape matched".
  const planned =
    !!candidate && typeof candidate === "object" && "plan" in candidate;
  const parsed = (
    isEnhancedResponseCandidate
      ? enhancedResponseDocumentSchema
      : planned
        ? planDocumentSchema
        : blocksDocumentSchema
  ).safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      add(formatPath(issue.path), issue.message);
    return { ok: false, issues };
  }
  const document = parsed.data as EnhancedDocument;
  let blocks = 0;
  const checkFileTarget = (
    file: string,
    line: number | undefined,
    endLine: number | undefined,
    path: string,
  ) => {
    const trimmed = file.trim();
    if (!trimmed) {
      add(`${path}.file`, "File path is empty.");
      return;
    }
    if (file.length > DOCUMENT_LIMITS.filePath)
      add(
        `${path}.file`,
        `File path is ${file.length} characters; the limit is ${DOCUMENT_LIMITS.filePath}.`,
      );
    if (ANY_CONTROL.test(file))
      add(`${path}.file`, "File path contains control characters.");
    if (file.startsWith("//") || URL_SCHEME.test(file))
      add(`${path}.file`, "Use a file path, not a URL scheme.");
    if (file.endsWith("/"))
      add(`${path}.file`, "Link a file, not a directory.");
    if (HASH_LINES.test(file))
      add(
        `${path}.file`,
        "Put line numbers in line and endLine rather than #L in file.",
      );
    if (!file.startsWith("/") && file.split("/").includes(".."))
      add(`${path}.file`, "Relative file paths cannot use '..'.");
    if (endLine !== undefined && line === undefined)
      add(`${path}.endLine`, "Set line when setting endLine.");
    else if (endLine !== undefined && line !== undefined && endLine < line)
      add(`${path}.endLine`, "endLine must be at least line.");
  };
  const checkUrlTarget = (url: string, path: string) => {
    if (url.length > DOCUMENT_LIMITS.url)
      add(
        `${path}.url`,
        `URL is ${url.length} characters; the limit is ${DOCUMENT_LIMITS.url}.`,
      );
    if (ANY_CONTROL.test(url) || /\s/.test(url)) {
      add(`${path}.url`, "URL cannot contain spaces or control characters.");
      return;
    }
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(url);
    } catch {
      // handled below
    }
    if (
      !parsedUrl ||
      (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:")
    )
      add(`${path}.url`, "Use an https:// or http:// URL.");
  };
  const checkPlainLabel = (value: string, path: string, limit: number) => {
    if (!value.trim()) add(path, "Label is empty.");
    if (value.length > limit)
      add(path, `Label is ${value.length} characters; the limit is ${limit}.`);
    if (CONTROL.test(value)) add(path, "Label contains control characters.");
    if (HTML_TAG.test(value)) {
      const match = HTML_TAG.exec(value);
      add(
        path,
        match
          ? `HTML is not rendered (found "${match[0]}"). Use plain text.`
          : "HTML is not rendered. Use plain text.",
      );
    }
  };
  const text = (value: RichText, path: string, limit: number) => {
    const spans = spansOf(value);
    if (spans.length > DOCUMENT_LIMITS.spans)
      add(path, `Use at most ${DOCUMENT_LIMITS.spans} spans.`);
    const shown = plainText(value);
    if (!shown.trim()) add(path, "Text is empty.");
    if (shown.length > limit)
      add(path, `Text is ${shown.length} characters; the limit is ${limit}.`);
    if (CONTROL.test(shown)) add(path, "Text contains control characters.");
    spans.forEach((span, i) => {
      const at = typeof value === "string" ? path : `${path}[${i}]`;
      if (typeof span === "string") {
        const match = HTML_TAG.exec(span);
        if (match)
          add(
            at,
            `HTML is not rendered (found "${match[0]}"). Put literal markup in a code span.`,
          );
        return;
      }
      if ("code" in span) return;
      if ("bold" in span || "italic" in span) {
        const inner = "bold" in span ? span.bold : span.italic;
        const match = HTML_TAG.exec(inner);
        if (match)
          add(
            at,
            `HTML is not rendered (found "${match[0]}"). Put literal markup in a code span.`,
          );
        return;
      }
      if ("url" in span) {
        checkUrlTarget(span.url, at);
        checkPlainLabel(span.label, `${at}.label`, DOCUMENT_LIMITS.title);
        return;
      }
      checkFileTarget(span.file, span.line, span.endLine, at);
      if (span.label !== undefined)
        checkPlainLabel(span.label, `${at}.label`, DOCUMENT_LIMITS.title);
    });
  };
  const optional = (
    value: RichText | undefined,
    path: string,
    limit: number,
  ) => {
    if (value !== undefined) text(value, path, limit);
  };
  const visit = (list: readonly Block[], path: string, depth: number) => {
    list.forEach((item, i) => {
      const at = `${path}[${i}]`;
      blocks++;
      switch (item.type) {
        case "paragraph":
        case "note":
          text(item.text, `${at}.text`, DOCUMENT_LIMITS.text);
          break;
        case "list":
          if (item.items.length > DOCUMENT_LIMITS.listItems)
            add(
              `${at}.items`,
              `Use at most ${DOCUMENT_LIMITS.listItems} items.`,
            );
          item.items.forEach((entry, j) => {
            const parts = listItemParts(entry);
            const where = `${at}.items[${j}]`;
            if (typeof entry === "object" && !Array.isArray(entry)) {
              text(parts.text, `${where}.text`, DOCUMENT_LIMITS.text);
              optional(parts.detail, `${where}.detail`, DOCUMENT_LIMITS.text);
            } else {
              text(parts.text, where, DOCUMENT_LIMITS.text);
            }
          });
          break;
        case "rows":
          optional(item.title, `${at}.title`, DOCUMENT_LIMITS.title);
          if (item.items.length > DOCUMENT_LIMITS.rowItems)
            add(`${at}.items`, `Use at most ${DOCUMENT_LIMITS.rowItems} rows.`);
          item.items.forEach((row, j) => {
            const where = `${at}.items[${j}]`;
            text(row.label, `${where}.label`, DOCUMENT_LIMITS.rowLabel);
            text(row.text, `${where}.text`, DOCUMENT_LIMITS.text);
            optional(row.detail, `${where}.detail`, DOCUMENT_LIMITS.text);
          });
          break;
        case "links":
          optional(item.title, `${at}.title`, DOCUMENT_LIMITS.title);
          if (item.items.length > DOCUMENT_LIMITS.links)
            add(`${at}.items`, `Use at most ${DOCUMENT_LIMITS.links} links.`);
          item.items.forEach((entry, j) => {
            const where = `${at}.items[${j}]`;
            checkPlainLabel(
              entry.label,
              `${where}.label`,
              DOCUMENT_LIMITS.linkLabel,
            );
            if ("url" in entry) checkUrlTarget(entry.url, where);
            else checkFileTarget(entry.file, entry.line, entry.endLine, where);
          });
          break;
        case "code":
          optional(item.label, `${at}.label`, DOCUMENT_LIMITS.title);
          if (!item.code.trim()) add(`${at}.code`, "Code block is empty.");
          if (item.code.length > DOCUMENT_LIMITS.codeBlock)
            add(
              `${at}.code`,
              `Code block is ${item.code.length} characters; the limit is ${DOCUMENT_LIMITS.codeBlock}.`,
            );
          if (CONTROL.test(item.code))
            add(`${at}.code`, "Code block contains control characters.");
          break;
        case "callout":
          optional(item.label, `${at}.label`, DOCUMENT_LIMITS.title);
          text(item.title, `${at}.title`, DOCUMENT_LIMITS.title);
          optional(item.text, `${at}.text`, DOCUMENT_LIMITS.text);
          break;
        case "checks":
          optional(item.title, `${at}.title`, DOCUMENT_LIMITS.title);
          optional(item.scope, `${at}.scope`, DOCUMENT_LIMITS.title);
          if (item.items.length > DOCUMENT_LIMITS.checks)
            add(`${at}.items`, `Use at most ${DOCUMENT_LIMITS.checks} checks.`);
          item.items.forEach((check, j) => {
            const where = `${at}.items[${j}]`;
            text(check.name, `${where}.name`, DOCUMENT_LIMITS.title);
            optional(check.detail, `${where}.detail`, DOCUMENT_LIMITS.text);
            const totals = check.totals;
            if (!totals) return;
            const reported = [totals.passed, totals.failed, totals.skipped];
            if (reported.every((n) => n === undefined))
              add(
                `${where}.totals`,
                "Report at least one count, or omit totals.",
              );
            if (check.result === "passed" && (totals.failed ?? 0) > 0)
              add(
                `${where}.result`,
                `A check that reports ${totals.failed} failed tests did not pass.`,
              );
          });
          break;
        case "table":
          optional(item.title, `${at}.title`, DOCUMENT_LIMITS.title);
          optional(item.caption, `${at}.caption`, DOCUMENT_LIMITS.text);
          if (item.columns.length > DOCUMENT_LIMITS.columns)
            add(
              `${at}.columns`,
              `Use at most ${DOCUMENT_LIMITS.columns} columns.`,
            );
          item.columns.forEach((column, j) =>
            text(column, `${at}.columns[${j}]`, DOCUMENT_LIMITS.title),
          );
          if (item.rows.length > DOCUMENT_LIMITS.rows)
            add(`${at}.rows`, `Use at most ${DOCUMENT_LIMITS.rows} rows.`);
          item.rows.forEach((row, j) => {
            if (row.length !== item.columns.length)
              add(
                `${at}.rows[${j}]`,
                `Row has ${row.length} cells; the table has ${item.columns.length} columns.`,
              );
            row.forEach((value, k) => {
              if (typeof value !== "number")
                text(value, `${at}.rows[${j}][${k}]`, DOCUMENT_LIMITS.cell);
            });
          });
          break;
        case "section":
          text(item.title, `${at}.title`, DOCUMENT_LIMITS.title);
          if (depth >= DOCUMENT_LIMITS.sectionDepth)
            add(
              at,
              `Sections nest at most ${DOCUMENT_LIMITS.sectionDepth} deep.`,
            );
          else visit(item.blocks, `${at}.blocks`, depth + 1);
          break;
      }
    });
  };
  const bounded = (
    count: number,
    limit: number,
    path: string,
    noun: string,
  ) => {
    if (count > limit) add(path, `Use at most ${limit} ${noun}.`);
  };
  if (isEnhancedResponseDocument(document)) {
    const checkFindingLocation = (loc: FindingLocation, path: string) => {
      if ("url" in loc) {
        checkUrlTarget(loc.url, path);
        checkPlainLabel(loc.label, `${path}.label`, DOCUMENT_LIMITS.title);
      } else {
        checkFileTarget(loc.file, loc.line, loc.endLine, path);
        if (loc.label !== undefined)
          checkPlainLabel(loc.label, `${path}.label`, DOCUMENT_LIMITS.title);
      }
    };
    const checkExcerpt = (
      excerpt: ExcerptEnhancedResponseModule,
      at: string,
    ) => {
      text(excerpt.label, `${at}.label`, ENHANCED_RESPONSE_LIMITS.excerptLabel);
      const format = excerpt.format ?? "code";
      if (excerpt.source) checkFindingLocation(excerpt.source, `${at}.source`);
      const checkLanguage = () => {
        if (excerpt.language === undefined) return;
        if (excerpt.language.length > ENHANCED_RESPONSE_LIMITS.excerptLanguage)
          add(
            `${at}.language`,
            `Language is ${excerpt.language.length} characters; the limit is ${ENHANCED_RESPONSE_LIMITS.excerptLanguage}.`,
          );
        if (!/^[A-Za-z0-9_+#.-]+$/.test(excerpt.language))
          add(
            `${at}.language`,
            "Language must be a plain identifier (such as ts, tsx, sql, json, or sh).",
          );
      };
      const checkAnnotations = () => {
        if (!excerpt.annotations) return;
        bounded(
          excerpt.annotations.length,
          ENHANCED_RESPONSE_LIMITS.excerptAnnotations,
          `${at}.annotations`,
          "annotations",
        );
        excerpt.annotations.forEach((ann, j) => {
          const where = `${at}.annotations[${j}]`;
          if (ann.endLine !== undefined && ann.endLine < ann.line)
            add(
              `${where}.endLine`,
              "Annotation end line must be at or after its start line.",
            );
          text(
            ann.text,
            `${where}.text`,
            ENHANCED_RESPONSE_LIMITS.excerptAnnotationText,
          );
        });
      };
      const checkRawCode = (value: string, fieldPath: string) => {
        if (value.length > ENHANCED_RESPONSE_LIMITS.excerptCode)
          add(
            fieldPath,
            `Excerpt is ${value.length} characters; the limit is ${ENHANCED_RESPONSE_LIMITS.excerptCode}.`,
          );
        if (CONTROL.test(value))
          add(fieldPath, "Excerpt contains control characters.");
      };
      if (format === "quote") {
        if (!excerpt.paragraphs)
          add(`${at}.paragraphs`, "Quote excerpt requires paragraphs.");
        else {
          bounded(
            excerpt.paragraphs.length,
            ENHANCED_RESPONSE_LIMITS.excerptQuoteParagraphs,
            `${at}.paragraphs`,
            "paragraphs",
          );
          excerpt.paragraphs.forEach((p, j) =>
            text(
              p,
              `${at}.paragraphs[${j}]`,
              ENHANCED_RESPONSE_LIMITS.excerptQuoteParagraph,
            ),
          );
        }
        if (excerpt.code !== undefined)
          add(`${at}.code`, "Quote excerpt uses paragraphs, not code.");
        if (excerpt.before !== undefined || excerpt.after !== undefined)
          add(
            `${at}.before`,
            "Quote excerpt does not accept before/after diff text.",
          );
        if (excerpt.language !== undefined)
          add(`${at}.language`, "Quote excerpt does not accept language.");
        if (excerpt.startLine !== undefined)
          add(`${at}.startLine`, "Quote excerpt does not accept startLine.");
        if (excerpt.annotations !== undefined)
          add(
            `${at}.annotations`,
            "Quote excerpt does not accept line annotations.",
          );
      } else if (format === "diff") {
        if (excerpt.paragraphs !== undefined)
          add(
            `${at}.paragraphs`,
            "Diff excerpt uses code or before/after, not paragraphs.",
          );
        const hasPair =
          excerpt.before !== undefined || excerpt.after !== undefined;
        if (excerpt.code !== undefined && hasPair) {
          add(
            `${at}.code`,
            "Diff excerpt takes either code or before/after, not both.",
          );
        } else if (hasPair) {
          if (excerpt.before === undefined || excerpt.after === undefined) {
            add(
              `${at}.before`,
              "Diff excerpt with before/after must provide both strings.",
            );
          } else {
            if (!excerpt.before.trim() && !excerpt.after.trim())
              add(`${at}.before`, "Diff excerpt is empty.");
            checkRawCode(excerpt.before, `${at}.before`);
            checkRawCode(excerpt.after, `${at}.after`);
          }
        } else if (excerpt.code !== undefined) {
          if (!excerpt.code.trim()) add(`${at}.code`, "Excerpt code is empty.");
          checkRawCode(excerpt.code, `${at}.code`);
        } else {
          add(
            `${at}.code`,
            "Diff excerpt requires code or a before/after pair.",
          );
        }
        checkLanguage();
        checkAnnotations();
      } else {
        if (excerpt.paragraphs !== undefined)
          add(`${at}.paragraphs`, "Code excerpt uses code, not paragraphs.");
        if (excerpt.before !== undefined || excerpt.after !== undefined)
          add(
            `${at}.before`,
            "Code excerpt does not accept before/after; use format: 'diff'.",
          );
        if (excerpt.code === undefined) {
          add(`${at}.code`, "Code excerpt requires code.");
        } else {
          if (!excerpt.code.trim()) add(`${at}.code`, "Excerpt code is empty.");
          checkRawCode(excerpt.code, `${at}.code`);
        }
        checkLanguage();
        checkAnnotations();
      }
    };
    const checkFindingItem = (finding: FindingItem, where: string) => {
      if (finding.label !== undefined)
        checkPlainLabel(
          finding.label,
          `${where}.label`,
          ENHANCED_RESPONSE_LIMITS.findingLabel,
        );
      text(
        finding.summary,
        `${where}.summary`,
        ENHANCED_RESPONSE_LIMITS.findingSummary,
      );
      optional(
        finding.glance,
        `${where}.glance`,
        ENHANCED_RESPONSE_LIMITS.findingGlance,
      );
      optional(
        finding.detail,
        `${where}.detail`,
        ENHANCED_RESPONSE_LIMITS.findingDetail,
      );
      if (finding.blocks) {
        bounded(
          finding.blocks.length,
          ENHANCED_RESPONSE_LIMITS.findingBlocks,
          `${where}.blocks`,
          "blocks",
        );
        finding.blocks.forEach((entry, k) => {
          const blockPath = `${where}.blocks[${k}]`;
          switch (entry.type) {
            case "excerpt":
              checkExcerpt(entry, blockPath);
              break;
            case "paragraph":
              optional(
                entry.title,
                `${blockPath}.title`,
                ENHANCED_RESPONSE_LIMITS.findingBlockTitle,
              );
              text(
                entry.text,
                `${blockPath}.text`,
                ENHANCED_RESPONSE_LIMITS.findingDetail,
              );
              break;
            case "list":
              optional(
                entry.title,
                `${blockPath}.title`,
                ENHANCED_RESPONSE_LIMITS.findingBlockTitle,
              );
              bounded(
                entry.items.length,
                ENHANCED_RESPONSE_LIMITS.listItems,
                `${blockPath}.items`,
                "items",
              );
              entry.items.forEach((li, m) => {
                const liPath = `${blockPath}.items[${m}]`;
                const parts = listItemParts(li);
                text(
                  parts.text,
                  `${liPath}.text`,
                  ENHANCED_RESPONSE_LIMITS.listItemText,
                );
                optional(
                  parts.detail,
                  `${liPath}.detail`,
                  ENHANCED_RESPONSE_LIMITS.listItemDetail,
                );
              });
              break;
            case "rows":
              optional(
                entry.title,
                `${blockPath}.title`,
                ENHANCED_RESPONSE_LIMITS.findingBlockTitle,
              );
              bounded(
                entry.items.length,
                ENHANCED_RESPONSE_LIMITS.rowItems,
                `${blockPath}.items`,
                "rows",
              );
              entry.items.forEach((row, m) => {
                const rowPath = `${blockPath}.items[${m}]`;
                text(
                  row.label,
                  `${rowPath}.label`,
                  ENHANCED_RESPONSE_LIMITS.rowLabel,
                );
                text(
                  row.text,
                  `${rowPath}.text`,
                  ENHANCED_RESPONSE_LIMITS.rowText,
                );
                optional(
                  row.detail,
                  `${rowPath}.detail`,
                  ENHANCED_RESPONSE_LIMITS.rowDetail,
                );
              });
              break;
          }
        });
      }
      optional(
        finding.action,
        `${where}.action`,
        ENHANCED_RESPONSE_LIMITS.findingAction,
      );
      if (finding.sources) {
        bounded(
          finding.sources.length,
          ENHANCED_RESPONSE_LIMITS.findingSources,
          `${where}.sources`,
          "sources",
        );
        finding.sources.forEach((src, k) =>
          checkFindingLocation(src, `${where}.sources[${k}]`),
        );
      }
      if (finding.verification) {
        const vPath = `${where}.verification`;
        if (finding.verification.flag !== undefined)
          checkPlainLabel(
            finding.verification.flag,
            `${vPath}.flag`,
            ENHANCED_RESPONSE_LIMITS.findingFlag,
          );
        optional(
          finding.verification.note,
          `${vPath}.note`,
          ENHANCED_RESPONSE_LIMITS.findingFlagNote,
        );
        if (finding.verification.summary !== undefined)
          checkPlainLabel(
            finding.verification.summary,
            `${vPath}.summary`,
            ENHANCED_RESPONSE_LIMITS.findingVerificationSummary,
          );
        optional(
          finding.verification.proof,
          `${vPath}.proof`,
          ENHANCED_RESPONSE_LIMITS.findingProof,
        );
        if (
          finding.verification.flag === undefined &&
          finding.verification.note === undefined &&
          finding.verification.summary === undefined &&
          finding.verification.proof === undefined
        ) {
          add(
            vPath,
            "Provide at least one verification field, or omit verification.",
          );
        }
      }
    };
    if (document.verdict) {
      if (document.verdict.label !== undefined) {
        checkPlainLabel(
          document.verdict.label,
          "verdict.label",
          ENHANCED_RESPONSE_LIMITS.verdictLabel,
        );
      }
      text(
        document.verdict.headline,
        "verdict.headline",
        ENHANCED_RESPONSE_LIMITS.verdictHeadline,
      );
    }
    optional(document.lead, "lead", ENHANCED_RESPONSE_LIMITS.lead);
    if (document.leadPoints) {
      bounded(
        document.leadPoints.length,
        ENHANCED_RESPONSE_LIMITS.leadPoints,
        "leadPoints",
        "lead points",
      );
      document.leadPoints.forEach((point, j) => {
        text(point, `leadPoints[${j}]`, ENHANCED_RESPONSE_LIMITS.leadPointText);
      });
    }
    if (document.artifacts) {
      bounded(
        document.artifacts.length,
        ENHANCED_RESPONSE_LIMITS.artifacts,
        "artifacts",
        "artifacts",
      );
      document.artifacts.forEach((entry, j) => {
        const where = `artifacts[${j}]`;
        checkPlainLabel(
          entry.label,
          `${where}.label`,
          ENHANCED_RESPONSE_LIMITS.linkLabel,
        );
        if ("url" in entry) checkUrlTarget(entry.url, where);
        else checkFileTarget(entry.file, entry.line, entry.endLine, where);
      });
    }
    bounded(
      document.modules.length,
      ENHANCED_RESPONSE_LIMITS.modules,
      "modules",
      "modules",
    );
    let caveats = 0;
    document.modules.forEach((mod, i) => {
      const at = `modules[${i}]`;
      switch (mod.type) {
        case "rows":
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.rowItems,
            `${at}.items`,
            "rows",
          );
          mod.items.forEach((row, j) => {
            const where = `${at}.items[${j}]`;
            text(
              row.label,
              `${where}.label`,
              ENHANCED_RESPONSE_LIMITS.rowLabel,
            );
            text(row.text, `${where}.text`, ENHANCED_RESPONSE_LIMITS.rowText);
            optional(
              row.detail,
              `${where}.detail`,
              ENHANCED_RESPONSE_LIMITS.rowDetail,
            );
          });
          break;
        case "prose":
          optional(
            mod.title,
            `${at}.title`,
            ENHANCED_RESPONSE_LIMITS.proseTitle,
          );
          bounded(
            mod.blocks.length,
            ENHANCED_RESPONSE_LIMITS.proseBlocks,
            `${at}.blocks`,
            "prose blocks",
          );
          mod.blocks.forEach((entry, j) => {
            const bPath = `${at}.blocks[${j}]`;
            if (entry.type === "paragraph") {
              text(
                entry.text,
                `${bPath}.text`,
                ENHANCED_RESPONSE_LIMITS.proseParagraph,
              );
            } else {
              bounded(
                entry.items.length,
                ENHANCED_RESPONSE_LIMITS.proseListItems,
                `${bPath}.items`,
                "items",
              );
              entry.items.forEach((item, k) => {
                const where = `${bPath}.items[${k}]`;
                const parts = listItemParts(item);
                text(
                  parts.text,
                  `${where}.text`,
                  ENHANCED_RESPONSE_LIMITS.listItemText,
                );
                optional(
                  parts.detail,
                  `${where}.detail`,
                  ENHANCED_RESPONSE_LIMITS.listItemDetail,
                );
              });
            }
          });
          break;
        case "list":
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.listItems,
            `${at}.items`,
            "items",
          );
          mod.items.forEach((item, j) => {
            const where = `${at}.items[${j}]`;
            const parts = listItemParts(item);
            text(
              parts.text,
              `${where}.text`,
              ENHANCED_RESPONSE_LIMITS.listItemText,
            );
            optional(
              parts.detail,
              `${where}.detail`,
              ENHANCED_RESPONSE_LIMITS.listItemDetail,
            );
          });
          break;
        case "findings": {
          if (mod.distribution) {
            const total =
              mod.distribution.high +
              mod.distribution.medium +
              mod.distribution.low;
            if (total === 0)
              add(
                `${at}.distribution`,
                "Distribution must have at least one positive count.",
              );
          }
          bounded(
            mod.sections.length,
            ENHANCED_RESPONSE_LIMITS.findingSections,
            `${at}.sections`,
            "sections",
          );
          let totalFindings = 0;
          mod.sections.forEach((section, sIdx) => {
            const sPath = `${at}.sections[${sIdx}]`;
            optional(section.title, `${sPath}.title`, DOCUMENT_LIMITS.title);
            if (!section.items && !section.groups) {
              add(sPath, "Finding section requires items or groups.");
            }
            if (section.items && section.groups) {
              add(sPath, "Finding section takes items or groups, not both.");
            }
            if (section.items) {
              bounded(
                section.items.length,
                ENHANCED_RESPONSE_LIMITS.findingItems,
                `${sPath}.items`,
                "findings",
              );
              totalFindings += section.items.length;
              section.items.forEach((finding, j) =>
                checkFindingItem(finding, `${sPath}.items[${j}]`),
              );
            }
            if (section.groups) {
              bounded(
                section.groups.length,
                ENHANCED_RESPONSE_LIMITS.findingGroups,
                `${sPath}.groups`,
                "groups",
              );
              section.groups.forEach((group, gIdx) => {
                const gPath = `${sPath}.groups[${gIdx}]`;
                text(group.title, `${gPath}.title`, DOCUMENT_LIMITS.title);
                optional(
                  group.summary,
                  `${gPath}.summary`,
                  ENHANCED_RESPONSE_LIMITS.findingGroupSummary,
                );
                bounded(
                  group.items.length,
                  ENHANCED_RESPONSE_LIMITS.findingItems,
                  `${gPath}.items`,
                  "findings",
                );
                totalFindings += group.items.length;
                group.items.forEach((finding, j) =>
                  checkFindingItem(finding, `${gPath}.items[${j}]`),
                );
              });
            }
          });
          bounded(
            totalFindings,
            ENHANCED_RESPONSE_LIMITS.findingItemsTotal,
            `${at}.sections`,
            "total findings",
          );
          if (mod.appendices) {
            bounded(
              mod.appendices.length,
              ENHANCED_RESPONSE_LIMITS.findingAppendices,
              `${at}.appendices`,
              "appendices",
            );
            mod.appendices.forEach((app, aIdx) => {
              const aPath = `${at}.appendices[${aIdx}]`;
              checkPlainLabel(
                app.label,
                `${aPath}.label`,
                ENHANCED_RESPONSE_LIMITS.findingAppendixLabel,
              );
              optional(
                app.summary,
                `${aPath}.summary`,
                ENHANCED_RESPONSE_LIMITS.findingGroupSummary,
              );
              if (!app.items && !app.paragraphs)
                add(aPath, "Appendix requires items or paragraphs.");
              if (app.items) {
                bounded(
                  app.items.length,
                  ENHANCED_RESPONSE_LIMITS.findingAppendixItems,
                  `${aPath}.items`,
                  "items",
                );
                app.items.forEach((entry, j) => {
                  const ePath = `${aPath}.items[${j}]`;
                  text(
                    entry.text,
                    `${ePath}.text`,
                    ENHANCED_RESPONSE_LIMITS.listItemText,
                  );
                  optional(
                    entry.detail,
                    `${ePath}.detail`,
                    ENHANCED_RESPONSE_LIMITS.listItemDetail,
                  );
                  if (entry.source)
                    checkFindingLocation(entry.source, `${ePath}.source`);
                });
              }
              if (app.paragraphs) {
                bounded(
                  app.paragraphs.length,
                  ENHANCED_RESPONSE_LIMITS.findingAppendixParagraphs,
                  `${aPath}.paragraphs`,
                  "paragraphs",
                );
                app.paragraphs.forEach((p, j) =>
                  text(
                    p,
                    `${aPath}.paragraphs[${j}]`,
                    ENHANCED_RESPONSE_LIMITS.discussionParagraph,
                  ),
                );
              }
            });
          }
          break;
        }
        case "checks":
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          optional(mod.scope, `${at}.scope`, DOCUMENT_LIMITS.title);
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.checks,
            `${at}.items`,
            "checks",
          );
          mod.items.forEach((check, j) => {
            const where = `${at}.items[${j}]`;
            text(check.name, `${where}.name`, DOCUMENT_LIMITS.title);
            optional(
              check.detail,
              `${where}.detail`,
              ENHANCED_RESPONSE_LIMITS.checkDetail,
            );
            const totals = check.totals;
            if (!totals) return;
            const reported = [totals.passed, totals.failed, totals.skipped];
            if (reported.every((n) => n === undefined))
              add(
                `${where}.totals`,
                "Report at least one count, or omit totals.",
              );
            if (check.result === "passed" && (totals.failed ?? 0) > 0)
              add(
                `${where}.result`,
                `A check that reports ${totals.failed} failed tests did not pass.`,
              );
          });
          break;
        case "comparison": {
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          bounded(
            mod.columns.length,
            ENHANCED_RESPONSE_LIMITS.comparisonColumns,
            `${at}.columns`,
            "columns",
          );
          mod.columns.forEach((column, j) =>
            text(column, `${at}.columns[${j}]`, DOCUMENT_LIMITS.title),
          );
          bounded(
            mod.rows.length,
            ENHANCED_RESPONSE_LIMITS.comparisonRows,
            `${at}.rows`,
            "rows",
          );
          let recommended = 0;
          mod.rows.forEach((row, j) => {
            if (row.recommended) recommended++;
            if (row.cells.length !== mod.columns.length)
              add(
                `${at}.rows[${j}].cells`,
                `Row has ${row.cells.length} cells; the table has ${mod.columns.length} columns.`,
              );
            row.cells.forEach((value, k) => {
              if (typeof value !== "number")
                text(
                  value,
                  `${at}.rows[${j}].cells[${k}]`,
                  ENHANCED_RESPONSE_LIMITS.comparisonCell,
                );
            });
          });
          if (recommended > 1)
            add(`${at}.rows`, "Mark at most one row as recommended.");
          optional(
            mod.note,
            `${at}.note`,
            ENHANCED_RESPONSE_LIMITS.comparisonNote,
          );
          break;
        }
        case "excerpt":
          checkExcerpt(mod, at);
          break;
        case "caveat":
          caveats++;
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          text(mod.text, `${at}.text`, ENHANCED_RESPONSE_LIMITS.caveatText);
          break;
        case "review":
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.reviewItems,
            `${at}.items`,
            "review steps",
          );
          mod.items.forEach((step, j) =>
            text(
              step,
              `${at}.items[${j}]`,
              ENHANCED_RESPONSE_LIMITS.reviewItemText,
            ),
          );
          break;
        case "discussion":
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          if (!mod.paragraphs && !mod.items) {
            add(at, "Discussion requires paragraphs or items.");
          }
          if (mod.paragraphs) {
            bounded(
              mod.paragraphs.length,
              ENHANCED_RESPONSE_LIMITS.discussionParagraphs,
              `${at}.paragraphs`,
              "paragraphs",
            );
            mod.paragraphs.forEach((paragraph, j) =>
              text(
                paragraph,
                `${at}.paragraphs[${j}]`,
                ENHANCED_RESPONSE_LIMITS.discussionParagraph,
              ),
            );
          }
          if (mod.items) {
            bounded(
              mod.items.length,
              ENHANCED_RESPONSE_LIMITS.discussionItems,
              `${at}.items`,
              "rows",
            );
            mod.items.forEach((row, j) => {
              const where = `${at}.items[${j}]`;
              text(
                row.label,
                `${where}.label`,
                ENHANCED_RESPONSE_LIMITS.rowLabel,
              );
              text(row.text, `${where}.text`, ENHANCED_RESPONSE_LIMITS.rowText);
              optional(
                row.detail,
                `${where}.detail`,
                ENHANCED_RESPONSE_LIMITS.rowDetail,
              );
            });
          }
          break;
        case "decisions":
          optional(
            mod.title,
            `${at}.title`,
            ENHANCED_RESPONSE_LIMITS.decisionTitle,
          );
          optional(
            mod.intro,
            `${at}.intro`,
            ENHANCED_RESPONSE_LIMITS.decisionIntro,
          );
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.decisionItems,
            `${at}.items`,
            "decisions",
          );
          mod.items.forEach((item, j) => {
            const itemPath = `${at}.items[${j}]`;
            text(
              item.prompt,
              `${itemPath}.prompt`,
              ENHANCED_RESPONSE_LIMITS.decisionPrompt,
            );
            bounded(
              item.options.length,
              ENHANCED_RESPONSE_LIMITS.decisionOptions,
              `${itemPath}.options`,
              "options",
            );
            let recommended = 0;
            item.options.forEach((opt, k) => {
              const optPath = `${itemPath}.options[${k}]`;
              if (opt.recommended) recommended++;
              text(
                opt.label,
                `${optPath}.label`,
                ENHANCED_RESPONSE_LIMITS.decisionOptionLabel,
              );
              optional(
                opt.description,
                `${optPath}.description`,
                ENHANCED_RESPONSE_LIMITS.decisionOptionDescription,
              );
              text(
                opt.replyText,
                `${optPath}.replyText`,
                ENHANCED_RESPONSE_LIMITS.decisionReplyText,
              );
            });
            if (recommended > 1) {
              add(
                `${itemPath}.options`,
                "Mark at most one option as recommended.",
              );
            }
          });
          break;
        case "flow":
          optional(
            mod.title,
            `${at}.title`,
            ENHANCED_RESPONSE_LIMITS.flowTitle,
          );
          optional(
            mod.intro,
            `${at}.intro`,
            ENHANCED_RESPONSE_LIMITS.flowIntro,
          );
          bounded(
            mod.lanes.length,
            ENHANCED_RESPONSE_LIMITS.flowLanes,
            `${at}.lanes`,
            "lanes",
          );
          mod.lanes.forEach((lane, j) => {
            const lanePath = `${at}.lanes[${j}]`;
            text(
              lane.label,
              `${lanePath}.label`,
              ENHANCED_RESPONSE_LIMITS.flowLaneLabel,
            );
            bounded(
              lane.steps.length,
              ENHANCED_RESPONSE_LIMITS.flowSteps,
              `${lanePath}.steps`,
              "steps",
            );
            lane.steps.forEach((step, k) =>
              text(
                step,
                `${lanePath}.steps[${k}]`,
                ENHANCED_RESPONSE_LIMITS.flowStepLabel,
              ),
            );
            if (lane.exits) {
              bounded(
                lane.exits.length,
                ENHANCED_RESPONSE_LIMITS.flowExits,
                `${lanePath}.exits`,
                "exits",
              );
              lane.exits.forEach((exit, k) => {
                const exitPath = `${lanePath}.exits[${k}]`;
                text(
                  exit.label,
                  `${exitPath}.label`,
                  ENHANCED_RESPONSE_LIMITS.flowExitLabel,
                );
                optional(
                  exit.detail,
                  `${exitPath}.detail`,
                  ENHANCED_RESPONSE_LIMITS.flowExitDetail,
                );
              });
            }
          });
          break;
        case "bars":
          optional(
            mod.title,
            `${at}.title`,
            ENHANCED_RESPONSE_LIMITS.barsTitle,
          );
          optional(
            mod.intro,
            `${at}.intro`,
            ENHANCED_RESPONSE_LIMITS.barsIntro,
          );
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.barsItems,
            `${at}.items`,
            "bars",
          );
          mod.items.forEach((item, j) => {
            const barPath = `${at}.items[${j}]`;
            text(
              item.label,
              `${barPath}.label`,
              ENHANCED_RESPONSE_LIMITS.barsItemLabel,
            );
            optional(
              item.summary,
              `${barPath}.summary`,
              ENHANCED_RESPONSE_LIMITS.barsItemSummary,
            );
            optional(
              item.caption,
              `${barPath}.caption`,
              ENHANCED_RESPONSE_LIMITS.barsItemCaption,
            );
            bounded(
              item.segments.length,
              ENHANCED_RESPONSE_LIMITS.barsSegments,
              `${barPath}.segments`,
              "segments",
            );
            item.segments.forEach((seg, k) => {
              text(
                seg.label,
                `${barPath}.segments[${k}].label`,
                ENHANCED_RESPONSE_LIMITS.barsSegmentLabel,
              );
            });
          });
          break;
        case "links":
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.links,
            `${at}.items`,
            "links",
          );
          mod.items.forEach((entry, j) => {
            const where = `${at}.items[${j}]`;
            checkPlainLabel(
              entry.label,
              `${where}.label`,
              ENHANCED_RESPONSE_LIMITS.linkLabel,
            );
            if ("url" in entry) checkUrlTarget(entry.url, where);
            else checkFileTarget(entry.file, entry.line, entry.endLine, where);
          });
          break;
        case "images":
          optional(mod.title, `${at}.title`, DOCUMENT_LIMITS.title);
          bounded(
            mod.items.length,
            ENHANCED_RESPONSE_LIMITS.images,
            `${at}.items`,
            "images",
          );
          mod.items.forEach((entry, j) => {
            const where = `${at}.items[${j}]`;
            checkFileTarget(entry.file, undefined, undefined, where);
            if (!imageMimeType(entry.file)) {
              add(
                `${where}.file`,
                "Image must be a PNG, JPEG, WebP, or GIF file.",
              );
            }
            checkPlainLabel(
              entry.caption,
              `${where}.caption`,
              ENHANCED_RESPONSE_LIMITS.imageCaption,
            );
            if (entry.alt !== undefined) {
              checkPlainLabel(
                entry.alt,
                `${where}.alt`,
                ENHANCED_RESPONSE_LIMITS.imageAlt,
              );
            }
          });
          break;
        case "slack":
          if (mod.channel !== undefined)
            checkPlainLabel(
              mod.channel,
              `${at}.channel`,
              ENHANCED_RESPONSE_LIMITS.slackChannel,
            );
          if (mod.url !== undefined) checkUrlTarget(mod.url, at);
          if (mod.selfHandles) {
            bounded(
              mod.selfHandles.length,
              ENHANCED_RESPONSE_LIMITS.slackSelfHandles,
              `${at}.selfHandles`,
              "self handles",
            );
            mod.selfHandles.forEach((handle, j) =>
              checkPlainLabel(
                handle,
                `${at}.selfHandles[${j}]`,
                ENHANCED_RESPONSE_LIMITS.slackHandle,
              ),
            );
          }
          bounded(
            mod.messages.length,
            ENHANCED_RESPONSE_LIMITS.slackMessages,
            `${at}.messages`,
            "Slack messages",
          );
          mod.messages.forEach((msg, j) => {
            const where = `${at}.messages[${j}]`;
            checkPlainLabel(
              msg.author,
              `${where}.author`,
              ENHANCED_RESPONSE_LIMITS.slackAuthor,
            );
            if (msg.timestamp !== undefined)
              checkPlainLabel(
                msg.timestamp,
                `${where}.timestamp`,
                ENHANCED_RESPONSE_LIMITS.slackTimestamp,
              );
            if (msg.url !== undefined) checkUrlTarget(msg.url, where);
            if (!msg.text.trim())
              add(`${where}.text`, "Message text is empty.");
            if (msg.text.length > ENHANCED_RESPONSE_LIMITS.slackMessageText)
              add(
                `${where}.text`,
                `Message is ${msg.text.length} characters; the limit is ${ENHANCED_RESPONSE_LIMITS.slackMessageText}.`,
              );
            if (CONTROL.test(msg.text))
              add(`${where}.text`, "Message contains control characters.");
          });
          break;
        case "pull_request":
          checkPlainLabel(
            mod.repository,
            `${at}.repository`,
            ENHANCED_RESPONSE_LIMITS.prRepository,
          );
          checkUrlTarget(mod.url, at);
          checkPlainLabel(
            mod.title,
            `${at}.title`,
            ENHANCED_RESPONSE_LIMITS.prTitle,
          );
          if (mod.author !== undefined)
            checkPlainLabel(
              mod.author,
              `${at}.author`,
              ENHANCED_RESPONSE_LIMITS.prAuthor,
            );
          if (mod.baseBranch !== undefined)
            checkPlainLabel(
              mod.baseBranch,
              `${at}.baseBranch`,
              ENHANCED_RESPONSE_LIMITS.prBranch,
            );
          if (mod.headBranch !== undefined)
            checkPlainLabel(
              mod.headBranch,
              `${at}.headBranch`,
              ENHANCED_RESPONSE_LIMITS.prBranch,
            );
          if (mod.labels) {
            bounded(
              mod.labels.length,
              ENHANCED_RESPONSE_LIMITS.prLabels,
              `${at}.labels`,
              "labels",
            );
            mod.labels.forEach((label, j) =>
              checkPlainLabel(
                label,
                `${at}.labels[${j}]`,
                ENHANCED_RESPONSE_LIMITS.prLabel,
              ),
            );
          }
          if (mod.createdAt !== undefined)
            checkPlainLabel(
              mod.createdAt,
              `${at}.createdAt`,
              ENHANCED_RESPONSE_LIMITS.prCreatedAt,
            );
          if (mod.body !== undefined) {
            if (!mod.body.trim()) add(`${at}.body`, "PR description is empty.");
            if (mod.body.length > ENHANCED_RESPONSE_LIMITS.prBody)
              add(
                `${at}.body`,
                `PR description is ${mod.body.length} characters; the limit is ${ENHANCED_RESPONSE_LIMITS.prBody}.`,
              );
            if (CONTROL.test(mod.body))
              add(`${at}.body`, "PR description contains control characters.");
          }
          break;
      }
    });
    bounded(caveats, ENHANCED_RESPONSE_LIMITS.caveats, "modules", "caveats");
    return issues.length ? { ok: false, issues } : { ok: true, document };
  }
  if (isPlanDocument(document)) {
    const plan = document.plan;
    text(plan.title, "plan.title", DOCUMENT_LIMITS.title);
    optional(plan.summary, "plan.summary", DOCUMENT_LIMITS.text);
    bounded(plan.steps.length, DOCUMENT_LIMITS.steps, "plan.steps", "steps");
    plan.steps.forEach((step, i) => {
      const stepPath = `plan.steps[${i}]`;
      text(step.title, `${stepPath}.title`, DOCUMENT_LIMITS.title);
      optional(step.detail, `${stepPath}.detail`, DOCUMENT_LIMITS.text);
      if (step.blocks) {
        bounded(
          step.blocks.length,
          DOCUMENT_LIMITS.stepBlocks,
          `${stepPath}.blocks`,
          "blocks",
        );
        step.blocks.forEach((entry, j) => {
          const bPath = `${stepPath}.blocks[${j}]`;
          if (entry.type === "paragraph") {
            text(entry.text, `${bPath}.text`, DOCUMENT_LIMITS.text);
          } else {
            bounded(
              entry.items.length,
              DOCUMENT_LIMITS.listItems,
              `${bPath}.items`,
              "items",
            );
            entry.items.forEach((item, k) => {
              const where = `${bPath}.items[${k}]`;
              const parts = listItemParts(item);
              text(parts.text, `${where}.text`, DOCUMENT_LIMITS.text);
              optional(parts.detail, `${where}.detail`, DOCUMENT_LIMITS.text);
            });
          }
        });
      }
    });
    const risks = plan.risks ?? [];
    bounded(risks.length, DOCUMENT_LIMITS.listItems, "plan.risks", "risks");
    risks.forEach((risk, i) =>
      text(risk, `plan.risks[${i}]`, DOCUMENT_LIMITS.text),
    );
    const notes = plan.notes ?? [];
    bounded(notes.length, DOCUMENT_LIMITS.notes, "plan.notes", "notes");
    notes.forEach((note, i) => {
      optional(note.label, `plan.notes[${i}].label`, DOCUMENT_LIMITS.title);
      text(note.text, `plan.notes[${i}].text`, DOCUMENT_LIMITS.text);
    });
    const replies = plan.replies ?? [];
    bounded(replies.length, DOCUMENT_LIMITS.replies, "plan.replies", "replies");
    const seen = new Set<string>();
    replies.forEach((reply, i) => {
      const at = `plan.replies[${i}]`;
      text(reply, at, DOCUMENT_LIMITS.title);
      if (/\n/.test(reply)) add(at, "A reply is one line.");
      const key = reply.trim().toLowerCase();
      if (seen.has(key)) add(at, "Replies repeat.");
      seen.add(key);
      if (key === PLAN_APPROVAL_MESSAGE.toLowerCase())
        add(at, "Approve already sends this; offer another reply.");
    });
    return issues.length ? { ok: false, issues } : { ok: true, document };
  }
  visit(document.blocks, "blocks", 0);
  if (blocks > DOCUMENT_LIMITS.blocks)
    add("blocks", `Use at most ${DOCUMENT_LIMITS.blocks} blocks in all.`);
  return issues.length ? { ok: false, issues } : { ok: true, document };
}

/** The first few issues as one line, for a log or a failure reason. */
export function summarizeIssues(issues: readonly DocumentIssue[]): string {
  return issues
    .slice(0, 3)
    .map((issue) => `${issue.path}: ${issue.message}`)
    .join("; ");
}

/** How many checks reported each result, in a fixed order. */
export function checkCounts(
  items: readonly CheckItem[],
): Partial<Record<CheckResult, number>> {
  const counts: Partial<Record<CheckResult, number>> = {};
  for (const item of items)
    counts[item.result] = (counts[item.result] ?? 0) + 1;
  return counts;
}

/** Test totals summed across checks; only counts some check reported. */
export function testTotals(items: readonly CheckItem[]): {
  passed?: number;
  failed?: number;
  skipped?: number;
} {
  const totals: { passed?: number; failed?: number; skipped?: number } = {};
  for (const item of items)
    for (const key of ["passed", "failed", "skipped"] as const) {
      const value = item.totals?.[key];
      if (value !== undefined) totals[key] = (totals[key] ?? 0) + value;
    }
  return totals;
}

const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];
const spelled = (n: number) => NUMBER_WORDS[n] ?? n.toLocaleString("en-US");

/**
 * The line a checks block shows while its rows are folded: what passed and
 * what did not, from the typed results, so a folded block never reads as a
 * clean pass when a row failed or was skipped.
 */
export function checksSummary(
  items: readonly CheckItem[],
  qualifier?: string | null,
): string {
  const counts = checkCounts(items);
  // A CI row can represent a whole PR, a job, or a test run.
  if (qualifier?.toUpperCase() === "CI") {
    if (counts.failed) return "CI reported failures";
    if (counts.blocked) return "CI is blocked";
    if (counts.untested) return "CI verification incomplete";
    if (counts.skipped || items.some((item) => item.totals?.skipped))
      return "CI reported skips";
    return "CI passed";
  }
  const total = items.length;
  const noun = `${qualifier ? `${qualifier} ` : ""}${total === 1 ? "check" : "checks"}`;
  if (counts.passed === total) {
    if (total === 1) {
      const single = plainText(items[0]!.name).trim();
      return single.length > 0 && single.length <= 60
        ? `${single} passed`
        : "The check passed";
    }
    return `All ${spelled(total)} ${noun} passed`;
  }
  const parts = CHECK_RESULTS.filter((result) => counts[result]).map(
    (result) => `${counts[result]!.toLocaleString("en-US")} ${result}`,
  );
  return `${total.toLocaleString("en-US")} ${noun}: ${parts.join(", ")}`;
}

/**
 * A short scope ("local", "CI") that reads as part of the folded line; a
 * longer one is shown on its own line instead.
 */
export function scopeQualifier(scope: RichText | undefined): string | null {
  if (!scope) return null;
  const words = plainText(scope).trim().split(/\s+/);
  return words.length <= 2 ? words.join(" ") : null;
}

/** Only local test counts have a known unit across rows. */
export function foldedTotals(
  items: readonly CheckItem[],
  qualifier?: string | null,
): string | null {
  if (qualifier?.toUpperCase() === "CI") return null;
  const totals = testTotals(items);
  const parts: string[] = [];
  if (totals.failed)
    parts.push(
      `${totals.failed.toLocaleString("en-US")} ${totals.failed === 1 ? "test" : "tests"} failed`,
    );
  if (totals.skipped)
    parts.push(
      `${totals.skipped.toLocaleString("en-US")} ${totals.skipped === 1 ? "test" : "tests"} skipped`,
    );
  return parts.length ? parts.join(", ") : null;
}

function fileMarkdownTarget(
  file: string,
  line?: number,
  endLine?: number,
): string {
  const encoded = file.replace(/[ \t()]/g, (ch) =>
    ch === " " ? "%20" : ch === "\t" ? "%09" : ch === "(" ? "%28" : "%29",
  );
  if (!line) return encoded;
  return endLine && endLine > line
    ? `${encoded}#L${line}-L${endLine}`
    : `${encoded}#L${line}`;
}

function richMarkdown(text: RichText): string {
  return spansOf(text)
    .map((span) => {
      if (typeof span === "string") return span;
      if ("code" in span)
        return span.code.includes("`")
          ? `\`\` ${span.code} \`\``
          : `\`${span.code}\``;
      if ("bold" in span) return `**${span.bold}**`;
      if ("italic" in span) return `*${span.italic}*`;
      if ("url" in span) return `[${span.label}](${span.url})`;
      const label =
        span.label ?? fileDisplayLabel(span.file, span.line, span.endLine);
      return `[${label}](${fileMarkdownTarget(span.file, span.line, span.endLine)})`;
    })
    .join("");
}

function fencedCode(code: string, language?: string): string {
  let run = 3;
  for (const match of code.matchAll(/`+/g))
    if (match[0].length >= run) run = match[0].length + 1;
  const fence = "`".repeat(run);
  return `${fence}${language ?? ""}\n${code.replace(/\n+$/, "")}\n${fence}`;
}

/** Plain text copied when the user clicks Copy on an excerpt module. */
export function excerptCopyText(
  mod: Extract<EnhancedResponseModule, { type: "excerpt" }>,
): string {
  const format = mod.format ?? "code";
  if (format === "quote") {
    return (mod.paragraphs ?? []).map(richMarkdown).join("\n\n");
  }
  if (
    format === "diff" &&
    mod.before !== undefined &&
    mod.after !== undefined
  ) {
    return computeLineDiff(mod.before, mod.after)
      .map((line) =>
        line.kind === "remove"
          ? `-${line.text}`
          : line.kind === "add"
            ? `+${line.text}`
            : ` ${line.text}`,
      )
      .join("\n");
  }
  return mod.code ?? "";
}

const cellText = (value: RichText | number) =>
  typeof value === "number"
    ? value.toLocaleString("en-US")
    : richMarkdown(value).replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Reported test counts as one line, such as "2,104 passed, 0 failed, 1 skipped". */
export function totalsText(totals: NonNullable<CheckItem["totals"]>): string {
  return (["passed", "failed", "skipped"] as const)
    .filter((key) => totals[key] !== undefined)
    .map((key) => `${totals[key]!.toLocaleString("en-US")} ${key}`)
    .join(", ");
}

/**
 * The document's complete text form, as Markdown. Every block appears in
 * full, folded check rows included, so Copy and the preview's text never
 * depend on what the rendered view has open.
 */
export function documentText(
  document: EnhancedDocument,
  heading?: string | null,
): string {
  const out: string[] = [];
  if (heading) out.push(heading);
  if (isEnhancedResponseDocument(document)) {
    out.push(...enhancedResponseText(document));
    return out.join("\n\n");
  }
  if (isPlanDocument(document)) {
    out.push(...planText(document.plan));
    return out.join("\n\n");
  }
  const visit = (list: readonly Block[], depth: number) => {
    for (const item of list) {
      switch (item.type) {
        case "paragraph":
          out.push(richMarkdown(item.text));
          break;
        case "note":
          out.push(`Note: ${richMarkdown(item.text)}`);
          break;
        case "list":
          out.push(
            item.items
              .map((entry, i) => {
                const { text, detail } = listItemParts(entry);
                const prefix = item.ordered ? `${i + 1}.` : "-";
                const indent = " ".repeat(prefix.length + 1);
                return detail
                  ? `${prefix} ${richMarkdown(text)}\n${indent}${richMarkdown(detail)}`
                  : `${prefix} ${richMarkdown(text)}`;
              })
              .join("\n"),
          );
          break;
        case "rows": {
          const lines: string[] = [];
          if (item.title) lines.push(richMarkdown(item.title), "");
          for (const row of item.items) {
            lines.push(
              `- ${richMarkdown(row.label)}: ${richMarkdown(row.text)}${
                row.detail ? `\n  ${richMarkdown(row.detail)}` : ""
              }`,
            );
          }
          out.push(lines.join("\n"));
          break;
        }
        case "links": {
          const lines: string[] = [];
          if (item.title) lines.push(richMarkdown(item.title), "");
          for (const link of item.items) {
            const target =
              "url" in link
                ? link.url
                : fileMarkdownTarget(link.file, link.line, link.endLine);
            lines.push(`- [${link.label}](${target})`);
          }
          out.push(lines.join("\n"));
          break;
        }
        case "code": {
          const lines: string[] = [];
          if (item.label) lines.push(richMarkdown(item.label), "");
          lines.push(fencedCode(item.code));
          out.push(lines.join("\n"));
          break;
        }
        case "callout":
          out.push(
            [
              item.label
                ? `${richMarkdown(item.label)}: ${richMarkdown(item.title)}`
                : richMarkdown(item.title),
              item.text ? richMarkdown(item.text) : null,
            ]
              .filter(Boolean)
              .join("\n"),
          );
          break;
        case "checks": {
          const qualifier = scopeQualifier(item.scope);
          const lines = [
            `${item.title ? richMarkdown(item.title) : checksSummary(item.items, qualifier)}${
              item.scope && !qualifier ? ` (${richMarkdown(item.scope)})` : ""
            }:`,
          ];
          for (const check of item.items) {
            const totals = check.totals ? ` (${totalsText(check.totals)})` : "";
            lines.push(
              `- ${richMarkdown(check.name)}: ${check.result}${totals}${
                check.detail ? `. ${richMarkdown(check.detail)}` : ""
              }`,
            );
          }
          out.push(lines.join("\n"));
          break;
        }
        case "table": {
          const lines: string[] = [];
          if (item.title) lines.push(richMarkdown(item.title), "");
          lines.push(`| ${item.columns.map(cellText).join(" | ")} |`);
          lines.push(`| ${item.columns.map(() => "---").join(" | ")} |`);
          for (const row of item.rows)
            lines.push(`| ${row.map(cellText).join(" | ")} |`);
          if (item.caption) lines.push("", richMarkdown(item.caption));
          out.push(lines.join("\n"));
          break;
        }
        case "section":
          out.push(
            `${"#".repeat(Math.min(depth + 2, 4))} ${richMarkdown(item.title)}`,
          );
          visit(item.blocks, depth + 1);
          break;
      }
    }
  };
  visit(document.blocks, 0);
  return out.join("\n\n");
}

function formatExcerptMarkdown(mod: ExcerptEnhancedResponseModule): string {
  const format = mod.format ?? "code";
  const header = mod.source
    ? `${richMarkdown(mod.label)} (${richMarkdown([mod.source])})`
    : richMarkdown(mod.label);
  if (format === "quote") {
    const quoted = (mod.paragraphs ?? [])
      .map((p) =>
        richMarkdown(p)
          .split("\n")
          .map((l) => (l ? `> ${l}` : ">"))
          .join("\n"),
      )
      .join("\n>\n");
    return `${header}\n\n${quoted}`;
  }
  const copyBody = excerptCopyText(mod);
  const fenceLang = format === "diff" ? "diff" : mod.language;
  const parts = [`${header}\n\n${fencedCode(copyBody, fenceLang)}`];
  if (mod.annotations?.length) {
    parts.push(
      mod.annotations
        .map((ann) => {
          const range =
            ann.endLine && ann.endLine > ann.line
              ? `Lines ${ann.line}-${ann.endLine}`
              : `Line ${ann.line}`;
          return `- ${range}: ${richMarkdown(ann.text)}`;
        })
        .join("\n"),
    );
  }
  return parts.join("\n\n");
}

function formatFindingItemMarkdown(
  item: FindingItem,
  index: number,
  ordered: boolean,
): string {
  const sources = item.sources ?? [];
  const loc =
    sources.length > 0
      ? ` (${sources.map((src) => richMarkdown([src])).join(", ")})`
      : "";
  const prefix = ordered ? `${index + 1}. ` : "- ";
  const indent = ordered ? "   " : "  ";
  const tag = item.label ?? item.kind;
  const flag = item.verification?.flag ? ` (${item.verification.flag})` : "";
  const lines = [
    `${prefix}[${tag}] ${richMarkdown(item.summary)}${flag}${loc}`,
  ];
  if (item.glance) lines.push(`${indent}${richMarkdown(item.glance)}`);
  if (item.verification?.note)
    lines.push(`${indent}${richMarkdown(item.verification.note)}`);
  if (item.detail) lines.push(`${indent}${richMarkdown(item.detail)}`);
  if (item.blocks) {
    for (const entry of item.blocks) {
      if (entry.type === "excerpt") {
        lines.push(
          formatExcerptMarkdown(entry)
            .split("\n")
            .map((l) => `${indent}${l}`)
            .join("\n"),
        );
      } else if (entry.type === "paragraph") {
        if (entry.title) lines.push(`${indent}${richMarkdown(entry.title)}:`);
        lines.push(`${indent}${richMarkdown(entry.text)}`);
      } else if (entry.type === "rows") {
        if (entry.title) lines.push(`${indent}${richMarkdown(entry.title)}:`);
        for (const row of entry.items) {
          lines.push(
            `${indent}- ${richMarkdown(row.label)}: ${richMarkdown(row.text)}${
              row.detail ? ` — ${richMarkdown(row.detail)}` : ""
            }`,
          );
        }
      } else {
        if (entry.title) lines.push(`${indent}${richMarkdown(entry.title)}:`);
        entry.items.forEach((li, liIdx) => {
          const parts = listItemParts(li);
          const liPrefix = entry.ordered ? `${liIdx + 1}. ` : "- ";
          lines.push(
            `${indent}${liPrefix}${richMarkdown(parts.text)}${
              parts.detail ? ` — ${richMarkdown(parts.detail)}` : ""
            }`,
          );
        });
      }
    }
  }
  if (item.action) {
    const actionLabel =
      item.kind === "question"
        ? "Question"
        : item.kind === "gap"
          ? "Proposed test"
          : "Proposed fix";
    lines.push(`${indent}${actionLabel}: ${richMarkdown(item.action)}`);
  }
  if (item.verification?.summary)
    lines.push(`${indent}${item.verification.summary}`);
  if (item.verification?.proof)
    lines.push(`${indent}${richMarkdown(item.verification.proof)}`);
  return lines.join("\n");
}

function enhancedResponseText(brief: EnhancedResponseDocument): string[] {
  const out: string[] = [];
  if (brief.verdict) {
    if (brief.verdict.label) out.push(brief.verdict.label);
    out.push(richMarkdown(brief.verdict.headline));
  }
  if (brief.lead) out.push(richMarkdown(brief.lead));
  if (brief.leadPoints?.length)
    out.push(brief.leadPoints.map((p) => `- ${richMarkdown(p)}`).join("\n"));
  for (const mod of brief.modules) {
    switch (mod.type) {
      case "rows": {
        const lines = mod.title ? [richMarkdown(mod.title), ""] : [];
        for (const row of mod.items)
          lines.push(
            `- ${richMarkdown(row.label)}: ${richMarkdown(row.text)}${
              row.detail ? `\n  ${richMarkdown(row.detail)}` : ""
            }`,
          );
        out.push(lines.join("\n"));
        break;
      }
      case "prose": {
        const blocks: string[] = [];
        if (mod.title) blocks.push(richMarkdown(mod.title));
        for (const entry of mod.blocks) {
          if (entry.type === "paragraph") {
            blocks.push(richMarkdown(entry.text));
          } else {
            const lines: string[] = [];
            entry.items.forEach((item, index) => {
              const parts = listItemParts(item);
              const prefix = entry.ordered ? `${index + 1}. ` : "- ";
              const indent = entry.ordered ? "   " : "  ";
              lines.push(
                `${prefix}${richMarkdown(parts.text)}${
                  parts.detail ? `\n${indent}${richMarkdown(parts.detail)}` : ""
                }`,
              );
            });
            blocks.push(lines.join("\n"));
          }
        }
        out.push(blocks.join("\n\n"));
        break;
      }
      case "list": {
        const lines = mod.title ? [richMarkdown(mod.title), ""] : [];
        mod.items.forEach((item, index) => {
          const parts = listItemParts(item);
          const prefix = mod.ordered ? `${index + 1}. ` : "- ";
          const indent = mod.ordered ? "   " : "  ";
          lines.push(
            `${prefix}${richMarkdown(parts.text)}${
              parts.detail ? `\n${indent}${richMarkdown(parts.detail)}` : ""
            }`,
          );
        });
        out.push(lines.join("\n"));
        break;
      }
      case "findings": {
        const blocks: string[] = [];
        for (const section of mod.sections) {
          const lines: string[] = [];
          if (section.title) lines.push(richMarkdown(section.title), "");
          if (section.items) {
            section.items.forEach((item, index) => {
              lines.push(
                formatFindingItemMarkdown(
                  item,
                  index,
                  Boolean(section.ordered),
                ),
              );
            });
          }
          if (section.groups) {
            for (const group of section.groups) {
              lines.push(richMarkdown(group.title));
              if (group.summary) lines.push(richMarkdown(group.summary));
              group.items.forEach((item, index) => {
                lines.push(formatFindingItemMarkdown(item, index, false));
              });
              lines.push("");
            }
          }
          blocks.push(lines.join("\n").trimEnd());
        }
        if (mod.appendices) {
          for (const app of mod.appendices) {
            const lines: string[] = [app.label];
            if (app.summary) lines.push(richMarkdown(app.summary));
            if (app.items) {
              for (const entry of app.items) {
                const src = entry.source
                  ? ` (${richMarkdown([entry.source])})`
                  : "";
                lines.push(
                  `- ${richMarkdown(entry.text)}${src}${
                    entry.detail ? `\n  ${richMarkdown(entry.detail)}` : ""
                  }`,
                );
              }
            }
            if (app.paragraphs) {
              for (const p of app.paragraphs) lines.push(richMarkdown(p));
            }
            blocks.push(lines.join("\n"));
          }
        }
        out.push(blocks.filter(Boolean).join("\n\n"));
        break;
      }
      case "checks": {
        const qualifier = scopeQualifier(mod.scope);
        const lines = [
          `${mod.title ? richMarkdown(mod.title) : checksSummary(mod.items, qualifier)}${
            mod.scope && !qualifier ? ` (${richMarkdown(mod.scope)})` : ""
          }:`,
        ];
        for (const check of mod.items) {
          const totals = check.totals ? ` (${totalsText(check.totals)})` : "";
          lines.push(
            `- ${richMarkdown(check.name)}: ${check.result}${totals}${
              check.detail ? `. ${richMarkdown(check.detail)}` : ""
            }`,
          );
        }
        out.push(lines.join("\n"));
        break;
      }
      case "comparison": {
        const lines: string[] = [];
        if (mod.title) lines.push(richMarkdown(mod.title), "");
        lines.push(`| ${mod.columns.map(cellText).join(" | ")} |`);
        lines.push(`| ${mod.columns.map(() => "---").join(" | ")} |`);
        for (const row of mod.rows) {
          const cells = row.cells.map(cellText);
          if (row.recommended && cells.length > 0)
            cells[0] = `${cells[0]} (recommended)`;
          lines.push(`| ${cells.join(" | ")} |`);
        }
        if (mod.note) lines.push("", richMarkdown(mod.note));
        out.push(lines.join("\n"));
        break;
      }
      case "excerpt":
        out.push(formatExcerptMarkdown(mod));
        break;
      case "caveat":
        out.push(
          [
            mod.title ? `${richMarkdown(mod.title)}:` : null,
            richMarkdown(mod.text),
          ]
            .filter(Boolean)
            .join(" "),
        );
        break;
      case "review": {
        const lines = [mod.title ? richMarkdown(mod.title) : "Review", ""];
        mod.items.forEach((step, index) => {
          lines.push(`${index + 1}. ${richMarkdown(step)}`);
        });
        out.push(lines.join("\n"));
        break;
      }
      case "discussion": {
        const blocks: string[] = [
          mod.title ? richMarkdown(mod.title) : "Discussion",
        ];
        if (mod.paragraphs?.length) {
          blocks.push(...mod.paragraphs.map((p) => richMarkdown(p)));
        }
        if (mod.items?.length) {
          blocks.push(
            mod.items
              .map(
                (row) =>
                  `- ${richMarkdown(row.label)}: ${richMarkdown(row.text)}${
                    row.detail ? `\n  ${richMarkdown(row.detail)}` : ""
                  }`,
              )
              .join("\n"),
          );
        }
        out.push(blocks.join("\n\n"));
        break;
      }
      case "decisions": {
        const blocks: string[] = [
          mod.title ? richMarkdown(mod.title) : "Decisions",
        ];
        if (mod.intro) blocks.push(richMarkdown(mod.intro));
        const itemLines = mod.items.map((item, idx) => {
          const heading =
            mod.items.length > 1
              ? `${idx + 1}. ${richMarkdown(item.prompt)}`
              : richMarkdown(item.prompt);
          const optLines = item.options.map((opt) => {
            const rec = opt.recommended ? " (recommended)" : "";
            const desc = opt.description
              ? `: ${richMarkdown(opt.description)}`
              : "";
            return `   - ${richMarkdown(opt.label)}${rec}${desc}`;
          });
          return [heading, ...optLines].join("\n");
        });
        blocks.push(itemLines.join("\n\n"));
        out.push(blocks.join("\n\n"));
        break;
      }
      case "flow": {
        const blocks: string[] = [mod.title ? richMarkdown(mod.title) : "Flow"];
        if (mod.intro) blocks.push(richMarkdown(mod.intro));
        const laneLines = mod.lanes.map((lane) => {
          const lines = [
            `- ${richMarkdown(lane.label)}: ${lane.steps.map(richMarkdown).join(" -> ")}`,
          ];
          if (lane.exits?.length) {
            for (const exit of lane.exits) {
              lines.push(
                `  - ${richMarkdown(exit.label)}${exit.detail ? ` (${richMarkdown(exit.detail)})` : ""}`,
              );
            }
          }
          return lines.join("\n");
        });
        blocks.push(laneLines.join("\n"));
        out.push(blocks.join("\n\n"));
        break;
      }
      case "bars": {
        const blocks: string[] = [
          mod.title ? richMarkdown(mod.title) : "Breakdown",
        ];
        if (mod.intro) blocks.push(richMarkdown(mod.intro));
        const barLines = mod.items.map((item) => {
          const summary = item.summary
            ? ` (${richMarkdown(item.summary)})`
            : "";
          const segments = item.segments
            .map(
              (seg) =>
                `${richMarkdown(seg.label)}: ${seg.count.toLocaleString("en-US")}`,
            )
            .join(", ");
          const head = `- ${richMarkdown(item.label)}${summary}: ${segments}`;
          return item.caption
            ? `${head}\n  ${richMarkdown(item.caption)}`
            : head;
        });
        blocks.push(barLines.join("\n"));
        out.push(blocks.join("\n\n"));
        break;
      }
      case "links": {
        const lines: string[] = [];
        if (mod.title) lines.push(richMarkdown(mod.title), "");
        for (const link of mod.items) {
          const target =
            "url" in link
              ? link.url
              : fileMarkdownTarget(link.file, link.line, link.endLine);
          lines.push(`- [${link.label}](${target})`);
        }
        out.push(lines.join("\n"));
        break;
      }
      case "images": {
        const lines: string[] = [];
        if (mod.title) lines.push(richMarkdown(mod.title), "");
        for (const img of mod.items) {
          lines.push(`- [${img.caption}](${fileMarkdownTarget(img.file)})`);
        }
        out.push(lines.join("\n"));
        break;
      }
      case "slack": {
        const channelName =
          mod.channel ??
          (mod.channelKind === "dm"
            ? "Direct message"
            : mod.channelKind === "group_dm"
              ? "Group direct message"
              : "Slack");
        const location =
          mod.isThread &&
          mod.channelKind !== "dm" &&
          mod.channelKind !== "group_dm"
            ? `Thread in ${channelName}`
            : channelName;
        const header = mod.url
          ? `${location} ([Open in Slack](${mod.url}))`
          : location;
        const blocks: string[] = [header];
        const firstReplyIdx = mod.messages.findIndex(
          (msg) => msg.reply === true,
        );
        const replyCount =
          firstReplyIdx > 0 ? mod.messages.length - firstReplyIdx : 0;
        mod.messages.forEach((msg, idx) => {
          if (firstReplyIdx > 0 && idx === firstReplyIdx) {
            blocks.push(replyCount === 1 ? "1 reply" : `${replyCount} replies`);
          }
          const meta = [
            msg.bot ? `**${msg.author}** (APP)` : `**${msg.author}**`,
            msg.timestamp
              ? msg.url
                ? `[${msg.timestamp}](${msg.url})`
                : msg.timestamp
              : null,
          ]
            .filter(Boolean)
            .join(" ");
          const quoted = msg.text
            .split("\n")
            .map((line) => (line ? `> ${line}` : ">"))
            .join("\n");
          blocks.push(`${meta}\n${quoted}`);
        });
        out.push(blocks.join("\n\n"));
        break;
      }
      case "pull_request": {
        const ref = `${mod.repository}#${mod.number}`;
        const stateTag = mod.state ? ` (${mod.state})` : "";
        const header = `${ref}${stateTag}: ${mod.title} ([Open on GitHub](${mod.url}))`;
        const metaParts: string[] = [];
        if (mod.author && mod.headBranch && mod.baseBranch) {
          const verb =
            mod.state === "merged"
              ? "merged"
              : mod.state === "closed"
                ? "proposed"
                : "wants to merge";
          metaParts.push(
            `${mod.author} ${verb} \`${mod.headBranch}\` into \`${mod.baseBranch}\``,
          );
        } else if (mod.headBranch && mod.baseBranch) {
          metaParts.push(`\`${mod.headBranch}\` into \`${mod.baseBranch}\``);
        } else if (mod.author) {
          metaParts.push(`Opened by ${mod.author}`);
        }
        if (mod.createdAt) metaParts.push(`on ${mod.createdAt}`);
        const statParts: string[] = [];
        if (mod.additions !== undefined || mod.deletions !== undefined) {
          statParts.push(
            `+${(mod.additions ?? 0).toLocaleString("en-US")} -${(mod.deletions ?? 0).toLocaleString("en-US")}`,
          );
        }
        if (mod.changedFiles !== undefined) {
          statParts.push(
            `${mod.changedFiles.toLocaleString("en-US")} ${mod.changedFiles === 1 ? "file" : "files"}`,
          );
        }
        const lines: string[] = [header];
        const summaryLine = [metaParts.join(" "), statParts.join(", ")]
          .filter(Boolean)
          .join(" — ");
        if (summaryLine) lines.push(summaryLine);
        if (mod.labels?.length) lines.push(`Labels: ${mod.labels.join(", ")}`);
        if (mod.body) {
          const quoted = mod.body
            .split("\n")
            .map((line) => (line ? `> ${line}` : ">"))
            .join("\n");
          lines.push(quoted);
        }
        out.push(lines.join("\n\n"));
        break;
      }
    }
  }
  if (brief.artifacts?.length) {
    const lines = brief.artifacts.map((link) => {
      const target =
        "url" in link
          ? link.url
          : fileMarkdownTarget(link.file, link.line, link.endLine);
      return `- [${link.label}](${target})`;
    });
    out.push(lines.join("\n"));
  }
  return out;
}

function indentLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => (line ? `${prefix}${line}` : ""))
    .join("\n");
}

function formatPlanStepMarkdown(step: PlanStep, index: number): string {
  const sections: string[] = [];
  if (step.detail) {
    sections.push(indentLines(richMarkdown(step.detail), "   "));
  }
  for (const block of step.blocks ?? []) {
    if (block.type === "paragraph") {
      sections.push(indentLines(richMarkdown(block.text), "   "));
    } else {
      const lines: string[] = [];
      block.items.forEach((item, itemIndex) => {
        const parts = listItemParts(item);
        const prefix = block.ordered ? `${itemIndex + 1}. ` : "- ";
        const detailIndent = block.ordered ? "   " : "  ";
        const itemText = `${prefix}${richMarkdown(parts.text)}${
          parts.detail
            ? `\n${indentLines(richMarkdown(parts.detail), detailIndent)}`
            : ""
        }`;
        lines.push(indentLines(itemText, "   "));
      });
      sections.push(lines.join("\n"));
    }
  }
  const heading = `${index + 1}. ${richMarkdown(step.title)}`;
  return sections.length > 0 ? `${heading}\n${sections.join("\n\n")}` : heading;
}

/**
 * A plan's text form. Suggested replies are offers to the reader, not part of
 * the plan, so they are left out.
 */
function planText(plan: Plan): string[] {
  const out = [`Plan: ${richMarkdown(plan.title)}`];
  if (plan.summary) out.push(richMarkdown(plan.summary));
  out.push(
    plan.steps.map((step, i) => formatPlanStepMarkdown(step, i)).join("\n"),
  );
  if (plan.risks)
    out.push(
      `## Risks\n\n${plan.risks.map((risk) => `- ${richMarkdown(risk)}`).join("\n")}`,
    );
  if (plan.notes)
    out.push(
      `## Notes\n\n${plan.notes
        .map(
          (note) =>
            `${note.label ? `${richMarkdown(note.label)}: ` : ""}${richMarkdown(note.text)}`,
        )
        .join("\n\n")}`,
    );
  return out;
}

const FENCED_CODE_BLOCK =
  /^(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^(?:`{3,}|~{3,})[ \t]*$/gm;
const SECTION_HEADING = /^#{1,4}\s+\S/gm;

function enhancedResponseItemCount(document: EnhancedResponseDocument): number {
  let count = 0;
  for (const mod of document.modules) {
    switch (mod.type) {
      case "findings":
        count += allFindingItems(mod).length + (mod.appendices?.length ?? 0);
        break;
      case "prose":
        for (const entry of mod.blocks) {
          count += entry.type === "paragraph" ? 1 : entry.items.length;
        }
        break;
      case "rows":
      case "list":
      case "checks":
      case "review":
      case "links":
      case "images":
        count += mod.items.length;
        break;
      case "comparison":
        count += mod.rows.length;
        break;
      case "discussion":
        count += (mod.paragraphs?.length ?? 0) + (mod.items?.length ?? 0);
        break;
      case "decisions":
      case "bars":
        count += mod.items.length;
        break;
      case "flow":
        count += mod.lanes.length;
        break;
      case "slack":
        count += mod.messages.length;
        break;
      case "pull_request":
      case "excerpt":
      case "caveat":
        count += 1;
        break;
    }
  }
  return count;
}

function collectCodeExcerpts(
  document: EnhancedResponseDocument,
): ExcerptEnhancedResponseModule[] {
  const out: ExcerptEnhancedResponseModule[] = [];
  for (const mod of document.modules) {
    if (mod.type === "excerpt" && (mod.format ?? "code") !== "quote") {
      out.push(mod);
    } else if (mod.type === "findings") {
      for (const item of allFindingItems(mod)) {
        for (const block of item.blocks ?? []) {
          if (
            block.type === "excerpt" &&
            (block.format ?? "code") !== "quote"
          ) {
            out.push(block);
          }
        }
      }
    }
  }
  return out;
}

function excerptRawCodeText(excerpt: ExcerptEnhancedResponseModule): string {
  const parts: string[] = [];
  if (excerpt.code) parts.push(excerpt.code);
  if (excerpt.before) parts.push(excerpt.before);
  if (excerpt.after) parts.push(excerpt.after);
  return parts.join("\n").replace(/\r\n/g, "\n");
}

function isCodeBlockCovered(
  blockCode: string,
  excerptTexts: readonly string[],
  totalExcerptChars: number,
): boolean {
  const trimmedBlock = blockCode.trim();
  if (!trimmedBlock) return true;
  if (excerptTexts.some((text) => text.includes(trimmedBlock))) return true;
  if (totalExcerptChars < Math.min(blockCode.length * 0.4, 1_500)) {
    return false;
  }

  const lines = blockCode
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return true;
  const substantive = lines.filter((line) => line.length >= 12);
  const pool = substantive.length >= 2 ? substantive : lines;
  const anchors = [
    ...new Set([
      pool[0]!,
      pool[Math.floor(pool.length / 2)]!,
      pool[Math.floor((pool.length * 3) / 4)]!,
    ]),
  ];
  const combined = excerptTexts.join("\n");
  const hits = anchors.filter((anchor) => combined.includes(anchor)).length;
  return hits >= Math.min(2, anchors.length);
}

/**
 * Guardrail against premature stopping or silently dropping primary code
 * artifacts:
 * 1. Rejects a brief that omits a substantial fenced code block from `response`
 *    without representing it in any code/diff `excerpt` (naming its `codeRef`
 *    so the driver's validation retry can attach it verbatim).
 * 2. Rejects a brief that collapses a long, multi-section prose response into a
 *    single tiny module or drops nearly all of a long prose response.
 */
export function checkEnhancedResponseCompleteness(
  response: string,
  document: EnhancedDocument,
): string | null {
  if (!isEnhancedResponseDocument(document)) return null;

  const substantialCodeBlocks = extractResponseCodeBlocks(response).filter(
    (block) =>
      block.lines >= 25 &&
      block.chars >= 1_200 &&
      block.chars <= ENHANCED_RESPONSE_LIMITS.excerptCode &&
      (block.chars >= 2_000 || block.chars >= response.length * 0.25),
  );
  if (substantialCodeBlocks.length > 0) {
    const excerptTexts = collectCodeExcerpts(document).map(excerptRawCodeText);
    const totalExcerptChars = excerptTexts.reduce(
      (sum, text) => sum + text.length,
      0,
    );
    const missing = substantialCodeBlocks.find(
      (block) =>
        !isCodeBlockCovered(block.code, excerptTexts, totalExcerptChars),
    );
    if (missing) {
      return `The response includes a ${missing.lines}-line (${missing.chars.toLocaleString("en-US")}-character) code block (${missing.id}) that is missing from the brief. Include it as an excerpt with codeRef: "${missing.id}" (collapsed: false for primary code artifacts, which auto-peek at 9 lines, or collapsed: true for secondary reference code) so the reader can inspect or copy the full code without switching to Original.`;
    }
  }

  const prose = response.replace(FENCED_CODE_BLOCK, "").trim();
  const proseChars = prose.length;
  if (proseChars < 2_000) return null;

  const headingCount = prose.match(SECTION_HEADING)?.length ?? 0;
  const moduleCount = document.modules.length;
  const itemCount = enhancedResponseItemCount(document);
  const renderedChars = documentText(document).length;

  if (
    headingCount >= 3 &&
    moduleCount === 1 &&
    (proseChars >= 4_000
      ? itemCount <= 3 || renderedChars < Math.min(1_800, proseChars * 0.3)
      : itemCount <= 2 && renderedChars < proseChars * 0.2)
  ) {
    return `The brief collapsed a ${proseChars}-character, ${headingCount}-section response into 1 module (${itemCount} ${itemCount === 1 ? "item" : "items"}, ${renderedChars} text characters). Cover every major section, table, and open question from the response.`;
  }

  if (proseChars >= 6_000 && renderedChars < 1_000 && itemCount <= 3) {
    return `The brief produced only ${renderedChars} text characters (${itemCount} ${itemCount === 1 ? "item" : "items"}) for a ${proseChars}-character response. Cover the substantive sections, findings, and open questions from the response.`;
  }

  return null;
}
