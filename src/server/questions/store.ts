import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { PendingQuestionKind } from "../../domain/upNextSignals.ts";
import type { Database } from "../db.ts";
import { loadPrefs } from "../prefs.ts";
import {
  ASK_USER_QUESTION_RENDERER_ID,
  interactionResponseSchema,
  type ToolResult,
  toolInputSchema,
} from "./contracts.ts";
import {
  describePendingInteraction,
  isPrApprovalPayload,
  isPrReviewPayload,
  isReviewTriagePayload,
  pendingInteractionPayloadSchema,
  type PendingInteractionHistory,
  type PendingInteractionPayload,
} from "./pending-contracts.ts";
import {
  deliveredCardId,
  isCompactDeliveredCardMessage,
} from "../../domain/deliveredCard.ts";
import {
  buildToolResult,
  buildInteractionPayload,
  formatDeliveredQuestionMessage,
} from "./translate.ts";
import {
  attachmentContentParts,
  copyAnswerAttachments,
  copyAttachmentsList,
  type ReadableAttachment,
} from "./attachments.ts";
import {
  DELIVERED_QUESTION_PREFIX,
  RECOVERED_QUESTION_PREFIX,
  deliveredQuestionResult,
  questionResultSchema,
  type QuestionHistory,
} from "./history.ts";
import {
  PR_APPROVAL_RENDERER_ID,
  prApprovalResponseSchema,
  prApprovalToolResultSchema,
  type PrApprovalToolResult,
} from "../prApproval/contracts.ts";
import {
  DELIVERED_PR_APPROVAL_PREFIX,
  deliveredPrApprovalResult,
  payloadFromPrApprovalResult,
} from "../prApproval/history.ts";
import {
  buildPrApprovalToolResult,
  formatDeliveredPrApprovalMessage,
} from "../prApproval/translate.ts";
import { questionChannel } from "../../domain/changes.ts";
import { UserError } from "../service.ts";

import {
  PR_REVIEW_RENDERER_ID,
  prReviewToolResultSchema,
  type PrReviewToolResult,
} from "../prReview/contracts.ts";
import {
  DELIVERED_PR_REVIEW_PREFIX,
  deliveredPrReviewResult,
  prReviewResultRecord,
  prReviewHistorySchema,
} from "../prReview/history.ts";
import { PrReviewSessionStore } from "../prReview/session-store.ts";
import {
  buildPrReviewToolResult,
  formatDeliveredPrReviewMessage,
} from "../prReview/translate.ts";
import { parseReviewAnswer } from "../prReview/tool.ts";
import {
  REVIEW_TRIAGE_RENDERER_ID,
  reviewTriageToolResultSchema,
  type ReviewTriageToolResult,
} from "../reviewTriage/contracts.ts";
import {
  DELIVERED_REVIEW_TRIAGE_PREFIX,
  deliveredReviewTriageResult,
  reviewTriageHistorySchema,
  reviewTriageResultRecord,
} from "../reviewTriage/history.ts";
import { ReviewTriageSessionStore } from "../reviewTriage/session-store.ts";
import {
  buildReviewTriageToolResult,
  formatDeliveredReviewTriageMessage,
} from "../reviewTriage/translate.ts";
import { parseReviewTriageAnswer } from "../reviewTriage/tool.ts";
import {
  joinedTurnId,
  WORKSTREAMS_PROMPT_PREFIX,
} from "../internalDispatch.ts";
import type { PresentationInteractiveForm } from "../../domain/postTurn/message.ts";
type InteractionResult =
  | ToolResult
  | PrApprovalToolResult
  | PrReviewToolResult
  | ReviewTriageToolResult;

/**
 * Tool return text when Workstreams opens a durable interactive card. Matches
 * BB's detached-tool waiting notice while keeping the card's lifetime outside
 * BB's detached tool-call registry, so plugin reloads keep the card open and
 * never wake the idle agent with a tool-failed notice.
 */
export const AWAITING_USER_RESULT_TEXT =
  "The card is open for the user. Workstreams delivers a submitted answer in a later message; any regular user message in chat closes this card, so reopen it in that later turn if input is still required. Do not call it again in this turn or assume an answer. Continue independent work; if blocked, briefly say what you are waiting for and end your turn.";

export type OpenInteractionRequest = {
  threadId: string;
  rendererId: string;
  title: string;
  payload: PendingInteractionPayload;
  turnId: string | null;
  timeoutMs: number;
  presentation?: Parameters<
    BbPluginApi["ui"]["requestInput"]
  >[0]["presentation"];
  describeSubmission?: Parameters<
    BbPluginApi["ui"]["requestInput"]
  >[0]["describeSubmission"];
  /**
   * Keep the durable row open and recoverable if opening the native
   * interaction rejects immediately (used by PR reviews so saved decisions
   * survive a transient transport failure).
   */
  keepOnOpenError?: boolean;
};

/** Events read back from the newest when checking whether a question's turn has passed. */
const TURN_LOOKBACK = 100;

function isQuestionRenderer(rendererId: string | undefined): boolean {
  return (
    rendererId === ASK_USER_QUESTION_RENDERER_ID ||
    rendererId === PR_APPROVAL_RENDERER_ID ||
    rendererId === PR_REVIEW_RENDERER_ID ||
    rendererId === REVIEW_TRIAGE_RENDERER_ID
  );
}

function isNonSupersedingRequest(text: string): boolean {
  const trimmed = text.trimStart();
  return (
    WORKSTREAMS_PROMPT_PREFIX.test(trimmed) ||
    isCompactDeliveredCardMessage(trimmed) ||
    trimmed.startsWith(DELIVERED_QUESTION_PREFIX) ||
    trimmed.startsWith(RECOVERED_QUESTION_PREFIX) ||
    trimmed.startsWith(DELIVERED_PR_APPROVAL_PREFIX) ||
    trimmed.startsWith(DELIVERED_PR_REVIEW_PREFIX) ||
    trimmed.startsWith(DELIVERED_REVIEW_TRIAGE_PREFIX)
  );
}

function rowToHistory(row: {
  id: string;
  payload: string;
  result: string | null;
  created_at: number | null;
  outcome: QuestionHistory["status"] | null;
  status: string;
  review_history?: string | null;
}): PendingInteractionHistory | null {
  const sendingWithResult =
    row.status === "sending" &&
    (row.result !== null || Boolean(row.review_history));
  const status = sendingWithResult
    ? "answered"
    : row.status === "pending" || row.status === "sending"
      ? "pending"
      : (row.outcome ?? "unknown");
  const payload = pendingInteractionPayloadSchema.parse(
    JSON.parse(row.payload),
  );
  if (isReviewTriagePayload(payload)) {
    if (row.review_history) {
      return reviewTriageHistorySchema.parse(JSON.parse(row.review_history));
    }
    if (!row.result) return null;
    return {
      ...reviewTriageResultRecord(
        reviewTriageToolResultSchema.parse(JSON.parse(row.result)),
        null,
      ),
      at: row.created_at ?? undefined,
    };
  }
  if (isPrReviewPayload(payload)) {
    if (row.review_history)
      return prReviewHistorySchema.parse(JSON.parse(row.review_history));
    if (!row.result) return null;
    return {
      ...prReviewResultRecord(
        prReviewToolResultSchema.parse(JSON.parse(row.result)),
        null,
      ),
      at: row.created_at ?? undefined,
    };
  }
  if (isPrApprovalPayload(payload)) {
    return {
      kind: "pull-request-approval",
      id: row.id,
      at: row.created_at,
      status,
      payload,
      result: row.result
        ? prApprovalToolResultSchema.parse(JSON.parse(row.result))
        : null,
    };
  }
  return {
    id: row.id,
    at: row.created_at,
    status,
    payload,
    result: row.result
      ? questionResultSchema.parse(JSON.parse(row.result))
      : null,
  };
}

function requestInputText(data: unknown): string {
  const input = (data as { input?: unknown } | null)?.input;
  if (!Array.isArray(input)) return "";
  return input
    .filter(
      (part): part is { type: "text"; text: string } =>
        part !== null &&
        typeof part === "object" &&
        "type" in part &&
        part.type === "text" &&
        "text" in part &&
        typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

type PendingRow = {
  id: string;
  turn_id: string | null;
  created_at: number | null;
};

type PendingRecord = PendingRow & {
  payload: string;
  hidden: number;
  status: string;
};

export class QuestionStore {
  private live = new Set<string>();
  private disposed = false;
  /**
   * Questions whose native waiter this process cancelled because the user
   * dismissed the card. The waiter's cancellation is not an explicit
   * dismissal of the decision: the question stays open and recoverable.
   */
  private released = new Set<string>();
  /**
   * Questions whose native waiter this process cancelled because a newer turn
   * or message superseded them. The tool call leaves the superseded outcome
   * intact when that cancellation arrives.
   */
  private superseded = new Set<string>();
  constructor(
    private db: Database,
    private bb: BbPluginApi,
    private onPendingChange?: (threadId: string) => void,
    private reviews = new PrReviewSessionStore(db, (channel, value) =>
      bb.realtime.publish(channel, value),
    ),
    private onQuestionOpened?: (
      threadId: string,
      turnId: string | null,
    ) => void,
    private triages = new ReviewTriageSessionStore(db, (channel, value) =>
      bb.realtime.publish(channel, value),
    ),
  ) {
    bb.onDispose(() => {
      this.disposed = true;
    });
    // A process can vanish between send and acknowledgement. Keep the question
    // available for explicit retry rather than silently losing the decision.
    const reset = db
      .prepare(
        "UPDATE ws_question SET status = 'pending' WHERE status = 'sending'",
      )
      .run();
    if (reset.changes)
      bb.log.warn(
        "Recovered an unacknowledged question answer; retry may duplicate a delivered message",
      );
    // A new process has no waiters, so every open question became
    // recoverable; views that stayed connected learn it here.
    for (const { thread_id } of db
      .prepare(
        "SELECT DISTINCT thread_id FROM ws_question WHERE status IN ('pending', 'sending')",
      )
      .all() as { thread_id: string }[])
      this.changed(thread_id);
  }

  private changed(threadId: string) {
    if (this.disposed) return;
    try {
      this.bb.realtime.publish(questionChannel(threadId), {});
    } catch {
      /* Teardown raced with a realtime publish. */
    }
  }

  private changedQuestion(id: string) {
    if (this.disposed) return;
    try {
      const row = this.db
        .prepare("SELECT thread_id FROM ws_question WHERE id = ?")
        .get(id) as { thread_id: string } | undefined;
      if (row) this.changed(row.thread_id);
    } catch {
      /* Teardown raced with a status read. */
    }
  }

  private pendingRow(threadId: string): PendingRow | undefined {
    // The partial unique index allows one pending or sending row per thread.
    const row = this.db
      .prepare(
        "SELECT id, turn_id, created_at, status FROM ws_question WHERE thread_id = ? AND status IN ('pending', 'sending')",
      )
      .get(threadId) as (PendingRow & { status: string }) | undefined;
    return row?.status === "pending" ? row : undefined;
  }

  private pendingRecord(threadId: string): PendingRecord | undefined {
    return this.db
      .prepare(
        "SELECT id, payload, hidden, status, turn_id, created_at FROM ws_question WHERE thread_id = ? AND status IN ('pending', 'sending') ORDER BY rowid DESC LIMIT 1",
      )
      .get(threadId) as PendingRecord | undefined;
  }

  async latestTurn(
    threadId: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    try {
      const [start] = await this.bb.sdk.threads.events.list({
        threadId,
        types: ["turn/started"],
        order: "desc",
        limit: "1",
        ...(signal ? { signal } : {}),
      });
      return start?.type === "turn/started" && start.scope.kind === "turn"
        ? start.scope.turnId
        : null;
    } catch {
      return null;
    }
  }

  open(
    threadId: string,
    payload: PendingInteractionPayload,
    turnId: string | null = null,
    options?: { live?: boolean },
  ) {
    // Supersede any earlier pending question on this thread before inserting
    // the new one so only the newest question stays open.
    const prior = this.markSuperseded(
      threadId,
      undefined,
      isPrReviewPayload(payload) || isReviewTriagePayload(payload)
        ? payload.session
        : undefined,
    );
    this.reviews.dismissOrphaned(
      threadId,
      (s) => !isPrReviewPayload(payload) || s.session !== payload.session,
    );
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO ws_question (id, thread_id, payload, status, created_at, turn_id) VALUES (?, ?, ?, 'pending', ?, ?)",
      )
      .run(id, threadId, JSON.stringify(payload), Date.now(), turnId);
    if (options?.live !== false) this.live.add(id);
    this.changed(threadId);
    this.onPendingChange?.(threadId);
    if (prior?.wasLive)
      void this.cancelSupersededInteraction(threadId, prior.id);
    return id;
  }

  /**
   * Opens a durable interactive form for the turn without starting BB's native
   * `requestInput` waiter. Keeping the interaction outside BB's native waiter
   * leaves the composer unlocked (so a direct user reply supersedes the form
   * cleanly), avoids mid-turn popups before the enhanced response composes, and
   * survives plugin reloads without aborting tool calls.
   */
  async openInteraction(request: OpenInteractionRequest): Promise<{
    id: string;
    settled: Awaited<ReturnType<BbPluginApi["ui"]["requestInput"]>> | null;
  }> {
    const id = this.open(request.threadId, request.payload, request.turnId, {
      live: false,
    });
    this.onQuestionOpened?.(request.threadId, request.turnId);
    return { id, settled: null };
  }

  /**
   * Summarizes the interactive form opened during `turnId`, if any, for the
   * post-turn enhanced response composer.
   */
  forTurn(
    threadId: string,
    turnId: string,
  ): PresentationInteractiveForm | null {
    const row = this.db
      .prepare(
        "SELECT payload FROM ws_question WHERE thread_id = ? AND turn_id = ? ORDER BY rowid DESC LIMIT 1",
      )
      .get(threadId, turnId) as { payload: string } | undefined;
    if (!row) return null;
    try {
      const payload = pendingInteractionPayloadSchema.parse(
        JSON.parse(row.payload),
      );
      if (isReviewTriagePayload(payload)) {
        const count = payload.itemCount;
        const noun = count === 1 ? "1 item" : `${count} items`;
        const target = payload.pullRequest
          ? `${payload.pullRequest.repository}#${payload.pullRequest.number}: ${payload.title}`
          : payload.title;
        return {
          kind: "review_triage",
          summary: `${target} (${noun})`.slice(0, 500),
        };
      }
      if (isPrReviewPayload(payload)) {
        const pr = payload.pullRequest;
        const count = payload.findingCount;
        const findings = count === 1 ? "1 finding" : `${count} findings`;
        return {
          kind: "pull_request_review",
          summary: `${pr.repository}#${pr.number} (${findings})`.slice(0, 500),
        };
      }
      if (isPrApprovalPayload(payload)) {
        const summary = payload.pullRequests
          .map(
            (pr) =>
              `${pr.action} ${pr.repository} (${pr.head} -> ${pr.base}): ${pr.title}`,
          )
          .join("; ")
          .slice(0, 500);
        return { kind: "pull_request_approval", summary };
      }
      const summary = payload.questions
        .map((q) => `${q.shortLabel}: ${q.prompt}`)
        .join("; ")
        .slice(0, 500);
      return { kind: "question", summary };
    } catch {
      return null;
    }
  }

  /** Thread ids with an open durable question or PR approval card. */
  pendingThreadIds(): string[] {
    return (
      this.db
        .prepare(
          "SELECT thread_id FROM ws_question WHERE status IN ('pending', 'sending')",
        )
        .all() as { thread_id: string }[]
    ).map((row) => row.thread_id);
  }

  /**
   * Diagnostic snapshot of pending and recent resolved `RequestPullRequestApproval`
   * cards, including whether a pending card is live vs recoverable.
   */
  debugPrApprovals(recentLimit = 30): {
    id: string;
    threadId: string;
    turnId: string | null;
    status: "pending" | "sending" | "resolved";
    outcome: "answered" | "dismissed" | "superseded" | "unknown" | null;
    recoverable: boolean;
    hidden: boolean;
    createdAt: number | null;
    decision: "approved" | "changes_requested" | "cancelled" | null;
    feedback: string | null;
    pullRequests: {
      action: "create" | "update";
      repository: string;
      number: number | null;
      head: string;
      base: string;
      title: string;
      draft: boolean | null;
      pushed: boolean | null;
      url: string | null;
      editedFields: string[];
    }[];
  }[] {
    type Row = {
      id: string;
      thread_id: string;
      turn_id: string | null;
      payload: string;
      result: string | null;
      status: string;
      outcome: string | null;
      hidden: number;
      created_at: number | null;
    };
    const activeRows = this.db
      .prepare(
        `SELECT id, thread_id, turn_id, payload, result, status, outcome, hidden, created_at
         FROM ws_question
         WHERE status IN ('pending', 'sending')
           AND json_valid(payload)
           AND json_extract(payload, '$.kind') = 'pull-request-approval'
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all() as Row[];
    const recentRows = this.db
      .prepare(
        `SELECT id, thread_id, turn_id, payload, result, status, outcome, hidden, created_at
         FROM ws_question
         WHERE status NOT IN ('pending', 'sending')
           AND json_valid(payload)
           AND json_extract(payload, '$.kind') = 'pull-request-approval'
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(recentLimit) as Row[];
    const out: ReturnType<QuestionStore["debugPrApprovals"]> = [];
    for (const row of [...activeRows, ...recentRows]) {
      try {
        const payload = pendingInteractionPayloadSchema.parse(
          JSON.parse(row.payload),
        );
        if (!isPrApprovalPayload(payload)) continue;
        const parsedResult = row.result
          ? prApprovalToolResultSchema.safeParse(JSON.parse(row.result))
          : null;
        const result = parsedResult?.success ? parsedResult.data : null;
        const status =
          row.status === "pending" || row.status === "sending"
            ? row.status
            : "resolved";
        const outcome =
          row.outcome === "answered" ||
          row.outcome === "dismissed" ||
          row.outcome === "superseded" ||
          row.outcome === "unknown"
            ? row.outcome
            : null;
        out.push({
          id: row.id,
          threadId: row.thread_id,
          turnId: row.turn_id,
          status,
          outcome,
          recoverable: status === "pending" && !this.live.has(row.id),
          hidden: row.hidden === 1,
          createdAt: row.created_at,
          decision: result?.decision ?? null,
          feedback: result?.feedback ?? null,
          pullRequests: payload.pullRequests.map((pr, index) => {
            const edited = result?.pullRequests?.[index]?.editedFields ?? [];
            return {
              action: pr.action,
              repository: pr.repository,
              number: pr.number ?? null,
              head: pr.head,
              base: pr.base,
              title: pr.title,
              draft: pr.draft ?? null,
              pushed: pr.pushed ?? null,
              url: pr.url ?? null,
              editedFields: [...edited],
            };
          }),
        });
      } catch {
        // Ignore malformed legacy rows in debug snapshots.
      }
    }
    return out;
  }

  /** Card kind (`question`, `pull-request-approval`, or `pull-request-review`) per pending thread. */
  pendingKinds(): Record<string, PendingQuestionKind> {
    const rows = this.db
      .prepare(
        "SELECT thread_id, payload FROM ws_question WHERE status IN ('pending', 'sending') ORDER BY rowid DESC",
      )
      .all() as { thread_id: string; payload: string }[];
    const kinds: Record<string, PendingQuestionKind> = {};
    for (const row of rows) {
      if (row.thread_id in kinds) continue;
      try {
        const parsed = pendingInteractionPayloadSchema.safeParse(
          JSON.parse(row.payload),
        );
        if (!parsed.success) continue;
        kinds[row.thread_id] = isReviewTriagePayload(parsed.data)
          ? "review-triage"
          : isPrReviewPayload(parsed.data)
            ? "pull-request-review"
            : isPrApprovalPayload(parsed.data)
              ? "pull-request-approval"
              : "question";
      } catch {
        // Ignore malformed legacy payloads rather than breaking the questions slice.
      }
    }
    return kinds;
  }

  /** Concise prompt text for each thread with an open durable card. */
  pendingPrompts(): Record<string, string> {
    const rows = this.db
      .prepare(
        "SELECT thread_id, payload FROM ws_question WHERE status IN ('pending', 'sending') ORDER BY rowid DESC",
      )
      .all() as { thread_id: string; payload: string }[];
    const prompts: Record<string, string> = {};
    for (const row of rows) {
      if (row.thread_id in prompts) continue;
      try {
        const parsed = pendingInteractionPayloadSchema.safeParse(
          JSON.parse(row.payload),
        );
        if (!parsed.success) continue;
        const prompt = describePendingInteraction(parsed.data);
        if (prompt) prompts[row.thread_id] = prompt;
      } catch {
        // Ignore malformed legacy payloads rather than breaking the questions slice.
      }
    }
    return prompts;
  }

  pending(threadId: string) {
    const row = this.pendingRecord(threadId);
    return row
      ? {
          id: row.id,
          turnId: row.turn_id,
          recoverable: !this.live.has(row.id),
          hidden: row.hidden === 1,
          payload: pendingInteractionPayloadSchema.parse(
            JSON.parse(row.payload),
          ),
        }
      : null;
  }

  /**
   * Dismisses the card, or shows it again, on every client. The question
   * stays open and answerable.
   *
   * BB blocks the composer's Send while a native waiter is pending, so
   * dismissing a live question also cancels that waiter: the agent stops
   * waiting, and the question becomes recoverable like one whose turn was
   * interrupted. The user's next message closes it; an answer reaches the
   * agent as a message.
   */
  async setHidden(threadId: string, id: string, hidden: boolean) {
    const changed = this.db
      .prepare(
        "UPDATE ws_question SET hidden = ? WHERE id = ? AND thread_id = ? AND status = 'pending'",
      )
      .run(hidden ? 1 : 0, id, threadId);
    if (!changed.changes) throw new Error("This question is no longer pending");
    this.changed(threadId);
    if (!hidden || !this.live.has(id)) return;
    try {
      await this.release(threadId, id);
    } catch (error) {
      this.db.prepare("UPDATE ws_question SET hidden = 0 WHERE id = ?").run(id);
      this.changed(threadId);
      throw error;
    }
  }

  /**
   * Cancels a live question's native waiter without resolving the question.
   * A waiter that already ended has nothing to cancel; its tool call settles
   * the record itself.
   */
  private async release(threadId: string, id: string) {
    const interaction = await this.activeInteraction(threadId, id);
    if (!interaction) return;
    this.released.add(id);
    try {
      await this.bb.sdk.threads.interactions.cancel({
        threadId,
        interactionId: interaction.id,
      });
    } catch (error) {
      this.released.delete(id);
      throw error;
    }
  }

  /**
   * Whether the question's waiter was cancelled by a dismissal; reading it
   * clears the mark. The tool call that owned the waiter asks once its
   * cancellation arrives.
   */
  takeRelease(id: string): boolean {
    return this.released.delete(id);
  }

  /**
   * Whether the question's waiter was cancelled because a newer turn or
   * message superseded it; reading it clears the mark.
   */
  takeSuperseded(id: string): boolean {
    return this.superseded.delete(id);
  }

  private markSuperseded(
    threadId: string,
    onlyId?: string,
    keepSession?: string,
  ): { id: string; wasLive: boolean } | null {
    const row = onlyId
      ? (this.db
          .prepare(
            "SELECT id FROM ws_question WHERE id = ? AND thread_id = ? AND status = 'pending'",
          )
          .get(onlyId, threadId) as { id: string } | undefined)
      : this.pendingRow(threadId);
    if (!row) return null;
    const updated = this.db
      .prepare(
        "UPDATE ws_question SET status = 'resolved', result = NULL, outcome = 'superseded' WHERE id = ? AND status = 'pending'",
      )
      .run(row.id);
    if (!updated.changes) return null;
    this.closeReview(row.id, "superseded", keepSession);
    const wasLive = this.live.delete(row.id);
    this.released.delete(row.id);
    if (wasLive) this.superseded.add(row.id);
    return { id: row.id, wasLive };
  }

  private async cancelSupersededInteraction(threadId: string, id: string) {
    try {
      const interaction = await this.activeInteraction(threadId, id);
      if (interaction) {
        await this.bb.sdk.threads.interactions.cancel({
          threadId,
          interactionId: interaction.id,
        });
      } else {
        this.superseded.delete(id);
      }
    } catch (error) {
      this.superseded.delete(id);
      this.bb.log.warn(
        `Cancelling superseded question ${id} failed: ${String(error)}`,
      );
    }
  }

  /**
   * Marks any pending question for `threadId` as superseded and cancels its
   * live native waiter, if any. Leaves a question whose answer is currently
   * being sent (`status = 'sending'`) untouched.
   */
  async supersede(threadId: string, onlyId?: string): Promise<boolean> {
    const marked = this.markSuperseded(threadId, onlyId);
    if (!marked) return false;
    this.changed(threadId);
    this.onPendingChange?.(threadId);
    if (marked.wasLive)
      await this.cancelSupersededInteraction(threadId, marked.id);
    return true;
  }

  /**
   * A non-automatic message is dispatching to `threadId`. Any pending question
   * on that thread is superseded unless this message delivers a question
   * answer.
   */
  async onDispatch(ctx: {
    thread: { id: string };
    input: { text: string };
  }): Promise<boolean> {
    if (isNonSupersedingRequest(ctx.input.text)) return false;
    const closed = this.reviews.dismissOrphaned(ctx.thread.id);
    return (await this.supersede(ctx.thread.id)) || closed;
  }

  /**
   * A turn started in `threadId`. Supersedes any pending question whose turn
   * has been passed by a newer turn or non-automatic message (covers paths
   * that bypass `message.dispatch`, such as Send-now on a queued row, or
   * turns that ran while the plugin was down). Never throws.
   */
  async onActive(threadId: string): Promise<boolean> {
    const row = this.pendingRow(threadId);
    let closed = false;
    try {
      for (const orphan of this.reviews.orphaned(threadId)) {
        if (
          await this.hasMovedOn(threadId, {
            turn_id: null,
            created_at: orphan.updatedAt,
          })
        )
          closed =
            this.reviews.dismissOrphaned(
              threadId,
              (s) =>
                s.session === orphan.session &&
                s.updatedAt === orphan.updatedAt,
            ) || closed;
      }
      if (row && (await this.hasMovedOn(threadId, row)))
        return await this.supersede(threadId, row.id);
    } catch {
      // An unreadable event log leaves the question open; answering checks again.
    }
    return closed;
  }

  /**
   * A WorkstreamsRecap was accepted for `turnId`. Supersedes any pending
   * question from an earlier turn, while leaving a question opened in the same
   * turn open (for example, when the user dismissed its card and the agent
   * finished that turn with a blocked recap).
   */
  async onRecap(threadId: string, turnId: string | null): Promise<boolean> {
    const closed = this.reviews.dismissOrphaned(threadId);
    const row = this.pendingRow(threadId);
    if (!row) return closed;
    if (turnId !== null && row.turn_id !== null) {
      if (row.turn_id === turnId) return closed;
      return this.supersede(threadId, row.id);
    }
    try {
      if (await this.hasMovedOn(threadId, row))
        return await this.supersede(threadId, row.id);
    } catch {
      // An unreadable event log leaves the question open; answering checks again.
    }
    return closed;
  }

  /**
   * Reconciles every open pending question on startup, superseding any whose
   * thread moved on while this process was down.
   */
  async reconcilePending(): Promise<void> {
    const rows = this.db
      .prepare(
        `SELECT thread_id FROM ws_question WHERE status = 'pending'
         UNION SELECT thread_id FROM ws_pr_review_session WHERE status IN ('streaming','awaiting_review')`,
      )
      .all() as { thread_id: string }[];
    for (const { thread_id } of rows) {
      await this.onActive(thread_id);
    }
  }

  /**
   * Whether the thread has moved on past a pending question: a turn request
   * other than Workstreams' own reminders or a delivered question answer
   * arrived after the question's turn started (or after the question was
   * opened when its turn id was not recorded), or a newer non-automatic turn
   * started after it. A steer or automatic delivery (such as a subagent
   * completion) that joined the question's own turn is part of that turn, so
   * it leaves the question answerable.
   */
  private async hasMovedOn(
    threadId: string,
    row: Pick<PendingRow, "turn_id" | "created_at">,
  ): Promise<boolean> {
    const events = await this.bb.sdk.threads.events.list({
      threadId,
      types: ["turn/started", "client/turn/requested"],
      order: "desc",
      limit: String(TURN_LOOKBACK),
    });
    if (events.length === 0) return false;
    let unexplainedTurns = 0;
    if (row.turn_id !== null) {
      for (const event of events) {
        if (event.type === "turn/started") {
          if (event.scope.kind === "turn" && event.scope.turnId === row.turn_id)
            return unexplainedTurns > 0;
          unexplainedTurns += 1;
          continue;
        }
        if (joinedTurnId(event.data) === row.turn_id) continue;
        const text = requestInputText(event.data);
        if (isNonSupersedingRequest(text)) {
          if (unexplainedTurns > 0) unexplainedTurns -= 1;
          continue;
        }
        return true;
      }
      return events.length >= TURN_LOOKBACK || unexplainedTurns > 0;
    }
    if (row.created_at === null) return false;
    for (const event of events) {
      if (event.createdAt <= row.created_at) return unexplainedTurns > 0;
      if (event.type === "turn/started") {
        unexplainedTurns += 1;
        continue;
      }
      const text = requestInputText(event.data);
      if (isNonSupersedingRequest(text)) {
        if (unexplainedTurns > 0) unexplainedTurns -= 1;
        continue;
      }
      return true;
    }
    return events.length >= TURN_LOOKBACK || unexplainedTurns > 0;
  }

  attach(
    threadId: string,
    interactionId: string,
    options?: { id?: string; turnId?: string | null },
  ) {
    if (options?.id) {
      this.db
        .prepare(
          "UPDATE ws_question SET interaction_id = ?, turn_id = COALESCE(turn_id, ?) WHERE id = ? AND thread_id = ?",
        )
        .run(interactionId, options.turnId ?? null, options.id, threadId);
    } else {
      this.db
        .prepare(
          "UPDATE ws_question SET interaction_id = ?, turn_id = COALESCE(turn_id, ?) WHERE thread_id = ? AND status = 'pending'",
        )
        .run(interactionId, options?.turnId ?? null, threadId);
    }
    this.changed(threadId);
  }

  forget(threadId: string) {
    const rows = this.db
      .prepare("SELECT id, status FROM ws_question WHERE thread_id = ?")
      .all(threadId) as { id: string; status: string }[];
    let hadPending = false;
    for (const { id, status } of rows) {
      if (status === "pending" || status === "sending") hadPending = true;
      this.live.delete(id);
      this.released.delete(id);
      this.superseded.delete(id);
    }
    this.db
      .prepare("DELETE FROM ws_question WHERE thread_id = ?")
      .run(threadId);
    if (hadPending) this.onPendingChange?.(threadId);
  }

  private closeReview(
    id: string,
    status: "superseded" | "dismissed" | "cancelled",
    keepSession?: string,
  ) {
    const row = this.db
      .prepare("SELECT thread_id,payload FROM ws_question WHERE id=?")
      .get(id) as { thread_id: string; payload: string } | undefined;
    if (!row) return;
    const payload = pendingInteractionPayloadSchema.parse(
      JSON.parse(row.payload),
    );
    if (isReviewTriagePayload(payload)) {
      const session = this.triages.get(row.thread_id, payload.session);
      if (!session) return;
      const record = reviewTriageResultRecord(
        buildReviewTriageToolResult(
          session,
          status === "dismissed" ? "dismissed" : "cancelled",
        ),
        session,
        status,
      );
      this.db
        .prepare("UPDATE ws_question SET review_history=? WHERE id=?")
        .run(JSON.stringify(record), id);
      if (
        status !== "cancelled" &&
        payload.session !== keepSession &&
        session.status === "awaiting_review"
      ) {
        this.triages.close(row.thread_id, payload.session, "dismissed");
      }
      return;
    }
    if (!isPrReviewPayload(payload)) return;
    const session = this.reviews.get(row.thread_id, payload.session);
    if (!session) return;
    const record = prReviewResultRecord(
      buildPrReviewToolResult(
        session,
        status === "dismissed" ? "dismissed" : "cancelled",
      ),
      session,
      status,
    );
    this.db
      .prepare("UPDATE ws_question SET review_history=? WHERE id=?")
      .run(JSON.stringify(record), id);
    if (
      status !== "cancelled" &&
      payload.session !== keepSession &&
      session.status === "awaiting_review"
    )
      this.reviews.markOutcome({
        threadId: row.thread_id,
        session: payload.session,
        outcome: "dismissed",
      });
  }

  recordById(id: string, threadId?: string): PendingInteractionHistory | null {
    const row = this.db
      .prepare(
        "SELECT id, thread_id, payload, result, created_at, outcome, status, review_history FROM ws_question WHERE id = ?",
      )
      .get(id) as
      | {
          id: string;
          thread_id: string;
          payload: string;
          result: string | null;
          created_at: number | null;
          outcome: QuestionHistory["status"] | null;
          status: string;
          review_history: string | null;
        }
      | undefined;
    if (!row) return null;
    if (threadId !== undefined && row.thread_id !== threadId) return null;
    return rowToHistory(row);
  }

  async atInteraction(
    threadId: string,
    interactionId: string,
  ): Promise<PendingInteractionHistory | null> {
    const row = this.db
      .prepare(
        "SELECT id, payload, result, created_at, outcome, status, review_history FROM ws_question WHERE thread_id = ? AND interaction_id = ?",
      )
      .get(threadId, interactionId) as
      | {
          id: string;
          payload: string;
          result: string | null;
          created_at: number | null;
          outcome: QuestionHistory["status"] | null;
          status: string;
        }
      | undefined;
    if (row) return rowToHistory(row);
    // Old forms lack a durable association. Bound a scan around the exact
    // interaction, then pair the first delivered answer after that form.
    const events = await this.bb.sdk.threads.events.list({
      threadId,
      types: ["system/interaction/lifecycle", "client/turn/requested"],
      order: "desc",
      limit: "100",
    });
    const opened = events
      .filter(
        (e) =>
          e.type === "system/interaction/lifecycle" &&
          e.data.interaction.id === interactionId,
      )
      .sort((a, b) => a.seq - b.seq)[0];
    if (!opened) return null;
    const next = events
      .filter(
        (e) =>
          e.type === "system/interaction/lifecycle" &&
          e.data.interaction.origin?.kind === "plugin" &&
          isQuestionRenderer(e.data.interaction.origin.rendererId) &&
          e.data.interaction.id !== interactionId &&
          e.seq > opened.seq,
      )
      .sort((a, b) => a.seq - b.seq)[0];
    for (const event of events
      .filter((e) => e.seq > opened.seq && (!next || e.seq < next.seq))
      .sort((a, b) => a.seq - b.seq)) {
      if (event.type !== "client/turn/requested") continue;
      for (const part of event.data.input ?? []) {
        if (part.type !== "text") continue;
        const card = deliveredCardId(part.text);
        if (card) {
          const stored = this.recordById(card.id, threadId);
          if (stored) return stored;
        }
        const triage = deliveredReviewTriageResult(part.text);
        if (triage)
          return {
            ...reviewTriageResultRecord(
              triage,
              this.triages.get(threadId, triage.session),
            ),
            at: opened.createdAt,
          };
        const review = deliveredPrReviewResult(part.text);
        if (review)
          return {
            ...prReviewResultRecord(
              review,
              this.reviews.get(threadId, review.session),
            ),
            at: opened.createdAt,
          };
        const prResult = deliveredPrApprovalResult(part.text);
        if (prResult) {
          return {
            kind: "pull-request-approval",
            id: interactionId,
            at: opened.createdAt,
            status: "answered",
            payload: payloadFromPrApprovalResult(prResult),
            result: prResult,
          };
        }
        const result = deliveredQuestionResult(part.text);
        if (!result) continue;
        const input = toolInputSchema.safeParse({
          questions: result.questions,
        });
        if (!input.success) continue;
        return {
          id: interactionId,
          at: opened.createdAt,
          status: "answered",
          payload: buildInteractionPayload(input.data),
          result,
        };
      }
    }
    return null;
  }

  /** The question's waiter stopped; its card becomes recoverable. */
  interrupted(id: string) {
    this.superseded.delete(id);
    this.live.delete(id);
    this.released.delete(id);
    this.changedQuestion(id);
  }

  finish(
    id: string,
    result?: InteractionResult | null,
    outcome: "answered" | "dismissed" | "superseded" | "unknown" = "unknown",
  ) {
    this.live.delete(id);
    this.released.delete(id);
    this.superseded.delete(id);
    const row = this.db
      .prepare("SELECT thread_id, status FROM ws_question WHERE id = ?")
      .get(id) as { thread_id: string; status: string } | undefined;
    const wasPending = row?.status === "pending" || row?.status === "sending";
    const where =
      outcome === "answered"
        ? "WHERE id = ?"
        : "WHERE id = ? AND status IN ('pending', 'sending')";
    if (result && "kind" in result && result.kind === "pull-request-review")
      result = prReviewToolResultSchema.parse(result);
    else if (result && "kind" in result && result.kind === "review-triage")
      result = reviewTriageToolResultSchema.parse(result);
    const updated = this.db
      .prepare(
        `UPDATE ws_question SET status = 'resolved', result = ?, outcome = ? ${where}`,
      )
      .run(result ? JSON.stringify(result) : null, outcome, id);
    if (updated.changes) {
      if (result && "kind" in result && result.kind === "pull-request-review") {
        const target =
          row ??
          (this.db
            .prepare("SELECT thread_id FROM ws_question WHERE id=?")
            .get(id) as { thread_id: string });
        const record = prReviewResultRecord(
          result,
          this.reviews.get(target.thread_id, result.session),
        );
        this.db
          .prepare("UPDATE ws_question SET review_history=? WHERE id=?")
          .run(JSON.stringify(record), id);
      } else if (
        result &&
        "kind" in result &&
        result.kind === "review-triage"
      ) {
        const target =
          row ??
          (this.db
            .prepare("SELECT thread_id FROM ws_question WHERE id=?")
            .get(id) as { thread_id: string });
        const record = reviewTriageResultRecord(
          result,
          this.triages.get(target.thread_id, result.session),
        );
        this.db
          .prepare("UPDATE ws_question SET review_history=? WHERE id=?")
          .run(JSON.stringify(record), id);
      } else if (!result)
        this.closeReview(
          id,
          outcome === "unknown" || outcome === "answered"
            ? "cancelled"
            : outcome,
        );
    }
    if (row) {
      this.changed(row.thread_id);
      if (wasPending && updated.changes) this.onPendingChange?.(row.thread_id);
    }
  }

  finishReview(
    id: string,
    threadId: string,
    {
      result,
      response,
    }: Pick<ReturnType<typeof parseReviewAnswer>, "result" | "response">,
  ) {
    this.db.transaction(() => {
      this.reviews.markOutcome({
        threadId,
        session: result.session,
        outcome: result.outcome,
        response,
        approval: result.approval,
        githubPlan: result.github,
      });
      this.finish(id, result, "answered");
    })();
  }

  finishReviewTriage(
    id: string,
    threadId: string,
    {
      result,
      response,
    }: Pick<ReturnType<typeof parseReviewTriageAnswer>, "result" | "response">,
  ) {
    this.db.transaction(() => {
      this.triages.finish(threadId, result.session, result, response);
      this.finish(id, result, "answered");
    })();
  }

  /** The pending native interaction that renders this durable question. */
  private async activeInteraction(threadId: string, id: string) {
    const interactions = await this.bb.sdk.threads.interactions.list({
      threadId,
    });
    return interactions.find(
      (item) =>
        item.status === "pending" &&
        item.origin?.kind === "plugin" &&
        item.origin.pluginId === this.bb.pluginId &&
        isQuestionRenderer(item.origin.rendererId) &&
        item.payload.kind === "plugin" &&
        item.payload.data !== null &&
        typeof item.payload.data === "object" &&
        !Array.isArray(item.payload.data) &&
        item.payload.data.durableId === id,
    );
  }

  async answer(threadId: string, id: string, value: unknown) {
    const row = this.pendingRecord(threadId);
    if (!row || row.id !== id)
      throw new Error("This question is no longer pending");
    if (!this.live.has(id)) return this.recover(threadId, id, value, false);
    if (
      row.status === "pending" &&
      (await this.hasMovedOn(threadId, row).catch(() => false))
    ) {
      await this.supersede(threadId, id);
      throw new UserError("This question was superseded by a newer turn.");
    }
    const interaction = await this.activeInteraction(threadId, id);
    if (!interaction) throw new Error("This question is no longer active");
    const payload = pendingInteractionPayloadSchema.parse(
      JSON.parse(row.payload),
    );
    const parsedValue = isReviewTriagePayload(payload)
      ? parseReviewTriageAnswer(this.triages, threadId, payload, value).response
      : isPrReviewPayload(payload)
        ? parseReviewAnswer(this.reviews, threadId, payload, value).response
        : isPrApprovalPayload(payload)
          ? prApprovalResponseSchema.parse(value)
          : interactionResponseSchema.parse(value);
    await this.bb.sdk.threads.interactions.respond({
      threadId,
      interactionId: interaction.id,
      value: parsedValue,
    });
  }

  async recover(
    threadId: string,
    id: string,
    value: unknown,
    dismiss: boolean,
  ) {
    const row = this.pendingRecord(threadId);
    if (!row || row.id !== id) {
      // A composer submit races with `message.dispatch` superseding the open
      // question; once already superseded or dismissed, a client-side dismiss
      // is an idempotent no-op rather than an error.
      if (dismiss) {
        const existing = this.db
          .prepare(
            "SELECT status, outcome FROM ws_question WHERE id = ? AND thread_id = ?",
          )
          .get(id, threadId) as
          { status: string; outcome: string | null } | undefined;
        if (
          existing?.status === "resolved" &&
          (existing.outcome === "superseded" ||
            existing.outcome === "dismissed")
        ) {
          return;
        }
      }
      throw new Error("This question is no longer pending");
    }
    if (this.live.has(id))
      throw new Error("Answer the active question card instead");
    if (dismiss) {
      // Dismissal only clears the card. The user's next message reaches the
      // agent as an ordinary turn, so nothing is sent on their behalf.
      const dismissed = this.db
        .prepare(
          "UPDATE ws_question SET status = 'resolved', result = NULL, outcome = 'dismissed' WHERE id = ? AND status = 'pending'",
        )
        .run(id);
      if (!dismissed.changes)
        throw new Error("This answer is already being sent");
      this.closeReview(id, "dismissed");
      this.live.delete(id);
      this.changed(threadId);
      this.onPendingChange?.(threadId);
      return;
    }
    await this.deliverAnswer(threadId, id, value, { live: false });
  }

  private async deliverAnswer(
    threadId: string,
    id: string,
    value: unknown,
    { live }: { live: boolean },
  ) {
    const row = this.pendingRecord(threadId);
    if (!row || row.id !== id)
      throw new Error("This question is no longer pending");
    if (!live && this.live.has(id))
      throw new Error("Answer the active question card instead");
    if (
      !live &&
      row.status === "pending" &&
      (await this.hasMovedOn(threadId, row).catch(() => false))
    ) {
      await this.supersede(threadId, id);
      throw new UserError("This question was superseded by a newer turn.");
    }
    const payload = pendingInteractionPayloadSchema.parse(
      JSON.parse(row.payload),
    );
    let afterSend: (() => void) | undefined;
    let needsProject = false;
    let deliver: (projectId: string | null) => Promise<{
      text: string;
      result: InteractionResult;
      reviewHistory?: unknown;
      attachments: readonly ReadableAttachment[];
    }>;
    if (isReviewTriagePayload(payload)) {
      const watchByDefault = loadPrefs(this.db).pullRequests.watchByDefault;
      const { session, response, result } = parseReviewTriageAnswer(
        this.triages,
        threadId,
        payload,
        value,
        watchByDefault,
      );
      deliver = async () => ({
        text: formatDeliveredReviewTriageMessage(
          id,
          session,
          result,
          watchByDefault,
        ),
        result,
        reviewHistory: reviewTriageResultRecord(result, session),
        attachments: [],
      });
      afterSend = () =>
        this.finishReviewTriage(id, threadId, { result, response });
    } else if (isPrReviewPayload(payload)) {
      const watchByDefault = loadPrefs(this.db).pullRequests.watchByDefault;
      const { session, response, result } = parseReviewAnswer(
        this.reviews,
        threadId,
        payload,
        value,
        watchByDefault,
      );
      deliver = async () => ({
        text: formatDeliveredPrReviewMessage(
          id,
          session,
          result,
          watchByDefault,
        ),
        result,
        reviewHistory: prReviewResultRecord(result, session),
        attachments: [],
      });
      afterSend = () => this.finishReview(id, threadId, { result, response });
    } else if (isPrApprovalPayload(payload)) {
      const submitted = prApprovalResponseSchema.parse(value);
      if (
        submitted.decision === "changes_requested" &&
        !submitted.feedback?.trim() &&
        !submitted.attachments?.length
      )
        throw new Error("Please describe the changes you want");
      needsProject = Boolean(submitted.attachments?.length);
      const watchByDefault = loadPrefs(this.db).pullRequests.watchByDefault;
      deliver = async (projectId) => {
        const attachments =
          submitted.attachments?.length && projectId
            ? await copyAttachmentsList(
                this.bb,
                projectId,
                submitted.attachments,
              )
            : (submitted.attachments ?? []);
        const response =
          attachments.length > 0 ? { ...submitted, attachments } : submitted;
        const result = buildPrApprovalToolResult(
          payload,
          response,
          undefined,
          watchByDefault,
        );
        return {
          text: formatDeliveredPrApprovalMessage(
            id,
            payload,
            result,
            watchByDefault,
          ),
          result,
          attachments: result.attachments ?? [],
        };
      };
    } else {
      const submitted = interactionResponseSchema.parse(value);
      if (
        !Object.values(submitted.answers).some(
          (answer) =>
            answer.selected.length > 0 ||
            answer.freeText?.trim() ||
            answer.attachments?.length,
        )
      )
        throw new Error("Please answer at least one question");
      needsProject = Object.values(submitted.answers).some((answer) =>
        Boolean(answer.attachments?.length),
      );
      deliver = async (projectId) => {
        const answer =
          needsProject && projectId
            ? await copyAnswerAttachments(this.bb, projectId, submitted)
            : submitted;
        const result = buildToolResult(payload, answer);
        if (Object.keys(result.answers).length === 0)
          throw new Error("Please answer at least one question");
        return {
          text: formatDeliveredQuestionMessage(id, payload, result),
          result,
          attachments: Object.values(result.annotations ?? {}).flatMap(
            (entry) => entry.attachments ?? [],
          ),
        };
      };
    }
    // Claim before attachment copies or sending: simultaneous tabs must not
    // create duplicate project uploads or dispatch the same answer.
    const claim = this.db
      .prepare(
        "UPDATE ws_question SET status = 'sending' WHERE id = ? AND status = 'pending'",
      )
      .run(id);
    if (!claim.changes) throw new Error("This answer is already being sent");
    try {
      const projectId = needsProject
        ? (await this.bb.sdk.threads.get({ threadId })).projectId
        : null;
      const { text, result, reviewHistory, attachments } =
        await deliver(projectId);
      // Persist the full result before sending so timeline receipt hydration
      // via `question_record` finds it immediately without racing `finish()`.
      this.db
        .prepare(
          "UPDATE ws_question SET result = ?, review_history = ? WHERE id = ? AND status = 'sending'",
        )
        .run(
          JSON.stringify(result),
          reviewHistory ? JSON.stringify(reviewHistory) : null,
          id,
        );
      const attachmentParts =
        attachments.length > 0
          ? await attachmentContentParts(this.bb, attachments)
          : [];
      const extraInputs = attachmentParts.map((part) =>
        part.type === "image"
          ? {
              type: "image" as const,
              url: `data:${part.mimeType};base64,${part.data}`,
            }
          : {
              type: "text" as const,
              text: part.text,
              mentions: [],
            },
      );
      await this.bb.sdk.threads.send({
        threadId,
        mode: "auto",
        input: [
          {
            type: "text",
            text,
            mentions: [],
          },
          ...extraInputs,
        ],
      });
      if (afterSend) afterSend();
      else this.finish(id, result, "answered");
    } catch (error) {
      if (!this.disposed) {
        this.db
          .prepare(
            "UPDATE ws_question SET status = 'pending', result = NULL, review_history = NULL WHERE id = ? AND status = 'sending'",
          )
          .run(id);
      }
      throw error;
    }
  }
}
