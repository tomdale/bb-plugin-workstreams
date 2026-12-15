/**
 * Finds the assistant message a turn ended with, by identity rather than by
 * text. `thread.idle` reports only the final text, so the lookup reads the
 * thread's events: the latest root turn, how it ended, and the last root
 * `agentMessage` item inside it. BB's own final-output read selects the same
 * item, so the text must match the idle event's; a mismatch means the thread
 * moved on between the event and the read, and the lookup gives up rather
 * than guess.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { isCompactDeliveredCardMessage } from "../../domain/deliveredCard.ts";
import { PRESENTATION_LIMITS } from "../../domain/postTurn/limits.ts";
import {
  assistantMessageId,
  type AssistantMessageRef,
} from "../../domain/postTurn/message.ts";
import { isSubagentDelivery } from "../../domain/subagentDelivery.ts";
import { DELIVERED_PR_REVIEW_PREFIX } from "../prReview/history.ts";
import { inputText, isSubstantiveRequest, isUserRequest } from "../requests.ts";
import { DELIVERED_REVIEW_TRIAGE_PREFIX } from "../reviewTriage/history.ts";

type Sdk = BbPluginApi["sdk"];

export type FinalMessage = AssistantMessageRef & {
  messageId: string;
  text: string;
  /**
   * Text passed to enhanced response composition when the turn also wrote context
   * immediately before an interactive card tool call and ended with a short
   * waiting note after it. Absent when `text` itself is the full context.
   */
  composeText?: string;
  /** Earlier same-turn assistant message IDs whose prose was absorbed into `composeText`. */
  absorbedMessageIds?: readonly string[];
  seq: number;
  /** Epoch ms when the assistant response finished, from BB's thread event log. */
  createdAt?: number;
  /**
   * The user-facing prompt this turn is answering. When the turn was started
   * by a synthetic, system, or agent-only plugin request, falls back to the
   * latest real user request before this turn.
   */
  userPrompt?: string | null;
  /**
   * The raw text of the synthetic/plugin/system `client/turn/requested` event
   * that triggered this turn, when one did.
   */
  triggerPrompt?: string | null;
  /** True when the turn was initiated by a synthetic, system, or agent-only request. */
  isSyntheticTurn?: boolean;
  /** Substantive human requests in this thread up to this turn, oldest first. */
  recentRequests?: readonly string[];
  /** Root-level tool names completed during this turn. */
  turnTools?: readonly string[];
  /** True when this turn is the thread's first root turn. */
  isFirstTurn?: boolean;
  /**
   * True when this turn is a synthetic or implicit continuation of the
   * thread's single opening user request (no second user request arrived yet),
   * so opening trigger cards still attach if the first turn got no brief.
   */
  isOpeningContinuation?: boolean;
};

const INTERACTIVE_CARD_TOOLS = new Set([
  "AskUserQuestion",
  "RequestPullRequestApproval",
  "RequestPullRequestReviewApproval",
  "AddPullRequestReviewFinding",
]);

const TOOL_CALLBACK_PREFIX =
  /^Your earlier \S+ tool call (?:has finished|failed)\b/;

function isToolCallbackText(text: string): boolean {
  const trimmed = text.trim();
  return (
    TOOL_CALLBACK_PREFIX.test(trimmed) ||
    isCompactDeliveredCardMessage(trimmed) ||
    trimmed.startsWith(DELIVERED_PR_REVIEW_PREFIX.trimEnd()) ||
    trimmed.startsWith(DELIVERED_REVIEW_TRIAGE_PREFIX.trimEnd())
  );
}

type InputBlock = { type?: string; text?: string; visibility?: string };

const isOrientationRequest = (text: string) =>
  isSubstantiveRequest(text) &&
  !isToolCallbackText(text) &&
  !isSubagentDelivery(text);

export type FinalMessageLookup =
  { ok: true; message: FinalMessage } | { ok: false; reason: string };

/**
 * Turn events read back from the thread's end. Nested turns count too, so a
 * root turn that started more than this many nested turns is not found and gets
 * no document.
 */
const TURN_WINDOW = "100";
/**
 * Items read per page from a turn's end, newest first. Tool items carry their
 * output, so pages stay small; the final message is usually on the first.
 */
const ITEM_PAGE = 20;
const ITEM_PAGES = 5;

type LooseEvent = {
  type?: string;
  seq?: number;
  createdAt?: number;
  scope?: { kind?: string; turnId?: string };
  data?: {
    parentToolCallId?: string;
    status?: string;
    initiator?: string;
    systemMessageKind?: string;
    input?: unknown;
    item?: {
      type?: string;
      id?: string;
      text?: string;
      tool?: string;
      parentToolCallId?: string;
    };
  };
};

/**
 * True when a `client/turn/requested` event is a synthetic trigger rather than
 * a visible user prompt: a system initiator, a labeled BB system message
 * (directory switch, tool callback, child outcome), an all-`agent-only` plugin
 * wake/continuation, or a known internal/callback/subagent envelope.
 */
export function isSyntheticTurnRequest(event: LooseEvent): boolean {
  const data = event.data;
  if (!data) return false;
  if (data.initiator === "system") return true;
  if (
    typeof data.systemMessageKind === "string" &&
    data.systemMessageKind !== "unlabeled"
  ) {
    return true;
  }
  const blocks = Array.isArray(data.input) ? (data.input as InputBlock[]) : [];
  if (
    blocks.length > 0 &&
    blocks.every((block) => block?.visibility === "agent-only")
  ) {
    return true;
  }
  const text = inputText(data.input);
  if (!text) return false;
  return (
    !isUserRequest(text) || isToolCallbackText(text) || isSubagentDelivery(text)
  );
}

const turnOf = (event: LooseEvent) =>
  event.scope?.kind === "turn" ? (event.scope.turnId ?? null) : null;

/**
 * The final message of the latest finished root turn, or of `options.turnId`.
 * A turn that started after it and is still running (a recap reminder, a
 * queued message) does not hide it. `expected` is the finished response's
 * text; it is required unless a turn is named.
 */
export async function findFinalMessage(
  sdk: Sdk,
  threadId: string,
  expected: string | null,
  options: { signal?: AbortSignal; turnId?: string } = {},
): Promise<FinalMessageLookup> {
  if (!options.turnId && !expected?.trim())
    return { ok: false, reason: "The turn ended without a final response." };
  const list = (args: Record<string, string | string[]>) =>
    sdk.threads.events.list({
      threadId,
      ...args,
      ...(options.signal ? { signal: options.signal } : {}),
    } as Parameters<Sdk["threads"]["events"]["list"]>[0]) as Promise<
      LooseEvent[]
    >;
  const [starts, ends, requests] = await Promise.all([
    list({ types: ["turn/started"], order: "desc", limit: TURN_WINDOW }),
    list({ types: ["turn/completed"], order: "desc", limit: TURN_WINDOW }),
    list({
      types: ["client/turn/requested"],
      order: "desc",
      limit: TURN_WINDOW,
    }),
  ]);
  const roots = starts.filter(
    (event) =>
      event.type === "turn/started" &&
      typeof event.seq === "number" &&
      turnOf(event) !== null &&
      !event.data?.parentToolCallId,
  );
  if (!roots.length)
    return { ok: false, reason: "The thread has no agent turn." };
  const endOf = (turnId: string) =>
    ends.find(
      (event) =>
        event.type === "turn/completed" &&
        typeof event.seq === "number" &&
        turnOf(event) === turnId,
    );
  const started = options.turnId
    ? roots.find((event) => turnOf(event) === options.turnId)
    : roots.find((event) => endOf(turnOf(event)!));
  if (!started)
    return {
      ok: false,
      reason: options.turnId
        ? "No recent root turn has that id."
        : "No recent root turn has finished.",
    };
  const turnId = turnOf(started)!;
  const completed = endOf(turnId);
  if (!completed) return { ok: false, reason: "That turn has not finished." };
  if (completed.data?.status !== "completed")
    return {
      ok: false,
      reason: `The turn ended ${completed.data?.status ?? "without a status"}.`,
    };
  const isFinal = (event: LooseEvent) =>
    event.type === "item/completed" &&
    turnOf(event) === turnId &&
    event.data?.item?.type === "agentMessage" &&
    !event.data.item.parentToolCallId &&
    typeof event.data.item.id === "string" &&
    typeof event.data.item.text === "string" &&
    event.data.item.text.trim().length > 0;
  let final: LooseEvent | undefined;
  const turnToolsSet = new Set<string>();
  const rootItems: Array<
    | { kind: "message"; id: string; text: string; seq: number }
    | { kind: "tool"; tool: string; seq: number }
  > = [];
  let before = completed.seq;
  for (let page = 0; page < ITEM_PAGES; page++) {
    const items = await list({
      types: ["item/completed"],
      afterSeq: String(started.seq),
      beforeSeq: String(before),
      order: "desc",
      limit: String(ITEM_PAGE),
    });
    for (const event of items) {
      if (
        event.type !== "item/completed" ||
        turnOf(event) !== turnId ||
        typeof event.seq !== "number"
      ) {
        continue;
      }
      const evItem = event.data?.item;
      if (!evItem || evItem.parentToolCallId) continue;
      if (
        evItem.type === "toolCall" &&
        typeof evItem.tool === "string" &&
        evItem.tool.length > 0
      ) {
        turnToolsSet.add(evItem.tool);
        rootItems.push({ kind: "tool", tool: evItem.tool, seq: event.seq });
      } else if (
        evItem.type === "agentMessage" &&
        typeof evItem.id === "string" &&
        typeof evItem.text === "string" &&
        evItem.text.trim().length > 0
      ) {
        rootItems.push({
          kind: "message",
          id: evItem.id,
          text: evItem.text,
          seq: event.seq,
        });
      }
    }
    if (!final) final = items.find(isFinal);
    const oldest = items.at(-1)?.seq;
    if (items.length < ITEM_PAGE || typeof oldest !== "number") break;
    before = oldest;
    if (final) {
      // Stop immediately for ordinary turns; for turns that called an
      // interactive card tool before `final`, continue scanning only while the
      // preceding items are still interactive card tools so we can pick up the
      // context message written immediately before the card call.
      const finalSeq = final.seq!;
      const beforeFinal = rootItems
        .filter((entry) => entry.seq < finalSeq)
        .sort((a, b) => b.seq - a.seq);
      const needsMore =
        beforeFinal.length > 0 &&
        beforeFinal.every(
          (entry) =>
            entry.kind === "tool" && INTERACTIVE_CARD_TOOLS.has(entry.tool),
        );
      if (!needsMore) break;
    }
  }
  const item = final?.data?.item;
  if (!final || typeof final.seq !== "number" || !item?.id || !item.text)
    return {
      ok: false,
      reason: "The turn has no final assistant message.",
    };
  if (expected !== null && item.text !== expected)
    return {
      ok: false,
      reason:
        "The turn's final message differs from the finished response; the thread changed.",
    };
  // When an agent wrote findings/options immediately before calling an
  // interactive card tool and ended with a closing message after it, absorb
  // that preceding message into the composition text so the enhanced response gets
  // the full explanation and hides the duplicate pre-tool prose.
  let composeText: string | undefined;
  let absorbedMessageIds: string[] | undefined;
  const beforeFinal = rootItems
    .filter((entry) => entry.seq < final.seq!)
    .sort((a, b) => b.seq - a.seq);
  let sawInteractiveBeforeFinal = false;
  for (const entry of beforeFinal) {
    if (entry.kind === "tool" && INTERACTIVE_CARD_TOOLS.has(entry.tool)) {
      sawInteractiveBeforeFinal = true;
      continue;
    }
    if (sawInteractiveBeforeFinal && entry.kind === "message") {
      composeText = `${entry.text}\n\n${item.text}`;
      absorbedMessageIds = [
        assistantMessageId({ threadId, turnId, itemId: entry.id }),
      ];
    }
    break;
  }
  const startedIdx = roots.indexOf(started);
  const previousRootSeq =
    startedIdx >= 0 ? (roots[startedIdx + 1]?.seq ?? -1) : -1;
  const isFirstTurn =
    startedIdx === roots.length - 1 && starts.length < Number(TURN_WINDOW);
  const matchedRequest = requests.find(
    (event) =>
      event.type === "client/turn/requested" &&
      typeof event.seq === "number" &&
      event.seq < started.seq! &&
      event.seq > previousRootSeq,
  );
  const isSyntheticTurn = matchedRequest
    ? isSyntheticTurnRequest(matchedRequest)
    : false;
  const triggerPrompt =
    isSyntheticTurn && matchedRequest
      ? inputText(matchedRequest.data?.input) || null
      : null;
  const userRequestsBefore = requests.filter(
    (event) =>
      event.type === "client/turn/requested" &&
      typeof event.seq === "number" &&
      event.seq < started.seq! &&
      !isSyntheticTurnRequest(event) &&
      inputText(event.data?.input).length > 0,
  );
  const userPrompt =
    matchedRequest && !isSyntheticTurn
      ? inputText(matchedRequest.data?.input) || null
      : userRequestsBefore[0]
        ? inputText(userRequestsBefore[0].data?.input) || null
        : null;
  const isOpeningContinuation =
    !isFirstTurn &&
    (isSyntheticTurn || !matchedRequest) &&
    starts.length < Number(TURN_WINDOW) &&
    requests.length < Number(TURN_WINDOW) &&
    userRequestsBefore.length === 1;
  const substantive = [...userRequestsBefore]
    .reverse()
    .map((event) => inputText(event.data?.input))
    .filter(isOrientationRequest);
  const deduped: string[] = [];
  for (const req of substantive) {
    const clipped = req.slice(0, PRESENTATION_LIMITS.recentRequestChars);
    if (deduped.at(-1) !== clipped) deduped.push(clipped);
  }
  const maxRecent = PRESENTATION_LIMITS.recentRequests;
  const recentRequests =
    deduped.length <= maxRecent
      ? deduped
      : [deduped[0]!, ...deduped.slice(-(maxRecent - 1))];
  const turnTools = [...turnToolsSet];
  const ref = { threadId, turnId, itemId: item.id };
  const validTimestamp = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isFinite(value) && value > 0
      ? value
      : undefined;
  const createdAt =
    validTimestamp(final.createdAt) ?? validTimestamp(completed.createdAt);
  return {
    ok: true,
    message: {
      ...ref,
      messageId: assistantMessageId(ref),
      text: item.text,
      ...(composeText !== undefined ? { composeText } : {}),
      ...(absorbedMessageIds !== undefined ? { absorbedMessageIds } : {}),
      seq: final.seq,
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(userPrompt !== null ? { userPrompt } : {}),
      ...(triggerPrompt !== null ? { triggerPrompt } : {}),
      ...(isSyntheticTurn ? { isSyntheticTurn: true } : {}),
      ...(recentRequests.length > 0 ? { recentRequests } : {}),
      ...(turnTools.length > 0 ? { turnTools } : {}),
      ...(isFirstTurn ? { isFirstTurn: true } : {}),
      ...(isOpeningContinuation ? { isOpeningContinuation: true } : {}),
    },
  };
}
