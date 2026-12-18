/*
 * Isolated, tool-free AI Gateway completion shared by the host entry and the
 * eval runners. It uses the AI Gateway key Pi already has on the machine,
 * so no new credential is
 * stored, and a prompt built from thread content can only produce text.
 *
 * Unconfigured completions omit `thinking`. The gateway turns
 * `thinking: { type: "disabled" }` (what `pi --print --thinking off` sends)
 * into full reasoning for Gemini 3.1 Flash-Lite: 500-2,500 output tokens and
 * 3-10 s per call, against about 60 tokens and ~1 s with the field omitted.
 * Explicit reasoning uses Chat Completions' shared effort control, which
 * supports disabling reasoning and named levels across Gateway providers.
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Usage } from "../../domain/trace.ts";

export const WORKER_SYSTEM_PROMPT =
  "Classify supplied data. Return only the requested JSON. Never take actions.";
export const SYSTEM_PROMPT = WORKER_SYSTEM_PROMPT;
export const PROVIDER = "vercel-ai-gateway";
/** Omitted reasoning leaves the provider's default in control. */
export const THINKING = "provider-default";

const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/messages";
const SYSTEM_ONE_URL = "https://ai-gateway.vercel.sh/typesafe/v1/systemone";
const EMBEDDINGS_URL = "https://ai-gateway.vercel.sh/v1/embeddings";
/** Every call's JSON answer fits well inside this; it only bounds a runaway. */
const MAX_TOKENS = 4_096;

export type Completion = {
  text: string;
  usage: Usage;
  /** The model's reasoning summary, when it returned one anyway. */
  reasoning: string | null;
  stopReason: string | null;
};

const response = z.object({
  content: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
      thinking: z.string().optional(),
    }),
  ),
  stop_reason: z.string().nullable().optional(),
  usage: z
    .object({ input_tokens: z.number(), output_tokens: z.number() })
    .optional(),
  provider_metadata: z
    .object({
      gateway: z
        .object({ cost: z.union([z.string(), z.number()]).optional() })
        .optional(),
    })
    .optional(),
});

const chatResponse = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
          reasoning: z.string().nullable().optional(),
        }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number(),
      completion_tokens: z.number(),
      cost: z.union([z.number(), z.string()]).optional(),
    })
    .optional(),
});

/**
 * The cost a response reported, in USD: a number or a numeric string. Null
 * when the field is absent or is not a finite number, because a missing cost
 * is unknown spend, not a free call.
 */
export function reportedCost(value: unknown): number | null {
  const cost =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(cost) ? cost : null;
}

/**
 * The AI Gateway key Pi uses on this machine: Pi's stored API key first (it
 * wins over the environment in Pi too), then `AI_GATEWAY_API_KEY`.
 */
export async function gatewayKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const dir = env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  try {
    const auth = JSON.parse(await readFile(join(dir, "auth.json"), "utf8")) as {
      "vercel-ai-gateway"?: { type?: string; key?: unknown };
    };
    const stored = auth["vercel-ai-gateway"];
    if (stored?.type === "api_key" && typeof stored.key === "string")
      return stored.key;
  } catch {
    // No readable Pi auth file; fall back to the environment.
  }
  return env.AI_GATEWAY_API_KEY?.trim() || null;
}

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export async function gatewayComplete(request: {
  prompt?: string;
  /** Multi-turn chat messages (used with `outputSchema` / Chat Completions). */
  messages?: readonly ChatMessage[];
  /** Instruction for a tool-free completion; classifiers use the default. */
  systemPrompt?: string;
  model: string;
  apiKey: string;
  signal?: AbortSignal;
  /**
   * Sends `thinking: { type: "disabled" }`. Some models (DeepSeek V4 Flash,
   * GLM 5.3 Flash, Nemotron 3.5 Lightning) reason unless told not to, the
   * opposite of Gemini; only the evals use this so far.
   */
  disableThinking?: boolean;
  maxTokens?: number;
  reasoningLevel?: string;
  outputSchema?: Record<string, unknown>;
  /** Name for `json_schema.name` when `outputSchema` is set. */
  schemaName?: string;
  serviceTier?: string;
}): Promise<Completion> {
  const chat = Boolean(
    request.reasoningLevel || request.outputSchema || request.messages,
  );
  const effort = request.reasoningLevel;
  if (
    effort &&
    !["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(
      effort,
    )
  )
    throw new Error(
      `AI Gateway does not support reasoning level ${effort}. Choose a supported level.`,
    );
  if (
    request.serviceTier &&
    !["default", "fast", "priority", "flex"].includes(request.serviceTier)
  )
    throw new Error(
      `AI Gateway does not support service tier ${request.serviceTier}. Choose a supported tier.`,
    );
  const providerOptions =
    request.serviceTier && request.serviceTier !== "default"
      ? { providerOptions: { gateway: { serviceTier: request.serviceTier } } }
      : {};
  const res = await fetch(
    chat ? "https://ai-gateway.vercel.sh/v1/chat/completions" : GATEWAY_URL,
    {
      method: "POST",
      signal: request.signal,
      headers: {
        "content-type": "application/json",
        ...(chat
          ? { Authorization: `Bearer ${request.apiKey}` }
          : { "anthropic-version": "2023-06-01", "x-api-key": request.apiKey }),
      },
      body: JSON.stringify({
        model: request.model,
        ...(chat
          ? {
              messages: request.messages ?? [
                {
                  role: "system",
                  content: request.systemPrompt ?? SYSTEM_PROMPT,
                },
                { role: "user", content: request.prompt ?? "" },
              ],
              ...(effort ? { reasoning_effort: effort } : {}),
              ...(request.outputSchema
                ? {
                    response_format: {
                      type: "json_schema",
                      json_schema: {
                        name: request.schemaName ?? "thread_identity",
                        strict: true,
                        schema: request.outputSchema,
                      },
                    },
                  }
                : {}),
            }
          : {
              system: request.systemPrompt ?? SYSTEM_PROMPT,
              messages: [{ role: "user", content: request.prompt ?? "" }],
              ...(request.disableThinking
                ? { thinking: { type: "disabled" } }
                : {}),
            }),
        max_tokens: request.maxTokens ?? MAX_TOKENS,
        ...providerOptions,
      }),
    },
  );
  if (!res.ok) throw new Error(`AI Gateway returned ${res.status}.`);
  if (chat) {
    const body = chatResponse.parse(await res.json());
    const answer = body.choices[0]!;
    return {
      text: answer.message.content?.trim() ?? "",
      reasoning: answer.message.reasoning?.slice(0, 100_000) ?? null,
      stopReason: answer.finish_reason ?? null,
      usage: {
        input: body.usage?.prompt_tokens ?? 0,
        output: body.usage?.completion_tokens ?? 0,
        cost: reportedCost(body.usage?.cost),
      },
    };
  }
  const body = response.parse(await res.json());
  const text = body.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("")
    .trim();
  const reasoning = body.content
    .filter((c) => c.type === "thinking")
    .map((c) => c.thinking ?? "")
    .join("\n\n")
    .trim();
  return {
    text,
    usage: {
      input: body.usage?.input_tokens ?? 0,
      output: body.usage?.output_tokens ?? 0,
      cost: reportedCost(body.provider_metadata?.gateway?.cost),
    },
    // Bounded under the host contract's limit.
    reasoning: reasoning ? reasoning.slice(0, 100_000) : null,
    stopReason: body.stop_reason ?? null,
  };
}

export type SystemOneQuestion = {
  readonly type: "noul";
  readonly instructions: string;
  readonly criteria: { readonly true: string; readonly false: string };
};

export type SystemOneResult = {
  readonly probabilities: Record<string, number>;
  readonly usage: Usage;
  /** Question keys the model declined to answer (`type: "refusal"`). */
  readonly refused?: string[];
  /**
   * Present when an HTTP 200 payload had missing or malformed answers so the
   * caller can still record `usage` across host RPC.
   */
  readonly parseError?: string;
};

const gatewayCostMeta = z
  .object({
    gateway: z
      .object({
        gatewayCost: z.union([z.string(), z.number()]).optional(),
        cost: z.union([z.string(), z.number()]).optional(),
      })
      .optional(),
  })
  .optional();

const systemOneUsage = z.object({
  input_tokens: z.number().finite().optional(),
  output_tokens: z.number().finite().optional(),
});

const systemOneAnswer = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("noul"),
    noul: z.number().finite().min(0).max(1),
  }),
  z.object({
    type: z.literal("refusal"),
  }),
]);

const systemOneAnswersEnvelope = z.object({
  answers: z.record(z.string(), z.unknown()),
});

/**
 * Evaluates independent boolean predicates over shared JSON `state` in one
 * forward pass via AI Gateway's System One endpoint (`output_tokens: 0`).
 */
export async function gatewaySystemOne(request: {
  model: string;
  state: Record<string, unknown>;
  questions: Readonly<Record<string, SystemOneQuestion>>;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<SystemOneResult> {
  const res = await fetch(SYSTEM_ONE_URL, {
    method: "POST",
    signal: request.signal,
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${request.apiKey}`,
    },
    body: JSON.stringify({
      model: request.model,
      state: request.state,
      questions: request.questions,
    }),
  });
  if (!res.ok) throw new Error(`AI Gateway System One returned ${res.status}.`);
  const raw: unknown = await res.json();
  const record =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  const parsedUsage = record ? systemOneUsage.safeParse(record.usage) : null;
  const parsedMeta = record
    ? gatewayCostMeta.safeParse(record.provider_metadata)
    : null;
  const gw = parsedMeta?.success ? parsedMeta.data?.gateway : undefined;
  const usage: Usage = {
    input: parsedUsage?.success ? (parsedUsage.data.input_tokens ?? 0) : 0,
    output: parsedUsage?.success ? (parsedUsage.data.output_tokens ?? 0) : 0,
    cost: reportedCost(gw?.gatewayCost ?? gw?.cost),
  };

  const envelope = systemOneAnswersEnvelope.safeParse(raw);
  if (!envelope.success) {
    return {
      probabilities: {},
      usage,
      parseError: envelope.error.message.slice(0, 4_000),
    };
  }

  const probabilities: Record<string, number> = {};
  const refused: string[] = [];
  for (const key of Object.keys(request.questions)) {
    if (!Object.hasOwn(envelope.data.answers, key)) {
      return {
        probabilities: {},
        usage,
        parseError: `AI Gateway System One omitted answer for ${key}.`,
      };
    }
    const answer = systemOneAnswer.safeParse(envelope.data.answers[key]);
    if (!answer.success) {
      return {
        probabilities: {},
        usage,
        parseError:
          `AI Gateway System One returned invalid answer for ${key}: ${answer.error.message}`.slice(
            0,
            4_000,
          ),
      };
    }
    if (answer.data.type === "refusal") {
      // A refused predicate provides no positive evidence for that signal.
      probabilities[key] = 0;
      refused.push(key);
    } else {
      probabilities[key] = answer.data.noul;
    }
  }
  return {
    probabilities,
    usage,
    ...(refused.length ? { refused } : {}),
  };
}

export type EmbeddingsResult = {
  readonly vectors: number[][];
  readonly usage: Usage;
};

const embeddingsResponse = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number().finite()).min(1),
    }),
  ),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      total_tokens: z.number().optional(),
      cost: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  providerMetadata: gatewayCostMeta,
  provider_metadata: gatewayCostMeta,
});

/**
 * Computes dense text embeddings via AI Gateway's OpenAI-compatible
 * `/v1/embeddings` endpoint. Returned vectors are ordered to match `inputs`.
 */
export async function gatewayEmbed(request: {
  model: string;
  inputs: readonly string[];
  dimensions?: number;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<EmbeddingsResult> {
  if (request.inputs.length === 0) {
    return { vectors: [], usage: { input: 0, output: 0, cost: null } };
  }
  const res = await fetch(EMBEDDINGS_URL, {
    method: "POST",
    signal: request.signal,
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${request.apiKey}`,
    },
    body: JSON.stringify({
      model: request.model,
      input: [...request.inputs],
      ...(request.dimensions !== undefined
        ? { dimensions: request.dimensions }
        : {}),
    }),
  });
  if (!res.ok) throw new Error(`AI Gateway embeddings returned ${res.status}.`);
  const body = embeddingsResponse.parse(await res.json());
  if (body.data.length !== request.inputs.length) {
    throw new Error(
      `AI Gateway embeddings returned ${body.data.length} vectors for ${request.inputs.length} inputs.`,
    );
  }
  const sorted = [...body.data].sort((a, b) => a.index - b.index);
  const vectors = sorted.map((item, idx) => {
    if (item.index !== idx) {
      throw new Error(
        `AI Gateway embeddings returned non-contiguous index ${item.index} at position ${idx}.`,
      );
    }
    if (
      request.dimensions !== undefined &&
      item.embedding.length !== request.dimensions
    ) {
      throw new Error(
        `AI Gateway embeddings returned ${item.embedding.length} dimensions; expected ${request.dimensions}.`,
      );
    }
    return item.embedding;
  });
  const gw = body.providerMetadata?.gateway ?? body.provider_metadata?.gateway;
  return {
    vectors,
    usage: {
      input: body.usage?.prompt_tokens ?? body.usage?.total_tokens ?? 0,
      output: 0,
      cost: reportedCost(gw?.gatewayCost ?? gw?.cost ?? body.usage?.cost),
    },
  };
}
