import type { CategoryGeneration } from "./categories.ts";
import type { WorkstreamAssignment } from "./workstreams.ts";

/** Initial rows shown in the thread context card's Similar threads section. */
export const SIMILAR_THREADS_LIMIT = 5;

export type SimilarThread = {
  readonly id: string;
  readonly parentThreadId: string | null;
  readonly sectionId: string | null;
  readonly isHidden: boolean;
  readonly isArchived: boolean;
  readonly latestAttentionAt: number;
  readonly createdAt: number;
};

export type SimilarThreadsSource =
  "category" | "other-categories" | "workstream";

export type SimilarThreadsResult<T extends SimilarThread> = {
  readonly source: SimilarThreadsSource;
  /** The current thread's category name when it sits in a sidebar category, else null. */
  readonly categoryName: string | null;
  /** Similar top-level threads, ordered most recently active first. */
  readonly threads: readonly T[];
};

function compareSimilar(a: SimilarThread, b: SimilarThread): number {
  return (
    b.latestAttentionAt - a.latestAttentionAt ||
    b.createdAt - a.createdAt ||
    a.id.localeCompare(b.id)
  );
}

function rootOf<T extends SimilarThread>(
  id: string,
  visibleById: ReadonlyMap<string, T>,
): T | undefined {
  let current = visibleById.get(id);
  if (!current) return undefined;
  const seen = new Set<string>([current.id]);
  while (current.parentThreadId && !seen.has(current.parentThreadId)) {
    const parent = visibleById.get(current.parentThreadId);
    if (!parent) break;
    seen.add(parent.id);
    current = parent;
  }
  return current;
}

/**
 * Selects similar threads for the thread context card, mirroring the sidebar:
 *
 * 1. When the thread's top-level tree is shown inside a sidebar category and
 *    that category has other active threads, return those threads.
 * 2. When that category has no other active threads, return active threads from
 *    the workstream's other categories (falling back to any other active
 *    threads in the workstream if none are categorized).
 * 3. When the workstream is not showing categories (or the thread is unplaced),
 *    return the other active top-level threads in that workstream.
 *
 * Only visible, non-archived, unsnoozed top-level threads are eligible, ordered
 * most recently active first.
 */
export function selectSimilarThreads<T extends SimilarThread>(input: {
  readonly threadId: string;
  readonly inheritedFrom?: string | null;
  readonly workstreamId: string | null;
  readonly threads: readonly T[];
  readonly bindings?: Readonly<Record<string, string>>;
  readonly assignments?: Readonly<Record<string, WorkstreamAssignment>>;
  readonly categories?: Readonly<Record<string, CategoryGeneration>>;
  readonly snoozedIds?: ReadonlySet<string>;
}): SimilarThreadsResult<T> {
  const {
    threadId,
    inheritedFrom,
    workstreamId,
    threads,
    bindings,
    assignments,
    categories,
    snoozedIds,
  } = input;

  if (!workstreamId) {
    return { source: "workstream", categoryName: null, threads: [] };
  }

  const visible = threads.filter(
    (thread) => !thread.isHidden && !thread.isArchived,
  );
  const visibleById = new Map(visible.map((thread) => [thread.id, thread]));

  const currentRoot =
    rootOf(threadId, visibleById) ??
    (inheritedFrom ? rootOf(inheritedFrom, visibleById) : undefined);
  const currentRootId = currentRoot?.id ?? threadId;

  const isSelf = (thread: T) =>
    thread.id === threadId || thread.id === currentRootId;

  // Sidebar groups list top-level active trees (parents absent from the visible
  // set promote orphaned children to top-level, matching `buildForest`), minus
  // snoozed trees.
  const workstreamThreads: T[] = [];
  for (const thread of visible) {
    if (thread.parentThreadId && visibleById.has(thread.parentThreadId)) {
      continue;
    }
    if (snoozedIds?.has(thread.id)) continue;
    const resolvedWorkstreamId =
      (thread.sectionId && bindings ? bindings[thread.sectionId] : undefined) ??
      assignments?.[thread.id]?.workstreamId ??
      null;
    if (resolvedWorkstreamId === workstreamId) {
      workstreamThreads.push(thread);
    }
  }

  const generation = categories?.[workstreamId];
  if (generation && generation.categories.length > 0) {
    const byThread = new Map<string, number>();
    const buckets = generation.categories.map((category, index) => {
      for (const id of category.threadIds) {
        if (!byThread.has(id)) byThread.set(id, index);
      }
      return {
        id: category.id,
        name: category.name,
        threads: [] as T[],
      };
    });
    const unplaced: T[] = [];
    for (const thread of workstreamThreads) {
      const index = byThread.get(thread.id);
      if (index === undefined) unplaced.push(thread);
      else buckets[index]!.threads.push(thread);
    }

    const activeBuckets = buckets.filter((bucket) => bucket.threads.length > 0);
    if (activeBuckets.length > 0) {
      const currentBucket = activeBuckets.find((bucket) =>
        bucket.threads.some((thread) => thread.id === currentRootId),
      );
      if (currentBucket) {
        const sameCategory = currentBucket.threads
          .filter((thread) => !isSelf(thread))
          .sort(compareSimilar);
        if (sameCategory.length > 0) {
          return {
            source: "category",
            categoryName: currentBucket.name,
            threads: sameCategory,
          };
        }

        const otherCategories = activeBuckets
          .filter((bucket) => bucket !== currentBucket)
          .flatMap((bucket) => bucket.threads)
          .filter((thread) => !isSelf(thread))
          .sort(compareSimilar);
        if (otherCategories.length > 0) {
          return {
            source: "other-categories",
            categoryName: currentBucket.name,
            threads: otherCategories,
          };
        }

        const otherUnplaced = unplaced
          .filter((thread) => !isSelf(thread))
          .sort(compareSimilar);
        return {
          source: "workstream",
          categoryName: null,
          threads: otherUnplaced,
        };
      }
    }
  }

  const others = workstreamThreads
    .filter((thread) => !isSelf(thread))
    .sort(compareSimilar);
  return {
    source: "workstream",
    categoryName: null,
    threads: others,
  };
}
