/**
 * Background semantic thread indexer and query service for Workstreams.
 *
 * Embeds each analyzed thread's DocA summary (`title`, `goal`, `digest` or
 * fallback `recap`, and linked PRs) in batches of up to 64 via AI Gateway,
 * auto-backfilling existing `ws_analysis` rows newest-first on startup. Every
 * remote call passes through `UsageGate.admit` and `UsageGate.record` and
 * defers cleanly on `SpendCapError` until `SpendGuard.onLift` calls
 * `runDeferred`.
 */
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createHash } from "node:crypto";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import {
  SIMILAR_THREADS_ARCHIVED_DAYS,
  SIMILAR_THREADS_MAX,
  SIMILAR_THREADS_MIN_SEMANTIC_SCORE,
  SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX,
  rankSimilarThreads,
  shouldPromoteArchivedSimilarThread,
  type SimilarThreadCandidate,
  type SimilarThreadDebugMatch,
  type SimilarThreadItem,
  type SimilarThreadsDebugSnapshot,
  type ThreadEmbeddingStatus,
} from "../../domain/similarThreads.ts";
import {
  DEFAULT_RELATED_ARCHIVED_DAYS,
  DEFAULT_RELATED_LIMIT,
  DEFAULT_RELATED_MIN_SCORE,
  DEFAULT_SEARCH_MIN_SCORE,
  MAX_RELATED_LIMIT,
  THREAD_EMBEDDING_BATCH_SIZE,
  THREAD_EMBEDDING_DIMENSIONS,
  THREAD_EMBEDDING_MAX_FILES,
  THREAD_EMBEDDING_MODEL,
  analysisToEmbeddingInput,
  buildThreadEmbeddingText,
  dotProduct,
  extractThreadMentions,
  normalizeRepoRelativePath,
  normalizeVector,
  rankRelatedThreads,
  rankSearchThreads,
  type ThreadCandidateSignals,
  type ThreadEmbeddingPullRequest,
  type ThreadMatchPullRequest,
  type ThreadSearchIndexSummary,
  type ThreadSearchMatch,
  type ThreadSearchResult,
} from "../../domain/threadEmbeddings.ts";
import {
  expandWorkstreamFilter,
  scoreLexicalMatch,
  type ThreadSearchHit,
  type ThreadSearchMatchKind,
  type ThreadSearchMode,
  type ThreadSearchNotice,
  type ThreadSearchResponse,
} from "../../domain/threadSearch.ts";
import type { UsageStatus } from "../../domain/usage.ts";
import type { Database } from "../db.ts";
import type { EmbeddingsResult } from "../inference/gateway.ts";
import type { InventoryThread } from "../inventory.ts";
import { inputText } from "../requests.ts";
import { SpendCapError } from "../spendGuard.ts";
import { promptHash, type UsageGate } from "../usage.ts";
import { ThreadEmbeddingStore, type StoredThreadSignals } from "./store.ts";

type Sdk = BbPluginApi["sdk"];

export const EMBEDDING_DEBOUNCE_MS = 10_000;
export const EMBEDDING_BACKFILL_DELAY_MS = 2_000;
const SIGNAL_HYDRATE_SHORTLIST = 24;
const SIGNAL_HYDRATE_CONCURRENCY = 4;
const HYDRATE_OVERSAMPLE = 3;
const QUERY_VECTOR_CACHE_SIZE = 32;

export type EmbedCall = (request: {
  model: string;
  inputs: readonly string[];
  dimensions: number;
  signal?: AbortSignal;
}) => Promise<EmbeddingsResult>;

export type ThreadSearchScope = "all" | "active" | "archived";

export type RelatedQueryOptions = {
  readonly limit?: number;
  readonly scope?: ThreadSearchScope;
  /** Days back for archived threads; `0` disables the age cutoff. */
  readonly archivedDays?: number;
  readonly projectId?: string | null;
  readonly workstreamId?: string | null;
  readonly minScore?: number;
  readonly signal?: AbortSignal;
};

export type TextSearchOptions = {
  readonly limit?: number;
  readonly scope?: ThreadSearchScope;
  /** Days back for archived threads; `0` disables the age cutoff (default for text search). */
  readonly archivedDays?: number;
  readonly projectId?: string | null;
  readonly workstreamId?: string | null;
  readonly minScore?: number;
  readonly signal?: AbortSignal;
};

type AnalysisRow = {
  thread_id: string;
  revision: number;
  at: number;
  result: string;
  seen_title: string | null;
  seen_parent_id: string | null;
  workstream_id: string | null;
  workstream_name: string | null;
};

type PrJoinRow = {
  thread_id: string;
  url: string;
  data: string;
};

type ParsedThreadRow = {
  readonly threadId: string;
  readonly revision: number;
  readonly at: number;
  readonly analysis: StoredAnalysis;
  readonly title: string;
  readonly seenParentId: string | null;
  readonly workstreamId: string | null;
  readonly workstreamName: string | null;
  readonly pullRequests: readonly ThreadEmbeddingPullRequest[];
  readonly docText: string | null;
  readonly contentHash: string | null;
};

type LiveThreadMeta = {
  readonly title: string | null;
  readonly status: string | null;
  readonly projectId: string | null;
  readonly parentThreadId: string | null;
  readonly branchName: string | null;
  readonly updatedAt: number | null;
  readonly archivedAt: number | null;
  readonly visibility: string | null;
  readonly originKind: string | null;
  readonly originPluginId: string | null;
};

type LooseEvent = {
  type?: string;
  data?: {
    input?: unknown;
    item?: {
      type?: string;
      changes?: Array<{ path?: unknown }>;
    };
  };
};

function parseAnalysis(json: string): StoredAnalysis | null {
  try {
    const parsed = JSON.parse(json) as StoredAnalysis;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function parsePullRequest(
  url: string,
  dataJson: string,
): ThreadEmbeddingPullRequest {
  try {
    const parsed = JSON.parse(dataJson) as {
      repository?: string;
      number?: number;
      title?: string;
      headBranch?: string;
      state?: string;
    };
    const ref =
      typeof parsed.repository === "string" && typeof parsed.number === "number"
        ? `${parsed.repository}#${parsed.number}`
        : null;
    return {
      url,
      ref,
      title: typeof parsed.title === "string" ? parsed.title : null,
      headBranch:
        typeof parsed.headBranch === "string" ? parsed.headBranch : null,
      state: typeof parsed.state === "string" ? parsed.state : null,
    };
  } catch {
    return { url, ref: null, title: null, headBranch: null, state: null };
  }
}

function hashContent(model: string, dimensions: number, text: string): string {
  return createHash("sha256")
    .update(`${model}\0${dimensions}\0${text}`)
    .digest("hex")
    .slice(0, 32);
}

function isExcludedThread(meta: LiveThreadMeta): boolean {
  return (
    meta.visibility === "hidden" ||
    (meta.originKind === "fork" && meta.originPluginId === "side-chat")
  );
}

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value))
    return DEFAULT_RELATED_LIMIT;
  return Math.max(1, Math.min(MAX_RELATED_LIMIT, Math.floor(value)));
}

function toMatchPullRequests(
  prs: readonly ThreadEmbeddingPullRequest[],
): ThreadMatchPullRequest[] {
  return prs.map((pr) => ({
    url: pr.url,
    ref: pr.ref ?? null,
    title: pr.title ?? null,
    state: pr.state ?? null,
  }));
}

export class ThreadEmbeddingService {
  readonly store: ThreadEmbeddingStore;
  readonly model: string;
  readonly dimensions: number;

  private readonly dirty = new Set<string>();
  private readonly deferred = new Set<string>();
  private readonly forgotten = new Set<string>();
  private readonly queryVectorCache = new Map<string, Float32Array>();
  private dirtyTimer: ReturnType<typeof setTimeout> | null = null;
  private backfillTimer: ReturnType<typeof setTimeout> | null = null;
  private backfillRunning: Promise<number> | null = null;
  private backfillDeferred = false;
  private flushing: Promise<void> | null = null;
  private readonly controller = new AbortController();
  private disposed = false;

  constructor(
    private readonly deps: {
      sdk: () => Sdk;
      db: Database;
      embed: EmbedCall;
      usage: UsageGate;
      activeThreads: () => readonly InventoryThread[];
      onChange?: (threadIds?: readonly string[]) => void;
      log: (message: string) => void;
      model?: string;
      dimensions?: number;
      backfillDelayMs?: number;
      now?: () => number;
    },
  ) {
    this.model = deps.model ?? THREAD_EMBEDDING_MODEL;
    this.dimensions = deps.dimensions ?? THREAD_EMBEDDING_DIMENSIONS;
    this.store = new ThreadEmbeddingStore(deps.db, this.model, this.dimensions);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  dispose(): void {
    this.disposed = true;
    this.controller.abort();
    if (this.dirtyTimer) {
      clearTimeout(this.dirtyTimer);
      this.dirtyTimer = null;
    }
    if (this.backfillTimer) {
      clearTimeout(this.backfillTimer);
      this.backfillTimer = null;
    }
    this.dirty.clear();
    this.deferred.clear();
  }

  /** Removes a deleted thread from the embedding index and pending queues. */
  forget(threadId: string): void {
    this.forgotten.add(threadId);
    this.dirty.delete(threadId);
    this.deferred.delete(threadId);
    this.store.forget(threadId);
    this.deps.onChange?.([threadId]);
  }

  /** Schedules an incremental embedding update after a thread's analysis or PR links change. */
  onAnalysis(threadId: string): void {
    if (this.disposed) return;
    this.forgotten.delete(threadId);
    this.dirty.add(threadId);
    this.scheduleDirtyFlush();
  }

  /** Schedules background newest-first backfill of unembedded `ws_analysis` rows. */
  scheduleBackfill(
    delayMs = this.deps.backfillDelayMs ?? EMBEDDING_BACKFILL_DELAY_MS,
  ): void {
    if (this.disposed || this.backfillTimer || this.backfillRunning) return;
    this.backfillTimer = setTimeout(() => {
      this.backfillTimer = null;
      void this.backfillNow().catch((error: unknown) => {
        if (!this.disposed) {
          this.deps.log(
            `Thread embedding backfill failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      });
    }, delayMs);
  }

  /** Resumes incremental updates and backfill deferred by a spend pause. */
  runDeferred(): void {
    if (this.disposed) return;
    if (this.deferred.size > 0) {
      for (const id of this.deferred) this.dirty.add(id);
      this.deferred.clear();
      this.scheduleDirtyFlush(0);
    }
    if (this.backfillDeferred) {
      this.backfillDeferred = false;
      this.scheduleBackfill(0);
    }
  }

  private scheduleDirtyFlush(delayMs = EMBEDDING_DEBOUNCE_MS): void {
    if (this.disposed) return;
    if (this.dirtyTimer) clearTimeout(this.dirtyTimer);
    this.dirtyTimer = setTimeout(() => {
      this.dirtyTimer = null;
      void this.flushDirty().catch((error: unknown) => {
        if (!this.disposed) {
          this.deps.log(
            `Thread embedding update failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      });
    }, delayMs);
  }

  /** Flushes queued incremental updates immediately (also useful in tests). */
  async flushDirty(): Promise<void> {
    if (this.disposed) return;
    if (this.flushing) {
      await this.flushing;
      if (this.dirty.size === 0 || this.disposed) return;
    }
    const ids = [...this.dirty];
    this.dirty.clear();
    if (ids.length === 0) return;

    const work = (async () => {
      const rows = this.loadAnalysisRows(ids);
      const pending = rows.filter(
        (row) =>
          !this.forgotten.has(row.threadId) &&
          row.docText !== null &&
          row.contentHash !== null &&
          !this.store.hasCurrent(row.threadId, row.contentHash),
      );
      if (pending.length === 0) return;
      try {
        await this.embedThreadRows(pending, { extractSignals: true });
      } catch (error) {
        if (error instanceof SpendCapError) {
          for (const row of pending) this.deferred.add(row.threadId);
          return;
        }
        throw error;
      }
    })().finally(() => {
      this.flushing = null;
    });

    this.flushing = work;
    await work;
  }

  /**
   * Embeds all eligible `ws_analysis` rows missing a current vector, newest
   * first, in batches of up to 64. Returns the number of newly embedded rows.
   */
  async backfillNow(): Promise<number> {
    if (this.disposed) return 0;
    if (this.backfillRunning) return this.backfillRunning;

    const combined = this.controller.signal;

    const work = (async () => {
      const rows = this.loadAnalysisRows();
      const missing = rows.filter(
        (row) =>
          !this.forgotten.has(row.threadId) &&
          row.docText !== null &&
          row.contentHash !== null &&
          !this.store.hasCurrent(row.threadId, row.contentHash),
      );
      if (missing.length === 0) return 0;

      let embeddedCount = 0;
      for (let i = 0; i < missing.length; i += THREAD_EMBEDDING_BATCH_SIZE) {
        if (this.disposed || combined.aborted) break;
        const batch = missing.slice(i, i + THREAD_EMBEDDING_BATCH_SIZE);
        try {
          embeddedCount += await this.embedThreadRows(batch, {
            extractSignals: false,
            signal: combined,
          });
        } catch (error) {
          if (error instanceof SpendCapError) {
            this.backfillDeferred = true;
            break;
          }
          throw error;
        }
        if (i + THREAD_EMBEDDING_BATCH_SIZE < missing.length) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
          });
        }
      }
      if (!this.disposed && !combined.aborted) {
        await this.hydrateActiveTopLevelSignals(rows, combined);
      }
      if (embeddedCount > 0) this.deps.onChange?.();
      return embeddedCount;
    })().finally(() => {
      this.backfillRunning = null;
    });

    this.backfillRunning = work;
    return work;
  }

  /** Current index coverage summary (`embedded` vs. `totalAnalyzed`). */
  indexSummary(allRows: readonly ParsedThreadRow[]): ThreadSearchIndexSummary {
    const totalAnalyzed = allRows.filter((row) => row.docText !== null).length;
    return {
      embedded: this.store.count(),
      totalAnalyzed,
      model: this.model,
      dimensions: this.dimensions,
    };
  }

  /**
   * Returns top-level similar threads for the thread context card without
   * making any remote embedding calls.
   *
   * Links a top-level candidate when at least one of three rules holds:
   * centered summary-embedding similarity >= `SIMILAR_THREADS_MIN_SEMANTIC_SCORE`,
   * a shared linked PR URL, or an explicit `@thread:` reference in either direction.
   * Returns `[]` when `threadId` itself is a child thread.
   */
  async similarThreads(
    threadId: string,
    options: {
      readonly snoozedIds?: ReadonlySet<string>;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<SimilarThreadItem[]> {
    const limit = SIMILAR_THREADS_MAX;
    const archivedDays = SIMILAR_THREADS_ARCHIVED_DAYS;
    const minSemanticScore = SIMILAR_THREADS_MIN_SEMANTIC_SCORE;

    const activeById = new Map(
      this.deps.activeThreads().map((thread) => [thread.id, thread]),
    );
    const sourceActive = activeById.get(threadId);
    const sourceMeta = sourceActive
      ? { parentThreadId: sourceActive.parentThreadId }
      : await this.fetchSingleThread(threadId, options.signal);
    if (sourceMeta && sourceMeta.parentThreadId !== null) return [];

    const allRows = this.loadAnalysisRows();
    const rowById = new Map(allRows.map((row) => [row.threadId, row]));
    const sourceRow = rowById.get(threadId) ?? null;

    if (!sourceMeta && sourceRow?.seenParentId) return [];

    // Ensure outgoing mentions for the viewed thread are cached (fast, local SDK read).
    const cachedSourceSignals = this.store.signalsFor(threadId);
    const sourceSignals =
      cachedSourceSignals &&
      (sourceRow === null ||
        cachedSourceSignals.revision === sourceRow.revision)
        ? cachedSourceSignals
        : await this.extractSignalsFromEvents(
            threadId,
            sourceRow?.revision ?? null,
            options.signal,
          );
    if (
      sourceRow !== null &&
      this.store.rawVectors().has(threadId) &&
      (!cachedSourceSignals ||
        cachedSourceSignals.revision !== sourceRow.revision)
    ) {
      this.store.updateSignals(threadId, sourceSignals);
    }

    // Load PR links across all threads (including threads not yet in ws_analysis)
    // so shared-PR links appear immediately even on brand-new threads.
    const allPrUrlsByThread = this.loadPullRequestUrlsByThread();
    const sourcePrUrls = allPrUrlsByThread.get(threadId) ?? [];

    const candidateIds = new Set<string>();
    for (const row of allRows) {
      if (row.threadId !== threadId) candidateIds.add(row.threadId);
    }
    for (const active of activeById.values()) {
      if (active.id !== threadId && active.parentThreadId === null) {
        candidateIds.add(active.id);
      }
    }
    for (const mentioned of sourceSignals.mentions) {
      if (mentioned !== threadId) candidateIds.add(mentioned);
    }
    for (const referrer of this.store.referrersOf(threadId)) {
      if (referrer !== threadId) candidateIds.add(referrer);
    }
    if (sourcePrUrls.length > 0) {
      const srcPrSet = new Set(sourcePrUrls.map((url) => url.toLowerCase()));
      for (const [tid, urls] of allPrUrlsByThread) {
        if (tid === threadId) continue;
        if (urls.some((url) => srcPrSet.has(url.toLowerCase()))) {
          candidateIds.add(tid);
        }
      }
    }

    const candidates: SimilarThreadCandidate[] = [];
    for (const cid of candidateIds) {
      const inv = activeById.get(cid);
      const row = rowById.get(cid);
      const parentThreadId = inv
        ? inv.parentThreadId
        : (row?.seenParentId ?? null);
      if (parentThreadId !== null) continue;
      const signals = this.store.signalsFor(cid);
      candidates.push({
        threadId: cid,
        parentThreadId: null,
        isArchived: !inv,
        updatedAt: inv
          ? (inv.latestAttentionAt ?? inv.createdAt ?? 0)
          : (row?.at ?? 0),
        pullRequestUrls: allPrUrlsByThread.get(cid) ?? [],
        mentions: signals?.mentions,
      });
    }

    const centered = this.store.centeredVectors();
    const ranked = rankSimilarThreads({
      source: {
        threadId,
        parentThreadId: null,
        pullRequestUrls: sourcePrUrls,
        mentions: sourceSignals.mentions,
      },
      sourceVector: centered.get(threadId) ?? null,
      centeredVectors: centered,
      candidates,
      snoozedIds: options.snoozedIds,
      minSemanticScore,
    });

    if (ranked.length === 0) return [];

    // Reserve shortlist slots for both active and archived candidates so high
    // archived volume never starves active peer matches before hydration.
    const activeCap = Math.min(24, limit * 2);
    const archivedCap = Math.min(60, Math.max(limit * 3, 24));
    const shortlist: typeof ranked = [];
    let activePicked = 0;
    let archivedPicked = 0;
    for (const item of ranked) {
      if (!item.isArchived) {
        if (activePicked < activeCap) {
          shortlist.push(item);
          activePicked++;
        }
      } else if (archivedPicked < archivedCap) {
        shortlist.push(item);
        archivedPicked++;
      }
      if (activePicked >= activeCap && archivedPicked >= archivedCap) break;
    }
    const liveById = await this.hydrateShortlist(
      shortlist.map((item) => item.threadId),
      activeById,
      "all",
      options.signal,
    );

    const cutoffMs =
      archivedDays > 0 ? this.now() - archivedDays * 86_400_000 : null;
    const activeOut: SimilarThreadItem[] = [];
    const promotedArchivedOut: SimilarThreadItem[] = [];
    const otherArchivedOut: SimilarThreadItem[] = [];
    for (const item of shortlist) {
      const meta = liveById.get(item.threadId);
      if (!meta || isExcludedThread(meta)) continue;
      // Enforce top-level-only strictly against live BB metadata.
      if (meta.parentThreadId !== null) continue;
      const isArchived = meta.archivedAt !== null;
      if (!isArchived && options.snoozedIds?.has(item.threadId)) continue;
      if (
        isArchived &&
        cutoffMs !== null &&
        meta.archivedAt !== null &&
        meta.archivedAt < cutoffMs &&
        !item.hasHardLink
      ) {
        continue;
      }
      const row = rowById.get(item.threadId);
      const entry: SimilarThreadItem = {
        threadId: item.threadId,
        projectId: meta.projectId,
        title: row?.title || meta.title?.trim() || "Untitled thread",
        status: meta.status,
        isArchived,
        updatedAt: meta.updatedAt,
        archivedAt: meta.archivedAt,
        score: item.score,
        reasons: [...item.reasons],
        goal: row?.analysis.goal?.trim() || null,
        digest: row?.analysis.digest?.trim() || null,
        recap: row?.analysis.recap?.trim() || null,
        workstreamId: row?.workstreamId ?? null,
        workstreamName: row?.workstreamName ?? null,
      };
      if (!isArchived) {
        activeOut.push(entry);
      } else if (
        promotedArchivedOut.length < SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX &&
        shouldPromoteArchivedSimilarThread(entry)
      ) {
        promotedArchivedOut.push(entry);
      } else {
        otherArchivedOut.push(entry);
      }
    }

    return [...activeOut, ...promotedArchivedOut, ...otherArchivedOut].slice(
      0,
      limit,
    );
  }

  /**
   * Read-only diagnostic snapshot explaining why `threadId` got its Similar
   * threads (embedding status, index coverage, PR/mention signals, matched
   * scores and reasons, and top sub-threshold near misses). Makes zero remote
   * embedding calls.
   */
  async debugSnapshot(
    threadId: string,
    options: {
      readonly snoozedIds?: ReadonlySet<string>;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<SimilarThreadsDebugSnapshot> {
    const activeById = new Map(
      this.deps.activeThreads().map((thread) => [thread.id, thread]),
    );
    const sourceActive = activeById.get(threadId);
    const sourceMeta = sourceActive
      ? { parentThreadId: sourceActive.parentThreadId }
      : await this.fetchSingleThread(threadId, options.signal);

    const allRows = this.loadAnalysisRows();
    const rowById = new Map(allRows.map((row) => [row.threadId, row]));
    const sourceRow = rowById.get(threadId) ?? null;
    const summary = this.indexSummary(allRows);

    const isChild =
      (sourceMeta?.parentThreadId ?? sourceRow?.seenParentId ?? null) !== null;

    let embeddingStatus: ThreadEmbeddingStatus;
    if (!sourceRow || !sourceRow.docText || !sourceRow.contentHash) {
      embeddingStatus = "empty";
    } else if (this.store.hasCurrent(threadId, sourceRow.contentHash)) {
      embeddingStatus = "embedded";
    } else if (this.store.hasVector(threadId)) {
      embeddingStatus = "stale";
    } else if (this.deferred.has(threadId) || this.backfillDeferred) {
      embeddingStatus = "deferred";
    } else {
      embeddingStatus = "pending";
    }

    const allPrUrlsByThread = this.loadPullRequestUrlsByThread();
    const sourcePrUrls = allPrUrlsByThread.get(threadId) ?? [];
    const cachedSignals = this.store.signalsFor(threadId);
    const outgoingMentions = cachedSignals ? [...cachedSignals.mentions] : [];
    const incomingMentions = [...this.store.referrersOf(threadId)].sort();

    const baseEmbedding = {
      status: embeddingStatus,
      model: this.model,
      dimensions: this.dimensions,
      embeddedAt: this.store.embeddedAt(threadId),
      docChars: sourceRow?.docText?.length ?? 0,
      indexEmbedded: summary.embedded,
      indexTotal: summary.totalAnalyzed,
      backfillRunning: this.backfillRunning !== null,
      backfillDeferred: this.backfillDeferred,
    };

    if (isChild) {
      return {
        eligible: false,
        ineligibleReason: "Child threads are excluded from Similar threads.",
        embedding: baseEmbedding,
        signals: {
          pullRequests: sourcePrUrls.length,
          outgoingMentions,
          incomingMentions,
        },
        threshold: SIMILAR_THREADS_MIN_SEMANTIC_SCORE,
        matches: [],
        nearMisses: [],
      };
    }

    const items = await this.similarThreads(threadId, {
      snoozedIds: options.snoozedIds,
      signal: options.signal,
    });
    const centered = this.store.centeredVectors();
    const sourceVector = centered.get(threadId) ?? null;
    const matchedIds = new Set(items.map((item) => item.threadId));

    const matches: SimilarThreadDebugMatch[] = items.map((item) => {
      const candVec = centered.get(item.threadId);
      const sem =
        sourceVector && candVec ? dotProduct(sourceVector, candVec) : 0;
      return {
        threadId: item.threadId,
        title: item.title,
        isArchived: item.isArchived,
        score: item.score,
        semanticScore: Math.round(sem * 10_000) / 10_000,
        reasons: [...item.reasons],
      };
    });

    // Top 3 sub-threshold semantic neighbors (top-level only) so the user can
    // see what nearly matched the cutoff.
    const nearMisses: SimilarThreadDebugMatch[] = [];
    if (sourceVector) {
      const scoredBelow: { row: ParsedThreadRow; sem: number }[] = [];
      for (const row of allRows) {
        if (row.threadId === threadId || matchedIds.has(row.threadId)) continue;
        const active = activeById.get(row.threadId);
        const parent = active ? active.parentThreadId : row.seenParentId;
        if (parent !== null) continue;
        if (active && options.snoozedIds?.has(row.threadId)) continue;
        const vec = centered.get(row.threadId);
        if (!vec) continue;
        const sem = dotProduct(sourceVector, vec);
        if (sem > 0 && sem < SIMILAR_THREADS_MIN_SEMANTIC_SCORE) {
          scoredBelow.push({ row, sem });
        }
      }
      scoredBelow.sort((a, b) => b.sem - a.sem);
      const topBelow = scoredBelow.slice(0, 6);
      const hydratedBelow = await this.hydrateShortlist(
        topBelow.map((entry) => entry.row.threadId),
        activeById,
        "all",
        options.signal,
      );
      for (const entry of topBelow) {
        const meta = hydratedBelow.get(entry.row.threadId);
        if (!meta || isExcludedThread(meta) || meta.parentThreadId !== null)
          continue;
        const rounded = Math.round(entry.sem * 10_000) / 10_000;
        nearMisses.push({
          threadId: entry.row.threadId,
          title: entry.row.title || meta.title?.trim() || "Untitled thread",
          isArchived: meta.archivedAt !== null,
          score: rounded,
          semanticScore: rounded,
          reasons: [],
        });
        if (nearMisses.length >= 3) break;
      }
    }

    const updatedSignals = this.store.signalsFor(threadId);
    return {
      eligible: true,
      ineligibleReason: null,
      embedding: baseEmbedding,
      signals: {
        pullRequests: sourcePrUrls.length,
        outgoingMentions: updatedSignals
          ? [...updatedSignals.mentions]
          : outgoingMentions,
        incomingMentions: [...this.store.referrersOf(threadId)].sort(),
      },
      threshold: SIMILAR_THREADS_MIN_SEMANTIC_SCORE,
      matches,
      nearMisses,
    };
  }

  /**
   * Finds threads related to `threadId` using centered summary embeddings plus
   * structural boosts (shared PR, `@thread:` mentions, parent/child/sibling
   * hierarchy, IDF-weighted edited file overlap, and same-workstream tie-break).
   */
  async related(
    threadId: string,
    options: RelatedQueryOptions = {},
  ): Promise<ThreadSearchResult> {
    const limit = clampLimit(options.limit);
    const scope = options.scope ?? "all";
    const archivedDays = options.archivedDays ?? DEFAULT_RELATED_ARCHIVED_DAYS;
    const minScore = options.minScore ?? DEFAULT_RELATED_MIN_SCORE;

    const allRows = this.loadAnalysisRows();
    const rowById = new Map(allRows.map((row) => [row.threadId, row]));
    const sourceRow = rowById.get(threadId) ?? null;

    // Ensure the target thread itself has a vector (and live signals) before ranking.
    let sourceVector: Float32Array | null = null;
    if (
      sourceRow &&
      sourceRow.docText !== null &&
      sourceRow.contentHash !== null
    ) {
      if (!this.store.hasCurrent(threadId, sourceRow.contentHash)) {
        await this.embedThreadRows([sourceRow], {
          extractSignals: true,
          signal: options.signal,
        });
      }
      await this.ensureSignalsFor(threadId, sourceRow.revision, options.signal);
      sourceVector = this.store.centeredVectors().get(threadId) ?? null;
    } else {
      sourceVector = await this.embedAdHocThread(threadId, options.signal);
    }

    const activeById = new Map(
      this.deps.activeThreads().map((thread) => [thread.id, thread]),
    );

    const buildCandidate = (row: ParsedThreadRow): ThreadCandidateSignals => {
      const storedSignals = this.store.signalsFor(row.threadId);
      const active = activeById.get(row.threadId);
      return {
        threadId: row.threadId,
        workstreamId: row.workstreamId,
        parentThreadId: active?.parentThreadId ?? row.seenParentId,
        pullRequestUrls: row.pullRequests.map((pr) => pr.url),
        files: storedSignals?.files,
        mentions: storedSignals?.mentions,
      };
    };

    const sourceLive =
      activeById.get(threadId) ??
      (await this.fetchSingleThread(threadId, options.signal));
    const sourceSignals =
      this.store.signalsFor(threadId) ??
      (await this.extractSignalsFromEvents(
        threadId,
        sourceRow?.revision ?? null,
        options.signal,
      ));
    const sourceCandidate: ThreadCandidateSignals = {
      threadId,
      workstreamId: sourceRow?.workstreamId ?? null,
      parentThreadId:
        sourceLive?.parentThreadId ?? sourceRow?.seenParentId ?? null,
      pullRequestUrls: sourceRow?.pullRequests.map((pr) => pr.url) ?? [],
      files: sourceSignals.files,
      mentions: sourceSignals.mentions,
    };

    const candidates = allRows
      .filter((row) => row.threadId !== threadId)
      .map(buildCandidate);

    const centered = this.store.centeredVectors();

    // First pass finds top semantic + PR/hierarchy candidates so we can lazily
    // populate missing file/mention signals for just that shortlist (cached in SQLite).
    const initialRanked = rankRelatedThreads({
      source: sourceCandidate,
      sourceVector,
      centeredVectors: centered,
      candidates,
      minScore: Math.min(minScore, 0.05),
    });

    const needsSignals = initialRanked
      .slice(0, SIGNAL_HYDRATE_SHORTLIST)
      .filter((item) => {
        const row = rowById.get(item.threadId);
        if (!row) return false;
        const cached = this.store.signalsFor(item.threadId);
        return !cached || cached.revision !== row.revision;
      })
      .map((item) => rowById.get(item.threadId)!);

    if (needsSignals.length > 0) {
      await this.hydrateSignalsBatch(needsSignals, options.signal);
    }

    const finalRanked = rankRelatedThreads({
      source: sourceCandidate,
      sourceVector,
      centeredVectors: this.store.centeredVectors(),
      candidates: allRows
        .filter((row) => row.threadId !== threadId)
        .map(buildCandidate),
      minScore,
    });

    const hydrated = await this.hydrateAndFilter({
      ranked: finalRanked,
      rowById,
      activeById,
      limit,
      scope,
      archivedDays,
      projectId: options.projectId ?? null,
      workstreamId: options.workstreamId ?? null,
      signal: options.signal,
    });

    return {
      query: { kind: "thread", threadId },
      index: this.indexSummary(allRows),
      active: hydrated.active,
      archived: hydrated.archived,
    };
  }

  /**
   * Returns a normalized embedding vector for `trimmed`, reusing a small
   * in-memory LRU cache so filter toggles or repeated queries do not pay for
   * another remote embedding call.
   */
  private async embedQuery(
    trimmed: string,
    signal?: AbortSignal,
  ): Promise<Float32Array> {
    const key = trimmed.toLowerCase();
    const cached = this.queryVectorCache.get(key);
    if (cached) {
      // Refresh LRU recency.
      this.queryVectorCache.delete(key);
      this.queryVectorCache.set(key, cached);
      return cached;
    }
    const [raw] = await this.embedInputs([trimmed], null, signal);
    if (!raw) {
      throw new Error("Embedding service returned no vector for search query.");
    }
    const normalized = normalizeVector(raw);
    this.queryVectorCache.set(key, normalized);
    if (this.queryVectorCache.size > QUERY_VECTOR_CACHE_SIZE) {
      const oldest = this.queryVectorCache.keys().next().value;
      if (oldest !== undefined) this.queryVectorCache.delete(oldest);
    }
    return normalized;
  }

  /**
   * Searches analyzed threads for a freeform text query using an uncentered
   * query vector against centered stored document vectors plus a lexical
   * token-overlap tie-breaker.
   */
  async search(
    query: string,
    options: TextSearchOptions = {},
  ): Promise<ThreadSearchResult> {
    const trimmed = query.trim();
    if (!trimmed) {
      throw new Error("Search query must not be empty.");
    }
    const limit = clampLimit(options.limit);
    const scope = options.scope ?? "all";
    const archivedDays = options.archivedDays ?? 0;
    const minScore = options.minScore ?? DEFAULT_SEARCH_MIN_SCORE;

    const allRows = this.loadAnalysisRows();
    const rowById = new Map(allRows.map((row) => [row.threadId, row]));
    const activeById = new Map(
      this.deps.activeThreads().map((thread) => [thread.id, thread]),
    );

    const queryVector = await this.embedQuery(trimmed, options.signal);

    const candidates: ThreadCandidateSignals[] = allRows.map((row) => ({
      threadId: row.threadId,
      workstreamId: row.workstreamId,
      parentThreadId:
        activeById.get(row.threadId)?.parentThreadId ?? row.seenParentId,
      pullRequestUrls: row.pullRequests.map((pr) => pr.url),
      searchableText: row.docText ?? row.title,
    }));

    const ranked = rankSearchThreads({
      query: trimmed,
      queryVector,
      centeredVectors: this.store.centeredVectors(),
      candidates,
      minScore,
    });

    const hydrated = await this.hydrateAndFilter({
      ranked,
      rowById,
      activeById,
      limit,
      scope,
      archivedDays,
      projectId: options.projectId ?? null,
      workstreamId: options.workstreamId ?? null,
      signal: options.signal,
    });

    return {
      query: { kind: "text", text: trimmed },
      index: this.indexSummary(allRows),
      active: hydrated.active,
      archived: hydrated.archived,
    };
  }

  /**
   * Hybrid search for the Workstreams UI dialog: combines semantic embedding
   * retrieval with SQLite lexical matching over active and archived threads,
   * degrading cleanly to keyword-only matches on spend-cap pauses, empty
   * indexes, or transient embedding failures.
   */
  async hybridSearch(
    query: string,
    options: TextSearchOptions = {},
  ): Promise<ThreadSearchResponse> {
    const trimmed = query.trim();
    const limit = clampLimit(options.limit);
    const scope = options.scope ?? "all";
    const archivedDays = options.archivedDays ?? 0;
    const minScore = options.minScore ?? DEFAULT_SEARCH_MIN_SCORE;

    const allRows = this.loadAnalysisRows();
    const index = this.indexSummary(allRows);
    if (!trimmed) {
      return {
        query: "",
        mode: "keyword",
        notice: null,
        index,
        active: [],
        archived: [],
      };
    }

    const rowById = new Map(allRows.map((row) => [row.threadId, row]));
    const activeThreads = this.deps
      .activeThreads()
      .filter((thread) => !thread.isHidden);
    const activeById = new Map(
      activeThreads.map((thread) => [thread.id, thread]),
    );
    const sectionWorkstreams = this.loadSectionWorkstreams();
    const workstreamFilter = this.expandWorkstreamIds(
      options.workstreamId ?? null,
    );

    const resolveWorkstreamId = (threadId: string): string | null => {
      const fromRow = rowById.get(threadId)?.workstreamId;
      if (fromRow) return fromRow;
      const sectionId = activeById.get(threadId)?.sectionId;
      return sectionId ? (sectionWorkstreams.get(sectionId)?.id ?? null) : null;
    };

    const resolveWorkstreamName = (threadId: string): string | null => {
      const fromRow = rowById.get(threadId)?.workstreamName;
      if (fromRow) return fromRow;
      const sectionId = activeById.get(threadId)?.sectionId;
      return sectionId
        ? (sectionWorkstreams.get(sectionId)?.name ?? null)
        : null;
    };

    // Lexical pass across all analyzed threads plus any unanalyzed active ones.
    const lexicalById = new Map<
      string,
      { score: number; exactTitlePrefix: boolean }
    >();
    for (const row of allRows) {
      const liveTitle = activeById.get(row.threadId)?.title?.trim();
      const lex = scoreLexicalMatch(trimmed, {
        title: liveTitle || row.title,
        goal: row.analysis.goal ?? null,
        digest: row.analysis.digest ?? null,
        recap: row.analysis.recap ?? null,
        workstream: row.workstreamName,
        pullRequests: toMatchPullRequests(row.pullRequests),
      });
      if (lex.score > 0) {
        lexicalById.set(row.threadId, {
          score: lex.score,
          exactTitlePrefix: lex.exactTitlePrefix,
        });
      }
    }
    for (const thread of activeThreads) {
      if (rowById.has(thread.id)) continue;
      const wsName = thread.sectionId
        ? (sectionWorkstreams.get(thread.sectionId)?.name ?? null)
        : null;
      const lex = scoreLexicalMatch(trimmed, {
        title: thread.title ?? "",
        workstream: wsName,
      });
      if (lex.score > 0) {
        lexicalById.set(thread.id, {
          score: lex.score,
          exactTitlePrefix: lex.exactTitlePrefix,
        });
      }
    }

    // Semantic pass via embeddings, with graceful degradation to keyword-only.
    let mode: ThreadSearchMode = "hybrid";
    let notice: ThreadSearchNotice | null = null;
    const semanticById = new Map<
      string,
      {
        score: number;
        semanticScore: number;
        signals: ThreadSearchMatch["signals"];
      }
    >();

    if (index.embedded === 0) {
      mode = "keyword";
      if (index.totalAnalyzed > 0) {
        notice = {
          kind: "not-indexed",
          message: "Showing keyword matches while thread indexing catches up.",
        };
      }
    } else {
      try {
        const queryVector = await this.embedQuery(trimmed, options.signal);
        const candidates: ThreadCandidateSignals[] = allRows.map((row) => ({
          threadId: row.threadId,
          workstreamId: row.workstreamId,
          parentThreadId:
            activeById.get(row.threadId)?.parentThreadId ?? row.seenParentId,
          pullRequestUrls: row.pullRequests.map((pr) => pr.url),
          searchableText: row.docText ?? row.title,
        }));
        const semanticRanked = rankSearchThreads({
          query: trimmed,
          queryVector,
          centeredVectors: this.store.centeredVectors(),
          candidates,
          minScore,
        });
        for (const item of semanticRanked) {
          semanticById.set(item.threadId, {
            score: item.score,
            semanticScore: item.semanticScore,
            signals: item.signals,
          });
        }
      } catch (error) {
        if (options.signal?.aborted) throw error;
        mode = "keyword";
        if (error instanceof SpendCapError) {
          notice = { kind: "spend-cap", message: error.message };
        } else {
          notice = {
            kind: "error",
            message:
              "Semantic search is unavailable right now; showing keyword matches.",
          };
        }
      }
    }

    const candidateIds = new Set<string>([
      ...lexicalById.keys(),
      ...semanticById.keys(),
    ]);
    const matchKindById = new Map<string, ThreadSearchMatchKind>();
    const combined: {
      threadId: string;
      score: number;
      semanticScore: number;
      signals: ThreadSearchMatch["signals"][number][];
      hasHardLink: boolean;
      exactTitlePrefix: boolean;
    }[] = [];

    for (const threadId of candidateIds) {
      const lex = lexicalById.get(threadId);
      const sem = semanticById.get(threadId);
      const matchKind: ThreadSearchMatchKind =
        lex && sem ? "both" : sem ? "semantic" : "keyword";
      matchKindById.set(threadId, matchKind);

      const signals = new Set<ThreadSearchMatch["signals"][number]>(
        sem?.signals ?? [],
      );
      if (lex) signals.add("lexical");

      const semanticScore = sem?.semanticScore ?? 0;
      const score =
        lex && sem
          ? Math.max(
              lex.score + semanticScore * 0.4,
              sem.score + lex.score * 0.25,
            )
          : lex
            ? lex.score
            : sem!.score;

      combined.push({
        threadId,
        score: Math.round(score * 10_000) / 10_000,
        semanticScore,
        signals: [...signals],
        hasHardLink: false,
        exactTitlePrefix: lex?.exactTitlePrefix ?? false,
      });
    }

    combined.sort(
      (a, b) =>
        Number(b.exactTitlePrefix) - Number(a.exactTitlePrefix) ||
        b.score - a.score ||
        b.semanticScore - a.semanticScore ||
        a.threadId.localeCompare(b.threadId),
    );

    const hydrated = await this.hydrateAndFilter({
      ranked: combined,
      rowById,
      activeById,
      limit,
      scope,
      archivedDays,
      projectId: options.projectId ?? null,
      workstreamId: null,
      workstreamIds: workstreamFilter,
      resolveWorkstreamId,
      signal: options.signal,
    });

    const toHit = (match: ThreadSearchMatch): ThreadSearchHit => ({
      ...match,
      signals: [...match.signals],
      pullRequests: [...match.pullRequests],
      workstreamId: resolveWorkstreamId(match.threadId),
      workstream: match.workstream ?? resolveWorkstreamName(match.threadId),
      matchKind: matchKindById.get(match.threadId) ?? "keyword",
    });

    return {
      query: trimmed,
      mode,
      notice,
      index,
      active: hydrated.active.map(toHit),
      archived: hydrated.archived.map(toHit),
    };
  }

  private expandWorkstreamIds(workstreamId: string | null): Set<string> | null {
    if (!workstreamId) return null;
    try {
      const rows = this.deps.db
        .prepare("SELECT id, parent_id FROM ws_workstream")
        .all() as { id: string; parent_id: string | null }[];
      return expandWorkstreamFilter(
        workstreamId,
        rows.map((r) => ({ id: r.id, parentId: r.parent_id })),
      );
    } catch {
      return new Set([workstreamId]);
    }
  }

  private loadSectionWorkstreams(): Map<string, { id: string; name: string }> {
    try {
      const rows = this.deps.db
        .prepare(
          `SELECT s.section_id, w.id, w.name
           FROM ws_workstream_section s
           JOIN ws_workstream w ON w.id = s.workstream_id`,
        )
        .all() as { section_id: string; id: string; name: string }[];
      return new Map(
        rows.map((r) => [r.section_id, { id: r.id, name: r.name }]),
      );
    } catch {
      return new Map();
    }
  }

  private async embedAdHocThread(
    threadId: string,
    signal?: AbortSignal,
  ): Promise<Float32Array | null> {
    const meta = await this.fetchSingleThread(threadId, signal);
    let openingPrompt = "";
    try {
      const events = (await this.deps.sdk().threads.events.list({
        threadId,
        types: ["client/turn/requested"],
        order: "asc",
        limit: "5",
        ...(signal ? { signal } : {}),
      })) as LooseEvent[];
      for (const ev of events) {
        const text = inputText(ev.data?.input).trim();
        if (text) {
          openingPrompt = text.slice(0, 1_200);
          break;
        }
      }
    } catch {
      // Non-fatal: fall back to title only.
    }
    const text = buildThreadEmbeddingText({
      title: meta?.title ?? null,
      digest: openingPrompt || null,
    });
    if (!text) return null;
    const [vec] = await this.embedInputs([text], threadId, signal);
    return vec ? normalizeVector(vec) : null;
  }

  private async embedThreadRows(
    rows: readonly ParsedThreadRow[],
    options: { extractSignals: boolean; signal?: AbortSignal },
  ): Promise<number> {
    const valid = rows.filter(
      (
        row,
      ): row is ParsedThreadRow & { docText: string; contentHash: string } =>
        row.docText !== null && row.contentHash !== null,
    );
    if (valid.length === 0) return 0;

    const vectors = await this.embedInputs(
      valid.map((row) => row.docText),
      valid.length === 1 ? valid[0]!.threadId : null,
      options.signal,
    );
    const now = this.now();
    let saved = 0;
    for (let i = 0; i < valid.length; i++) {
      const row = valid[i]!;
      const vector = vectors[i];
      if (!vector || this.forgotten.has(row.threadId)) continue;
      const signals = options.extractSignals
        ? await this.extractSignalsFromEvents(
            row.threadId,
            row.revision,
            options.signal,
          )
        : undefined;
      this.store.upsert({
        threadId: row.threadId,
        contentHash: row.contentHash,
        vector,
        embeddedAt: now,
        ...(signals !== undefined ? { signals } : {}),
      });
      saved++;
    }
    if (saved > 0 && options.extractSignals) {
      this.deps.onChange?.(valid.map((row) => row.threadId));
    }
    return saved;
  }

  private async embedInputs(
    inputs: readonly string[],
    threadId: string | null,
    signal?: AbortSignal,
  ): Promise<number[][]> {
    if (inputs.length === 0) return [];
    this.deps.usage.admit("thread-embedding");
    const startedAt = this.now();
    const combinedText = inputs.join("\n---\n");
    const digest = promptHash(combinedText);
    const promptChars = combinedText.length;
    try {
      const result = await this.deps.embed({
        model: this.model,
        inputs,
        dimensions: this.dimensions,
        signal,
      });
      this.deps.usage.record({
        at: startedAt,
        source: "thread-embedding",
        path: "gateway",
        model: this.model,
        threadId,
        traceId: null,
        status: "ok",
        calls: 1,
        inputTokens: result.usage.input,
        outputTokens: result.usage.output,
        cost: result.usage.cost,
        promptHash: digest,
        promptChars,
        durationMs: Math.max(0, this.now() - startedAt),
        replay: false,
      });
      return result.vectors;
    } catch (error) {
      const status: UsageStatus = signal?.aborted ? "aborted" : "failed";
      this.deps.usage.record({
        at: startedAt,
        source: "thread-embedding",
        path: "gateway",
        model: this.model,
        threadId,
        traceId: null,
        status,
        calls: 1,
        inputTokens: null,
        outputTokens: null,
        cost: null,
        promptHash: digest,
        promptChars,
        durationMs: Math.max(0, this.now() - startedAt),
        replay: false,
      });
      throw error;
    }
  }

  private async ensureSignalsFor(
    threadId: string,
    revision: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const cached = this.store.signalsFor(threadId);
    if (cached && cached.revision === revision) return;
    const extracted = await this.extractSignalsFromEvents(
      threadId,
      revision,
      signal,
    );
    this.store.updateSignals(threadId, extracted);
  }

  private async hydrateActiveTopLevelSignals(
    rows: readonly ParsedThreadRow[],
    signal?: AbortSignal,
  ): Promise<void> {
    const rowById = new Map(rows.map((row) => [row.threadId, row]));
    const activeTop = this.deps
      .activeThreads()
      .filter((thread) => !thread.isHidden && thread.parentThreadId === null);
    const pending: ParsedThreadRow[] = [];
    for (const thread of activeTop) {
      const row = rowById.get(thread.id);
      if (!row || !this.store.rawVectors().has(thread.id)) continue;
      const cached = this.store.signalsFor(thread.id);
      if (!cached || cached.revision !== row.revision) pending.push(row);
    }
    if (pending.length > 0) {
      await this.hydrateSignalsBatch(pending, signal);
    }
  }

  private loadPullRequestUrlsByThread(): Map<string, string[]> {
    const rows = this.deps.db
      .prepare(
        `SELECT l.thread_id, p.url
         FROM ws_thread_pull_request l
         JOIN ws_pull_request p ON p.id = l.pr_id`,
      )
      .all() as { thread_id: string; url: string }[];
    const map = new Map<string, string[]>();
    for (const row of rows) {
      const list = map.get(row.thread_id) ?? [];
      list.push(row.url);
      map.set(row.thread_id, list);
    }
    return map;
  }

  private async hydrateShortlist(
    threadIds: readonly string[],
    activeById: ReadonlyMap<string, InventoryThread>,
    scope: ThreadSearchScope,
    signal?: AbortSignal,
  ): Promise<Map<string, LiveThreadMeta>> {
    const liveById = new Map<string, LiveThreadMeta>();
    const toFetch: string[] = [];

    for (const id of threadIds) {
      const inv = activeById.get(id);
      if (inv) {
        liveById.set(id, {
          title: inv.title ?? null,
          status: inv.status,
          projectId: inv.projectId ?? null,
          parentThreadId: inv.parentThreadId ?? null,
          branchName: null,
          updatedAt: inv.latestAttentionAt ?? inv.createdAt ?? null,
          archivedAt: null,
          visibility: inv.isHidden ? "hidden" : "visible",
          originKind: null,
          originPluginId: null,
        });
      }
      if (inv || scope !== "active") {
        toFetch.push(id);
      }
    }

    if (toFetch.length > 0) {
      const sdk = this.deps.sdk();
      const [openPage, archivedPage] = await Promise.all([
        scope !== "archived"
          ? sdk.threads
              .list({
                threadIds: toFetch,
                archived: false,
                includeHidden: false,
                limit: toFetch.length,
                ...(signal ? { signal } : {}),
              })
              .catch(() => [])
          : Promise.resolve([]),
        scope !== "active"
          ? sdk.threads
              .list({
                threadIds: toFetch,
                archived: true,
                includeHidden: false,
                limit: toFetch.length,
                ...(signal ? { signal } : {}),
              })
              .catch(() => [])
          : Promise.resolve([]),
      ]);
      for (const raw of [...openPage, ...archivedPage]) {
        const t = raw as unknown as Record<string, unknown>;
        const id = typeof t.id === "string" ? t.id : null;
        if (!id) continue;
        liveById.set(id, {
          title: typeof t.title === "string" ? t.title : null,
          status: typeof t.status === "string" ? t.status : null,
          projectId: typeof t.projectId === "string" ? t.projectId : null,
          parentThreadId:
            typeof t.parentThreadId === "string" ? t.parentThreadId : null,
          branchName:
            typeof t.environmentBranchName === "string"
              ? t.environmentBranchName
              : null,
          updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : null,
          archivedAt: typeof t.archivedAt === "number" ? t.archivedAt : null,
          visibility: typeof t.visibility === "string" ? t.visibility : null,
          originKind: typeof t.originKind === "string" ? t.originKind : null,
          originPluginId:
            typeof t.originPluginId === "string" ? t.originPluginId : null,
        });
      }
    }

    return liveById;
  }

  private async hydrateSignalsBatch(
    rows: readonly ParsedThreadRow[],
    signal?: AbortSignal,
  ): Promise<void> {
    let cursor = 0;
    const worker = async () => {
      while (cursor < rows.length && !this.disposed) {
        if (signal?.aborted) break;
        const row = rows[cursor++]!;
        const extracted = await this.extractSignalsFromEvents(
          row.threadId,
          row.revision,
          signal,
        );
        this.store.updateSignals(row.threadId, extracted);
      }
    };
    const workers = Array.from(
      { length: Math.min(SIGNAL_HYDRATE_CONCURRENCY, rows.length) },
      () => worker(),
    );
    await Promise.all(workers);
  }

  private async extractSignalsFromEvents(
    threadId: string,
    revision: number | null,
    signal?: AbortSignal,
  ): Promise<StoredThreadSignals> {
    const files = new Set<string>();
    const requestTexts: string[] = [];
    const sdk = this.deps.sdk();
    try {
      const [itemEvents, reqEvents] = (await Promise.all([
        sdk.threads.events.list({
          threadId,
          types: ["item/completed"],
          order: "desc",
          limit: "200",
          ...(signal ? { signal } : {}),
        }),
        sdk.threads.events.list({
          threadId,
          types: ["client/turn/requested"],
          order: "desc",
          limit: "50",
          ...(signal ? { signal } : {}),
        }),
      ])) as [LooseEvent[], LooseEvent[]];

      for (const ev of itemEvents) {
        const item = ev.data?.item;
        if (item?.type !== "fileChange" || !Array.isArray(item.changes))
          continue;
        for (const change of item.changes) {
          if (typeof change?.path !== "string") continue;
          const normalized = normalizeRepoRelativePath(change.path);
          if (normalized) {
            files.add(normalized);
            if (files.size >= THREAD_EMBEDDING_MAX_FILES) break;
          }
        }
        if (files.size >= THREAD_EMBEDDING_MAX_FILES) break;
      }

      for (const ev of reqEvents) {
        const text = inputText(ev.data?.input);
        if (text) requestTexts.push(text);
      }
    } catch {
      // Non-fatal: event log unavailable for this thread; keep empty signals.
    }

    return {
      files: [...files].sort(),
      mentions: extractThreadMentions(requestTexts, threadId),
      revision,
    };
  }

  private loadAnalysisRows(filterIds?: readonly string[]): ParsedThreadRow[] {
    const prRows = (
      filterIds?.length
        ? this.deps.db
            .prepare(
              `SELECT l.thread_id, p.url, p.data
               FROM ws_thread_pull_request l
               JOIN ws_pull_request p ON p.id = l.pr_id
               WHERE l.thread_id IN (SELECT value FROM json_each(?))
               ORDER BY l.position, l.created_at, l.pr_id`,
            )
            .all(JSON.stringify(filterIds))
        : this.deps.db
            .prepare(
              `SELECT l.thread_id, p.url, p.data
               FROM ws_thread_pull_request l
               JOIN ws_pull_request p ON p.id = l.pr_id
               ORDER BY l.position, l.created_at, l.pr_id`,
            )
            .all()
    ) as PrJoinRow[];

    const prsByThread = new Map<string, ThreadEmbeddingPullRequest[]>();
    for (const prRow of prRows) {
      const list = prsByThread.get(prRow.thread_id) ?? [];
      list.push(parsePullRequest(prRow.url, prRow.data));
      prsByThread.set(prRow.thread_id, list);
    }

    const sql = filterIds?.length
      ? `SELECT a.thread_id, a.revision, a.at, a.result,
                s.title AS seen_title, s.parent_thread_id AS seen_parent_id,
                tw.workstream_id, w.name AS workstream_name
         FROM ws_analysis a
         LEFT JOIN ws_seen_thread s ON s.thread_id = a.thread_id
         LEFT JOIN ws_thread_workstream tw ON tw.thread_id = a.thread_id
         LEFT JOIN ws_workstream w ON w.id = tw.workstream_id
         WHERE a.thread_id IN (SELECT value FROM json_each(?))
         ORDER BY a.at DESC`
      : `SELECT a.thread_id, a.revision, a.at, a.result,
                s.title AS seen_title, s.parent_thread_id AS seen_parent_id,
                tw.workstream_id, w.name AS workstream_name
         FROM ws_analysis a
         LEFT JOIN ws_seen_thread s ON s.thread_id = a.thread_id
         LEFT JOIN ws_thread_workstream tw ON tw.thread_id = a.thread_id
         LEFT JOIN ws_workstream w ON w.id = tw.workstream_id
         ORDER BY a.at DESC`;

    const rows = (
      filterIds?.length
        ? this.deps.db.prepare(sql).all(JSON.stringify(filterIds))
        : this.deps.db.prepare(sql).all()
    ) as AnalysisRow[];

    const out: ParsedThreadRow[] = [];
    for (const row of rows) {
      const analysis = parseAnalysis(row.result);
      if (!analysis) continue;
      const pullRequests = prsByThread.get(row.thread_id) ?? [];
      const docInput = analysisToEmbeddingInput(
        analysis,
        row.seen_title,
        pullRequests,
      );
      const docText = buildThreadEmbeddingText(docInput);
      const title =
        analysis.title?.trim() || row.seen_title?.trim() || "Untitled thread";
      out.push({
        threadId: row.thread_id,
        revision: row.revision,
        at: row.at,
        analysis,
        title,
        seenParentId: row.seen_parent_id,
        workstreamId: row.workstream_id,
        workstreamName: row.workstream_name,
        pullRequests,
        docText,
        contentHash:
          docText !== null
            ? hashContent(this.model, this.dimensions, docText)
            : null,
      });
    }
    return out;
  }

  private async fetchSingleThread(
    threadId: string,
    signal?: AbortSignal,
  ): Promise<LiveThreadMeta | null> {
    try {
      const res = await this.deps.sdk().threads.get({
        threadId,
        ...(signal ? { signal } : {}),
      });
      const t = res as unknown as Record<string, unknown>;
      return {
        title: typeof t.title === "string" ? t.title : null,
        status: typeof t.status === "string" ? t.status : null,
        projectId: typeof t.projectId === "string" ? t.projectId : null,
        parentThreadId:
          typeof t.parentThreadId === "string" ? t.parentThreadId : null,
        branchName:
          typeof t.environmentBranchName === "string"
            ? t.environmentBranchName
            : null,
        updatedAt: typeof t.updatedAt === "number" ? t.updatedAt : null,
        archivedAt: typeof t.archivedAt === "number" ? t.archivedAt : null,
        visibility: typeof t.visibility === "string" ? t.visibility : null,
        originKind: typeof t.originKind === "string" ? t.originKind : null,
        originPluginId:
          typeof t.originPluginId === "string" ? t.originPluginId : null,
      };
    } catch {
      return null;
    }
  }

  private async hydrateAndFilter(options: {
    readonly ranked: readonly {
      readonly threadId: string;
      readonly score: number;
      readonly semanticScore: number;
      readonly signals: readonly ThreadSearchMatch["signals"][number][];
      readonly hasHardLink: boolean;
    }[];
    readonly rowById: ReadonlyMap<string, ParsedThreadRow>;
    readonly activeById: ReadonlyMap<string, InventoryThread>;
    readonly limit: number;
    readonly scope: ThreadSearchScope;
    readonly archivedDays: number;
    readonly projectId: string | null;
    readonly workstreamId: string | null;
    readonly workstreamIds?: ReadonlySet<string> | null;
    readonly resolveWorkstreamId?: (threadId: string) => string | null;
    readonly signal?: AbortSignal;
  }): Promise<{ active: ThreadSearchMatch[]; archived: ThreadSearchMatch[] }> {
    const {
      ranked,
      rowById,
      activeById,
      limit,
      scope,
      archivedDays,
      projectId,
      workstreamId,
      workstreamIds = null,
      resolveWorkstreamId,
      signal,
    } = options;

    // Pre-filter by workstream before hydrating BB threads so the batch stays tiny.
    const wsIds =
      workstreamIds ?? (workstreamId ? new Set([workstreamId]) : null);
    const prefiltered = wsIds
      ? ranked.filter((item) => {
          const wsId =
            resolveWorkstreamId?.(item.threadId) ??
            rowById.get(item.threadId)?.workstreamId ??
            null;
          return wsId !== null && wsIds.has(wsId);
        })
      : ranked;

    // Sample active and non-active candidates into separate buckets so a large
    // archive cannot starve the active bucket out of the hydration shortlist.
    const perBucketCap = Math.min(
      100,
      Math.max(limit * HYDRATE_OVERSAMPLE, 20),
    );
    const shortlist: (typeof prefiltered)[number][] = [];
    let activeCount = 0;
    let nonActiveCount = 0;
    for (const item of prefiltered) {
      const isActive = activeById.has(item.threadId);
      if (isActive) {
        if (scope === "archived" || activeCount >= perBucketCap) continue;
        activeCount++;
        shortlist.push(item);
      } else {
        if (scope === "active" || nonActiveCount >= perBucketCap) continue;
        nonActiveCount++;
        shortlist.push(item);
      }
      if (shortlist.length >= 200) break;
    }

    const liveById = await this.hydrateShortlist(
      shortlist.map((item) => item.threadId),
      activeById,
      scope,
      signal,
    );

    const cutoffMs =
      archivedDays > 0 ? this.now() - archivedDays * 86_400_000 : null;
    const active: ThreadSearchMatch[] = [];
    const archived: ThreadSearchMatch[] = [];

    for (const item of shortlist) {
      const meta = liveById.get(item.threadId);
      if (!meta || isExcludedThread(meta)) continue;
      if (projectId && meta.projectId !== projectId) continue;

      const isArchived = meta.archivedAt !== null;
      if (isArchived && scope === "active") continue;
      if (!isArchived && scope === "archived") continue;
      if (
        isArchived &&
        cutoffMs !== null &&
        meta.archivedAt !== null &&
        meta.archivedAt < cutoffMs &&
        !item.hasHardLink
      ) {
        continue;
      }

      const row = rowById.get(item.threadId);
      const match: ThreadSearchMatch = {
        threadId: item.threadId,
        title: row?.title || meta.title?.trim() || "Untitled thread",
        score: item.score,
        semanticScore: item.semanticScore,
        signals: item.signals,
        status: meta.status,
        workstream: row?.workstreamName ?? null,
        projectId: meta.projectId,
        branchName: meta.branchName,
        parentThreadId: meta.parentThreadId,
        updatedAt: meta.updatedAt,
        archivedAt: meta.archivedAt,
        goal: row?.analysis.goal ?? null,
        digest: row?.analysis.digest ?? null,
        recap: row?.analysis.recap ?? null,
        state: row?.analysis.state ?? null,
        pullRequests: row ? toMatchPullRequests(row.pullRequests) : [],
      };

      if (isArchived) {
        if (archived.length < limit) archived.push(match);
      } else {
        if (active.length < limit) active.push(match);
      }
      if (
        (scope === "active" && active.length >= limit) ||
        (scope === "archived" && archived.length >= limit) ||
        (scope === "all" && active.length >= limit && archived.length >= limit)
      ) {
        break;
      }
    }

    return { active, archived };
  }
}
