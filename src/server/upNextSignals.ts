/**
 * Evaluates finished top-level turns with AI Gateway's System One decision
 * model (`openai/gpt-6-luna-decisions`) and persists the resulting per-thread
 * probabilities in `ws_up_next_signals`.
 *
 * Runs independently of `Analyzer` on its own 5-second debounce so a 300ms
 * System One pass never blocks `turn-end` and a failure in either leaves the
 * other intact. Every attempt passes through `UsageGate.admit` and
 * `UsageGate.record` (and defers cleanly on `SpendCapError` until lifted).
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { AgentReport, StoredAnalysis } from "../domain/analysis.ts";
import {
  classifyUpNextSignals,
  storedUpNextSignalsSchema,
  UP_NEXT_PREDICATES,
  UP_NEXT_PROTECTION_STALE_AFTER_MS,
  UP_NEXT_SIGNAL_MODEL,
  UP_NEXT_SIGNAL_NAMES,
  upNextSignalProbsSchema,
  upNextSignalsState,
  type StoredUpNextSignals,
  type SystemOnePredicate,
  type UpNextSignalProbs,
  type UpNextSignalPullRequest,
} from "../domain/upNextSignals.ts";
import type { TraceStatus } from "../domain/trace.ts";
import type { NewUsageEntry, UsageStatus } from "../domain/usage.ts";
import type { Database } from "./db.ts";
import { PROVIDER, type SystemOneResult } from "./inference/gateway.ts";
import { inputText, isSubstantiveRequest, openingOf } from "./requests.ts";
import { withoutSubagentDeliveries } from "./requestProvenance.ts";
import { SpendCapError } from "./spendGuard.ts";
import { boundedJson, type TraceStore } from "./trace.ts";
import { promptHash, type UsageGate } from "./usage.ts";

type Sdk = BbPluginApi["sdk"];

const DEBOUNCE_MS = 5_000;
const CONCURRENCY = 4;
const MAX_ATTEMPTS = 3;
/** First retry after a failed call; doubles per failure at the same revision. */
const RETRY_AFTER_MS = 60_000;
const CATCH_UP_LIMIT = 40;

type SignalThread = {
  readonly id: string;
  readonly title?: string | null;
  readonly status: string;
  readonly visibility?: string;
  readonly archivedAt?: number | null;
  readonly isHidden?: boolean;
  readonly isArchived?: boolean;
  readonly parentThreadId?: string | null;
  readonly latestAttentionAt?: number | null;
  readonly updatedAt?: number;
};

const revisionOf = (
  thread: Pick<SignalThread, "latestAttentionAt" | "updatedAt">,
) => thread.latestAttentionAt ?? thread.updatedAt ?? 0;

const displayTitle = (thread: Pick<SignalThread, "title">) =>
  thread.title?.trim() || "Untitled thread";

function readRow(row: {
  result: string;
  dismissed_revision: number | null;
}): StoredUpNextSignals | undefined {
  try {
    const parsed = storedUpNextSignalsSchema.safeParse(JSON.parse(row.result));
    if (!parsed.success) return undefined;
    return row.dismissed_revision !== null
      ? { ...parsed.data, dismissedRevision: row.dismissed_revision }
      : parsed.data;
  } catch {
    return undefined;
  }
}

function summarize(probs: UpNextSignalProbs): string {
  const tier = classifyUpNextSignals(probs);
  const top = UP_NEXT_SIGNAL_NAMES.filter((name) => probs[name] >= 0.7)
    .map((name) => `${name}=${probs[name].toFixed(2)}`)
    .slice(0, 4);
  return top.length > 0 ? `${tier} · ${top.join(", ")}` : tier;
}

export type ClassifySystemOne = (request: {
  model: string;
  state: Record<string, unknown>;
  questions: Readonly<Record<string, SystemOnePredicate>>;
  threadId: string;
  signal?: AbortSignal;
}) => Promise<SystemOneResult>;

export class UpNextSignalsRunner {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly waiting: string[] = [];
  private readonly running = new Set<string>();
  private inFlight = 0;
  private readonly rerun = new Set<string>();
  private readonly failures = new Map<
    string,
    { revision: number; count: number; at: number }
  >();
  private readonly forgotten = new Set<string>();
  private readonly lastText = new Map<
    string,
    { revision: number; text: string | null }
  >();
  private readonly deferred = new Set<string>();
  private disposed = false;

  constructor(
    private readonly deps: {
      sdk: () => Sdk;
      db: Database;
      classify: ClassifySystemOne;
      usage: UsageGate;
      traces: TraceStore;
      record: () => Promise<boolean>;
      enabled?: () => boolean;
      analysis: (threadId: string) => StoredAnalysis | undefined;
      workstream: (threadId: string) => string | null;
      report: (
        threadId: string,
      ) => { report: AgentReport; state: string } | null;
      pullRequests?: (threadId: string) => readonly UpNextSignalPullRequest[];
      onChange: (threadId: string) => void;
      log: (message: string) => void;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /** All stored records for active/known threads. */
  all(): Record<string, StoredUpNextSignals> {
    const rows = this.deps.db
      .prepare(
        "SELECT thread_id, result, dismissed_revision FROM ws_up_next_signals",
      )
      .all() as {
      thread_id: string;
      result: string;
      dismissed_revision: number | null;
    }[];
    const out: Record<string, StoredUpNextSignals> = {};
    for (const row of rows) {
      const parsed = readRow(row);
      if (parsed) out[row.thread_id] = parsed;
    }
    return out;
  }

  get(threadId: string): StoredUpNextSignals | undefined {
    const row = this.deps.db
      .prepare(
        "SELECT result, dismissed_revision FROM ws_up_next_signals WHERE thread_id = ?",
      )
      .get(threadId) as
      { result: string; dismissed_revision: number | null } | undefined;
    return row ? readRow(row) : undefined;
  }

  /**
   * Explicitly dismisses Up Next protection for `threadId` at `revision`.
   * Returns true when a stored record was updated.
   */
  dismiss(threadId: string, revision: number): boolean {
    const existing = this.get(threadId);
    if (!existing) return false;
    const nextDismissed = Math.max(existing.dismissedRevision ?? 0, revision);
    this.deps.db
      .prepare(
        `UPDATE ws_up_next_signals
            SET dismissed_revision = ?
          WHERE thread_id = ?`,
      )
      .run(nextDismissed, threadId);
    this.deps.onChange(threadId);
    return true;
  }

  onIdle(thread: SignalThread, lastAssistantText?: string | null): void {
    if (!this.eligible(thread)) return;
    const revision = revisionOf(thread);
    if (lastAssistantText !== undefined)
      this.lastText.set(thread.id, { revision, text: lastAssistantText });
    this.schedule(thread.id, DEBOUNCE_MS);
  }

  onActive(threadId: string): void {
    const timer = this.timers.get(threadId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(threadId);
    }
    this.rerun.delete(threadId);
    this.deferred.delete(threadId);
  }

  forget(threadId: string): void {
    this.forgotten.add(threadId);
    this.onActive(threadId);
    this.lastText.delete(threadId);
    this.failures.delete(threadId);
    this.deps.db
      .prepare("DELETE FROM ws_up_next_signals WHERE thread_id = ?")
      .run(threadId);
  }

  /** Queues recent eligible idle threads that do not yet have current signals. */
  catchUp(threads: readonly SignalThread[]): void {
    if (this.disposed || this.deps.enabled?.() === false) return;
    const now = this.now();
    const candidates = threads
      .filter(
        (thread) =>
          this.eligible(thread) &&
          now - revisionOf(thread) <= UP_NEXT_PROTECTION_STALE_AFTER_MS,
      )
      .sort((a, b) => revisionOf(b) - revisionOf(a))
      .slice(0, CATCH_UP_LIMIT);
    const existing = this.all();
    for (const thread of candidates) {
      const revision = revisionOf(thread);
      const current = existing[thread.id];
      if (current && current.revision >= revision) continue;
      if (this.retryBlocked(thread.id, revision, now)) continue;
      if (
        this.timers.has(thread.id) ||
        this.running.has(thread.id) ||
        this.waiting.includes(thread.id) ||
        this.deferred.has(thread.id)
      )
        continue;
      this.schedule(thread.id, 1_000);
    }
  }

  /** Re-queues threads previously deferred by a spend cap once lifted. */
  runDeferred(): void {
    if (this.disposed) return;
    const ids = [...this.deferred];
    this.deferred.clear();
    for (const threadId of ids) this.enqueue(threadId);
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.waiting.length = 0;
    this.deferred.clear();
  }

  private eligible(thread: SignalThread): boolean {
    if (this.disposed || this.forgotten.has(thread.id)) return false;
    if (this.deps.enabled?.() === false) return false;
    if (
      thread.isHidden ||
      (thread.visibility && thread.visibility !== "visible")
    )
      return false;
    if (
      thread.isArchived ||
      (thread.archivedAt !== undefined && thread.archivedAt !== null)
    )
      return false;
    if (thread.parentThreadId) return false;
    if (thread.status !== "idle") return false;
    return true;
  }

  private schedule(threadId: string, delayMs: number): void {
    if (this.disposed || this.forgotten.has(threadId)) return;
    const prev = this.timers.get(threadId);
    if (prev) clearTimeout(prev);
    this.timers.set(
      threadId,
      setTimeout(() => {
        this.timers.delete(threadId);
        this.enqueue(threadId);
      }, delayMs),
    );
  }

  private enqueue(threadId: string): void {
    if (this.disposed || this.forgotten.has(threadId)) return;
    if (this.running.has(threadId)) {
      this.rerun.add(threadId);
      return;
    }
    if (!this.waiting.includes(threadId)) this.waiting.push(threadId);
    this.drain();
  }

  private drain(): void {
    while (
      !this.disposed &&
      this.inFlight < CONCURRENCY &&
      this.waiting.length
    ) {
      const threadId = this.waiting.shift()!;
      if (this.forgotten.has(threadId) || this.running.has(threadId)) continue;
      this.inFlight++;
      this.running.add(threadId);
      void this.runOne(threadId).finally(() => {
        this.inFlight--;
        this.running.delete(threadId);
        if (this.rerun.delete(threadId)) this.enqueue(threadId);
        this.drain();
      });
    }
  }

  private async runOne(threadId: string): Promise<void> {
    let thread: Awaited<ReturnType<Sdk["threads"]["get"]>>;
    try {
      thread = await this.deps.sdk().threads.get({ threadId });
    } catch {
      return;
    }
    if (!this.eligible(thread)) return;
    const revision = revisionOf(thread);
    const reportInfo = this.deps.report(threadId);
    // Waiting threads never enter Up Next; skip classifying until they resume.
    if (reportInfo?.state === "waiting") return;
    const existing = this.get(threadId);
    if (existing && existing.revision >= revision) return;
    if (this.retryBlocked(threadId, revision, this.now())) return;

    const context = await this.readContext(thread, revision);
    if (this.disposed || this.forgotten.has(threadId)) return;
    if (!context.requests.length && !context.lastAssistantText && !reportInfo)
      return;

    const analysis = this.deps.analysis(threadId);
    const turnState = reportInfo?.state ?? analysis?.state ?? "complete";
    if (turnState === "waiting") return;

    const state = upNextSignalsState({
      title: displayTitle(thread),
      workstream: this.deps.workstream(threadId),
      turnState,
      requests: context.requests,
      goal: analysis?.goal ?? null,
      digest: analysis?.digest ?? null,
      lastAssistantText: context.lastAssistantText,
      report: reportInfo?.report ?? null,
      pullRequests: this.deps.pullRequests?.(threadId),
    });

    try {
      this.deps.usage.admit("up-next-signals");
    } catch (error) {
      if (error instanceof SpendCapError) {
        if (!this.disposed && !this.forgotten.has(threadId))
          this.deferred.add(threadId);
        return;
      }
      throw error;
    }

    const started = this.now();
    const stateJson = JSON.stringify(state);
    let usageStatus: UsageStatus = "failed";
    let usage: SystemOneResult["usage"] | null = null;
    let traceId: string | null = null;

    const recordTrace = async (
      status: TraceStatus,
      fields: {
        parsed?: UpNextSignalProbs;
        outcome?: unknown;
        error?: unknown;
      },
    ): Promise<string | null> => {
      if (!(await this.deps.record())) return null;
      try {
        return this.deps.traces.add(
          {
            at: started,
            kind: "up-next-signals",
            status,
            label: displayTitle(thread),
            model: UP_NEXT_SIGNAL_MODEL,
            durationMs: this.now() - started,
            replayOf: null,
            provider: PROVIDER,
            thinking: "none",
            system: "System One factual predicates",
            prompt: stateJson,
            input: boundedJson(state),
            response: fields.parsed ? JSON.stringify(fields.parsed) : null,
            reasoning: null,
            stopReason: status === "ok" ? "stop" : null,
            usage,
            parsed: fields.parsed ? boundedJson(fields.parsed) : null,
            summary: fields.parsed ? summarize(fields.parsed) : null,
            outcome:
              fields.outcome === undefined ? null : boundedJson(fields.outcome),
            error:
              fields.error === undefined
                ? null
                : fields.error instanceof Error
                  ? fields.error.message
                  : typeof fields.error === "string"
                    ? fields.error
                    : JSON.stringify(fields.error),
          },
          [{ kind: "thread", ref: threadId }],
        );
      } catch {
        return null;
      }
    };

    try {
      const response = await this.deps.classify({
        model: UP_NEXT_SIGNAL_MODEL,
        state,
        questions: UP_NEXT_PREDICATES,
        threadId,
      });
      usage = response.usage;
      if (response.parseError) {
        usageStatus = "invalid";
        traceId = await recordTrace("invalid", { error: response.parseError });
        this.recordFailure(threadId, revision);
        this.deps.log(
          `Up Next signals invalid for ${threadId}: ${response.parseError}`,
        );
        return;
      }
      const parsed = upNextSignalProbsSchema.safeParse(response.probabilities);
      if (!parsed.success) {
        usageStatus = "invalid";
        traceId = await recordTrace("invalid", { error: parsed.error });
        this.recordFailure(threadId, revision);
        return;
      }
      const probs = parsed.data;
      const tier = classifyUpNextSignals(probs);
      usageStatus = "ok";
      traceId = await recordTrace("ok", {
        parsed: probs,
        outcome: {
          tier,
          revision,
          ...(response.refused?.length ? { refused: response.refused } : {}),
        },
      });

      if (this.disposed || this.forgotten.has(threadId)) return;
      const stored: StoredUpNextSignals = {
        probs,
        revision,
        at: this.now(),
        model: UP_NEXT_SIGNAL_MODEL,
        traceId,
      };
      const info = this.deps.db
        .prepare(
          `INSERT INTO ws_up_next_signals (thread_id, revision, at, dismissed_revision, result)
           VALUES (?, ?, ?, NULL, ?)
           ON CONFLICT(thread_id) DO UPDATE SET
             revision = excluded.revision,
             at = excluded.at,
             result = excluded.result
           WHERE excluded.revision >= ws_up_next_signals.revision`,
        )
        .run(threadId, revision, stored.at, JSON.stringify(stored));
      this.failures.delete(threadId);
      if (info.changes > 0) this.deps.onChange(threadId);
    } catch (error) {
      traceId = await recordTrace("failed", { error });
      this.recordFailure(threadId, revision);
      this.deps.log(
        `Up Next signals failed for ${threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.recordUsage({
        at: started,
        source: "up-next-signals",
        path: "gateway",
        model: UP_NEXT_SIGNAL_MODEL,
        threadId,
        traceId,
        status: usageStatus,
        calls: 1,
        inputTokens: usage?.input ?? null,
        outputTokens: usage?.output ?? null,
        cost: usage?.cost ?? null,
        promptHash: promptHash(stateJson),
        promptChars: stateJson.length,
        durationMs: this.now() - started,
        replay: false,
      });
    }
  }

  private retryBlocked(
    threadId: string,
    revision: number,
    now: number,
  ): boolean {
    const failed = this.failures.get(threadId);
    if (!failed || failed.revision !== revision) return false;
    return (
      failed.count >= MAX_ATTEMPTS ||
      now - failed.at < RETRY_AFTER_MS * 2 ** (failed.count - 1)
    );
  }

  private recordFailure(threadId: string, revision: number): void {
    const previous = this.failures.get(threadId);
    this.failures.set(threadId, {
      revision,
      count: previous?.revision === revision ? previous.count + 1 : 1,
      at: this.now(),
    });
  }

  private recordUsage(entry: NewUsageEntry): void {
    try {
      this.deps.usage.record(entry);
    } catch (error) {
      this.deps.log(
        `Usage not recorded: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async readContext(
    thread: Awaited<ReturnType<Sdk["threads"]["get"]>>,
    revision: number,
  ): Promise<{
    requests: { text: string; initial: boolean }[];
    lastAssistantText: string | null;
  }> {
    const sdk = this.deps.sdk();
    const [history, first] = await Promise.all([
      sdk.threads.promptHistory({ threadId: thread.id, limit: "50" }),
      sdk.threads.events.list({
        threadId: thread.id,
        types: ["client/turn/requested"],
        order: "asc",
        limit: "4",
      }),
    ]);
    const firstRequest = openingOf(first) ?? "";
    const [clean, cleanFirst] = await Promise.all([
      withoutSubagentDeliveries(
        sdk,
        thread.id,
        history.map((prompt) => inputText(prompt.input)),
      ),
      withoutSubagentDeliveries(sdk, thread.id, [firstRequest]),
    ]);
    const opening = cleanFirst[0] ?? "";
    const recent = clean.filter(isSubstantiveRequest).slice(0, 6).reverse();
    const substantiveOpening = isSubstantiveRequest(opening) ? opening : "";
    const requests = [
      ...(substantiveOpening && !recent.includes(substantiveOpening)
        ? [{ text: substantiveOpening, initial: true }]
        : []),
      ...recent.map((text) => ({ text, initial: text === substantiveOpening })),
    ];
    const cached = this.lastText.get(thread.id);
    let lastAssistantText =
      cached && cached.revision === revision ? cached.text : null;
    if (lastAssistantText === null) {
      lastAssistantText = (await sdk.threads.output({ threadId: thread.id }))
        .output;
    }
    return { requests, lastAssistantText };
  }
}
