import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  isSubagentDelivery,
  subagentBatchHeader,
  subagentEnvelope,
} from "../domain/subagentDelivery.ts";

const runsSchema = z.object({
  runs: z.array(
    z.object({
      id: z.string(),
      ownerThreadId: z.string(),
      threadId: z.string().nullable(),
      title: z.string(),
      output: z.string(),
    }),
  ),
  batches: z
    .array(
      z.object({
        id: z.string(),
        ownerThreadId: z.string(),
        deliveredTo: z.string().nullable().optional(),
        envelopeDigest: z.string().nullable(),
      }),
    )
    .optional(),
});

type Sdk = BbPluginApi["sdk"];

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Keeps unverified messages: a matching envelope alone is not provenance. */
export async function withoutSubagentDeliveries(
  sdk: Sdk,
  ownerThreadId: string,
  requests: readonly string[],
): Promise<string[]> {
  const singles = requests.map(subagentEnvelope);
  // Match batch deliveries by header + cryptographic SHA-256 digest without fragile member-body section parsing.
  const batches = requests.map(subagentBatchHeader);
  if (!singles.some(Boolean) && !batches.some(Boolean)) return [...requests];
  try {
    const { runs, batches: listedBatches = [] } = await sdk.plugins.callRpc({
      pluginId: "subagents",
      method: "list",
      input: { threadId: ownerThreadId },
      outputSchema: runsSchema,
      signal: AbortSignal.timeout(2_000),
    });
    return requests.filter((request, i) => {
      const envelope = singles[i];
      if (envelope) {
        return !runs.some(
          (run) =>
            run.id === envelope.runId &&
            run.ownerThreadId === ownerThreadId &&
            run.threadId === envelope.threadId &&
            run.title === envelope.title &&
            run.output === envelope.output,
        );
      }
      const batch = batches[i];
      if (batch) {
        const digest = sha256Hex(request.trim());
        return !listedBatches.some(
          (listed) =>
            listed.id === batch.batchId &&
            (listed.ownerThreadId === ownerThreadId ||
              listed.deliveredTo === ownerThreadId) &&
            listed.envelopeDigest !== null &&
            listed.envelopeDigest === digest,
        );
      }
      return true;
    });
  } catch {
    return [...requests];
  }
}

/** A source relationship wins; otherwise only an explicit continuation is one. */
export function continuationThreadId(
  sourceThreadId: string | null | undefined,
  requests: readonly string[],
): string | null {
  if (sourceThreadId) return sourceThreadId;
  for (const request of [...requests].reverse()) {
    if (isSubagentDelivery(request)) continue;
    const match = request.match(
      /\b(?:continue|continuing|resume)\s+from\s+@thread:([\w-]+)/i,
    );
    if (match) return match[1]!;
  }
  return null;
}
