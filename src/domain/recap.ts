/**
 * The agent's recap: what a thread's agent reports when it ends a turn, shown
 * above the composer and as the thread's work state in the sidebar. Pure, so
 * the server, the app, and tests share one definition.
 */
import { z } from "zod";
import {
  normalizeRecapFileLinks,
  recapMarkdownSpans,
} from "./recapFileLinks.ts";
import {
  COMMIT_HASH_PATTERN,
  isCommitHash,
  isCommitRefLabel,
  parseGitHubCommitUrl,
} from "./commitHash.ts";
import {
  parseExactThreadMention,
  splitThreadMentions,
} from "./threadMentions.ts";
import type { AgentReport, StoredAnalysis, WorkState } from "./analysis.ts";

export const RECAP_TOOL = "WorkstreamsRecap";

/**
 * How a turn's result stands: complete (including finished results ready for
 * review), waiting on an async task, or blocked until the user intervenes. A
 * turn that needs the user's answer to a specific choice ends with a question
 * card instead.
 */
export const RECAP_STATES = ["complete", "waiting", "blocked"] as const;
export type RecapState = (typeof RECAP_STATES)[number];

/**
 * Recap lines are inline Markdown: `code`, emphasis, [links](url), and
 * `@thread:<id>` mentions, which BB renders as thread chips. Newlines are
 * collapsed, so block syntax never applies.
 *
 * The line as a reader sees it, without Markdown syntax or link
 * destinations, for limits and for surfaces that show plain text.
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(^|[^\w*])[*_](?=\S)(.+?)(?<=\S)[*_](?![\w*])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Visible length, with a mention counted as the short chip it renders as. */
const visibleLength = (markdown: string) =>
  splitThreadMentions(plainText(markdown))
    .map((part) => (typeof part === "string" ? part : "@chip"))
    .join("").length;

// Tool parameters avoid transforms so BB can describe them as JSON Schema.
// `max` bounds the visible text; the raw cap leaves room for link targets.
const line = (max?: number) => {
  const text = z.string().trim().min(1);
  return max === undefined
    ? text
    : text.max(max * 4 + 2048).refine((text) => visibleLength(text) <= max, {
        message: `Keep the visible text to ${max} characters or fewer.`,
      });
};
/** One line without the closing period models add despite instructions. */
const tidy = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(?<!\.)\.$/, "");

/** One recap list item, optionally with a secondary subrow. */
const genericRecapItem = (max?: number) =>
  z
    .object({
      text: line(max).describe("The item's primary text"),
      detail: line(max)
        .optional()
        .describe("Optional secondary text shown on a subrow"),
    })
    .strict();

const recapItemSchema = (max?: number) =>
  z.union([line(max), genericRecapItem(max)]);

export type RecapItem = string | { text: string; detail?: string };

type StoredRecapItem = string | { text: string; detail?: string };

export function itemParts(item: RecapItem): { text: string; detail?: string } {
  if (typeof item === "string") return { text: item };
  return {
    text: item.text,
    ...(item.detail !== undefined ? { detail: item.detail } : {}),
  };
}

const storedRecapItemSchema: z.ZodType<StoredRecapItem> = z.union([
  z.string(),
  z.object({ text: z.string(), detail: z.string().optional() }).strict(),
]);
/** One review action, optionally with the result the user should see. */
const reviewStepSchema = recapItemSchema(160);
type ReviewStep = RecapItem;
/** One step only the user can take to unblock the thread. */
const unblockStepSchema = recapItemSchema(160);

/** A suggested action can separate its short button title from its message. */
const nextActionSchema = z.union([
  z
    .string()
    .trim()
    .min(1)
    .max(120 * 4 + 2048)
    .refine((text) => visibleLength(text) <= 120, {
      message: "Keep the visible text to 120 characters or fewer.",
    }),
  z
    .object({
      title: line(28).describe(
        "Short sentence-case button label, at most 28 characters",
      ),
      message: line(120).describe(
        "The follow-up request sent when clicked, at most 120 characters; whitespace and closing periods are normalized",
      ),
      description: line(120)
        .optional()
        .describe(
          "Optional short explanation shown on hover or in the action menu",
        ),
    })
    .strict(),
]);
export type NextAction = z.infer<typeof nextActionSchema>;

export const linkSchema = z
  .object({
    title: line(80).describe("Review target title, at most 80 characters"),
    location: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .refine((value) => {
        if (value.startsWith("https://")) {
          try {
            return new URL(value).protocol === "https:";
          } catch {
            return false;
          }
        }
        return (
          value.startsWith("/") &&
          !value.startsWith("//") &&
          !/[\r\n\u0000]/.test(value)
        );
      }, "Use an absolute file path or an HTTPS URL."),
  })
  .strict();
export type RecapLink = z.infer<typeof linkSchema>;

const waitingAgentSchema = z
  .object({
    threadId: z.string().trim().min(1).max(200),
    task: line(80),
  })
  .strict();
export type WaitingAgent = z.infer<typeof waitingAgentSchema>;

/**
 * The tool's parameters. The limits keep each line glanceable: a headline,
 * short results, acceptance checks, and optional review targets.
 */
const recapFields = z
  .object({
    state: z.enum(RECAP_STATES),
    headline: line(80).describe(
      "What this turn did, in past tense for complete, -ing for waiting, and naming the blocker for blocked; at most 80 characters",
    ),
    waitingAgents: z
      .array(waitingAgentSchema)
      .max(8)
      .optional()
      .describe(
        "Waiting only: agents this thread is waiting for, each with a short task and thread ID so the card can link to that agent thread.",
      ),
    latest: z
      .array(recapItemSchema(120))
      .max(3)
      .default([])
      .describe(
        "Completed results: optional for complete (a short answer needs none), optional for blocked to note what was tried. Items can be strings or { text, detail } objects with optional secondary text. At most 120 characters each.",
      ),
    timeout: z
      .number()
      .int()
      .min(1)
      .max(86400)
      .nullable()
      .optional()
      .describe(
        "Waiting only, and required then: seconds until the agent should check task status, from 1 to 86400",
      ),
    // A string is one step, or a list some harnesses send JSON-encoded.
    review: z
      .union([z.array(reviewStepSchema).max(3), z.string().trim()])
      .nullable()
      .optional()
      .describe(
        "Complete state only: optional steps when a finished result awaits user inspection, testing, merging, or shipping. Send each distinct action as its own array item; separate items render as a numbered list. Items can be strings or { text, detail } objects with optional secondary text. At most 160 characters each.",
      ),
    unblock: z
      .array(unblockStepSchema)
      .max(3)
      .optional()
      .describe(
        "Blocked only, and required then: one to three steps only the user can take so the work can continue, each its own item. Items can be strings or { text, detail } objects. At most 160 characters each.",
      ),
    links: z
      .array(linkSchema)
      .max(8)
      .default([])
      .describe(
        "Complete state only: optional links to artifacts or pages explicitly being reviewed or handed off, as absolute file paths or HTTPS URLs. When a preview deployment covers the changes, include deep links to specific examples of the change on that preview deployment.",
      ),
    next: z
      .array(nextActionSchema)
      .max(3)
      .default([])
      .describe(
        'Complete and blocked only: one to three future requests or questions shown as buttons. Required on complete, omitting only when no concrete follow-up exists (rare, even on factual answers); optional when blocked, where they resume the work once the user clears the blocker, such as a retry. Include a pull request that is unopened, unmerged, or awaiting review; a result only the user can check on their own machine or display; a decision the user still owns; a step the reply names but nobody did; an optional improvement or unauthorized change the reply recommends; a gap, limit, or natural next step the answer surfaces; and for a handoff, how the destination reports back. For open PRs this thread creates, contributes to, or reviewed, arm WatchPullRequest directly and skip manual "Check CI / PR status" buttons; when blocked on an external PR (such as an upstream fix), offer watching it here. Use { title, message, description? }: title is a short sentence-case button label of at most 28 characters, message supplies the follow-up request, and optional description holds longer context shown on hover and in the action menu. Keep button labels very short. Strings remain supported as the same short label and sent message.',
      ),
  })
  .strict();

/**
 * Stored recaps preserve the agent's full inline Markdown: rows written by a
 * session that reported through a reply block exceed the tool's text limits,
 * and reading one back must not reject it.
 */
export const fullNextActionSchema = z.union([
  line(),
  nextActionSchema.options[1].extend({
    title: line(),
    message: line(),
    description: line().optional(),
  }),
]);

const ANALYSIS_ARCHIVE_PREFIX = "analysis:";

/**
 * Stable Archive target ID for a thread whose latest turn has no agent recap
 * and was inferred `complete` by turn-end analysis. Distinct from UUID recap IDs.
 */
export const analysisArchiveId = (revision: number): string =>
  `${ANALYSIS_ARCHIVE_PREFIX}${revision}`;

export function parseAnalysisArchiveId(id: string): number | null {
  if (!id.startsWith(ANALYSIS_ARCHIVE_PREFIX)) return null;
  const raw = id.slice(ANALYSIS_ARCHIVE_PREFIX.length);
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}
const fullLinkSchema = linkSchema.extend({ title: line() });
const fullWaitingAgentSchema = waitingAgentSchema.extend({ task: line() });

/**
 * The fields advertised to agents. Keep the root a concrete object: provider
 * bridges can flatten a root union into a tool with no named parameters.
 * State-specific requirements are enforced by recapInputSchema at execution.
 *
 * BB checks a call against this schema, which allows no other fields, while a
 * running session keeps the tool list it started with. Sessions started before
 * `goal` became `headline` or before `review` folded into `complete` still send
 * those values, so the advertised schema accepts them and `withHeadline`
 * normalizes them at execution.
 */
export const recapToolSchema = recapFields.extend({
  state: z.enum([...RECAP_STATES, "review"]),
  headline: recapFields.shape.headline.optional(),
  goal: line(80)
    .optional()
    .describe("The same as headline, for sessions that send this field"),
});

/**
 * Normalizes legacy tool inputs from already-running sessions: `goal` maps to
 * `headline` and `state: "review"` maps to `state: "complete"`.
 */
export function withHeadline(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const record = input as Record<string, unknown>;
  const hasLegacyGoal = record.goal !== undefined && !("headline" in record);
  const hasLegacyState = record.state === "review";
  if (!hasLegacyGoal && !hasLegacyState) return input;
  const { goal, ...rest } = record;
  return {
    ...rest,
    ...(hasLegacyGoal ? { headline: goal } : {}),
    ...(hasLegacyState ? { state: "complete" } : {}),
  };
}

/**
 * The state-specific contract checked before accepting a recap. Completed
 * turns may include optional review steps and artifact links.
 */
export const recapInputSchema = z
  .discriminatedUnion("state", [
    recapFields.extend({
      state: z.literal("complete"),
      timeout: z.null().optional(),
      waitingAgents: z.array(z.never()).max(0).default([]),
      review: recapFields.shape.review,
      // A short answer's headline states the answer and needs no results.
      latest: recapFields.shape.latest,
      unblock: z.array(z.never()).max(0).optional(),
      links: recapFields.shape.links,
    }),
    recapFields.extend({
      state: z.literal("waiting"),
      timeout: z.number().int().min(1).max(86400),
      latest: z.array(z.never()).max(0).default([]),
      next: z.array(z.never()).max(0).default([]),
      review: z
        .union([z.array(z.never()).max(0), z.literal("")])
        .nullable()
        .optional(),
      links: z
        .array(linkSchema)
        .max(0, "Links belong only in a complete recap.")
        .default([]),
      unblock: z.array(z.never()).max(0).optional(),
    }),
    recapFields.extend({
      state: z.literal("blocked"),
      timeout: z.null().optional(),
      waitingAgents: z.array(z.never()).max(0).default([]),
      unblock: z.array(unblockStepSchema).min(1).max(3),
      review: z
        .union([z.array(z.never()).max(0), z.literal("")])
        .nullable()
        .optional(),
      links: z
        .array(linkSchema)
        .max(0, "Links belong only in a complete recap.")
        .default([]),
    }),
  ])
  .refine(
    (recap) => {
      const steps = reviewSteps(
        recap.state === "complete" ? recap.review : undefined,
      );
      return (
        steps.length <= 3 && steps.every((step) => recapItemWithin(step, 160))
      );
    },
    {
      message: "Review takes one to three steps of 160 characters or fewer.",
      path: ["review"],
    },
  );
export type RecapInput = z.infer<typeof recapInputSchema>;

/** A stored recap, tied to the turn that reported it. */
export const recapSchema = z
  .object({
    id: z.string(),
    turnId: z.string(),
    at: z.number(),
    state: z.preprocess(
      (value) => (value === "review" ? "complete" : value),
      z.enum(RECAP_STATES),
    ),
    headline: z.string(),
    waitingAgents: z.array(fullWaitingAgentSchema).optional(),
    latest: z.array(storedRecapItemSchema).default([]),
    timeout: z.number().optional(),
    /** Optional review steps on a completed turn. */
    review: z.preprocess(
      (value) => storedRecapItems(value),
      z.array(storedRecapItemSchema),
    ),
    /** What the user must do; present only when the state is blocked. */
    unblock: z.array(storedRecapItemSchema).optional(),
    links: z.array(fullLinkSchema),
    /** Suggested next messages, offered as buttons; empty while waiting. */
    next: z.array(fullNextActionSchema).default([]),
    /** A Waiting recap whose status check was cancelled; set on read, never stored. */
    cancelled: z.literal(true).optional(),
  })
  .transform(({ waitingAgents, ...recap }) => ({
    ...recap,
    ...(waitingAgents ? { waitingAgents } : {}),
  }));
export type Recap = z.infer<typeof recapSchema>;

function storedRecapItems(value: unknown): unknown {
  if (value === null || value === undefined) return [];
  if (typeof value !== "string") return value;
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Stored plain strings remain one-item lists.
  }
  return [value];
}

/** The review as steps, from a list, a single step, or a JSON-encoded list. */
function recapItemWithin(item: RecapItem, max: number): boolean {
  if (typeof item === "string") return visibleLength(item) <= max;
  const { text, detail } = itemParts(item);
  return visibleLength(text) <= max && visibleLength(detail ?? "") <= max;
}

function reviewSteps(
  review: string | ReviewStep[] | null | undefined,
): ReviewStep[] {
  if (review === undefined || review === null) return [];
  if (Array.isArray(review)) return review;
  if (!review.trim()) return [];
  if (review.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(review);
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every((step) => recapItemSchema(160).safeParse(step).success)
      )
        return parsed.map((step) =>
          typeof step === "string" ? step.trim() : step,
        ) as ReviewStep[];
    } catch {
      // Not JSON: a step that happens to start with a bracket.
    }
  }
  return [review];
}

export function toRecap(
  input: RecapInput,
  meta: { id: string; turnId: string; at: number },
): Recap {
  return {
    ...meta,
    state: input.state,
    headline: tidy(input.headline),
    latest: input.latest.map(tidyRecapItem),
    ...(input.state === "waiting"
      ? {
          timeout: input.timeout,
          waitingAgents: (input.waitingAgents ?? []).map((agent) => ({
            threadId: agent.threadId,
            task: tidy(agent.task),
          })),
        }
      : { waitingAgents: [] }),
    review:
      input.state === "complete"
        ? reviewSteps(input.review).map(tidyRecapItem)
        : [],
    ...(input.state === "blocked"
      ? { unblock: input.unblock.map(tidyRecapItem) }
      : {}),
    links:
      input.state === "complete"
        ? input.links.map((item) => ({ ...item, title: tidy(item.title) }))
        : [],
    next:
      input.state === "waiting"
        ? []
        : input.next.map((action) =>
            typeof action === "string"
              ? tidy(action)
              : {
                  title: tidy(action.title),
                  message: tidy(action.message),
                  ...(action.description
                    ? { description: tidy(action.description) }
                    : {}),
                },
          ),
  };
}

/**
 * The recap as short Markdown: the tool call's output, which BB shows in the
 * call's timeline row so the recap stays in the thread after the card is
 * gone. The agent reads it back as the call's result.
 */
/** A recap item with optional secondary text on its own Markdown row. */
function recapItemText(item: RecapItem): string {
  if (typeof item === "string") return item;
  const { text, detail } = itemParts(item);
  return detail ? `${text}\n  - ${detail}` : text;
}

/** A review step as readable Markdown. */
const reviewStepText = recapItemText;

function tidyRecapItem(item: RecapItem): StoredRecapItem {
  if (typeof item === "string") return tidy(item);
  const { text, detail } = itemParts(item);
  return {
    text: tidy(text),
    ...(detail ? { detail: tidy(detail) } : {}),
  };
}

/** Each recap state's status label (see `STATUS_LABEL`). */
export const RECAP_STATE_LABEL: Record<RecapState, string> = {
  complete: "Complete",
  waiting: "Waiting",
  blocked: "Blocked",
};

/**
 * The heading label a recap card shows. A completed turn that supplies review
 * steps uses the Ready for review template label; every other recap uses its
 * state label.
 */
export function recapDisplayLabel(
  recap: Pick<Recap, "state" | "review">,
): string {
  if (recap.state === "complete" && recap.review.length > 0)
    return "Ready for review";
  return RECAP_STATE_LABEL[recap.state];
}

export function recapMarkdown(recap: Recap): string {
  const state = recapDisplayLabel(recap);
  const markdown = [
    `**${state}** · ${recap.headline}`,
    ...(recap.state === "waiting"
      ? [
          ...(recap.waitingAgents ?? []).map(
            (agent) => `- ${agent.task} · @thread:${agent.threadId}`,
          ),
          `Check status in ${recap.timeout}s`,
        ]
      : recap.latest.map((item) => `- ${recapItemText(item)}`)),
    recap.unblock?.length
      ? `\n**To unblock:**\n${recap.unblock.map((step) => `- ${recapItemText(step)}`).join("\n")}`
      : null,
    recap.review.length === 1
      ? `\n**Review:** ${reviewStepText(recap.review[0]!)}`
      : recap.review.length
        ? `\n**Review:**\n${recap.review.map((step) => `- ${reviewStepText(step)}`).join("\n")}`
        : null,
    recap.state === "complete" && recap.links.length
      ? `\n${recap.links.map((link) => `[${link.title}](${link.location})`).join(" · ")}`
      : null,
    recap.next.length
      ? `\n**Next:**\n${recap.next
          .map((action) =>
            typeof action === "string"
              ? `- ${action}`
              : `- ${action.title}: ${action.message}${action.description ? ` (${action.description})` : ""}`,
          )
          .join("\n")}`
      : null,
  ]
    .filter((part): part is string => part !== null)
    .join("\n");
  return normalizeRecapFileLinks(markdown);
}

/** The tool's description, as the agent sees it in its tool list. */
export const RECAP_TOOL_DESCRIPTION =
  "Report a finished result, an async task this thread must resume, or a blocker only the user can clear; this sets the visible card and sidebar state. A specific choice for the user belongs in the available question-card tool, not a recap or next action. Call it before you write the reply: the card comes from this call.";

/**
 * Instructions for every thread that has the recap tool. They state the
 * contract once; the tool's schema carries the limits. They are the tool's
 * registered instructions, which bb adds whenever a session has the tool and
 * rejects at registration above 4,096 characters, so the tool fails to
 * register rather than reaching agents cut short.
 */
export const RECAP_INSTRUCTIONS = `Finish authorized work, then report it with ${RECAP_TOOL} before you write the reply: the card comes from that call, so make it the turn's last tool call. The reply follows as the turn's last text, with nothing written after it. When required input or approval is missing, use the available question-card tool and wait instead, with the explanation in the reply before that card. A user chat message closes any earlier card; call ${RECAP_TOOL} unless this turn opens a card. Keep collaborating while requested work remains; an intermediate step is not completion.
State describes what this thread owns under the user's request. Work continuing elsewhere affects this recap only while this thread owns follow-up; a route that leaves the destination owning follow-up is complete, and its next names how the destination reports back. Use complete when owned work is finished, including results awaiting inspection, testing, merging, or shipping (add review steps and links then); waiting only for an async task whose result this thread needs to resume owned work; blocked when you likely cannot continue unless the user intervenes, such as missing access, a broken environment, or conflicting requirements.
Write terse sentence-case inline Markdown without closing periods; limits count visible text, not URLs. @thread:<id> renders as a chip; bare or backticked lowercase commit hashes link automatically.
headline: purpose in past tense for complete, -ing for waiting, the blocker for blocked, at most 80 characters; a short factual answer states the answer itself and omits latest, review, and links.
latest: 1–3 concrete results, most important first, about 12 words each; omit for a short answer. Advice states the recommendation itself, not an implemented change, and offers the action it proposes as Next.
review: optional on complete for results to inspect, test, merge, or ship; 1–3 distinct steps and what to expect (UI steps include how to reach and exercise it). Use strings or { text, detail }, one item per step.
waiting: headline names the awaited task; timeout is required, a realistic polling interval in seconds. Add { threadId, task } per awaited agent in waitingAgents (headline names their shared outcome). Omit latest, review, links, and next.
blocked: unblock is required, 1–3 steps only the user can take; latest may say what was tried. Omit review and links. next is optional: requests that resume the work once the user clears the blocker, such as retrying.
links: complete only, for artifacts or pages being reviewed or handed off (absolute paths or HTTPS URLs); when a preview deployment covers the changes, link to specific examples on it; source files only for requested source review.
next: required on complete; omit only when no concrete follow-up exists (rare, even on factual answers). Include each open item: a PR unopened, unmerged, or awaiting review; a result only the user can check locally; a decision they still own; a named step not done; an optional improvement or unauthorized change recommended; a gap, limit, or natural next step an answer surfaces; for a handoff, how the destination reports back. For open PRs this thread works on or reviewed, arm WatchPullRequest directly and skip manual "Check CI / PR status" buttons; when blocked on an external PR, offer watching it here. These are optional future requests, not blocking approval or automatic execution; an unauthorized action belongs here, not in a question card, unless the recap cannot stand without the answer. Do authorized continuations yourself. Prefer { title, message, description? }: 2–4-word label (<= 28 chars), self-contained plain-text request (<= 120 chars), optional hover context (<= 120). Strings also work. The user decides whether to archive.
Advice-only example: {"state":"complete","headline":"Recommended renaming the label","latest":["Renaming matches the stored value without changing execution"],"next":[{"title":"Rename the label","message":"Rename the setting label and add a regression test"}]}.`;

/** How the agent's report of a turn reads as a status. */
export function reportedStatus(recap: Recap): {
  recap: string;
  state: WorkState;
  ask: string | null;
} {
  const headline = recap.headline ? plainText(recap.headline) : "";
  const firstResult = recap.latest[0]
    ? plainText(itemParts(recap.latest[0]).text)
    : "";
  const summary = headline || firstResult;
  return {
    recap: summary,
    state: recap.state,
    ask: recap.state === "blocked" ? summary || null : null,
  };
}

/** The agent's report as the turn-end call is shown it. */
export function agentReport(recap: Recap): AgentReport {
  return {
    state: recap.state,
    headline: plainText(recap.headline),
    latest: recap.latest.map((item) => plainText(recapItemText(item))),
  };
}

/**
 * A thread's work as its agent reported it, in analysis's shape: the recap's
 * state and headline over `base`, a current analysis that still supplies
 * the title and goal. The agent's report outranks analysis for the turn it describes.
 */
export function reportedAnalysis(
  recap: Recap,
  thread: { latestAttentionAt: number },
  base?: StoredAnalysis,
): StoredAnalysis {
  return {
    title: base?.title ?? null,
    model: "agent",
    traceId: null,
    ...base,
    ...reportedStatus(recap),
    reported: true,
    revision: thread.latestAttentionAt,
    at: recap.at,
  };
}

/** Where the thread's files live, for resolving a recap's file links. */
export type RecapFiles = {
  environmentId: string;
  /** The environment's directory on its host. */
  root: string | null;
  hostId: string | null;
};

/**
 * BB's file target for a recap link's absolute path: the thread's workspace
 * when the path is inside it (with the workspace-relative path BB requires),
 * else the environment's host. Null when neither is known, so the link shows
 * as plain text.
 */
export function fileTarget(
  path: string,
  files: RecapFiles | null,
):
  | { kind: "workspace"; environmentId: string; path: string }
  | { kind: "host"; hostId: string; path: string }
  | null {
  if (!files) return null;
  const root = files.root?.replace(/\/+$/, "");
  if (root && (path === root || path.startsWith(`${root}/`))) {
    const rel = path.slice(root.length).replace(/^\/+/, "");
    if (rel) {
      return {
        kind: "workspace",
        environmentId: files.environmentId,
        path: rel,
      };
    }
  }
  return files.hostId ? { kind: "host", hostId: files.hostId, path } : null;
}

/** A piece of a recap line: Markdown, a commit hash/link, or a thread mention the card renders itself. */
type RecapSegment =
  | { kind: "markdown"; text: string }
  | {
      kind: "sha";
      sha: string;
      url?: string;
      repository?: string;
      label?: string;
    }
  | { kind: "thread"; threadId: string; hash?: string };

const TRAILING_URL_PUNCT = /[.,;:!?)\]}]+$/;

/**
 * Splits a recap line around `@thread:<id>` mentions, commit hashes, and
 * GitHub commit URLs (bare or Markdown links). A code span holding only a
 * mention or hash counts as that token; other code spans and non-commit links
 * stay whole for Markdown.
 */
export function recapSegments(text: string): RecapSegment[] {
  text = normalizeRecapFileLinks(text);
  const segments: RecapSegment[] = [];
  let markdown = "";
  let last = 0;
  const flushMarkdown = () => {
    if (!markdown) return;
    segments.push({ kind: "markdown", text: markdown });
    markdown = "";
  };
  const scanHashes = (chunk: string) => {
    let at = 0;
    for (const match of chunk.matchAll(COMMIT_HASH_PATTERN)) {
      markdown += chunk.slice(at, match.index);
      flushMarkdown();
      segments.push({ kind: "sha", sha: match[1]! });
      at = match.index + match[0].length;
    }
    markdown += chunk.slice(at);
  };
  const scan = (chunk: string) => {
    for (const part of splitThreadMentions(chunk)) {
      if (typeof part === "string") {
        scanHashes(part);
      } else {
        flushMarkdown();
        segments.push(
          part.hash
            ? { kind: "thread", threadId: part.threadId, hash: part.hash }
            : { kind: "thread", threadId: part.threadId },
        );
      }
    }
  };
  for (const span of recapMarkdownSpans(text)) {
    scan(text.slice(last, span.index));
    const codeInner = /^`([^`]+)`$/.exec(span.text)?.[1];
    const parsedThread = codeInner ? parseExactThreadMention(codeInner) : null;
    const sha = codeInner?.trim();
    if (parsedThread) {
      flushMarkdown();
      segments.push(
        parsedThread.hash
          ? {
              kind: "thread",
              threadId: parsedThread.threadId,
              hash: parsedThread.hash,
            }
          : { kind: "thread", threadId: parsedThread.threadId },
      );
    } else if (sha && /^[0-9a-f]{7,40}$/.test(sha) && isCommitHash(sha)) {
      flushMarkdown();
      segments.push({ kind: "sha", sha });
    } else if (span.destination && text[span.index - 1] !== "!") {
      const rawDest = text
        .slice(span.destination.start, span.destination.end)
        .trim();
      const dest =
        rawDest.startsWith("<") && rawDest.endsWith(">")
          ? rawDest.slice(1, -1).trim()
          : rawDest;
      const commit = parseGitHubCommitUrl(dest);
      if (commit) {
        const rawLabel = text
          .slice(span.index + 1, span.destination.start - 2)
          .trim();
        const customLabel = isCommitRefLabel(rawLabel, commit)
          ? undefined
          : plainText(rawLabel) || undefined;
        flushMarkdown();
        segments.push({
          kind: "sha",
          sha: commit.sha,
          url: commit.url,
          repository: commit.repository,
          ...(customLabel ? { label: customLabel } : {}),
        });
      } else {
        markdown += span.text;
      }
    } else if (
      !span.destination &&
      span.text.startsWith("<") &&
      span.text.endsWith(">")
    ) {
      const commit = parseGitHubCommitUrl(span.text.slice(1, -1));
      if (commit) {
        flushMarkdown();
        segments.push({
          kind: "sha",
          sha: commit.sha,
          url: commit.url,
          repository: commit.repository,
        });
      } else {
        markdown += span.text;
      }
    } else if (!span.destination && /^https?:\/\//i.test(span.text)) {
      const clean = span.text.replace(TRAILING_URL_PUNCT, "");
      const trailing = span.text.slice(clean.length);
      const commit = parseGitHubCommitUrl(clean);
      if (commit) {
        flushMarkdown();
        segments.push({
          kind: "sha",
          sha: commit.sha,
          url: commit.url,
          repository: commit.repository,
        });
        markdown += trailing;
      } else {
        markdown += span.text;
      }
    } else {
      markdown += span.text;
    }
    last = span.index + span.text.length;
  }
  scan(text.slice(last));
  flushMarkdown();
  return segments;
}
