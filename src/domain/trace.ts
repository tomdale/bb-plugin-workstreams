/**
 * Debug trace shapes, shared by the server that records model
 * calls and the inspector that shows them. Pure, so the app can import it.
 */
import { z } from "zod";
import { modelChoiceSchema } from "./prefs.ts";

export const usageSchema = z.object({
  input: z.number(),
  output: z.number(),
  /** USD the provider reported; null when it reported none, which is not free. */
  cost: z.number().nullable(),
});
export type Usage = z.infer<typeof usageSchema>;

/** A call's reported cost as text; a call that reported none says so. */
export function costText(cost: number | null): string {
  return cost === null ? "no cost reported" : `$${cost.toFixed(4)}`;
}

export const TRACE_KINDS = [
  "start",
  "turn-end",
  "up-next-signals",
  "workstream-choice",
  "categories",
  "category-fit",
  "split",
  "tidy",
  "waiting-watchdog",
  "presentation",
] as const;
export type TraceKind = (typeof TRACE_KINDS)[number];

/**
 * `ok`: the response parsed. `invalid`: it didn't, so Workstreams used
 * nothing from it. `failed`: the call itself failed.
 */
const TRACE_STATUSES = ["ok", "invalid", "failed"] as const;
export type TraceStatus = (typeof TRACE_STATUSES)[number];

const LINK_KINDS = ["thread", "entry"] as const;
export type TraceLink = {
  kind: (typeof LINK_KINDS)[number];
  ref: string;
};
export const linkSchema = z.object({
  kind: z.enum(LINK_KINDS),
  ref: z.string().min(1).max(200),
});

export const traceSummarySchema = z.object({
  id: z.string(),
  at: z.number(),
  kind: z.enum(TRACE_KINDS),
  status: z.enum(TRACE_STATUSES),
  label: z.string(),
  model: z.string(),
  durationMs: z.number(),
  replayOf: z.string().nullable(),
  usage: usageSchema.nullable(),
  error: z.string().nullable(),
  /** One line of what the model decided, e.g. "review · Workstreams". */
  summary: z.string().nullable(),
  /** Threads the call is about. */
  threads: z.array(z.string()),
});
export type TraceSummary = z.infer<typeof traceSummarySchema>;

export const traceSchema = traceSummarySchema.extend({
  provider: z.string(),
  thinking: z.string(),
  system: z.string(),
  prompt: z.string(),
  /** The schema used for generation, if it was recorded. */
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  /** The structured input the prompt was built from, redacted and bounded. */
  input: z.unknown(),
  response: z.string().nullable(),
  reasoning: z.string().nullable(),
  stopReason: z.string().nullable(),
  /** The selected BB model, retained so provider-backed traces can replay. */
  modelChoice: modelChoiceSchema.optional(),
  /** The validated output, exactly as the parser returned it. */
  parsed: z.unknown(),
  /** What Workstreams stored or decided from it, when that differs. */
  outcome: z.unknown(),
  links: z.array(linkSchema),
  replays: z.array(traceSummarySchema),
});
export type Trace = z.infer<typeof traceSchema>;

export type NewTrace = Omit<
  Trace,
  "id" | "at" | "links" | "replays" | "threads"
> & {
  at: number;
};

/** How the inspector and the CLI name each kind of call. */
export const TRACE_KIND_TITLE: Record<TraceKind, string> = {
  start: "New thread",
  "turn-end": "Turn end",
  "up-next-signals": "Up Next signals",
  "workstream-choice": "Workstream choice",
  categories: "Categories",
  "category-fit": "Category check",
  split: "Split suggestion",
  tidy: "Suggested changes",
  "waiting-watchdog": "Waiting watchdog",
  presentation: "Enhanced response",
};

export const TRACE_STATUS_TITLE: Record<TraceStatus, string> = {
  ok: "Used",
  invalid: "Response not usable",
  failed: "Model call failed",
};
