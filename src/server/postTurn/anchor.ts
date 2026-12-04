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
import { PRESENTATION_LIMITS } from "../../domain/postTurn/limits.ts";
import {
  assistantMessageId,
  type AssistantMessageRef,
} from "../../domain/postTurn/message.ts";
import { subagentEnvelope } from "../../domain/subagentDelivery.ts";
import { inputText, isSubstantiveRequest } from "../requests.ts";

type Sdk = BbPluginApi["sdk"];

export type FinalMessage = AssistantMessageRef & {
  messageId: string;
  text: string;
  seq: number;
  /** The `client/turn/requested` prompt that initiated this turn, when found. */
  userPrompt?: string | null;
  /** Substantive human requests in this thread up to this turn, oldest first. */
  recentRequests?: readonly string[];
  /** Root-level tool names completed during this turn. */
  turnTools?: readonly string[];
  /** True when this turn is the thread's first root turn. */
  isFirstTurn?: boolean;
};

const TOOL_CALLBACK_PREFIX =
  /^Your earlier \S+ tool call (?:has finished|failed)\b/;

const isOrientationRequest = (text: string) =>
  isSubstantiveRequest(text) &&
  !TOOL_CALLBACK_PREFIX.test(text.trim()) &&
  subagentEnvelope(text) === null;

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
  scope?: { kind?: string; turnId?: string };
  data?: {
    parentToolCallId?: string;
    status?: string;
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
  let before = completed.seq;
  for (let page = 0; page < ITEM_PAGES && !final; page++) {
    const items = await list({
      types: ["item/completed"],
      afterSeq: String(started.seq),
      beforeSeq: String(before),
      order: "desc",
      limit: String(ITEM_PAGE),
    });
    for (const event of items) {
      if (
        event.type === "item/completed" &&
        turnOf(event) === turnId &&
        event.data?.item?.type === "toolCall" &&
        !event.data.item.parentToolCallId &&
        typeof event.data.item.tool === "string" &&
        event.data.item.tool.length > 0
      ) {
        turnToolsSet.add(event.data.item.tool);
      }
    }
    final = items.find(isFinal);
    const oldest = items.at(-1)?.seq;
    if (items.length < ITEM_PAGE || typeof oldest !== "number") break;
    before = oldest;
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
  const userPrompt = matchedRequest
    ? inputText(matchedRequest.data?.input) || null
    : null;
  const substantive = requests
    .filter(
      (event) =>
        event.type === "client/turn/requested" &&
        typeof event.seq === "number" &&
        event.seq < started.seq!,
    )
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
  return {
    ok: true,
    message: {
      ...ref,
      messageId: assistantMessageId(ref),
      text: item.text,
      seq: final.seq,
      ...(userPrompt !== null ? { userPrompt } : {}),
      ...(recentRequests.length > 0 ? { recentRequests } : {}),
      ...(turnTools.length > 0 ? { turnTools } : {}),
      ...(isFirstTurn ? { isFirstTurn: true } : {}),
    },
  };
}
