/**
 * Enhanced responses: after a turn in a visible top-level thread ends, find the
 * assistant message it ended with, compose an enhanced document for it, and
 * store the document under that message's id for the app to draw below it.
 *
 * The working agent is never involved: composition starts after its turn has
 * ended, nothing is sent to its thread, and a failure leaves only a log line.
 * A message gets at most one composition, so a repeated idle event, a reload,
 * or a second window never composes twice. Up to `CONCURRENT` compositions run
 * at once; additional turns wait in a FIFO queue instead of being dropped.
 * Pending compositions are persisted in SQLite so a plugin reload or transient
 * worker exit resumes them on startup (up to `MAX_ATTEMPTS`). A document
 * composed after a newer turn started still belongs to the message it was
 * composed for.
 *
 * A composition a spend cap refused is skipped like any other the thread
 * doesn't get, and is not made up once the pause lifts.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { splitCommitHashes } from "../../domain/commitHash.ts";
import {
  checkEnhancedResponseCompleteness,
  isEnhancedResponseDocument,
  plainText,
  summarizeIssues,
  validateDocument,
  type PullRequestEnhancedResponseModule,
} from "../../domain/postTurn/document.ts";
import {
  buildPullRequestTriggerModules,
  extractPromptPullRequests,
  prependPullRequestTriggers,
  type PromptPullRequestReference,
} from "../../domain/postTurn/pullRequestTrigger.ts";
import {
  parseSlackTrigger,
  prependSlackTrigger,
} from "../../domain/postTurn/slackTrigger.ts";
import { PRESENTATION_LIMITS } from "../../domain/postTurn/limits.ts";
import type {
  DocumentWorkstream,
  PresentationInteractiveForm,
  PresentationIssueKind,
  PresentationPriorEnhancedResponse,
  PresentationPullRequest,
  PresentationRecap,
  StoredPresentation,
} from "../../domain/postTurn/message.ts";
import {
  pullRequestSummary,
  toPresentationRecap,
} from "../../domain/postTurn/message.ts";
import {
  responseMode,
  type PresentationPrefs,
} from "../../domain/postTurn/prefs.ts";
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
const SHORT_INTERACTIVE_ACK_CHARS = 200;
const INTERACTIVE_STRUCTURE = /^\s*(?:[-*+]|\d+\.)\s|^\s*#{1,6}\s|\|[^\n|]+\|/m;
const DIRECTORY_SWITCH_TOOL = "update_environment_directory";
const RECAP_TOOL = "WorkstreamsRecap";
const CARD_RELOAD_RETRY_PROMPT =
  /^Your earlier (?:AskUserQuestion|RequestPullRequestApproval|RequestPullRequestReviewApproval) tool call failed:/;

/**
 * Returns a skip reason when a turn only performed a mechanical handoff
 * (directory switch, a bare interactive card acknowledgement, or retrying a
 * reloaded card), leaving plain text on the timeline so the inline form falls
 * back immediately. Substantive responses (or structured lists/tables/headings
 * explaining options or trade-offs) compose an enhanced response that hosts the form.
 */
export function mechanicalHandoffSkipReason(input: {
  text: string;
  userPrompt?: string | null;
  triggerPrompt?: string | null;
  turnTools?: readonly string[];
}): string | null {
  const trimmed = input.text.trim();
  if (trimmed.length >= SHORT_HANDOFF_SKIP_CHARS) return null;
  const tools = input.turnTools ?? [];
  if (tools.includes(DIRECTORY_SWITCH_TOOL))
    return "The turn only switched directories.";
  const reportedRecap = tools.includes(RECAP_TOOL);
  if (
    !reportedRecap &&
    tools.some((tool) => INTERACTIVE_CARD_TOOLS.has(tool)) &&
    trimmed.length < SHORT_INTERACTIVE_ACK_CHARS &&
    !INTERACTIVE_STRUCTURE.test(trimmed)
  ) {
    return "The turn is a short interactive card handoff.";
  }
  const retryPrompt = input.triggerPrompt ?? input.userPrompt;
  if (
    !reportedRecap &&
    typeof retryPrompt === "string" &&
    CARD_RELOAD_RETRY_PROMPT.test(retryPrompt.trim())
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

const RECAP_REMINDER_PROMPT = /^\[Workstreams recap /;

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
 * structure, so an enhanced response adds nothing over the plain response.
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
  /** Earlier enhanced response headers in this thread, oldest first. */
  priorEnhancedResponses?: readonly PresentationPriorEnhancedResponse[];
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
  /** True when triggering GitHub PR card(s) will be prepended automatically. */
  hasPullRequestTrigger?: boolean;
  /** Interactive form opened during this turn, rendered inline beneath the brief. */
  interactiveForm?: PresentationInteractiveForm | null;
  /** This turn's recap card, when the agent reported one for the same turn. */
  recap?: PresentationRecap | null;
  prefs: PresentationPrefs;
  signal: AbortSignal;
};

/** What a composition returned; the document is still untrusted. */
export type ComposeResult =
  | { kind: "document"; document: unknown; traceId?: string | null }
  | { kind: "none" | "failed"; reason: string; traceId?: string | null };

/** Reads an attached trace id from a thrown composition error, when present. */
export function errorTraceId(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "traceId" in error &&
    typeof (error as { traceId?: unknown }).traceId === "string" &&
    (error as { traceId: string }).traceId.length > 0
  ) {
    return (error as { traceId: string }).traceId;
  }
  return null;
}

export type Compose = (request: ComposeRequest) => Promise<ComposeResult>;

export type PresentOutcome =
  { kind: "stored"; messageId: string } | { kind: "skipped"; reason: string };

/** Compositions running at once, across threads. */
const CONCURRENT = 2;
/** Maximum composition attempts per message across reloads and worker exits. */
const MAX_ATTEMPTS = 3;
/** Pending rows older than this are pruned instead of resumed on startup. */
const PENDING_MAX_AGE_MS = 24 * 60 * 60_000;
/** Delay before an in-process retry after a transient worker or RPC error. */
const DEFAULT_RETRY_DELAY_MS = 3_000;

type ThreadFacts = {
  id: string;
  visibility: string;
  parentThreadId?: string | null;
  archivedAt: number | null;
};

type ResumeThread = {
  id: string;
  parentThreadId?: string | null;
  isHidden?: boolean;
  isArchived?: boolean;
};

type QueueWaiter = {
  resolve: () => void;
  reject: (reason: unknown) => void;
  signal: AbortSignal;
  onAbort: () => void;
};

export class PostTurnPresenter {
  private readonly controller = new AbortController();
  /** Messages queued or actively composing, so a repeated event joins them. */
  private readonly running = new Map<string, Promise<PresentOutcome>>();
  /** Active `compose` calls currently holding a concurrency slot. */
  private active = 0;
  /** FIFO waiters blocked on a concurrency slot. */
  private readonly queue: QueueWaiter[] = [];
  /**
   * Each thread's work in progress, from the message lookup to the save, so
   * a deletion or archive at any point stops it before anything is stored.
   */
  private readonly cancels = new Map<string, Set<AbortController>>();
  /** Scheduled in-process retries after transient transport or worker errors. */
  private readonly retries = new Map<
    string,
    { threadId: string; timer: ReturnType<typeof setTimeout> }
  >();
  /** Ref-counted in-flight turn lookups before enqueue/skip settles. */
  private readonly checking = new Map<string, number>();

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
      resolvePullRequestTriggers?: (
        threadId: string,
        refs: readonly PromptPullRequestReference[],
        signal: AbortSignal,
      ) => Promise<PullRequestEnhancedResponseModule[]>;
      workstream: (threadId: string) => DocumentWorkstream | null;
      workspaceRoot?: (threadId: string) => string | null;
      recap?: (threadId: string) => Recap | null;
      interactiveForm?: (
        threadId: string,
        turnId: string,
      ) => PresentationInteractiveForm | null;
      /** A thread's documents changed. */
      changed: (threadId: string) => void;
      /** Lightweight status notification when checking/pending transitions without saving a doc. */
      statusChanged?: (threadId: string) => void;
      log: BbPluginApi["log"];
      /** Clock override for tests. */
      now?: () => number;
      /** In-process retry delay override for tests. */
      retryDelayMs?: number;
    },
  ) {}

  /** True while the presenter is resolving a just-finished turn before enqueue/skip. */
  isChecking(threadId: string): boolean {
    return (this.checking.get(threadId) ?? 0) > 0;
  }

  private emitStatus(threadId: string): void {
    this.deps.statusChanged?.(threadId);
  }

  private beginChecking(threadId: string): () => void {
    const prev = this.checking.get(threadId) ?? 0;
    this.checking.set(threadId, prev + 1);
    if (prev === 0) this.emitStatus(threadId);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const next = (this.checking.get(threadId) ?? 1) - 1;
      if (next <= 0) {
        this.checking.delete(threadId);
        this.emitStatus(threadId);
      } else {
        this.checking.set(threadId, next);
      }
    };
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  enabled(): boolean {
    return responseMode(this.deps.prefs()) === "presenter";
  }

  disabledReason(): string {
    return this.deps.prefs().enabled
      ? "Thread agent mode does not use the presenter."
      : "Enhanced responses are off.";
  }

  stopComposing(): void {
    const threads = new Set(this.cancels.keys());
    for (const row of this.deps.store.listPending()) threads.add(row.threadId);
    for (const threadId of threads) this.cancelPending(threadId);
  }

  /** A turn ended. Composes in the background; never throws. */
  onIdle(thread: ThreadFacts, lastAssistantText: string | null): void {
    if (!this.enabled()) return;
    if (
      thread.visibility !== "visible" ||
      thread.parentThreadId ||
      thread.archivedAt !== null
    )
      return;
    this.presentInBackground(thread.id, lastAssistantText);
  }

  /**
   * Resumes compositions left pending in SQLite (for example, interrupted by a
   * plugin reload or queued when the worker exited) in FIFO order for threads
   * that are still open, visible, and top-level.
   */
  resumePending(
    threads: readonly ResumeThread[],
    options: { reconciledAt?: number } = {},
  ): void {
    if (this.controller.signal.aborted) return;
    const now = this.now();
    this.deps.store.prunePending({
      olderThan: now - PENDING_MAX_AGE_MS,
      maxAttempts: MAX_ATTEMPTS,
    });
    if (!this.enabled()) return;
    const openTopLevel = new Set<string>();
    for (const thread of threads) {
      if (!thread.parentThreadId && !thread.isHidden && !thread.isArchived)
        openTopLevel.add(thread.id);
    }
    for (const row of this.deps.store.listPending()) {
      if (this.running.has(row.messageId) || this.retries.has(row.messageId))
        continue;
      if (!openTopLevel.has(row.threadId)) {
        if (
          options.reconciledAt === undefined ||
          options.reconciledAt >= row.createdAt
        ) {
          this.safeClearPending(row.messageId);
        }
        continue;
      }
      this.presentInBackground(row.threadId, null, {
        turnId: row.turnId,
        pendingMessageId: row.messageId,
      });
    }
  }

  private presentInBackground(
    threadId: string,
    lastAssistantText: string | null,
    options: { turnId?: string; pendingMessageId?: string } = {},
  ): void {
    void this.presentInternal(threadId, lastAssistantText, options).then(
      (outcome) => {
        if (outcome.kind === "skipped")
          this.deps.log.info(
            `Enhanced response skipped for ${threadId}: ${outcome.reason}`,
          );
      },
      (error: unknown) =>
        this.deps.log.warn(
          `Enhanced response failed for ${threadId}: ${String(error)}`,
        ),
    );
  }

  /**
   * Finds the thread's final message and composes for it, or stores
   * `document` instead of composing (`bb workstreams present --document`).
   * `turnId` names the turn instead of matching the latest finished one.
   * `force` bypasses heuristic pre-compose skips and resets any prior retry
   * state so debug UI regeneration can retry a missing brief on demand.
   */
  async present(
    threadId: string,
    lastAssistantText: string | null,
    options: { document?: unknown; turnId?: string; force?: boolean } = {},
  ): Promise<PresentOutcome> {
    if (!this.enabled())
      return { kind: "skipped", reason: this.disabledReason() };
    return await this.presentInternal(threadId, lastAssistantText, options);
  }

  private async presentInternal(
    threadId: string,
    lastAssistantText: string | null,
    options: {
      document?: unknown;
      turnId?: string;
      pendingMessageId?: string;
      force?: boolean;
    } = {},
  ): Promise<PresentOutcome> {
    const cancel = new AbortController();
    let pending = this.cancels.get(threadId);
    if (!pending) this.cancels.set(threadId, (pending = new Set()));
    pending.add(cancel);
    const endChecking =
      options.document === undefined ? this.beginChecking(threadId) : () => {};
    const release = () => {
      endChecking();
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
      if (this.controller.signal.aborted)
        return { kind: "skipped", reason: "The plugin is shutting down." };
      if (!found.ok) {
        if (options.pendingMessageId)
          this.safeClearPending(options.pendingMessageId, threadId);
        return { kind: "skipped", reason: found.reason };
      }
      const message = found.message;
      if (
        options.pendingMessageId &&
        options.pendingMessageId !== message.messageId
      ) {
        this.safeClearPending(options.pendingMessageId, threadId);
      }
      if (this.deps.store.has(message.messageId)) {
        this.safeClearPending(message.messageId, threadId);
        return { kind: "skipped", reason: "This response already has one." };
      }
      const running = this.running.get(message.messageId);
      if (running) {
        endChecking();
        return await running;
      }
      if (options.document !== undefined) {
        const work = this.storeInjected(
          message,
          options.document,
          cancel,
        ).finally(() => this.running.delete(message.messageId));
        this.running.set(message.messageId, work);
        return await work;
      }
      const hasPriorEnhancedResponse = this.deps.store
        .list(message.threadId)
        .some(
          (entry) =>
            entry.turnId !== message.turnId &&
            isEnhancedResponseDocument(entry.document),
        );
      const treatAsFirstTurn = Boolean(
        message.isFirstTurn ||
        (message.isOpeningContinuation && !hasPriorEnhancedResponse),
      );
      const slackTrigger = treatAsFirstTurn
        ? parseSlackTrigger(message.userPrompt)
        : null;
      const promptPrRefs = treatAsFirstTurn
        ? extractPromptPullRequests(message.userPrompt)
        : [];
      const preSkip = options.force
        ? this.hardSkipReason(message)
        : this.preComposeSkipReason(
            message,
            slackTrigger,
            promptPrRefs.length > 0,
          );
      if (preSkip !== null) {
        this.safeRecordIssue(message, "skipped", preSkip, null);
        this.safeClearPending(message.messageId, threadId);
        return { kind: "skipped", reason: preSkip };
      }
      this.clearRetryTimer(message.messageId);
      if (options.force) {
        this.safeClearPending(message.messageId);
        this.safeClearIssue(message.messageId);
      }
      this.deps.store.enqueuePending({
        messageId: message.messageId,
        threadId: message.threadId,
        turnId: message.turnId,
        createdAt: this.now(),
      });
      endChecking();
      this.emitStatus(message.threadId);
      const work = this.composeQueued(
        message,
        slackTrigger,
        promptPrRefs,
        treatAsFirstTurn,
        Boolean(options.force),
        cancel,
      ).finally(() => this.running.delete(message.messageId));
      this.running.set(message.messageId, work);
      return await work;
    } catch (error) {
      if (cancel.signal.aborted)
        return { kind: "skipped", reason: "The thread is gone." };
      if (this.controller.signal.aborted)
        return { kind: "skipped", reason: "The plugin is shutting down." };
      if (error instanceof SpendCapError) {
        if (options.pendingMessageId)
          this.safeClearPending(options.pendingMessageId, threadId);
        return { kind: "skipped", reason: error.message };
      }
      throw error;
    } finally {
      release();
    }
  }

  private turnRecapFor(message: FinalMessage): PresentationRecap | null {
    const storedRecap = this.deps.recap?.(message.threadId) ?? null;
    return storedRecap && storedRecap.turnId === message.turnId
      ? toPresentationRecap(storedRecap)
      : null;
  }

  private hardSkipReason(message: FinalMessage): string | null {
    const responseText = message.composeText ?? message.text;
    if (responseText.length > PRESENTATION_LIMITS.responseChars)
      return `The response is longer than ${PRESENTATION_LIMITS.responseChars.toLocaleString("en-US")} characters.`;
    return null;
  }

  private preComposeSkipReason(
    message: FinalMessage,
    slackTrigger: ReturnType<typeof parseSlackTrigger>,
    hasPromptPullRequests: boolean,
  ): string | null {
    const hardSkip = this.hardSkipReason(message);
    if (hardSkip !== null) return hardSkip;
    const responseText = message.composeText ?? message.text;
    const turnRecap = this.turnRecapFor(message);
    const triggerText = message.triggerPrompt ?? message.userPrompt;
    if (isInternalTurnPrompt(triggerText)) {
      const isRecapReminder = RECAP_REMINDER_PROMPT.test(
        triggerText?.trim() ?? "",
      );
      const settledOutcome =
        turnRecap !== null && turnRecap.state !== "waiting";
      const substantiveReply =
        turnRecap?.state !== "waiting" &&
        responseText.trim().length >= SHORT_WAITING_SKIP_CHARS;
      const shouldCompose = isRecapReminder
        ? substantiveReply
        : turnRecap?.state !== "waiting" &&
          (settledOutcome || substantiveReply);
      if (!shouldCompose)
        return "The turn is a recap reminder or waiting check.";
    }
    const handoffSkip = mechanicalHandoffSkipReason({
      text: responseText,
      userPrompt: message.userPrompt,
      triggerPrompt: message.triggerPrompt,
      turnTools: message.turnTools,
    });
    if (handoffSkip) return handoffSkip;
    if (isSingleCodeFenceResponse(responseText))
      return "The response is a single fenced code block.";
    if (
      !slackTrigger &&
      !hasPromptPullRequests &&
      isTrivialShortResponse(responseText)
    )
      return "The response is a short plain reply.";
    if (
      turnRecap?.state === "waiting" &&
      responseText.trim().length < SHORT_WAITING_SKIP_CHARS
    )
      return "The turn is a short waiting acknowledgement.";
    return null;
  }

  private async storeInjected(
    message: FinalMessage,
    injected: unknown,
    cancel: AbortController,
  ): Promise<PresentOutcome> {
    if (message.text.length > PRESENTATION_LIMITS.responseChars)
      return {
        kind: "skipped",
        reason: `The response is longer than ${PRESENTATION_LIMITS.responseChars.toLocaleString("en-US")} characters.`,
      };
    const valid = validateDocument(injected);
    if (!valid.ok)
      return {
        kind: "skipped",
        reason: `The document is invalid: ${summarizeIssues(valid.issues)}`,
      };
    if (cancel.signal.aborted)
      return { kind: "skipped", reason: "The thread is gone." };
    const entry: StoredPresentation = {
      messageId: message.messageId,
      threadId: message.threadId,
      turnId: message.turnId,
      workstream: this.deps.workstream(message.threadId),
      document: valid.document,
      createdAt: message.createdAt ?? this.now(),
    };
    if (!this.deps.store.save(entry))
      return { kind: "skipped", reason: "This response already has one." };
    this.deps.changed(message.threadId);
    return { kind: "stored", messageId: message.messageId };
  }

  private acquireSlot(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (this.active < CONCURRENT) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const entry: QueueWaiter = {
        resolve,
        reject,
        signal,
        onAbort: () => {
          const idx = this.queue.indexOf(entry);
          if (idx >= 0) this.queue.splice(idx, 1);
          reject(signal.reason);
        },
      };
      signal.addEventListener("abort", entry.onAbort, { once: true });
      this.queue.push(entry);
    });
  }

  private releaseSlot(): void {
    this.active--;
    while (this.active < CONCURRENT && this.queue.length > 0) {
      const next = this.queue.shift()!;
      next.signal.removeEventListener("abort", next.onAbort);
      if (next.signal.aborted) continue;
      this.active++;
      next.resolve();
      return;
    }
  }

  private async composeQueued(
    message: FinalMessage,
    slackTrigger: ReturnType<typeof parseSlackTrigger>,
    promptPrRefs: readonly PromptPullRequestReference[],
    treatAsFirstTurn: boolean,
    force: boolean,
    cancel: AbortController,
  ): Promise<PresentOutcome> {
    const combined = AbortSignal.any([this.controller.signal, cancel.signal]);
    let acquired = false;
    try {
      await this.acquireSlot(combined);
      acquired = true;
    } catch {
      if (cancel.signal.aborted)
        return { kind: "skipped", reason: "The thread is gone." };
      return { kind: "skipped", reason: "The plugin is shutting down." };
    }
    try {
      if (cancel.signal.aborted)
        return { kind: "skipped", reason: "The thread is gone." };
      if (this.controller.signal.aborted)
        return { kind: "skipped", reason: "The plugin is shutting down." };
      if (this.deps.store.has(message.messageId)) {
        this.safeClearPending(message.messageId, message.threadId);
        return { kind: "skipped", reason: "This response already has one." };
      }
      if (!this.enabled()) {
        this.safeClearPending(message.messageId, message.threadId);
        return { kind: "skipped", reason: this.disabledReason() };
      }
      const recorded = this.deps.store.recordPendingAttempt(message.messageId);
      const attempts = recorded > 0 ? recorded : 1;
      if (attempts > MAX_ATTEMPTS) {
        if (!this.deps.store.hasIssue(message.messageId)) {
          this.safeRecordIssue(
            message,
            "failed",
            "Enhanced response reached the retry limit.",
            null,
          );
        }
        this.safeClearPending(message.messageId, message.threadId);
        return {
          kind: "skipped",
          reason: "Enhanced response reached the retry limit.",
        };
      }
      const responseText = message.composeText ?? message.text;
      const interactiveForm =
        this.deps.interactiveForm?.(message.threadId, message.turnId) ?? null;
      const turnRecap = this.turnRecapFor(message);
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
      const priorEnhancedResponses: PresentationPriorEnhancedResponse[] =
        this.deps.store
          .list(message.threadId)
          .filter(
            (entry) =>
              entry.turnId !== message.turnId &&
              isEnhancedResponseDocument(entry.document),
          )
          .slice(0, PRESENTATION_LIMITS.priorEnhancedResponses)
          .reverse()
          .flatMap((entry) => {
            if (!isEnhancedResponseDocument(entry.document)) return [];
            const headline = entry.document.verdict
              ? plainText(entry.document.verdict.headline).trim()
              : "";
            if (!headline) return [];
            const lead = entry.document.lead
              ? plainText(entry.document.lead).trim()
              : "";
            return [
              {
                headline: headline.slice(
                  0,
                  PRESENTATION_LIMITS.priorEnhancedResponseHeadlineChars,
                ),
                ...(lead
                  ? {
                      lead: lead.slice(
                        0,
                        PRESENTATION_LIMITS.priorEnhancedResponseLeadChars,
                      ),
                    }
                  : {}),
                ...(entry.document.verdict?.label
                  ? { label: entry.document.verdict.label }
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
          ...(pr.files?.length
            ? {
                files: pr.files
                  .slice(0, PRESENTATION_LIMITS.pullRequestFiles)
                  .map((file) =>
                    file.slice(0, PRESENTATION_LIMITS.pullRequestFileChars),
                  ),
              }
            : {}),
        }));
      let prTriggers: PullRequestEnhancedResponseModule[] = [];
      if (promptPrRefs.length > 0) {
        try {
          prTriggers = this.deps.resolvePullRequestTriggers
            ? await this.deps.resolvePullRequestTriggers(
                message.threadId,
                promptPrRefs,
                combined,
              )
            : buildPullRequestTriggerModules(promptPrRefs);
        } catch (error) {
          if (cancel.signal.aborted)
            return { kind: "skipped", reason: "The thread is gone." };
          if (this.controller.signal.aborted)
            return { kind: "skipped", reason: "The plugin is shutting down." };
          this.deps.log.warn(
            `Pull request trigger lookup failed for ${message.threadId}: ${String(error)}`,
          );
          prTriggers = buildPullRequestTriggerModules(promptPrRefs);
        }
      }
      // Supply resolved task-context PR metadata to the composer too (even when
      // the PR is not attached/linked), so PR review briefs can orient and walk
      // through the PR accurately.
      const seenPrUrls = new Set(
        pullRequests.map((pr) => pr.url.toLowerCase()),
      );
      for (const trigger of prTriggers) {
        if (pullRequests.length >= PRESENTATION_LIMITS.pullRequests) break;
        const key = trigger.url.toLowerCase();
        if (seenPrUrls.has(key)) continue;
        seenPrUrls.add(key);
        const summary = trigger.body
          ? pullRequestSummary(
              trigger.body,
              PRESENTATION_LIMITS.pullRequestSummaryChars,
            )
          : "";
        pullRequests.push({
          url: trigger.url,
          ref: `${trigger.repository}#${trigger.number}`,
          title: trigger.title.slice(
            0,
            PRESENTATION_LIMITS.pullRequestTitleChars,
          ),
          ...(summary ? { summary } : {}),
          ...(trigger.state ? { status: trigger.state } : {}),
          ...(trigger.state === "draft" ? { draft: true } : {}),
          ...(trigger.author ? { author: trigger.author } : {}),
          ...(trigger.baseBranch ? { baseBranch: trigger.baseBranch } : {}),
          ...(trigger.headBranch ? { headBranch: trigger.headBranch } : {}),
          ...(trigger.additions !== undefined
            ? { additions: trigger.additions }
            : {}),
          ...(trigger.deletions !== undefined
            ? { deletions: trigger.deletions }
            : {}),
          ...(trigger.changedFiles !== undefined
            ? { changedFiles: trigger.changedFiles }
            : {}),
        });
      }
      let result: ComposeResult;
      try {
        if (combined.aborted || !this.enabled())
          return { kind: "skipped", reason: "Presentation cancelled." };
        result = await this.deps.compose({
          threadId: message.threadId,
          response: responseText,
          title: this.deps
            .title(message.threadId)
            .slice(0, PRESENTATION_LIMITS.titleChars),
          goal,
          digest,
          ...(recentRequests?.length ? { recentRequests } : {}),
          ...(priorEnhancedResponses.length ? { priorEnhancedResponses } : {}),
          ...(pullRequests.length ? { pullRequests } : {}),
          workstream,
          workspaceRoot: this.deps.workspaceRoot?.(message.threadId) ?? null,
          userPrompt,
          ...(treatAsFirstTurn ? { isFirstTurn: true } : {}),
          ...(slackTrigger ? { hasSlackTrigger: true } : {}),
          ...(prTriggers.length > 0 ? { hasPullRequestTrigger: true } : {}),
          ...(interactiveForm ? { interactiveForm } : {}),
          recap: turnRecap,
          prefs: this.deps.prefs(),
          signal: combined,
        });
      } catch (error) {
        if (cancel.signal.aborted)
          return { kind: "skipped", reason: "The thread is gone." };
        if (this.controller.signal.aborted)
          return { kind: "skipped", reason: "The plugin is shutting down." };
        if (error instanceof SpendCapError) {
          this.safeRecordIssue(message, "failed", error.message, null);
          this.safeClearPending(message.messageId, message.threadId);
          return { kind: "skipped", reason: error.message };
        }
        const reason =
          error instanceof Error && error.message
            ? error.message
            : String(error);
        this.safeRecordIssue(message, "failed", reason, errorTraceId(error));
        // Keep the pending row when retries remain so a plugin reload resumes
        // it on startup, and schedule an in-process retry in case the host
        // worker exited without the server plugin reloading. Manual forced
        // regeneration stops after one attempt so the user sees the failure.
        if (!force && attempts < MAX_ATTEMPTS) {
          this.scheduleRetry(
            message.messageId,
            message.threadId,
            message.turnId,
          );
          this.emitStatus(message.threadId);
        } else {
          this.safeClearPending(message.messageId, message.threadId);
        }
        throw error;
      }
      if (cancel.signal.aborted)
        return { kind: "skipped", reason: "The thread is gone." };
      if (this.controller.signal.aborted)
        return { kind: "skipped", reason: "The plugin is shutting down." };
      if (result.kind !== "document") {
        this.safeRecordIssue(
          message,
          result.kind === "none" ? "none" : "failed",
          result.reason,
          result.traceId ?? null,
        );
        this.safeClearPending(message.messageId, message.threadId);
        return { kind: "skipped", reason: result.reason };
      }
      // The host validated against the same rules; this copy is the authority.
      const valid = validateDocument(result.document);
      if (!valid.ok) {
        const reason = `The document is invalid: ${summarizeIssues(valid.issues)}`;
        this.safeRecordIssue(message, "failed", reason, result.traceId ?? null);
        this.safeClearPending(message.messageId, message.threadId);
        return {
          kind: "skipped",
          reason,
        };
      }
      let finalDocument = valid.document;
      if (slackTrigger && isEnhancedResponseDocument(finalDocument)) {
        const withSlack = validateDocument(
          prependSlackTrigger(finalDocument, slackTrigger),
        );
        if (withSlack.ok) finalDocument = withSlack.document;
      }
      if (prTriggers.length > 0 && isEnhancedResponseDocument(finalDocument)) {
        const withPrs = validateDocument(
          prependPullRequestTriggers(finalDocument, prTriggers),
        );
        if (withPrs.ok) finalDocument = withPrs.document;
      }
      const completenessIssue = checkEnhancedResponseCompleteness(
        responseText,
        finalDocument,
      );
      if (completenessIssue !== null) {
        this.safeRecordIssue(
          message,
          "failed",
          completenessIssue,
          result.traceId ?? null,
        );
        this.safeClearPending(message.messageId, message.threadId);
        return { kind: "skipped", reason: completenessIssue };
      }
      const entry: StoredPresentation = {
        messageId: message.messageId,
        threadId: message.threadId,
        turnId: message.turnId,
        workstream,
        document: finalDocument,
        createdAt: message.createdAt ?? this.now(),
        ...(message.absorbedMessageIds?.length
          ? { absorbedMessageIds: message.absorbedMessageIds }
          : {}),
      };
      if (cancel.signal.aborted)
        return { kind: "skipped", reason: "The thread is gone." };
      if (this.controller.signal.aborted)
        return { kind: "skipped", reason: "The plugin is shutting down." };
      if (!this.deps.store.save(entry))
        return { kind: "skipped", reason: "This response already has one." };
      this.deps.changed(message.threadId);
      return { kind: "stored", messageId: message.messageId };
    } finally {
      if (acquired) this.releaseSlot();
    }
  }

  private scheduleRetry(
    messageId: string,
    threadId: string,
    turnId: string,
  ): void {
    if (this.controller.signal.aborted) return;
    this.clearRetryTimer(messageId);
    const delayMs = this.deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    const timer = setTimeout(() => {
      this.retries.delete(messageId);
      if (this.controller.signal.aborted || !this.enabled()) return;
      this.presentInBackground(threadId, null, {
        turnId,
        pendingMessageId: messageId,
      });
    }, delayMs);
    this.retries.set(messageId, { threadId, timer });
  }

  private clearRetryTimer(messageId: string): void {
    const existing = this.retries.get(messageId);
    if (!existing) return;
    clearTimeout(existing.timer);
    this.retries.delete(messageId);
  }

  private clearRetryTimersForThread(threadId: string): void {
    for (const [messageId, entry] of [...this.retries]) {
      if (entry.threadId !== threadId) continue;
      clearTimeout(entry.timer);
      this.retries.delete(messageId);
    }
  }

  private safeClearPending(messageId: string, threadId?: string): void {
    try {
      this.deps.store.clearPending(messageId);
      if (threadId) this.emitStatus(threadId);
    } catch {
      // During plugin shutdown the database may already be closing.
    }
  }

  private safeRecordIssue(
    message: Pick<FinalMessage, "messageId" | "threadId" | "turnId">,
    kind: PresentationIssueKind,
    reason: string,
    traceId: string | null,
  ): void {
    try {
      this.deps.store.recordIssue({
        messageId: message.messageId,
        threadId: message.threadId,
        turnId: message.turnId,
        kind,
        reason,
        traceId,
        updatedAt: this.now(),
      });
    } catch {
      // During plugin shutdown the database may already be closing.
    }
  }

  private safeClearIssue(messageId: string): void {
    try {
      this.deps.store.clearIssue(messageId);
    } catch {
      // During plugin shutdown the database may already be closing.
    }
  }

  /** The thread was archived: stop pending or in-flight work, keeping stored documents. */
  cancelPending(threadId: string): void {
    this.clearRetryTimersForThread(threadId);
    for (const cancel of this.cancels.get(threadId) ?? []) cancel.abort();
    this.deps.store.clearPendingForThread(threadId);
  }

  /** The thread was deleted: stop its compositions and drop its documents. */
  forget(threadId: string): void {
    this.clearRetryTimersForThread(threadId);
    for (const cancel of this.cancels.get(threadId) ?? []) cancel.abort();
    if (this.deps.store.forget(threadId)) this.deps.changed(threadId);
  }

  dispose(): void {
    for (const entry of this.retries.values()) clearTimeout(entry.timer);
    this.retries.clear();
    this.controller.abort();
  }
}
