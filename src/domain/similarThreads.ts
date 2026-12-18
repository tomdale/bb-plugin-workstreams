/**
 * Pure ranking and wire types for the thread context card's Similar threads
 * section.
 *
 * Top-level threads only (both the viewed thread and every returned match must
 * have no parent thread). A candidate links as similar when at least one of
 * three conditions holds:
 *
 * 1. Centered summary-embedding cosine similarity meets the semantic threshold.
 * 2. Both threads link the same pull request URL.
 * 3. Either thread explicitly references the other (`@thread:<id>`).
 */
import { z } from "zod";
import { HARD_LINK_SCORE_FLOOR, dotProduct } from "./threadEmbeddings.ts";

/** Initial rows shown in the thread context card's Similar threads section. */
export const SIMILAR_THREADS_LIMIT = 5;
/** Maximum rows returned by the `similarThreads` RPC for the expand toggle. */
export const SIMILAR_THREADS_MAX = 12;
/** Minimum centered cosine similarity for pure semantic similarity matches. */
export const SIMILAR_THREADS_MIN_SEMANTIC_SCORE = 0.28;
/**
 * Semantic score at or above which a semantic-only archived match promotes
 * into the primary Similar threads list alongside active peers.
 */
export const SIMILAR_THREADS_PROMOTE_ARCHIVED_SCORE = 0.55;
/**
 * Combined score at or above which a shared-PR archived match promotes into
 * the primary list (equivalent to `semanticScore >= 0.35` with
 * `SHARED_PR_BOOST = 0.25`). Rejects incidental PR-URL mentions clamped to
 * `HARD_LINK_SCORE_FLOOR` (`0.55`) while keeping genuinely related PR work.
 */
export const SIMILAR_THREADS_PROMOTE_ARCHIVED_PR_SCORE = 0.6;
/** Maximum archived matches promoted into the primary list; overflow stays behind the archived toggle. */
export const SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX = 3;
/** Default recency window (days) for semantic-only archived matches. */
export const SIMILAR_THREADS_ARCHIVED_DAYS = 30;

const SHARED_PR_BOOST = 0.25;
const DIRECT_MENTION_BOOST = 0.22;
const ACTIVE_TIE_EPSILON = 0.001;

export const SIMILAR_THREAD_REASONS = [
  "semantic",
  "shared-pr",
  "mention",
] as const;
export const similarThreadReasonSchema = z.enum(SIMILAR_THREAD_REASONS);
export type SimilarThreadReason = z.infer<typeof similarThreadReasonSchema>;

export const similarThreadItemSchema = z.object({
  threadId: z.string(),
  projectId: z.string().nullable(),
  title: z.string(),
  status: z.string().nullable(),
  isArchived: z.boolean(),
  updatedAt: z.number().nullable(),
  archivedAt: z.number().nullable(),
  score: z.number(),
  reasons: z.array(similarThreadReasonSchema),
  /** Stored summary fields for instant hover previews on archived/unlisted matches. */
  goal: z.string().nullable().optional(),
  digest: z.string().nullable().optional(),
  recap: z.string().nullable().optional(),
  workstreamId: z.string().nullable().optional(),
  workstreamName: z.string().nullable().optional(),
});
export type SimilarThreadItem = z.infer<typeof similarThreadItemSchema>;

export type PartitionedSimilarThreads = {
  /** Active peers first, followed by high-relevance or hard-linked archived matches. */
  readonly primary: readonly SimilarThreadItem[];
  /** Remaining archived matches shown behind the archived toggle. */
  readonly archived: readonly SimilarThreadItem[];
  readonly activeCount: number;
  readonly promotedArchivedCount: number;
};

/**
 * True when an archived match qualifies for promotion into the primary
 * Similar threads list: direct `@thread:` mentions always qualify, shared-PR
 * matches require `score >= sharedPrThreshold` (`0.60`), and semantic-only
 * matches require `score >= semanticThreshold` (`0.55`).
 */
export function shouldPromoteArchivedSimilarThread(
  item: Pick<SimilarThreadItem, "isArchived" | "score" | "reasons">,
  options: {
    readonly semanticThreshold?: number;
    readonly sharedPrThreshold?: number;
  } = {},
): boolean {
  if (!item.isArchived) return false;
  const {
    semanticThreshold = SIMILAR_THREADS_PROMOTE_ARCHIVED_SCORE,
    sharedPrThreshold = SIMILAR_THREADS_PROMOTE_ARCHIVED_PR_SCORE,
  } = options;
  if (item.reasons.includes("mention")) return true;
  if (item.reasons.includes("shared-pr")) {
    return item.score >= sharedPrThreshold;
  }
  return item.score >= semanticThreshold;
}

/**
 * Splits similar threads into the default primary list (all active matches
 * first, then up to `maxPromotedArchived` qualifying archived matches) and a
 * collapsible secondary list of remaining archived matches.
 */
export function partitionSimilarThreads(
  items: readonly SimilarThreadItem[],
  options: {
    readonly semanticThreshold?: number;
    readonly sharedPrThreshold?: number;
    readonly maxPromotedArchived?: number;
  } = {},
): PartitionedSimilarThreads {
  const {
    semanticThreshold = SIMILAR_THREADS_PROMOTE_ARCHIVED_SCORE,
    sharedPrThreshold = SIMILAR_THREADS_PROMOTE_ARCHIVED_PR_SCORE,
    maxPromotedArchived = SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX,
  } = options;
  const active: SimilarThreadItem[] = [];
  const promotedArchived: SimilarThreadItem[] = [];
  const archived: SimilarThreadItem[] = [];
  for (const item of items) {
    if (!item.isArchived) {
      active.push(item);
    } else if (
      promotedArchived.length < maxPromotedArchived &&
      shouldPromoteArchivedSimilarThread(item, {
        semanticThreshold,
        sharedPrThreshold,
      })
    ) {
      promotedArchived.push(item);
    } else {
      archived.push(item);
    }
  }
  return {
    primary: [...active, ...promotedArchived],
    archived,
    activeCount: active.length,
    promotedArchivedCount: promotedArchived.length,
  };
}

/**
 * Plain-English relationship note for explicit hard links shown in tooltips
 * and hover previews, or `null` for semantic-only matches.
 */
export function similarThreadRelationNote(
  reasons: readonly SimilarThreadReason[],
): string | null {
  const hasPr = reasons.includes("shared-pr");
  const hasMention = reasons.includes("mention");
  if (hasPr && hasMention) {
    return "Shares a linked pull request and references this thread";
  }
  if (hasPr) return "Shares a linked pull request";
  if (hasMention) return "Direct thread reference";
  return null;
}

export const SIMILAR_THREAD_REASON_LABEL: Record<SimilarThreadReason, string> =
  {
    semantic: "Semantic",
    "shared-pr": "Shared PR",
    mention: "Mentioned",
  };

export const THREAD_EMBEDDING_STATUSES = [
  "embedded",
  "stale",
  "pending",
  "deferred",
  "empty",
] as const;
export const threadEmbeddingStatusSchema = z.enum(THREAD_EMBEDDING_STATUSES);
export type ThreadEmbeddingStatus = z.infer<typeof threadEmbeddingStatusSchema>;

export const THREAD_EMBEDDING_STATUS_LABEL: Record<
  ThreadEmbeddingStatus,
  string
> = {
  embedded: "Indexed",
  stale: "Out of date",
  pending: "Pending backfill",
  deferred: "Deferred by spend cap",
  empty: "No summary to embed",
};

export const similarThreadDebugMatchSchema = z.object({
  threadId: z.string(),
  title: z.string(),
  isArchived: z.boolean(),
  score: z.number(),
  semanticScore: z.number(),
  reasons: z.array(similarThreadReasonSchema),
});
export type SimilarThreadDebugMatch = z.infer<
  typeof similarThreadDebugMatchSchema
>;

export const similarThreadsDebugSchema = z.object({
  eligible: z.boolean(),
  ineligibleReason: z.string().nullable(),
  embedding: z.object({
    status: threadEmbeddingStatusSchema,
    model: z.string(),
    dimensions: z.number().int(),
    embeddedAt: z.number().nullable(),
    docChars: z.number().int(),
    indexEmbedded: z.number().int(),
    indexTotal: z.number().int(),
    backfillRunning: z.boolean(),
    backfillDeferred: z.boolean(),
  }),
  signals: z.object({
    pullRequests: z.number().int(),
    outgoingMentions: z.array(z.string()),
    incomingMentions: z.array(z.string()),
  }),
  threshold: z.number(),
  matches: z.array(similarThreadDebugMatchSchema),
  nearMisses: z.array(similarThreadDebugMatchSchema),
});
export type SimilarThreadsDebugSnapshot = z.infer<
  typeof similarThreadsDebugSchema
>;

export type SimilarThreadCandidate = {
  readonly threadId: string;
  readonly parentThreadId: string | null;
  readonly isArchived?: boolean;
  readonly updatedAt?: number | null;
  readonly pullRequestUrls?: readonly string[];
  readonly mentions?: readonly string[];
};

export type RankedSimilarThread = {
  readonly threadId: string;
  readonly score: number;
  readonly semanticScore: number;
  readonly reasons: readonly SimilarThreadReason[];
  readonly hasHardLink: boolean;
  readonly isArchived: boolean;
  readonly updatedAt: number;
};

/**
 * Ranks top-level similar threads for `source` using only the three configured
 * link criteria: semantic embedding similarity, shared linked PRs, and
 * bidirectional explicit `@thread:` references.
 *
 * Returns `[]` when `source` is itself a child thread (`parentThreadId !== null`).
 */
export function rankSimilarThreads(options: {
  readonly source: SimilarThreadCandidate;
  readonly sourceVector: Float32Array | null;
  readonly centeredVectors: ReadonlyMap<string, Float32Array>;
  readonly candidates: readonly SimilarThreadCandidate[];
  readonly snoozedIds?: ReadonlySet<string>;
  readonly minSemanticScore?: number;
}): RankedSimilarThread[] {
  const {
    source,
    sourceVector,
    centeredVectors,
    candidates,
    snoozedIds,
    minSemanticScore = SIMILAR_THREADS_MIN_SEMANTIC_SCORE,
  } = options;

  if (source.parentThreadId !== null) return [];

  const srcPrs = new Set(
    (source.pullRequestUrls ?? []).map((url) => url.toLowerCase()),
  );
  const srcMentions = new Set(source.mentions ?? []);

  const ranked: RankedSimilarThread[] = [];
  for (const cand of candidates) {
    if (cand.threadId === source.threadId) continue;
    if (cand.parentThreadId !== null) continue;
    if (!cand.isArchived && snoozedIds?.has(cand.threadId)) continue;

    const candVec = centeredVectors.get(cand.threadId);
    const semanticScore =
      sourceVector && candVec ? dotProduct(sourceVector, candVec) : 0;

    const reasons: SimilarThreadReason[] = [];
    let boost = 0;
    let hasHardLink = false;

    if (sourceVector && candVec && semanticScore >= minSemanticScore) {
      reasons.push("semantic");
    }

    if (srcPrs.size > 0 && cand.pullRequestUrls?.length) {
      for (const url of cand.pullRequestUrls) {
        if (srcPrs.has(url.toLowerCase())) {
          reasons.push("shared-pr");
          boost += SHARED_PR_BOOST;
          hasHardLink = true;
          break;
        }
      }
    }

    const candMentions = cand.mentions?.length ? new Set(cand.mentions) : null;
    if (
      srcMentions.has(cand.threadId) ||
      (candMentions !== null && candMentions.has(source.threadId))
    ) {
      reasons.push("mention");
      boost += DIRECT_MENTION_BOOST;
      hasHardLink = true;
    }

    if (reasons.length === 0) continue;

    let score = semanticScore + boost;
    if (hasHardLink && score < HARD_LINK_SCORE_FLOOR) {
      score = HARD_LINK_SCORE_FLOOR;
    }

    ranked.push({
      threadId: cand.threadId,
      score: Math.round(score * 10_000) / 10_000,
      semanticScore: Math.round(semanticScore * 10_000) / 10_000,
      reasons,
      hasHardLink,
      isArchived: Boolean(cand.isArchived),
      updatedAt: cand.updatedAt ?? 0,
    });
  }

  // Quantize scores into deterministic buckets of width ACTIVE_TIE_EPSILON so
  // sorting is a strict weak ordering (transitive and permutation-invariant)
  // while still preferring active and more recent threads within near-ties.
  const bucketOf = (score: number) => Math.round(score / ACTIVE_TIE_EPSILON);
  ranked.sort((a, b) => {
    const bucketDiff = bucketOf(b.score) - bucketOf(a.score);
    if (bucketDiff !== 0) return bucketDiff;
    if (a.isArchived !== b.isArchived) return a.isArchived ? 1 : -1;
    return (
      b.updatedAt - a.updatedAt ||
      b.score - a.score ||
      b.semanticScore - a.semanticScore ||
      a.threadId.localeCompare(b.threadId)
    );
  });
  return ranked;
}
