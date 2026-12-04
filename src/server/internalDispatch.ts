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

export function isPrWatchWake(
  ctx: MessageDispatchHookContext,
  pluginId: string,
) {
  return (
    (ctx.experimental_submission?.pluginId === pluginId &&
      z
        .object({ prWatchId: z.string() })
        .safeParse(ctx.experimental_submission.data).success) ||
    isPrivateWorkstreamsInput(
      ctx,
      /^\[Workstreams PR watch watch_[\da-f-]+\]\n/,
    )
  );
}
