import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { questionChannel } from "../../../domain/changes.ts";
import type { RpcContract } from "../../../server/contract.ts";
import { shareJson } from "../../structuralSharing.ts";

const MISSING_READS = 3;
const SETTLED_KEPT = 200;

export interface TimelineHistoryRowRef {
  readonly id: string;
  readonly threadId: string;
}

/**
 * Shared timeline receipt loader for `question_at` history records
 * (`PrReviewHistoryInline`, `ReviewTriageHistoryInline`,
 * `PrApprovalHistoryInline`, and `QuestionHistoryInline`).
 *
 * Handles coalescing overlapping realtime reloads, stopping after
 * `MISSING_READS` consecutive misses, structural sharing via `shareJson`, and
 * optional LRU caching of settled records across virtualized timeline remounts.
 */
export function useTimelineHistoryLoader<T>({
  row,
  direct,
  parse,
  preferStoredResult,
  settles,
  cache,
  cacheKey,
}: {
  row: TimelineHistoryRowRef;
  /** Record parsed directly from the timeline payload, when available. */
  direct: T | null;
  /** Validates and narrows the raw `question_at` RPC response. */
  parse: (raw: unknown) => T | null;
  /** When true, reads `question_at` even if `direct` is present and prefers a stored record that matches `preferStoredResult`. */
  preferStoredResult?: (record: T) => boolean;
  /** Reports whether a loaded record is final and needs no further polling. */
  settles?: (record: T) => boolean;
  /** Optional per-SDK LRU cache of settled records. */
  cache?: Map<string, T | null>;
  cacheKey?: string;
}): T | null {
  const rpc = useRpc<RpcContract>();
  const [loaded, setLoaded] = useState<{
    rowId: string;
    record: T | null;
    settled: boolean;
  } | null>(() =>
    cache && cacheKey && cache.has(cacheKey)
      ? { rowId: row.id, record: cache.get(cacheKey) ?? null, settled: true }
      : null,
  );

  const directRef = useRef(direct);
  const parseRef = useRef(parse);
  const settlesRef = useRef(settles);
  const preferStoredRef = useRef(preferStoredResult);
  const finalRef = useRef(false);

  const isSettled =
    (loaded?.rowId === row.id && loaded.settled) || Boolean(direct);

  useEffect(() => {
    directRef.current = direct;
    parseRef.current = parse;
    settlesRef.current = settles;
    preferStoredRef.current = preferStoredResult;
    finalRef.current = isSettled;
  });

  const scheduler = useRef({
    key: "",
    generation: 0,
    inFlight: false,
    trailing: false,
    missing: 0,
  });

  const load = useCallback(
    async (initial = false) => {
      const prefix = `${row.threadId}:form:`;
      if (!row.id.startsWith(prefix)) return;
      if (directRef.current && !preferStoredRef.current) return;
      if (!initial && finalRef.current) return;

      const state = scheduler.current;
      if (state.key !== row.id) {
        state.key = row.id;
        state.generation++;
        state.inFlight = false;
        state.trailing = false;
        state.missing = 0;
      }

      if (cache && cacheKey && cache.has(cacheKey)) {
        const cached = cache.get(cacheKey) ?? null;
        setLoaded((previous) =>
          previous?.rowId === row.id && previous.settled
            ? previous
            : { rowId: row.id, record: cached, settled: true },
        );
        return;
      }

      if (state.inFlight) {
        state.trailing = true;
        return;
      }

      state.inFlight = true;
      const generation = state.generation;
      try {
        do {
          state.trailing = false;
          const raw = await rpc
            .call("question_at", {
              threadId: row.threadId,
              interactionId: row.id.slice(prefix.length),
            })
            .catch(() => null);
          if (state.generation !== generation) return;
          const value = parseRef.current(raw);
          state.missing = value ? 0 : state.missing + 1;
          const done = value
            ? (settlesRef.current?.(value) ?? false)
            : state.missing >= MISSING_READS;
          if (done && cache && cacheKey) {
            cache.set(cacheKey, value);
            if (cache.size > SETTLED_KEPT) {
              const firstKey = cache.keys().next().value;
              if (firstKey !== undefined) cache.delete(firstKey);
            }
          }
          setLoaded((previous) => {
            if (previous?.rowId === row.id) {
              const record = shareJson(previous.record, value);
              return record === previous.record && previous.settled === done
                ? previous
                : { rowId: row.id, record, settled: done };
            }
            return { rowId: row.id, record: value, settled: done };
          });
          if (directRef.current || done) state.trailing = false;
        } while (state.trailing);
      } finally {
        if (state.generation === generation) state.inFlight = false;
      }
    },
    [rpc, row.id, row.threadId, cache, cacheKey],
  );

  useEffect(() => {
    const state = scheduler.current;
    state.generation++;
    state.inFlight = false;
    state.trailing = false;
    state.missing = 0;
    void Promise.resolve().then(() => load(true));
    return () => {
      state.generation++;
      state.inFlight = false;
      state.trailing = false;
    };
  }, [load]);

  useRealtime(questionChannel(row.threadId), () => {
    void load(false);
  });

  const record = loaded?.rowId === row.id ? loaded.record : null;
  if (preferStoredResult) {
    return record && preferStoredResult(record) ? record : (direct ?? record);
  }
  return direct ?? record;
}
