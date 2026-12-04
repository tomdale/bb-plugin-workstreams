/**
 * Enhanced responses: after a turn in a visible top-level thread ends, find the
 * assistant message it ended with, compose an enhanced document for it, and
 * store the document under that message's id for the app to draw below it.
 *
 * The working agent is never involved: composition starts after its turn has
 * ended, nothing is sent to its thread, and a failure leaves only a log line.
 * A message gets at most one composition, so a repeated idle event, a reload,
 * or a second window never composes twice. A document composed after a newer
 * turn started still belongs to the message it was composed for.
 *
 * A composition a spend cap refused is skipped like any other the thread
 * doesn't get, and is not made up once the pause lifts.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { splitCommitHashes } from "../../domain/commitHash.ts";
import {
  checkBriefCompleteness,
  isBriefDocument,
  plainText,
  summarizeIssues,
  validateDocument,
} from "../../domain/postTurn/document.ts";
import {
  parseSlackTrigger,
  prependSlackTrigger,
} from "../../domain/postTurn/slackTrigger.ts";
import { isReplyBlock } from "../../domain/postTurn/instructions.ts";
import { PRESENTATION_LIMITS } from "../../domain/postTurn/limits.ts";
import type {
  DocumentWorkstream,
  PresentationPriorBrief,
  PresentationPullRequest,
  PresentationRecap,
  StoredPresentation,
} from "../../domain/postTurn/message.ts";
import { toPresentationRecap } from "../../domain/postTurn/message.ts";
import type { PresentationPrefs } from "../../domain/postTurn/prefs.ts";
import type { Recap } from "../../domain/recap.ts";
import { splitThreadMentions } from "../../domain/threadMentions.ts";
import { findFinalMessage, type FinalMessage } from "./anchor.ts";
import type { PresentationStore } from "./store.ts";
import { WORKSTREAMS_PROMPT_PREFIX } from "../internalDispatch.ts";
import { SpendCapError } from "../spendGuard.ts";

/**
 * Short plain replies below this length with no structure or interactive
 * elements (URLs, files, threads, commit hashes, code, lists, tables,
 * headings, or questions) skip composition before calling the model.
 */
const SHORT_PLAIN_SKIP_CHARS = 450;
const SHORT_WAITING_SKIP_CHARS = 800;
const SHORT_HANDOFF_SKIP_CHARS = 800;

const INTERACTIVE_CARD_TOOLS = new Set([
  "AskUserQuestion",
  "RequestPullRequestApproval",
  "RequestPullRequestReviewApproval",
]);
const DIRECTORY_SWITCH_TOOL = "update_environment_directory";
const RECAP_TOOL = "WorkstreamsRecap";
const CARD_RELOAD_RETRY_PROMPT =
  /^Your earlier (?:AskUserQuestion|RequestPullRequestApproval|RequestPullRequestReviewApproval) tool call failed:/;

/**
 * Returns a skip reason when a turn only performed a mechanical handoff
 * (directory switch, opening/re-opening an interactive card, or retrying a
 * reloaded card) with a brief acknowledgement, leaving plain text on the
 * timeline. Substantive responses above the length cap still get a brief.
 */
export function mechanicalHandoffSkipReason(input: {
  text: string;
  userPrompt?: string | null;
  turnTools?: readonly string[];
}): string | null {
  if (input.text.trim().length >= SHORT_HANDOFF_SKIP_CHARS) return null;
  const tools = input.turnTools ?? [];
  if (tools.includes(DIRECTORY_SWITCH_TOOL))
    return "The turn only switched directories.";
  const reportedRecap = tools.includes(RECAP_TOOL);
  if (
    !reportedRecap &&
    tools.some((tool) => INTERACTIVE_CARD_TOOLS.has(tool))
  ) {
    return "The turn is a short interactive card handoff.";
  }
  if (
    !reportedRecap &&
    typeof input.userPrompt === "string" &&
    CARD_RELOAD_RETRY_PROMPT.test(input.userPrompt.trim())
  ) {
    return "The turn is a short card retry after a plugin reload.";
  }
  return null;
}

const SINGLE_CODE_FENCE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\1\s*$/;

const SHORT_RICH_FEATURES = [
  /https?:\/\//i,
  /`/,
  /\?/,
  /^\s*(?:[-*+]|\d+\.)\s/m,
  /^\s*#{1,6}\s/m,
  /\|[^\n|]+\|/,
  /(?:^|[\s("'[])(?:\/[\w.-]+(?:\/[\w.-]+)+|[\w.-]+\/[\w./-]+|[\w-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|css|html|py|rs|go|sh|sql|yml|yaml|toml|txt|png|jpg|jpeg|webp|svg|pdf))\b/i,
];

/** True for reminders and wake messages sent by Workstreams. */
export function isInternalTurnPrompt(
  userPrompt: string | null | undefined,
): boolean {
  return (
    typeof userPrompt === "string" &&
    WORKSTREAMS_PROMPT_PREFIX.test(userPrompt.trim())
  );
}

/** True when the entire response is a single fenced code block (exact output). */
export function isSingleCodeFenceResponse(text: string): boolean {
  const trimmed = text.trim();
  const match = SINGLE_CODE_FENCE.exec(trimmed);
  if (!match) return false;
  // Ensure there is not a second fence inside (i.e. only one opening + closing pair).
  const fence = match[1]!;
  const body = trimmed
    .slice(trimmed.indexOf("\n") + 1, trimmed.lastIndexOf("\n"))
    .trim();
  return !new RegExp(`^${fence}`, "m").test(body);
}

/**
 * True when a short reply has neither interactive elements nor Markdown
 * structure, so a Turn Brief adds nothing over the plain response.
 */
export function isTrivialShortResponse(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length >= SHORT_PLAIN_SKIP_CHARS) return false;
  if (SHORT_RICH_FEATURES.some((pattern) => pattern.test(trimmed)))
    return false;
  if (splitThreadMentions(trimmed).some((part) => typeof part !== "string"))
    return false;
  if (splitCommitHashes(trimmed).some((part) => typeof part !== "string"))
    return false;
  return true;
}

type Sdk = BbPluginApi["sdk"];

export type ComposeRequest = {
  /** The thread whose response is composed for; usage is counted against it. */
  threadId: string;
  response: string;
  title: string;
  /** The thread's broad goal from analysis, when available. */
  goal?: string | null;
  /** The thread's accumulated digest from analysis, when available. */
  digest?: string | null;
  /** Substantive human requests in this thread up to this turn, oldest first. */
  recentRequests?: readonly string[];
  /** Earlier Turn Brief headers in this thread, oldest first. */
  priorBriefs?: readonly PresentationPriorBrief[];
  /** Tracked pull requests linked to this thread. */
  pullRequests?: readonly PresentationPullRequest[];
  workstream: DocumentWorkstream | null;
  /** Thread checkout root when known, so repo files become relative links. */
  workspaceRoot?: string | null;
  /** The user prompt that started this turn, when available. */
  userPrompt?: string | null;
  /** True when this turn is the thread's first root turn. */
  isFirstTurn?: boolean;
  /** True when the triggering Slack message(s) will be prepended automatically. */
  hasSlackTrigger?: boolean;
  /** This turn's recap card, when the agent reported one for the same turn. */
  recap?: PresentationRecap | null;
  prefs: PresentationPrefs;
  signal: AbortSignal;
};

/** What a composition returned; the document is still untrusted. */
export type ComposeResult =
  | { kind: "document"; document: unknown }
  | { kind: "none" | "failed"; reason: string };

export type Compose = (request: ComposeRequest) => Promise<ComposeResult>;

export type PresentOutcome =
  { kind: "stored"; messageId: string } | { kind: "skipped"; reason: string };

/** Compositions running at once, across threads. */
const CONCURRENT = 2;

type ThreadFacts = {
  id: string;
  visibility: string;
  parentThreadId?: string | null;
  archivedAt: number | null;
};

export class PostTurnPresenter {
  private readonly controller = new AbortController();
  /** Messages being composed, so a repeated event joins the running one. */
  private readonly running = new Map<string, Promise<PresentOutcome>>();
  /**
   * Each thread's work in progress, from the message lookup to the save, so
   * a deletion at any point stops it before anything is stored.
   */
  private readonly cancels = new Map<string, Set<AbortController>>();

  constructor(
    private readonly deps: {
      sdk: () => Sdk;
      store: PresentationStore;
      prefs: () => PresentationPrefs;
      compose: Compose;
      title: (threadId: string) => string;
      goal?: (threadId: string) => string | null;
      digest?: (threadId: string) => string | null;
      pullRequests?: (threadId: string) => readonly PresentationPullRequest[];
      workstream: (threadId: string) => DocumentWorkstream | null;
      workspaceRoot?: (threadId: string) => string | null;
      recap?: (threadId: string) => Recap | null;
      /** A thread's documents changed. */
      changed: (threadId: string) => void;
      log: BbPluginApi["log"];
    },
  ) {}

  enabled(): boolean {
    return this.deps.prefs().enabled;
  }

  /** Whether the experiment's response contract applies to a thread's agent. */
  appliesTo(thread: { parentThreadId: string | null }): boolean {
    return this.enabled() && thread.parentThreadId === null;
  }

  /** A turn ended. Composes in the background; never throws. */
  onIdle(thread: ThreadFacts, lastAssistantText: string | null): void {
    if (!this.deps.prefs().enabled) return;
    if (
      thread.visibility !== "visible" ||
      thread.parentThreadId ||
      thread.archivedAt !== null
    )
      return;
    void this.present(thread.id, lastAssistantText).then(
      (outcome) => {
        if (outcome.kind === "skipped")
          this.deps.log.info(
            `Enhanced response skipped for ${thread.id}: ${outcome.reason}`,
          );
      },
      (error: unknown) =>
        this.deps.log.warn(
          `Enhanced response failed for ${thread.id}: ${String(error)}`,
        ),
    );
  }

  /**
   * Finds the thread's final message and composes for it, or stores
   * `document` instead of composing (`bb workstreams present --document`).
   * `turnId` names the turn instead of matching the latest finished one.
   */
  async present(
    threadId: string,
    lastAssistantText: string | null,
    options: { document?: unknown; turnId?: string } = {},
  ): Promise<PresentOutcome> {
    const cancel = new AbortController();
    let pending = this.cancels.get(threadId);
    if (!pending) this.cancels.set(threadId, (pending = new Set()));
    pending.add(cancel);
    const release = () => {
      pending.delete(cancel);
      if (!pending.size && this.cancels.get(threadId) === pending)
        this.cancels.delete(threadId);
    };
    try {
      const found = await findFinalMessage(
        this.deps.sdk(),
        threadId,
        options.turnId ? null : lastAssistantText,
        {
          signal: AbortSignal.any([this.controller.signal, cancel.signal]),
          ...(options.turnId ? { turnId: options.turnId } : {}),
        },
      );
      if (cancel.signal.aborted)
        return { kind: "skipped", reason: "The thread is gone." };
      if (!found.ok) return { kind: "skipped", reason: found.reason };
      const message = found.message;
      if (this.deps.store.has(message.messageId))
        return { kind: "skipped", reason: "This response already has one." };
      const running = this.running.get(message.messageId);
      if (running) return await running;
      if (options.document === undefined && this.running.size >= CONCURRENT)
        return { kind: "skipped", reason: "Other compositions are running." };
      const work = this.compose(message, options.document, cancel).finally(() =>
        this.running.delete(message.messageId),
      );
      this.running.set(message.messageId, work);
      return await work;
    } catch (error) {
      if (cancel.signal.aborted)
        return { kind: "skipped", reason: "The thread is gone." };
      if (error instanceof SpendCapError)
        return { kind: "skipped", reason: error.message };
      throw error;
    } finally {
      release();
    }
  }

  private async compose(
    message: FinalMessage,
    injected: unknown,
    cancel: AbortController,
  ): Promise<PresentOutcome> {
    if (isReplyBlock(message.text))
      return {
        kind: "skipped",
        reason: "The response is a reply block; it is drawn as one.",
      };
    if (message.text.length > PRESENTATION_LIMITS.responseChars)
      return {
        kind: "skipped",
        reason: `The response is longer than ${PRESENTATION_LIMITS.responseChars.toLocaleString("en-US")} characters.`,
      };
    if (injected === undefined && isInternalTurnPrompt(message.userPrompt))
      return {
        kind: "skipped",
        reason: "The turn is a recap reminder or waiting check.",
      };
    if (injected === undefined) {
      const handoffSkip = mechanicalHandoffSkipReason({
        text: message.text,
        userPrompt: message.userPrompt,
        turnTools: message.turnTools,
      });
      if (handoffSkip) return { kind: "skipped", reason: handoffSkip };
    }
    if (injected === undefined && isSingleCodeFenceResponse(message.text))
      return {
        kind: "skipped",
        reason: "The response is a single fenced code block.",
      };
    const slackTrigger =
      injected === undefined && message.isFirstTurn
        ? parseSlackTrigger(message.userPrompt)
        : null;
    if (
      injected === undefined &&
      !slackTrigger &&
      isTrivialShortResponse(message.text)
    )
      return {
        kind: "skipped",
        reason: "The response is a short plain reply.",
      };
    const storedRecap = this.deps.recap?.(message.threadId) ?? null;
    const turnRecap =
      storedRecap && storedRecap.turnId === message.turnId
        ? toPresentationRecap(storedRecap)
        : null;
    if (
      injected === undefined &&
      turnRecap?.state === "waiting" &&
      message.text.trim().length < SHORT_WAITING_SKIP_CHARS
    )
      return {
        kind: "skipped",
        reason: "The turn is a short waiting acknowledgement.",
      };
    const workstream = this.deps.workstream(message.threadId);
    const userPrompt = message.userPrompt
      ? message.userPrompt.slice(0, PRESENTATION_LIMITS.userPromptChars)
      : null;
    const rawGoal = this.deps.goal?.(message.threadId);
    const goal = rawGoal
      ? rawGoal.slice(0, PRESENTATION_LIMITS.goalChars)
      : null;
    const rawDigest = this.deps.digest?.(message.threadId);
    const digest = rawDigest
      ? rawDigest.slice(0, PRESENTATION_LIMITS.digestChars)
      : null;
    const recentRequests = message.recentRequests?.slice(
      0,
      PRESENTATION_LIMITS.recentRequests,
    );
    const priorBriefs: PresentationPriorBrief[] = this.deps.store
      .list(message.threadId)
      .filter(
        (entry) =>
          entry.turnId !== message.turnId && isBriefDocument(entry.document),
      )
      .slice(0, PRESENTATION_LIMITS.priorBriefs)
      .reverse()
      .flatMap((entry) => {
        if (!isBriefDocument(entry.document)) return [];
        const headline = entry.document.verdict?.headline?.trim();
        if (!headline) return [];
        const lead = entry.document.lead
          ? plainText(entry.document.lead).trim()
          : "";
        return [
          {
            headline: headline.slice(
              0,
              PRESENTATION_LIMITS.priorBriefHeadlineChars,
            ),
            ...(lead
              ? { lead: lead.slice(0, PRESENTATION_LIMITS.priorBriefLeadChars) }
              : {}),
            ...(entry.document.verdict?.state
              ? { state: entry.document.verdict.state }
              : {}),
          },
        ];
      });
    const pullRequests = (this.deps.pullRequests?.(message.threadId) ?? [])
      .slice(0, PRESENTATION_LIMITS.pullRequests)
      .map((pr) => ({
        ...pr,
        title: pr.title.slice(0, PRESENTATION_LIMITS.pullRequestTitleChars),
        ...(pr.summary
          ? {
              summary: pr.summary.slice(
                0,
                PRESENTATION_LIMITS.pullRequestSummaryChars,
              ),
            }
          : {}),
      }));
    const result: ComposeResult =
      injected !== undefined
        ? { kind: "document", document: injected }
        : await this.deps.compose({
            threadId: message.threadId,
            response: message.text,
            title: this.deps
              .title(message.threadId)
              .slice(0, PRESENTATION_LIMITS.titleChars),
            goal,
            digest,
            ...(recentRequests?.length ? { recentRequests } : {}),
            ...(priorBriefs.length ? { priorBriefs } : {}),
            ...(pullRequests.length ? { pullRequests } : {}),
            workstream,
            workspaceRoot: this.deps.workspaceRoot?.(message.threadId) ?? null,
            userPrompt,
            ...(message.isFirstTurn ? { isFirstTurn: true } : {}),
            ...(slackTrigger ? { hasSlackTrigger: true } : {}),
            recap: turnRecap,
            prefs: this.deps.prefs(),
            signal: AbortSignal.any([this.controller.signal, cancel.signal]),
          });
    if (cancel.signal.aborted || this.controller.signal.aborted)
      return { kind: "skipped", reason: "The thread is gone." };
    if (result.kind !== "document")
      return { kind: "skipped", reason: result.reason };
    // The host validated against the same rules; this copy is the authority.
    const valid = validateDocument(result.document);
    if (!valid.ok)
      return {
        kind: "skipped",
        reason: `The document is invalid: ${summarizeIssues(valid.issues)}`,
      };
    let finalDocument = valid.document;
    if (slackTrigger && isBriefDocument(finalDocument)) {
      const withSlack = validateDocument(
        prependSlackTrigger(finalDocument, slackTrigger),
      );
      if (withSlack.ok) finalDocument = withSlack.document;
    }
    if (injected === undefined) {
      const completenessIssue = checkBriefCompleteness(
        message.text,
        finalDocument,
      );
      if (completenessIssue !== null)
        return { kind: "skipped", reason: completenessIssue };
    }
    const entry: StoredPresentation = {
      messageId: message.messageId,
      threadId: message.threadId,
      turnId: message.turnId,
      workstream,
      document: finalDocument,
      createdAt: Date.now(),
    };
    if (cancel.signal.aborted)
      return { kind: "skipped", reason: "The thread is gone." };
    if (!this.deps.store.save(entry))
      return { kind: "skipped", reason: "This response already has one." };
    this.deps.changed(message.threadId);
    return { kind: "stored", messageId: message.messageId };
  }

  /** The thread was deleted: stop its compositions and drop its documents. */
  forget(threadId: string): void {
    for (const cancel of this.cancels.get(threadId) ?? []) cancel.abort();
    if (this.deps.store.forget(threadId)) this.deps.changed(threadId);
  }

  dispose(): void {
    this.controller.abort();
  }
}
