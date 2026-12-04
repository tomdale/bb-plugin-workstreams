/**
 * The host side of one enhanced-response composition: a single AI Gateway
 * structured-output completion (with at most one validation-error retry) using
 * Pi's AI Gateway key on this machine.
 */
import { gatewayComplete, gatewayKey } from "../gateway.ts";
import {
  runPresentation,
  type PresentationInput,
  type PresentationOutcome,
} from "./driver.ts";
import { presentationOutputSchema } from "./prompt.ts";

/** Nothing reached a model. */
const none = {
  modelCalls: 0,
  usage: { input: 0, output: 0, cost: null },
  attempts: [],
};

export async function presentOnHost(options: {
  input: PresentationInput;
  model: string;
  signal: AbortSignal;
}): Promise<PresentationOutcome> {
  const apiKey = await gatewayKey();
  if (!apiKey)
    return {
      kind: "failed",
      reason: "No AI Gateway key on this machine.",
      ...none,
    };
  return await runPresentation({
    input: options.input,
    outputSchema: presentationOutputSchema(options.model),
    model: async ({ messages, outputSchema, maxTokens, signal }) => {
      const completion = await gatewayComplete({
        messages,
        model: options.model,
        apiKey,
        outputSchema,
        schemaName: "enhanced_document",
        maxTokens,
        signal,
      });
      return {
        text: completion.text,
        stopReason: completion.stopReason,
        usage: completion.usage,
      };
    },
    signal: options.signal,
  });
}
