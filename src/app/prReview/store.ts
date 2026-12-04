/**
 * The thread's pull request review session, shared by every consumer in one
 * client. The server signals each change (a finding streamed in, a saved
 * draft, finalization, submission) on the thread's PR review channel, and a
 * read follows each signal. Without a session ID the store reads the
 * thread's active (streaming or awaiting review) session; with one it reads
 * that session, which the Queue and the pending card use.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import type { RpcContract } from "../../server/contract.ts";
import type { PrReviewSession } from "../../server/prReview/contracts.ts";
import { prReviewChannel } from "../../domain/changes.ts";
import { shareJson } from "../structuralSharing.ts";

type Rpc = ReturnType<typeof useRpc<RpcContract>>;

const RETRY_MS = 2000;

class PrReviewSessionStore {
  private value: PrReviewSession | null = null;
  private listeners = new Set<() => void>();
  private reading = false;
  private dirty = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private lifetime = 0;

  constructor(
    private readonly rpc: Rpc,
    private readonly threadId: string,
    private readonly session: string | null,
    private readonly owner: Map<string, PrReviewSessionStore>,
    private readonly key: string,
  ) {}

  snapshot = (): PrReviewSession | null => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.lifetime += 1;
      this.owner.set(this.key, this);
      this.refresh();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size > 0) return;
      this.lifetime += 1;
      this.value = null;
      if (this.retry !== null) clearTimeout(this.retry);
      this.retry = null;
      if (this.owner.get(this.key) === this) this.owner.delete(this.key);
    };
  };

  /** Reads again; a signal during a read schedules one trailing read. */
  refresh = (): void => {
    if (this.listeners.size === 0) return;
    this.dirty = true;
    if (this.reading) return;
    this.reading = true;
    queueMicrotask(() => void this.fetch());
  };

  /** Publishes a session the caller already has, such as a save's echo. */
  accept = (value: PrReviewSession): void => {
    if (this.session !== null && value.session !== this.session) return;
    if (
      this.session === null &&
      value.status !== "streaming" &&
      value.status !== "awaiting_review"
    ) {
      this.publish(null);
      return;
    }
    this.publish(value);
  };

  private async fetch(): Promise<void> {
    try {
      while (this.dirty && this.listeners.size > 0) {
        this.dirty = false;
        const lifetime = this.lifetime;
        try {
          const value = this.session
            ? await this.rpc.call("pr_review_session", {
                threadId: this.threadId,
                session: this.session,
              })
            : await this.rpc.call("pr_review_active", {
                threadId: this.threadId,
              });
          if (lifetime === this.lifetime && !this.dirty) this.publish(value);
        } catch {
          if (this.retry === null && lifetime === this.lifetime) {
            this.retry = setTimeout(() => {
              this.retry = null;
              this.refresh();
            }, RETRY_MS);
          }
        }
      }
    } finally {
      this.reading = false;
    }
  }

  /**
   * Publishes a read or an echo. Reads and save echoes can land out of
   * order, so one older than the session already shown is dropped.
   */
  private publish(value: PrReviewSession | null): void {
    if (
      value &&
      this.value &&
      value.session === this.value.session &&
      value.updatedAt < this.value.updatedAt
    )
      return;
    const next = shareJson(this.value, value);
    if (next === this.value) return;
    this.value = next;
    for (const listener of this.listeners) listener();
  }
}

const clients = new WeakMap<object, Rpc>();
const stores = new WeakMap<Rpc, Map<string, PrReviewSessionStore>>();

function useStore(
  threadId: string | null,
  session: string | null,
): PrReviewSessionStore | null {
  const candidate = useRpc<RpcContract>();
  const sdk = useSdk();
  if (!threadId) return null;
  let rpc = clients.get(sdk);
  if (!rpc) {
    rpc = candidate;
    clients.set(sdk, rpc);
  }
  let byKey = stores.get(rpc);
  if (!byKey) {
    byKey = new Map();
    stores.set(rpc, byKey);
  }
  const key = `${threadId}\n${session ?? ""}`;
  let store = byKey.get(key);
  if (!store) {
    store = new PrReviewSessionStore(rpc, threadId, session, byKey, key);
    byKey.set(key, store);
  }
  return store;
}

const emptySnapshot = (): PrReviewSession | null => null;
const emptySubscribe = (): (() => void) => () => {};

/** Publishes a saved session to every store of its thread. */
export function usePublishPrReviewSession(): (value: PrReviewSession) => void {
  const candidate = useRpc<RpcContract>();
  const sdk = useSdk();
  return (value) => {
    const rpc = clients.get(sdk) ?? candidate;
    const byKey = stores.get(rpc);
    if (!byKey) return;
    for (const [key, store] of byKey) {
      if (key.startsWith(`${value.threadId}\n`)) store.accept(value);
    }
  };
}

/**
 * The thread's active PR review session, or the given session when `session`
 * is set. Null while loading, when the thread has none, or with no thread.
 */
export function usePrReviewSession(
  threadId: string | null,
  session: string | null = null,
): PrReviewSession | null {
  const store = useStore(threadId, session);
  const value = useSyncExternalStore(
    store?.subscribe ?? emptySubscribe,
    store?.snapshot ?? emptySnapshot,
    emptySnapshot,
  );
  useRealtime(prReviewChannel(threadId ?? ""), store?.refresh ?? (() => {}));
  const connection = useRealtimeConnectionState();
  const previous = useRef(connection);
  useEffect(() => {
    const was = previous.current;
    previous.current = connection;
    if (store && connection === "connected" && was !== "connected")
      store.refresh();
  }, [connection, store]);
  return value;
}
