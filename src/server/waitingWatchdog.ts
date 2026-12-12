/**
 * Server-side waiting watchdog runner: reads awaited agent threads through the
 * BB SDK, runs the cheap isolated health judge when agents are actively
 * working, and inspects tracked pull requests for CI/merge waiting recaps.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { excerpt } from "../domain/analysis.ts";
import type { ModelChoice } from "../domain/prefs.ts";
import type { TrackedPullRequest } from "../domain/pullRequests.ts";
import type { Recap } from "../domain/recap.ts";
import {
  assessAwaitedAgents,
  assessTrackedPullRequests,
  clampWatchdogDelaySeconds,
  matchWaitingPullRequests,
  type WatchdogAgentSnapshot,
  type WatchdogInFlightItem,
} from "../domain/waitingWatchdog.ts";
import type { Inference } from "./model.ts";
import { SpendCapError } from "./spendGuard.ts";

export type WatchdogOutcome =
  | { readonly action: "wake"; readonly reason: string }
  | {
      readonly action: "defer";
      readonly delaySeconds: number;
      readonly reason: string;
    };

export type WatchdogPrOutcome =
  { readonly matched: false } | ({ readonly matched: true } & WatchdogOutcome);

export interface WaitingWatchdogService {
  checkAgents(input: {
    threadId: string;
    recap: Recap;
    checkNumber: number;
    signal: AbortSignal;
  }): Promise<WatchdogOutcome>;
  checkPullRequests(input: {
    threadId: string;
    recap: Recap;
    refresh: boolean;
    signal: AbortSignal;
  }): Promise<WatchdogPrOutcome>;
}

const EVENT_WINDOW = "40";
const JUDGE_TIMEOUT_MS = 20_000;
const OUTPUT_TAIL_CHARS = 400;
const SUBAGENTS_RPC_TIMEOUT_MS = 2_000;

const subagentsBatchStateSchema = z.object({
  runs: z.array(
    z.object({
      threadId: z.string().nullable(),
      status: z.string(),
      control: z.string().optional(),
      batchId: z.string().nullable().optional(),
    }),
  ),
  batches: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().optional(),
        state: z.string(),
        members: z
          .array(
            z.object({
              id: z.string(),
              threadId: z.string().nullable(),
              status: z.string(),
              control: z.string(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

const SETTLED_SUBAGENT_STATUSES = new Set([
  "completed",
  "failed",
  "killed",
  "timed-out",
]);

type RawEvent = {
  type: string;
  createdAt?: number;
  data?: unknown;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

function describeCompletedItem(item: Record<string, unknown>): string | null {
  const type = asString(item.type);
  switch (type) {
    case "toolCall": {
      const tool = asString(item.tool) ?? "tool";
      const status = asString(item.status) ?? "completed";
      const result = status === "failed" ? asString(item.result) : null;
      return result
        ? `tool ${tool} (${status}: ${excerpt(result, 80)})`
        : `tool ${tool} (${status})`;
    }
    case "commandExecution": {
      const cmd = asString(item.command) ?? "command";
      const exit =
        typeof item.exitCode === "number" ? ` exit=${item.exitCode}` : "";
      const status = asString(item.status);
      return `bash "${excerpt(cmd, 80)}"${exit || (status ? ` (${status})` : "")}`;
    }
    case "fileRead": {
      const path = asString(item.path) ?? "file";
      return `read ${excerpt(path, 80)}`;
    }
    case "fileChange": {
      const path = asString(item.path) ?? "file";
      return `edit ${excerpt(path, 80)}`;
    }
    case "agentMessage": {
      const text = asString(item.text);
      return text ? `message: ${excerpt(text, 100)}` : null;
    }
    case "contextCompaction":
      return "context compaction";
    default:
      return null;
  }
}

function failureText(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  const obj = asRecord(value);
  if (!obj) return null;
  return (
    asString(obj.message) ?? asString(obj.reason) ?? asString(obj.code) ?? null
  );
}

/**
 * Extracts a compact liveness snapshot from one awaited thread and its newest
 * events (passed newest-first from `sdk.threads.events.list`).
 */
export function buildAgentSnapshot(
  agent: { threadId: string; task: string },
  thread: {
    status: string;
    archivedAt?: number | null;
    deletedAt?: number | null;
    createdAt?: number;
    updatedAt?: number;
    hasPendingInteraction?: boolean;
    runtime?: { displayStatus?: string; failure?: unknown } | null;
  },
  newestFirstEvents: readonly RawEvent[],
  now: number,
): WatchdogAgentSnapshot {
  const chronological = [...newestFirstEvents].reverse();
  let lastTurnStartIndex = -1;
  let lastTurnStartAt: number | null = null;
  let lastTurnStatus: string | null = null;
  let lastEventAt: number | null = null;
  let eventPendingInteraction = false;
  let eventFailure: string | null = null;

  for (let i = 0; i < chronological.length; i++) {
    const ev = chronological[i]!;
    if (typeof ev.createdAt === "number") lastEventAt = ev.createdAt;
    const data = asRecord(ev.data);
    if (ev.type === "turn/started") {
      lastTurnStartIndex = i;
      lastTurnStartAt = typeof ev.createdAt === "number" ? ev.createdAt : null;
      lastTurnStatus = null;
      eventFailure = null;
    } else if (ev.type === "turn/completed") {
      lastTurnStatus = asString(data?.status);
    } else if (
      ev.type === "system/interaction/lifecycle" ||
      ev.type === "system/userQuestion/lifecycle"
    ) {
      const interaction = asRecord(data?.interaction) ?? data;
      const status = asString(interaction?.status);
      if (status === "pending") eventPendingInteraction = true;
      else if (status) eventPendingInteraction = false;
    } else if (ev.type === "provider/error" || ev.type === "system/error") {
      eventFailure =
        failureText(data?.error) ?? failureText(data) ?? eventFailure;
    }
  }

  const scope =
    lastTurnStartIndex >= 0
      ? chronological.slice(lastTurnStartIndex)
      : chronological;

  const startedItems = new Map<
    string,
    { kind: "command" | "tool"; name: string; at: number }
  >();
  const completedIds = new Set<string>();
  const outputChunks = new Map<string, string>();
  const recentActivity: string[] = [];

  for (const ev of scope) {
    const data = asRecord(ev.data);
    if (ev.type === "item/started") {
      const item = asRecord(data?.item);
      const id = asString(item?.id);
      const type = asString(item?.type);
      if (id && (type === "commandExecution" || type === "toolCall")) {
        const name =
          type === "commandExecution"
            ? (asString(item?.command) ?? "command")
            : (asString(item?.tool) ?? "tool");
        startedItems.set(id, {
          kind: type === "commandExecution" ? "command" : "tool",
          name,
          at: typeof ev.createdAt === "number" ? ev.createdAt : now,
        });
      }
    } else if (ev.type === "item/completed") {
      const item = asRecord(data?.item);
      const id = asString(item?.id);
      if (id) completedIds.add(id);
      if (item) {
        const line = describeCompletedItem(item);
        if (line) recentActivity.push(line);
      }
    } else if (ev.type === "item/commandExecution/outputDelta") {
      const id = asString(data?.itemId);
      const delta = typeof data?.delta === "string" ? data.delta : null;
      if (id && delta) {
        const combined = (outputChunks.get(id) ?? "") + delta;
        outputChunks.set(
          id,
          combined.length > OUTPUT_TAIL_CHARS * 2
            ? combined.slice(-OUTPUT_TAIL_CHARS * 2)
            : combined,
        );
      }
    }
  }

  let inFlight: WatchdogInFlightItem | null = null;
  for (const [id, started] of startedItems) {
    if (completedIds.has(id)) continue;
    const rawTail = outputChunks.get(id)?.trim() ?? null;
    inFlight = {
      kind: started.kind,
      name: started.name,
      elapsedSeconds: Math.max(0, Math.round((now - started.at) / 1000)),
      outputTail: rawTail ? rawTail.slice(-OUTPUT_TAIL_CHARS) : null,
    };
  }

  const effectiveLastEvent =
    lastEventAt ?? thread.updatedAt ?? thread.createdAt ?? null;
  const startedReference = lastTurnStartAt ?? thread.createdAt ?? now;
  const runtimeFailure = failureText(thread.runtime?.failure);

  return {
    threadId: agent.threadId,
    task: agent.task,
    status: thread.status,
    available: true,
    archived: Boolean(thread.archivedAt || thread.deletedAt),
    hasPendingInteraction: Boolean(
      thread.hasPendingInteraction || eventPendingInteraction,
    ),
    failure: runtimeFailure ?? eventFailure,
    lastTurnStatus,
    elapsedSeconds: Math.max(0, Math.round((now - startedReference) / 1000)),
    secondsSinceLastEvent:
      effectiveLastEvent === null
        ? null
        : Math.max(0, Math.round((now - effectiveLastEvent) / 1000)),
    inFlight,
    recentActivity: recentActivity.slice(-10),
  };
}

export class WaitingWatchdog implements WaitingWatchdogService {
  constructor(
    private readonly deps: {
      sdk: () => BbPluginApi["sdk"];
      inference: Inference;
      model: () => Promise<ModelChoice>;
      pullRequests: () => {
        list(): TrackedPullRequest[];
        refresh(id: string): Promise<TrackedPullRequest | null>;
      };
      log?: (message: string) => void;
      now?: () => number;
    },
  ) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  async checkAgents(input: {
    threadId: string;
    recap: Recap;
    checkNumber: number;
    signal: AbortSignal;
  }): Promise<WatchdogOutcome> {
    const { threadId, recap, checkNumber, signal } = input;
    const agents = recap.waitingAgents ?? [];
    const timeoutSeconds = recap.timeout ?? 300;
    const now = this.now();
    const sdk = this.deps.sdk();

    const batchStateByThread = new Map<string, "open" | "ready">();
    const inspectedAgents = [...agents];
    const inspectedThreadIds = new Set(agents.map((agent) => agent.threadId));

    if (agents.length > 0) {
      try {
        const listed = await sdk.plugins.callRpc({
          pluginId: "subagents",
          method: "list",
          input: { threadId },
          outputSchema: subagentsBatchStateSchema,
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(SUBAGENTS_RPC_TIMEOUT_MS),
          ]),
        });
        const batchesById = new Map(
          (listed.batches ?? []).map((batch) => [batch.id, batch]),
        );
        const matchedBatchIds = new Set<string>();

        const isSettledMember = (member: {
          status: string;
          control?: string;
        }) =>
          member.control === "user" ||
          member.control === "returned" ||
          SETTLED_SUBAGENT_STATUSES.has(member.status);

        // Prefer full `batch.members` (which includes detached members omitted from `runs` and newly started queued members).
        for (const batch of listed.batches ?? []) {
          if (batch.state !== "open" && batch.state !== "ready") continue;
          const members = batch.members ?? [];
          if (
            members.some(
              (m) => m.threadId !== null && inspectedThreadIds.has(m.threadId),
            )
          ) {
            matchedBatchIds.add(batch.id);
          }
          for (const member of members) {
            if (!member.threadId) continue;
            if (isSettledMember(member)) {
              batchStateByThread.set(member.threadId, batch.state);
            }
          }
        }

        // Backward-compatible fallback for older Subagents builds without `batch.members`.
        for (const run of listed.runs) {
          if (!run.threadId || !run.batchId) continue;
          const batch = batchesById.get(run.batchId);
          if (!batch || (batch.state !== "open" && batch.state !== "ready"))
            continue;
          if (inspectedThreadIds.has(run.threadId))
            matchedBatchIds.add(batch.id);
          if (isSettledMember(run)) {
            batchStateByThread.set(run.threadId, batch.state);
          }
        }

        // Expand any matched open batch to its currently active members (catching queued members that started after the recap).
        for (const batchId of matchedBatchIds) {
          const batch = batchesById.get(batchId);
          if (!batch || batch.state !== "open") continue;
          for (const member of batch.members ?? []) {
            if (
              !member.threadId ||
              inspectedThreadIds.has(member.threadId) ||
              isSettledMember(member) ||
              member.status === "queued"
            ) {
              continue;
            }
            inspectedThreadIds.add(member.threadId);
            inspectedAgents.push({
              threadId: member.threadId,
              task: batch.title
                ? `Batch "${batch.title}" member ${member.id}`
                : `Batch member ${member.id}`,
            });
          }
        }
      } catch {
        // Subagents unavailable or older build without batches; proceed normally.
      }
    }

    const snapshots = await Promise.all(
      inspectedAgents.map(async (agent): Promise<WatchdogAgentSnapshot> => {
        const batchState = batchStateByThread.get(agent.threadId);
        const batchFlags = batchState
          ? {
              awaitingBatch: true as const,
              batchReady: batchState === "ready",
            }
          : {};
        try {
          const [thread, events] = await Promise.all([
            sdk.threads.get({ threadId: agent.threadId, signal }),
            sdk.threads.events
              .list({
                threadId: agent.threadId,
                order: "desc",
                limit: EVENT_WINDOW,
                signal,
              })
              .catch(() => []),
          ]);
          return {
            ...buildAgentSnapshot(
              agent,
              thread as Parameters<typeof buildAgentSnapshot>[1],
              events as readonly RawEvent[],
              now,
            ),
            ...batchFlags,
          };
        } catch (error) {
          if (signal.aborted) throw error;
          return {
            threadId: agent.threadId,
            task: agent.task,
            status: "unknown",
            available: false,
            archived: false,
            hasPendingInteraction: false,
            failure: null,
            lastTurnStatus: null,
            elapsedSeconds: 0,
            secondsSinceLastEvent: null,
            inFlight: null,
            recentActivity: [],
            ...batchFlags,
          };
        }
      }),
    );

    const assessed = assessAwaitedAgents(snapshots, { timeoutSeconds });
    if (assessed.action === "wake") return assessed;
    if (assessed.action === "defer") return assessed;

    const activeSnapshots = snapshots.filter((agent) => !agent.awaitingBatch);
    try {
      const { value } = await this.deps.inference.run(
        "waiting-watchdog",
        {
          headline: recap.headline,
          timeoutSeconds,
          checkNumber,
          agents: activeSnapshots,
        },
        {
          model: await this.deps.model(),
          threadId,
          links: [{ kind: "thread", ref: threadId }],
          signal,
          timeoutMs: JUDGE_TIMEOUT_MS,
        },
      );
      if (value.verdict === "healthy") {
        return {
          action: "defer",
          delaySeconds: clampWatchdogDelaySeconds(
            value.nextCheckSeconds,
            timeoutSeconds,
          ),
          reason: value.reason,
        };
      }
      return { action: "wake", reason: value.reason };
    } catch (error) {
      if (error instanceof SpendCapError || signal.aborted) throw error;
      this.deps.log?.(
        `Waiting watchdog judge failed for ${threadId}: ${String(error)}`,
      );
      return {
        action: "wake",
        reason:
          "Watchdog health check could not complete; waking parent to verify awaited agents.",
      };
    }
  }

  async checkPullRequests(input: {
    threadId: string;
    recap: Recap;
    refresh: boolean;
    signal: AbortSignal;
  }): Promise<WatchdogPrOutcome> {
    const { threadId, recap, refresh, signal } = input;
    const tracker = this.deps.pullRequests();
    const matched = matchWaitingPullRequests(
      recap.headline,
      threadId,
      tracker.list(),
    );
    if (!matched.length) return { matched: false };

    let current = matched;
    if (refresh) {
      current = await Promise.all(
        matched.map(async (pr) => {
          if (signal.aborted || pr.status === "merged") return pr;
          try {
            return (await tracker.refresh(pr.id)) ?? pr;
          } catch (error) {
            return {
              ...pr,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        }),
      );
    }

    const assessed = assessTrackedPullRequests(current);
    if (assessed.action === "wake")
      return { matched: true, action: "wake", reason: assessed.reason };

    const timeoutSeconds = recap.timeout ?? 300;
    return {
      matched: true,
      action: "defer",
      delaySeconds: clampWatchdogDelaySeconds(timeoutSeconds, timeoutSeconds),
      reason: assessed.reason,
    };
  }
}
