/**
 * The thread's review triage session, shared by every consumer in one client.
 * Subscribes to `reviewTriageChannel(threadId)` and re-reads after every
 * server update or reconnect.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import type { RpcContract } from "../../server/contract.ts";
import type { ReviewTriageSession } from "../../server/reviewTriage/contracts.ts";
import { reviewTriageChannel } from "../../domain/changes.ts";
import { shareJson } from "../structuralSharing.ts";

type Rpc = ReturnType<typeof useRpc<RpcContract>>;

const RETRY_MS = 2000;

class ReviewTriageClientStore {
  private value: ReviewTriageSession | null = null;
  private listeners = new Set<() => void>();
  private reading = false;
  private dirty = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private lifetime = 0;

  constructor(
    private readonly rpc: Rpc,
    private readonly threadId: string,
    private readonly session: string | null,
    private readonly owner: Map<string, ReviewTriageClientStore>,
    private readonly key: string,
  ) {}

  snapshot = (): ReviewTriageSession | null => this.value;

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

  refresh = (): void => {
    if (this.listeners.size === 0) return;
    this.dirty = true;
    if (this.reading) return;
    this.reading = true;
    queueMicrotask(() => void this.fetch());
  };

  accept = (value: ReviewTriageSession): void => {
    if (this.session !== null && value.session !== this.session) return;
    if (this.session === null && value.status !== "awaiting_review") {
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
            ? await this.rpc.call("review_triage_session", {
                threadId: this.threadId,
                session: this.session,
              })
            : await this.rpc.call("review_triage_active", {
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

  private publish(value: ReviewTriageSession | null): void {
    if (
      value &&
      this.value &&
      value.session === this.value.session &&
      value.updatedAt < this.value.updatedAt
    ) {
      return;
    }
    const next = shareJson(this.value, value);
    if (next === this.value) return;
    this.value = next;
    for (const listener of this.listeners) listener();
  }
}

const clients = new WeakMap<object, Rpc>();
const stores = new WeakMap<Rpc, Map<string, ReviewTriageClientStore>>();

function useStore(
  threadId: string | null,
  session: string | null,
): ReviewTriageClientStore | null {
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
    store = new ReviewTriageClientStore(rpc, threadId, session, byKey, key);
    byKey.set(key, store);
  }
  return store;
}

const emptySnapshot = (): ReviewTriageSession | null => null;
const emptySubscribe = (): (() => void) => () => {};

export function usePublishReviewTriageSession(): (
  value: ReviewTriageSession,
) => void {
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

export function useReviewTriageSession(
  threadId: string | null,
  session: string | null = null,
): ReviewTriageSession | null {
  const store = useStore(threadId, session);
  const value = useSyncExternalStore(
    store?.subscribe ?? emptySubscribe,
    store?.snapshot ?? emptySnapshot,
    emptySnapshot,
  );
  useRealtime(
    reviewTriageChannel(threadId ?? ""),
    store?.refresh ?? (() => {}),
  );
  const connection = useRealtimeConnectionState();
  const previous = useRef(connection);
  useEffect(() => {
    const was = previous.current;
    previous.current = connection;
    if (store && connection === "connected" && was !== "connected") {
      store.refresh();
    }
  }, [connection, store]);
  return value;
}
