/**
 * Tracks which `(threadId, turnId)` pairs have a live enhanced response in the
 * timeline so `RecapCard` switches cleanly to the slim Composer Crown when a
 * enhanced response owns the turn, and stays as a full `RecapCard` when a turn has
 * no brief.
 */
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const loadedThreads = new Set<string>();
const storedEnhancedResponseTurns = new Set<string>();
const arriving = new Map<string, Set<HTMLElement | null>>();
let version = 0;

export function beginArrivingEnhancedResponse(
  threadId: string,
  turnId: string,
  pane: HTMLElement | null = null,
) {
  const key = keyOf(threadId, turnId);
  const panes = arriving.get(key) ?? new Set();
  arriving.set(key, panes);
  panes.add(pane);
  emit();
}

export function settleArrivingEnhancedResponse(
  threadId: string,
  turnId: string,
  pane: HTMLElement | null = null,
) {
  const key = keyOf(threadId, turnId);
  const panes = arriving.get(key);
  if (!panes?.delete(pane)) return;
  if (!panes.size) arriving.delete(key);
  emit();
}

export function useArrivingEnhancedResponse(
  threadId: string | null,
  turnId: string | null,
  pane: HTMLElement | null,
) {
  const read = () =>
    Boolean(
      threadId && turnId && arriving.get(keyOf(threadId, turnId))?.has(pane),
    );
  return useSyncExternalStore(subscribe, read, read);
}

function emit() {
  version++;
  for (const listener of listeners) listener();
}

function keyOf(threadId: string, turnId: string): string {
  return `${threadId}:${turnId}`;
}

/** Records the stored enhanced response turns loaded for one thread. */
export function setThreadEnhancedResponseTurns(
  threadId: string,
  turnIds: Iterable<string>,
): void {
  const prefix = `${threadId}:`;
  const next = new Set<string>();
  for (const turnId of turnIds) next.add(keyOf(threadId, turnId));
  let changed = !loadedThreads.has(threadId);
  loadedThreads.add(threadId);
  for (const existing of [...storedEnhancedResponseTurns]) {
    if (existing.startsWith(prefix) && !next.has(existing)) {
      storedEnhancedResponseTurns.delete(existing);
      changed = true;
    }
  }
  for (const key of next) {
    if (!storedEnhancedResponseTurns.has(key)) {
      storedEnhancedResponseTurns.add(key);
      changed = true;
    }
  }
  if (changed) emit();
}

/** Clears cached thread brief knowledge (for example when briefs are disabled). */
export function clearAllEnhancedResponseTurns(): void {
  if (
    !loadedThreads.size &&
    !storedEnhancedResponseTurns.size &&
    !arriving.size
  )
    return;
  arriving.clear();
  loadedThreads.clear();
  storedEnhancedResponseTurns.clear();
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
 * True when `(threadId, turnId)` has a live enhanced response on screen (or known
 * from the server snapshot before the thread's presentations RPC finishes).
 */
export function useTurnHasLiveEnhancedResponse(
  threadId: string | null,
  turnId: string | null,
  serverHasEnhancedResponse: boolean,
): boolean {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  if (!threadId || !turnId) return false;
  const key = keyOf(threadId, turnId);
  if (loadedThreads.has(threadId)) return storedEnhancedResponseTurns.has(key);
  return serverHasEnhancedResponse;
}

/** Resets module state between unit tests. */
export function resetActiveEnhancedResponsesForTest(): void {
  loadedThreads.clear();
  storedEnhancedResponseTurns.clear();
  arriving.clear();
  version = 0;
}
