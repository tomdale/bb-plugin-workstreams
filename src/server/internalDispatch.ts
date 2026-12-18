import type { MessageDispatchHookContext } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const WORKSTREAMS_PROMPT_PREFIX =
  /^\[Workstreams (?:PR watch|waiting|recap) /;

/** BB can drop submission metadata before dispatch. A visible user block,
 * including one quoting a marker, still makes this a fresh request. */
export function isPrivateWorkstreamsInput(
  ctx: MessageDispatchHookContext,
  marker = WORKSTREAMS_PROMPT_PREFIX,
) {
  return (
    ctx.input.blocks.length > 0 &&
    ctx.input.blocks.every(
      (b) =>
        b.type === "text" &&
        b.visibility === "agent-only" &&
        marker.test(b.text),
    )
  );
}

const PR_WATCH_MARKER =
  /^\[Workstreams PR watch (watch_[\da-f-]+)(?: #(\d+))?\]\n/;

/**
 * The watch and wake sequence a wake came from, by its submission or, when BB
 * dropped that, the marker its text starts with; null when this is not a
 * watch's wake.
 */
export function prWatchWake(
  ctx: MessageDispatchHookContext,
  pluginId: string,
): { id: string; seq: number | null } | null {
  if (ctx.experimental_submission?.pluginId === pluginId) {
    const data = z
      .object({
        prWatchId: z.string(),
        prWatchWake: z.number().int().positive().optional(),
      })
      .safeParse(ctx.experimental_submission.data);
    if (data.success)
      return { id: data.data.prWatchId, seq: data.data.prWatchWake ?? null };
  }
  if (!isPrivateWorkstreamsInput(ctx, PR_WATCH_MARKER)) return null;
  const block = ctx.input.blocks[0];
  if (block?.type !== "text") return null;
  const match = PR_WATCH_MARKER.exec(block.text);
  if (!match?.[1]) return null;
  return {
    id: match[1],
    seq: match[2] ? Number(match[2]) : null,
  };
}

/**
 * The watch a wake came from, by its submission or, when BB dropped that, the
 * marker its text starts with; null when this is not a watch's wake.
 */
export function prWatchWakeId(
  ctx: MessageDispatchHookContext,
  pluginId: string,
): string | null {
  return prWatchWake(ctx, pluginId)?.id ?? null;
}

/**
 * The running turn a `client/turn/requested` event joined, when a user steer
 * (`target.kind === "steer"`) or an automatic delivery such as a subagent
 * completion (`target.kind === "auto"`) arrived while that turn was active.
 * Input that joins a turn belongs to that turn and never starts a newer one.
 */
export function joinedTurnId(data: unknown): string | null {
  const target = (data as { target?: unknown } | null | undefined)?.target;
  if (target === null || typeof target !== "object") return null;
  const { kind, expectedTurnId } = target as {
    kind?: unknown;
    expectedTurnId?: unknown;
  };
  return (kind === "steer" || kind === "auto") &&
    typeof expectedTurnId === "string"
    ? expectedTurnId
    : null;
}
