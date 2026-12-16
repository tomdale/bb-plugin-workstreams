/**
 * Single-shot enhanced-response composition with at most one validation retry.
 *
 * The model receives the finished response as JSON data and answers with a
 * structured JSON envelope (`kind: "blocks" | "plan" | "none"`) using safe
 * inline Markdown (`code` and `[label](target)` only). The driver parses inline
 * Markdown into typed `TextSpan[]` and runs `validateDocument`. On validation
 * issues, it sends one correction turn with the exact field errors; otherwise
 * it finishes in a single model call without launching a browser.
 */
import { extractResponseCodeBlocks } from "../../../domain/postTurn/codeBlocks.ts";
import {
  checkEnhancedResponseCompleteness,
  summarizeIssues,
  validateDocument,
  type DocumentIssue,
  type EnhancedDocument,
} from "../../../domain/postTurn/document.ts";
import { PRESENTATION_LIMITS } from "../../../domain/postTurn/limits.ts";
import type {
  DocumentWorkstream,
  PresentationInteractiveForm,
  PresentationPriorEnhancedResponse,
  PresentationPullRequest,
  PresentationRecap,
} from "../../../domain/postTurn/message.ts";
import {
  extractPullRequestUrls,
  formatPullRequestRef,
  type PullRequestReference,
} from "../../../domain/pullRequestMentions.ts";
import { parsePullRequestUrl } from "../../../domain/pullRequests.ts";
import type { Usage } from "../../../domain/trace.ts";
import type { ChatMessage } from "../gateway.ts";
import { untilAborted } from "./abort.ts";
import {
  normalizePresentationOutput,
  omitDuplicateArtifacts,
  PRESENTATION_SYSTEM_PROMPT,
  presentationRequest,
} from "./prompt.ts";

export type PresentationModel = (request: {
  messages: readonly ChatMessage[];
  outputSchema: Record<string, unknown>;
  maxTokens: number;
  signal: AbortSignal;
}) => Promise<{
  text: string;
  stopReason: string | null;
  usage: Usage;
}>;

export type PresentationInput = {
  response: string;
  title: string;
  goal?: string | null;
  digest?: string | null;
  recentRequests?: readonly string[];
  priorEnhancedResponses?: readonly PresentationPriorEnhancedResponse[];
  pullRequests?: readonly PresentationPullRequest[];
  workstream: DocumentWorkstream | null;
  workspaceRoot?: string | null;
  userPrompt?: string | null;
  isFirstTurn?: boolean;
  hasSlackTrigger?: boolean;
  hasPullRequestTrigger?: boolean;
  interactiveForm?: PresentationInteractiveForm | null;
  recap?: PresentationRecap | null;
};

export type PresentationAttempt = {
  call: number;
  durationMs: number;
  stopReason: string | null;
  usage: Usage;
  response: string;
  /** Why this attempt was rejected or retried; null when accepted. */
  issue: string | null;
  /** Structured field issues when `validateDocument` rejected this attempt. */
  validationIssues?: readonly DocumentIssue[];
};

export type PresentationStats = {
  modelCalls: number;
  usage: Usage;
  attempts: readonly PresentationAttempt[];
};

export type PresentationOutcome = PresentationStats &
  (
    | { kind: "document"; document: EnhancedDocument }
    | { kind: "none"; reason: string }
    | {
        kind: "failed";
        reason: string;
        /**
         * The model answered, but with nothing usable; absent when the
         * composition itself failed (a request error, a deadline, a cancel).
         */
        invalid?: true;
      }
  );

type Limits = Record<"modelCalls" | "deadlineMs" | "maxTokens", number>;

const LENGTH_ISSUE_RE =
  /^(Text|Label|Code block|Language|Excerpt|Message|PR description|File path|URL|The document) is ([\d,]+) characters(?: as JSON)?; the limit is ([\d,]+)\./;

const SPAN_ISSUE_RE = /^Use at most ([\d,]+) spans\.$/;

/** Fraction of a field's character limit targeted during a length-overrun retry. */
const LENGTH_RETRY_TARGET_RATIO = 0.85;

type LengthOverrun = {
  path: string;
  kind: string;
  actual: number;
  limit: number;
  over: number;
  target: number;
};

function parseLengthOverrun(issue: DocumentIssue): LengthOverrun | null {
  const match = LENGTH_ISSUE_RE.exec(issue.message);
  if (!match) return null;
  const actual = Number.parseInt(match[2]!.replaceAll(",", ""), 10);
  const limit = Number.parseInt(match[3]!.replaceAll(",", ""), 10);
  if (!Number.isFinite(actual) || !Number.isFinite(limit) || actual <= limit) {
    return null;
  }
  const target = Math.max(
    1,
    Math.min(limit - 1, Math.floor(limit * LENGTH_RETRY_TARGET_RATIO)),
  );
  return {
    path: issue.path,
    kind: match[1]!,
    actual,
    limit,
    over: actual - limit,
    target,
  };
}

/**
 * Formats the validation-retry prompt. When any issue is a character-limit or
 * span-limit overrun, includes per-field headroom targets well below the cap
 * so the model does not shave only a few words and miss again on its single
 * retry.
 */
function formatValidationRetryPrompt(issues: readonly DocumentIssue[]): string {
  const base = `Fix these validation issues and return the complete corrected JSON:\n${JSON.stringify(issues)}`;
  const overruns = issues
    .map(parseLengthOverrun)
    .filter((entry): entry is LengthOverrun => entry !== null);
  const spanIssues = issues.filter((issue) =>
    SPAN_ISSUE_RE.test(issue.message),
  );
  if (overruns.length === 0 && spanIssues.length === 0) return base;

  const isPlanIssue = issues.some((issue) => issue.path.startsWith("plan."));
  const lines = [base];
  if (overruns.length > 0) {
    lines.push(
      "",
      "Length fixes (cut comfortably below each limit instead of trimming only a few words; keep all other valid fields unchanged):",
      ...overruns.map(
        (o) =>
          `- ${o.path}: ${o.actual.toLocaleString("en-US")} chars (${o.over.toLocaleString("en-US")} over ${o.limit.toLocaleString("en-US")}) -> tighten to <= ${o.target.toLocaleString("en-US")} chars.`,
      ),
    );
    if (overruns.some((o) => o.kind === "Text")) {
      lines.push(
        isPlanIssue
          ? "Note: Text limits count rendered visible characters (excluding backticks and `[label](target)` link targets), so shorten the visible wording itself, split long phases into separate sequential `plan.steps` or structured `blocks` inside a step, or move background rationale to `plan.notes`."
          : "Note: Text limits count rendered visible characters (excluding backticks and `[label](target)` link targets), so shorten the visible wording itself or move secondary nuance to `discussion`.",
      );
    }
  }
  if (spanIssues.length > 0) {
    lines.push(
      isPlanIssue
        ? "Span limit fix: each inline `code` span or link creates multiple spans, so split dense phases into separate sequential `plan.steps` or structured `blocks` items and avoid unnecessary inline code spans."
        : "Span limit fix: each inline `code` span or link creates multiple spans, so split dense items across multiple items/paragraphs and avoid unnecessary inline code spans.",
    );
  }
  return lines.join("\n");
}

/** Parses the model's JSON answer, allowing one surrounding code fence. */
function parseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  const text = raw.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*)\n```$/.exec(text);
  try {
    return { ok: true, value: JSON.parse(fenced ? fenced[1]! : text) };
  } catch {
    const innerFences = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/g)];
    if (innerFences.length === 1) {
      try {
        return { ok: true, value: JSON.parse(innerFences[0]![1]!) };
      } catch {
        // Fall through.
      }
    }
    return { ok: false };
  }
}

/** Collects unique pull requests referenced by the thread, recap, or turn text. */
function collectKnownPullRequests(
  input: Pick<
    PresentationInput,
    "pullRequests" | "recap" | "recentRequests" | "response" | "userPrompt"
  >,
): PullRequestReference[] {
  const seen = new Map<string, PullRequestReference>();
  const add = (pr: PullRequestReference) => {
    const key = pr.url.toLowerCase();
    if (!seen.has(key)) seen.set(key, pr);
  };
  for (const pr of input.pullRequests ?? []) {
    const parsed = parsePullRequestUrl(pr.url);
    if (parsed.ok) {
      add({
        url: parsed.target.url,
        repository: parsed.target.repository,
        number: parsed.target.number,
        ref: formatPullRequestRef(
          parsed.target.repository,
          parsed.target.number,
        ),
      });
    }
  }
  for (const link of input.recap?.links ?? []) {
    const parsed = parsePullRequestUrl(link.location);
    if (parsed.ok) {
      add({
        url: parsed.target.url,
        repository: parsed.target.repository,
        number: parsed.target.number,
        ref: formatPullRequestRef(
          parsed.target.repository,
          parsed.target.number,
        ),
      });
    }
  }
  if (input.recap) {
    for (const line of [
      input.recap.headline,
      ...input.recap.latest,
      ...input.recap.review,
      ...input.recap.unblock,
    ]) {
      for (const pr of extractPullRequestUrls(line)) add(pr);
    }
  }
  for (const pr of extractPullRequestUrls(input.response)) add(pr);
  if (input.userPrompt) {
    for (const pr of extractPullRequestUrls(input.userPrompt)) add(pr);
  }
  for (const request of input.recentRequests ?? []) {
    for (const pr of extractPullRequestUrls(request)) add(pr);
  }
  return [...seen.values()];
}

export async function runPresentation(options: {
  input: PresentationInput;
  model: PresentationModel;
  outputSchema: Record<string, unknown>;
  signal: AbortSignal;
  limits?: Partial<Limits>;
}): Promise<PresentationOutcome> {
  const limits: Limits = { ...PRESENTATION_LIMITS, ...options.limits };
  const signal = AbortSignal.any([
    options.signal,
    AbortSignal.timeout(limits.deadlineMs),
  ]);
  // The cost stays null until a call reports one: the sum covers only the
  // calls that reported, and no report at all is not a free composition.
  const usage: Usage = { input: 0, output: 0, cost: null };
  const attempts: PresentationAttempt[] = [];
  let modelCalls = 0;
  const stats = () => ({
    modelCalls,
    usage: { ...usage },
    attempts: [...attempts],
  });
  const failed = (reason: string): PresentationOutcome => ({
    kind: "failed",
    reason,
    ...stats(),
  });
  const unusable = (reason: string): PresentationOutcome => ({
    kind: "failed",
    reason,
    invalid: true,
    ...stats(),
  });

  const knownPullRequests = collectKnownPullRequests(options.input);
  const codeBlocks = extractResponseCodeBlocks(options.input.response);
  const messages: ChatMessage[] = [
    { role: "system", content: PRESENTATION_SYSTEM_PROMPT },
    {
      role: "user",
      content: presentationRequest({ ...options.input, codeBlocks }),
    },
  ];

  try {
    while (modelCalls < limits.modelCalls) {
      modelCalls++;
      const callStarted = Date.now();
      const reply = await untilAborted(
        options.model({
          messages: [...messages],
          outputSchema: options.outputSchema,
          maxTokens: limits.maxTokens,
          signal,
        }),
        signal,
      );
      const durationMs = Date.now() - callStarted;
      usage.input += reply.usage.input;
      usage.output += reply.usage.output;
      if (reply.usage.cost !== null)
        usage.cost = (usage.cost ?? 0) + reply.usage.cost;

      const attempt: PresentationAttempt = {
        call: modelCalls,
        durationMs,
        stopReason: reply.stopReason,
        usage: { ...reply.usage },
        response: reply.text,
        issue: null,
      };
      attempts.push(attempt);

      if (reply.stopReason === "length" || reply.stopReason === "max_tokens") {
        attempt.issue = "The model's answer was cut off at its token limit.";
        return unusable(attempt.issue);
      }

      const parsed = parseJson(reply.text);
      if (!parsed.ok) {
        attempt.issue = "The model's answer was not JSON.";
        if (modelCalls < limits.modelCalls) {
          messages.push(
            { role: "assistant", content: reply.text },
            {
              role: "user",
              content:
                "That reply was not valid JSON. Return only valid JSON matching the schema.",
            },
          );
          continue;
        }
        return unusable(attempt.issue);
      }

      const normalized = normalizePresentationOutput(
        parsed.value,
        options.input.recap ?? null,
        knownPullRequests,
        {
          stripDecisions: Boolean(options.input.interactiveForm),
          codeBlocks,
        },
      );
      if (normalized.kind === "none")
        return {
          kind: "none",
          reason: "The model chose to add no document.",
          ...stats(),
        };
      if (normalized.kind === "invalid") {
        attempt.issue = `The document is invalid: ${normalized.reason}`;
        if (modelCalls < limits.modelCalls) {
          messages.push(
            { role: "assistant", content: reply.text },
            {
              role: "user",
              content: `Fix this issue and return the complete corrected JSON: ${normalized.reason}`,
            },
          );
          continue;
        }
        return unusable(attempt.issue);
      }

      const valid = validateDocument(normalized.candidate);
      if (!valid.ok) {
        attempt.issue = `The document is invalid: ${summarizeIssues(valid.issues)}`;
        attempt.validationIssues = valid.issues;
        if (modelCalls < limits.modelCalls) {
          messages.push(
            { role: "assistant", content: reply.text },
            {
              role: "user",
              content: formatValidationRetryPrompt(valid.issues),
            },
          );
          continue;
        }
        return unusable(attempt.issue);
      }

      const document = omitDuplicateArtifacts(valid.document);
      const completenessIssue = checkEnhancedResponseCompleteness(
        options.input.response,
        document,
      );
      if (completenessIssue !== null) {
        attempt.issue = completenessIssue;
        if (modelCalls < limits.modelCalls) {
          messages.push(
            { role: "assistant", content: reply.text },
            {
              role: "user",
              content: `That brief dropped most of the response: ${completenessIssue} Return the complete JSON covering every major section.`,
            },
          );
          continue;
        }
        return unusable(completenessIssue);
      }

      return { kind: "document", document, ...stats() };
    }
    return unusable(
      `The model used all ${limits.modelCalls} calls without a valid document.`,
    );
  } catch (error) {
    if (options.signal.aborted) return failed("Cancelled.");
    if (signal.aborted)
      return failed(
        `Composition passed its ${Math.round(limits.deadlineMs / 1000)}-second deadline.`,
      );
    return failed(error instanceof Error ? error.message : String(error));
  }
}
