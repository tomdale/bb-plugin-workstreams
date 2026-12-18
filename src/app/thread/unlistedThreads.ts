/**
 * Per-RPC cache of threads missing from the sidebar's active list (archived
 * threads and hidden worker/subagent threads), read in microtask batches via
 * the `recap_agents` RPC so thread chips and hover popovers can show real
 * titles, project links, and status without N+1 calls or cross-test leakage.
 */
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useCallback, useSyncExternalStore } from "react";
import type { RpcContract } from "../../server/contract.ts";

type Rpc = ReturnType<typeof useRpc<RpcContract>>;

export type UnlistedThread = {
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly status: string;
  readonly runtimeStatus: string;
  readonly hasPendingInteraction: boolean;
  readonly isArchived: boolean;
  readonly updatedAt?: number | null;
  readonly archivedAt?: number | null;
};

/** Matches the `recap_agents` RPC schema's `threadIds` maximum length. */
const MAX_BATCH = 20;

class UnlistedThreadStore {
  /** Resolved thread metadata, or `null` when confirmed missing. */
  private readonly cache = new Map<string, UnlistedThread | null>();
  /** Transiently failed lookups: show `null` while mounted, retry on next subscription. */
  private readonly failed = new Set<string>();
  private readonly pending = new Set<string>();
  private readonly inFlight = new Set<string>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private flushScheduled = false;

  constructor(private readonly rpc: Rpc) {}

  snapshot(threadId: string): UnlistedThread | null | undefined {
    if (this.cache.has(threadId)) return this.cache.get(threadId);
    return this.failed.has(threadId) ? null : undefined;
  }

  subscribe(threadId: string, listener: () => void): () => void {
    let set = this.listeners.get(threadId);
    if (!set) {
      set = new Set();
      this.listeners.set(threadId, set);
    }
    set.add(listener);
    this.ensure(threadId);
    return () => {
      const current = this.listeners.get(threadId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(threadId);
    };
  }

  private ensure(threadId: string): void {
    if (
      this.cache.has(threadId) ||
      this.pending.has(threadId) ||
      this.inFlight.has(threadId)
    )
      return;
    this.failed.delete(threadId);
    this.pending.add(threadId);
    if (!this.flushScheduled) {
      this.flushScheduled = true;
      queueMicrotask(() => this.flush());
    }
  }

  private notify(threadId: string): void {
    const set = this.listeners.get(threadId);
    if (!set) return;
    for (const listener of set) listener();
  }

  private flush(): void {
    this.flushScheduled = false;
    if (this.pending.size === 0) return;
    const all = [...this.pending];
    this.pending.clear();
    for (let i = 0; i < all.length; i += MAX_BATCH) {
      const batch = all.slice(i, i + MAX_BATCH);
      for (const id of batch) this.inFlight.add(id);
      void this.rpc.call("recap_agents", { threadIds: batch }).then(
        ({ agents }) => {
          const byId = new Map(agents.map((a) => [a.threadId, a]));
          for (const id of batch) {
            this.inFlight.delete(id);
            this.cache.set(id, byId.get(id) ?? null);
            this.notify(id);
          }
        },
        () => {
          for (const id of batch) {
            this.inFlight.delete(id);
            this.failed.add(id);
            this.notify(id);
          }
        },
      );
    }
  }
}

const stores = new WeakMap<Rpc, UnlistedThreadStore>();

function storeFor(rpc: Rpc): UnlistedThreadStore {
  let store = stores.get(rpc);
  if (!store) {
    store = new UnlistedThreadStore(rpc);
    stores.set(rpc, store);
  }
  return store;
}

/**
 * Reads an unlisted thread's title, project, and status from the server on
 * demand. Pass `null` when the thread is already present in the sidebar so no
 * RPC is issued.
 */
export function useUnlistedThread(
  threadId: string | null,
): UnlistedThread | null | undefined {
  const rpc = useRpc<RpcContract>();
  const store = storeFor(rpc);
  const subscribe = useCallback(
    (listener: () => void) =>
      threadId ? store.subscribe(threadId, listener) : () => {},
    [store, threadId],
  );
  const snapshot = useCallback(
    () => (threadId ? store.snapshot(threadId) : undefined),
    [store, threadId],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
