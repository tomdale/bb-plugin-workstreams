/**
 * Tracks which `(threadId, turnId)` pairs have a live Canvas brief in the
 * timeline so `RecapCard` switches cleanly to the slim Composer Crown when a
 * Canvas brief owns the turn, and stays as a full `RecapCard` when a turn has
 * no brief or is waiting on a late-arrival "Show brief" click.
 */
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const loadedThreads = new Set<string>();
const storedBriefTurns = new Set<string>();
const deferredLateTurns = new Set<string>();
let version = 0;

function emit() {
  version++;
  for (const listener of listeners) listener();
}

function keyOf(threadId: string, turnId: string): string {
  return `${threadId}:${turnId}`;
}

/** Records the stored Canvas brief turns loaded for one thread. */
export function setThreadBriefTurns(
  threadId: string,
  turnIds: Iterable<string>,
): void {
  const prefix = `${threadId}:`;
  const next = new Set<string>();
  for (const turnId of turnIds) next.add(keyOf(threadId, turnId));
  let changed = !loadedThreads.has(threadId);
  loadedThreads.add(threadId);
  for (const existing of [...storedBriefTurns]) {
    if (existing.startsWith(prefix) && !next.has(existing)) {
      storedBriefTurns.delete(existing);
      deferredLateTurns.delete(existing);
      changed = true;
    }
  }
  for (const key of next) {
    if (!storedBriefTurns.has(key)) {
      storedBriefTurns.add(key);
      changed = true;
    }
  }
  if (changed) emit();
}

/** Clears cached thread brief knowledge (for example when briefs are disabled). */
export function clearAllBriefTurns(): void {
  if (
    loadedThreads.size === 0 &&
    storedBriefTurns.size === 0 &&
    deferredLateTurns.size === 0
  )
    return;
  loadedThreads.clear();
  storedBriefTurns.clear();
  deferredLateTurns.clear();
  emit();
}

/** Marks a late-arriving brief as awaiting the user's "Show brief" click. */
export function setDeferredLateBrief(
  threadId: string,
  turnId: string,
  deferred: boolean,
): void {
  const key = keyOf(threadId, turnId);
  const had = deferredLateTurns.has(key);
  if (deferred === had) return;
  if (deferred) deferredLateTurns.add(key);
  else deferredLateTurns.delete(key);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): number {
  return version;
}

/**
 * True when `(threadId, turnId)` has a live Canvas brief on screen (or known
 * from the server snapshot before the thread's presentations RPC finishes) and
 * is not paused behind a late-arrival "Show brief" bar.
 */
export function useTurnHasLiveBrief(
  threadId: string | null,
  turnId: string | null,
  serverHasBrief: boolean,
): boolean {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  if (!threadId || !turnId) return false;
  const key = keyOf(threadId, turnId);
  if (deferredLateTurns.has(key)) return false;
  if (loadedThreads.has(threadId)) return storedBriefTurns.has(key);
  return serverHasBrief;
}

/** Resets module state between unit tests. */
export function resetActiveBriefsForTest(): void {
  loadedThreads.clear();
  storedBriefTurns.clear();
  deferredLateTurns.clear();
  version = 0;
}
