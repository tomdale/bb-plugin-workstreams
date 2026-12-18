import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { RpcContract } from "../../server/contract.ts";
import {
  parsePresentationPrefs,
  type PresentationPrefs,
} from "../../domain/postTurn/prefs.ts";

type PrefsCacheEntry = {
  value: PresentationPrefs | null;
  pending: Promise<PresentationPrefs | null> | null;
  listeners: Set<() => void>;
};

const prefsByRpc = new WeakMap<object, PrefsCacheEntry>();

function cacheFor(rpc: object): PrefsCacheEntry {
  let entry = prefsByRpc.get(rpc);
  if (!entry) {
    entry = { value: null, pending: null, listeners: new Set() };
    prefsByRpc.set(rpc, entry);
  }
  return entry;
}

function publishCached(entry: PrefsCacheEntry, prefs: PresentationPrefs) {
  entry.value = prefs;
  for (const listener of entry.listeners) listener();
}

/**
 * The Enhanced responses settings. Nothing is saved before the stored value
 * has loaded, and every save returns the stored result. Multiple callers on
 * the same plugin client share one cached read and realtime update fan-out.
 */
export function usePresentationPrefs() {
  const rpc = useRpc<RpcContract>();
  const subscribe = useCallback(
    (listener: () => void) => {
      const entry = cacheFor(rpc);
      entry.listeners.add(listener);
      return () => entry.listeners.delete(listener);
    },
    [rpc],
  );
  const getSnapshot = useCallback(() => cacheFor(rpc).value, [rpc]);
  const prefs = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    const current = cacheFor(rpc);
    if (current.value || current.pending) return;
    current.pending = rpc
      .call("presentationPrefs", null)
      .then((result) => {
        publishCached(current, result.prefs);
        return result.prefs;
      })
      .catch(() => null)
      .finally(() => {
        current.pending = null;
      });
  }, [rpc]);

  useRealtime("presentationPrefs", (payload: unknown) => {
    const raw = (payload as { prefs?: unknown } | null)?.prefs;
    if (raw) publishCached(cacheFor(rpc), parsePresentationPrefs(raw));
  });

  const save = useCallback(
    async (patch: Partial<PresentationPrefs>) => {
      const result = await rpc.call("setPresentationPrefs", { patch });
      publishCached(cacheFor(rpc), result.prefs);
    },
    [rpc],
  );
  return { prefs, save };
}
