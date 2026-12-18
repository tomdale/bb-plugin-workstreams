/**
 * Lightweight client coordination for thread arrival crowns: tracks threads
 * that the user explicitly skipped (so leaving does not trigger the 5-second
 * dwell clear) and optimistic local clears while the RPC completes.
 */

const skippedThreads = new Set<string>();
const optimisticCleared = new Set<string>();
const listeners = new Set<() => void>();

let version = 0;

function emit(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

export function subscribeArrivalUi(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getArrivalUiVersion(): number {
  return version;
}

/**
 * Marks `threadId` as explicitly skipped so leaving it immediately afterward
 * preserves its arrival crown regardless of how long the user stayed.
 */
export function markArrivalSkipped(threadId: string): void {
  skippedThreads.add(threadId);
}

/** Consumes and returns whether `threadId` was skipped before leaving. */
export function consumeArrivalSkipped(threadId: string): boolean {
  return skippedThreads.delete(threadId);
}

/** Optimistically hides `threadId`'s arrival crown while `clearArrival` runs. */
export function markArrivalClearing(threadId: string): void {
  if (optimisticCleared.has(threadId)) return;
  optimisticCleared.add(threadId);
  emit();
}

/** Reconciles optimistic state once the server confirms removal (or on error). */
export function unmarkArrivalClearing(threadId: string): void {
  if (!optimisticCleared.delete(threadId)) return;
  emit();
}

export function isArrivalClearing(threadId: string): boolean {
  return optimisticCleared.has(threadId);
}
