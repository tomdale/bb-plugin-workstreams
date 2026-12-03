/**
 * The presentation loop's model client: AI Gateway's Anthropic Messages
 * endpoint with tools, which accepts screenshots inside tool results. It
 * sends only the tool definitions the loop passes, so the model has no other
 * tool to call. For Anthropic models, it adds ephemeral prompt-cache
 * breakpoints on the system prompt and the latest user turn so multi-step
 * preview loops reuse the prompt, drafts, and screenshots across calls.
 */
import { z } from "zod";
import { reportedCost } from "../gateway.ts";
import type { AssistantBlock, Message, ToolModel } from "./driver.ts";

const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/messages";
const EPHEMERAL = { type: "ephemeral" } as const;

const reply = z.object({
  content: z.array(z.looseObject({ type: z.string() })),
  stop_reason: z.string().nullable().optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_creation_input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
    })
    .optional(),
  provider_metadata: z
    .object({
      gateway: z
        .object({ cost: z.union([z.string(), z.number()]).optional() })
        .optional(),
    })
    .optional(),
});

const isAnthropicModel = (model: string) => model.startsWith("anthropic/");

/**
 * Adds an ephemeral cache breakpoint to one user message without mutating
 * `messages`. Normally marks the final user turn so the next call reuses it;
 * when `cacheLastTurn` is false (e.g. `toolChoice === "none"`, where no next
 * turn can follow), marks the preceding user turn instead so prior prefix
 * hits stay warm without paying the cache-write surcharge on a dead turn.
 * String user messages are sent as single text blocks so earlier turns keep
 * the same wire shape after the breakpoint moves to a later tool result.
 */
function cachedMessages(
  messages: readonly Message[],
  cacheLastTurn: boolean,
): unknown[] {
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === "user") {
      lastUser = i;
      break;
    }
  }
  let targetUser = lastUser;
  if (!cacheLastTurn) {
    targetUser = -1;
    for (let i = lastUser - 1; i >= 0; i--) {
      if (messages[i]!.role === "user") {
        targetUser = i;
        break;
      }
    }
  }
  return messages.map((message, index) => {
    if (message.role !== "user") return message;
    const mark = index === targetUser;
    if (typeof message.content === "string") {
      if (!message.content) return message;
      return {
        role: "user",
        content: [
          {
            type: "text",
            text: message.content,
            ...(mark ? { cache_control: EPHEMERAL } : {}),
          },
        ],
      };
    }
    if (!mark || !message.content.length) return message;
    const last = message.content.length - 1;
    return {
      role: "user",
      content: message.content.map((block, blockIndex) =>
        blockIndex === last ? { ...block, cache_control: EPHEMERAL } : block,
      ),
    };
  });
}

export function gatewayToolModel(options: {
  model: string;
  apiKey: string;
  fetch?: typeof fetch;
}): ToolModel {
  const send = options.fetch ?? fetch;
  const cache = isAnthropicModel(options.model);
  return async ({ system, messages, tools, toolChoice, maxTokens, signal }) => {
    const res = await send(GATEWAY_URL, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        "anthropic-version": "2023-06-01",
        "x-api-key": options.apiKey,
      },
      body: JSON.stringify({
        model: options.model,
        system:
          cache && system
            ? [{ type: "text", text: system, cache_control: EPHEMERAL }]
            : system,
        messages: cache
          ? cachedMessages(messages, toolChoice !== "none")
          : messages,
        tools,
        ...(toolChoice === "none" && tools.length
          ? { tool_choice: { type: "none" } }
          : {}),
        max_tokens: maxTokens,
      }),
    });
    if (!res.ok) throw new Error(`AI Gateway returned ${res.status}.`);
    const body = reply.parse(await res.json());
    return {
      content: body.content as AssistantBlock[],
      stopReason: body.stop_reason ?? null,
      usage: {
        input:
          (body.usage?.input_tokens ?? 0) +
          (body.usage?.cache_creation_input_tokens ?? 0) +
          (body.usage?.cache_read_input_tokens ?? 0),
        output: body.usage?.output_tokens ?? 0,
        cost: reportedCost(body.provider_metadata?.gateway?.cost),
      },
    };
  };
}
