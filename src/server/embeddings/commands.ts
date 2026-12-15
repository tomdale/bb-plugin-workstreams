/**
 * `bb workstreams related` and `bb workstreams search`: semantic + structural
 * thread discovery over Workstreams' `ws_analysis` embeddings.
 */
import {
  PluginCliError,
  cliCommand,
  type PluginCliCommand,
} from "@get-bb/plugin-sdk";
import {
  DEFAULT_RELATED_ARCHIVED_DAYS,
  DEFAULT_RELATED_LIMIT,
  DEFAULT_RELATED_MIN_SCORE,
  DEFAULT_SEARCH_MIN_SCORE,
  MAX_RELATED_LIMIT,
  type ThreadSearchMatch,
  type ThreadSearchResult,
} from "../../domain/threadEmbeddings.ts";
import { SpendCapError } from "../spendGuard.ts";
import type { WorkstreamStore } from "../workstreams.ts";
import type { ThreadEmbeddingService, ThreadSearchScope } from "./service.ts";

export type EmbeddingCommandDeps = {
  readonly embeddings: ThreadEmbeddingService;
  readonly workstreams: WorkstreamStore;
  readonly reconcile: () => Promise<unknown>;
};

function resolveWorkstreamId(
  workstreams: WorkstreamStore,
  raw: string | undefined,
): string | null {
  if (!raw) return null;
  const needle = raw.trim();
  const list = workstreams.list();
  const byId = list.find((w) => w.id === needle);
  if (byId) return byId.id;
  const lowered = needle.toLowerCase();
  const byName = list.find((w) => w.name.toLowerCase() === lowered);
  if (byName) return byName.id;
  const byAlias = list.find((w) =>
    w.aliases.some((alias) => alias.toLowerCase() === lowered),
  );
  if (byAlias) return byAlias.id;
  throw new PluginCliError(`Workstream not found: ${raw}`, {
    code: "workstream_not_found",
    hint: "Run `bb workstreams list` to see available workstreams.",
  });
}

function parseMinScore(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < -1 || parsed > 2) {
    throw new PluginCliError(
      `Invalid --min-score "${raw}": expected a number between -1 and 2.`,
      { code: "invalid_min_score" },
    );
  }
  return parsed;
}

function formatDate(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "unknown";
  return new Date(ms).toISOString().slice(0, 10);
}

function formatMatch(match: ThreadSearchMatch): string {
  const state =
    match.archivedAt !== null
      ? `archived ${formatDate(match.archivedAt)}`
      : (match.status ?? "active");
  const meta = [
    state,
    match.workstream,
    match.branchName ? `branch ${match.branchName}` : null,
    match.signals.length > 0 ? match.signals.join(", ") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const summary = match.digest || match.goal || match.recap || "";
  const clipped = summary.length <= 160 ? summary : `${summary.slice(0, 159)}…`;
  const head = `- @thread:${match.threadId}  ${match.title}  [${match.score.toFixed(2)}] (${meta})`;
  return clipped ? `${head}\n  ${clipped}` : head;
}

function formatTextResult(result: ThreadSearchResult): string {
  const lines: string[] = [];
  const header =
    result.query.kind === "thread"
      ? `Related to @thread:${result.query.threadId}`
      : `Search: "${result.query.text}"`;
  lines.push(
    `${header} (index: ${result.index.embedded}/${result.index.totalAnalyzed} embedded, ${result.index.model})`,
  );

  if (result.active.length === 0 && result.archived.length === 0) {
    lines.push("No matching threads.");
    return lines.join("\n");
  }

  if (result.active.length > 0) {
    lines.push("");
    lines.push(`Active (${result.active.length}):`);
    for (const match of result.active) lines.push(formatMatch(match));
  }

  if (result.archived.length > 0) {
    lines.push("");
    lines.push(`Archived (${result.archived.length}):`);
    for (const match of result.archived) lines.push(formatMatch(match));
  }

  return lines.join("\n");
}

function wrapSpendError(error: unknown): never {
  if (error instanceof SpendCapError) {
    throw new PluginCliError(error.message, {
      code: "spend_cap_paused",
      hint: "Run `bb workstreams usage resume` to lift the pause.",
    });
  }
  throw error;
}

export function embeddingCommands(
  deps: EmbeddingCommandDeps,
): Record<string, PluginCliCommand> {
  return {
    related: cliCommand({
      summary:
        "Find active and archived threads semantically and structurally related to a thread",
      positionals: [
        {
          name: "thread",
          description: "Thread ID (defaults to the current thread)",
          required: false,
        },
      ],
      options: {
        limit: {
          type: "integer",
          min: 1,
          max: MAX_RELATED_LIMIT,
          default: DEFAULT_RELATED_LIMIT,
          description: `Maximum matches per bucket (1–${MAX_RELATED_LIMIT}, default ${DEFAULT_RELATED_LIMIT})`,
        },
        scope: {
          type: "enum",
          values: ["all", "active", "archived"] as const,
          default: "all",
          description: "Which threads to return: all, active, or archived",
        },
        "archived-days": {
          type: "integer",
          min: 0,
          max: 3650,
          default: DEFAULT_RELATED_ARCHIVED_DAYS,
          description: `Days back for archived threads (default ${DEFAULT_RELATED_ARCHIVED_DAYS}; 0 = unlimited; direct links always included)`,
        },
        project: {
          type: "string",
          description: "Filter results to one BB project ID",
        },
        workstream: {
          type: "string",
          description: "Filter results to one workstream name or ID",
        },
        "min-score": {
          type: "string",
          description: `Minimum combined similarity score (default ${DEFAULT_RELATED_MIN_SCORE})`,
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }, ctx) {
        const threadId = positionals.thread?.trim() || ctx.threadId?.trim();
        if (!threadId) {
          throw new PluginCliError("A thread ID is required.", {
            code: "missing_thread",
            hint: "Pass a thread ID (`bb workstreams related <thread-id>`) or run inside a BB thread.",
          });
        }
        await deps.reconcile();
        const workstreamId = resolveWorkstreamId(
          deps.workstreams,
          options.workstream,
        );
        const minScore = parseMinScore(
          options["min-score"],
          DEFAULT_RELATED_MIN_SCORE,
        );
        let result: ThreadSearchResult;
        try {
          result = await deps.embeddings.related(threadId, {
            limit: options.limit,
            scope: options.scope as ThreadSearchScope,
            archivedDays: options["archived-days"],
            projectId: options.project ?? null,
            workstreamId,
            minScore,
            signal: ctx.signal,
          });
        } catch (error) {
          wrapSpendError(error);
        }
        return {
          exitCode: 0,
          stdout: options.json
            ? JSON.stringify(result, null, 2)
            : formatTextResult(result),
        };
      },
    }),

    search: cliCommand({
      summary:
        "Search active and archived threads semantically by freeform topic or concept",
      positionals: [
        {
          name: "query",
          description: "Freeform topic, symptom, or concept to search for",
          required: true,
        },
      ],
      options: {
        limit: {
          type: "integer",
          min: 1,
          max: MAX_RELATED_LIMIT,
          default: DEFAULT_RELATED_LIMIT,
          description: `Maximum matches per bucket (1–${MAX_RELATED_LIMIT}, default ${DEFAULT_RELATED_LIMIT})`,
        },
        scope: {
          type: "enum",
          values: ["all", "active", "archived"] as const,
          default: "all",
          description: "Which threads to return: all, active, or archived",
        },
        "archived-days": {
          type: "integer",
          min: 0,
          max: 3650,
          default: 0,
          description: "Days back for archived threads (default 0 = unlimited)",
        },
        project: {
          type: "string",
          description: "Filter results to one BB project ID",
        },
        workstream: {
          type: "string",
          description: "Filter results to one workstream name or ID",
        },
        "min-score": {
          type: "string",
          description: `Minimum combined similarity score (default ${DEFAULT_SEARCH_MIN_SCORE})`,
        },
        json: { type: "boolean", description: "Print JSON" },
      },
      async run({ positionals, options }, ctx) {
        const query = positionals.query.trim();
        if (!query) {
          throw new PluginCliError("Search query must not be empty.", {
            code: "empty_query",
          });
        }
        await deps.reconcile();
        const workstreamId = resolveWorkstreamId(
          deps.workstreams,
          options.workstream,
        );
        const minScore = parseMinScore(
          options["min-score"],
          DEFAULT_SEARCH_MIN_SCORE,
        );
        let result: ThreadSearchResult;
        try {
          result = await deps.embeddings.search(query, {
            limit: options.limit,
            scope: options.scope as ThreadSearchScope,
            archivedDays: options["archived-days"],
            projectId: options.project ?? null,
            workstreamId,
            minScore,
            signal: ctx.signal,
          });
        } catch (error) {
          wrapSpendError(error);
        }
        return {
          exitCode: 0,
          stdout: options.json
            ? JSON.stringify(result, null, 2)
            : formatTextResult(result),
        };
      },
    }),
  };
}
