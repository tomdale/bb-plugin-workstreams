/**
 * Coordinates advancing to the next Up Next thread after the user starts a new
 * thread, sends a message, or submits a question, approval, review, or plan
 * card (see `AdvanceOnSend`).
 *
 * Workstreams' pending-interaction surfaces register while mounted and report
 * explicit submissions and dismissals, so `AdvanceOnSend` distinguishes them
 * from native BB or third-party pending interactions (tool approvals, MCP
 * elicitations, goal confirmations) that resolve through sidebar thread state.
 */

type SubmitListener = (threadId: string | null) => void;

const listeners = new Set<SubmitListener>();
const mountedInteractions = new Map<string, number>();
const dismissedUntil = new Map<string, number>();
let enabled = false;
let paused = false;
const pauseListeners = new Set<() => void>();

/** How long a Workstreams interaction dismissal suppresses native-transition detection. */
export const DISMISS_SUPPRESS_MS = 3_000;

/** Whether `upNext.advanceOnSend` is currently enabled in Settings. */
export function isAdvanceOnSendEnabled(): boolean {
  return enabled;
}

/** Updates whether `upNext.advanceOnSend` is enabled (synced by `AdvanceOnSend`). */
export function setAdvanceOnSendEnabled(next: boolean): void {
  enabled = next;
}

/** Whether Advance after sending is temporarily paused for this session. */
export function isAdvanceOnSendPaused(): boolean {
  return paused;
}

/** Temporarily pauses or resumes Advance after sending for this session. */
export function setAdvanceOnSendPaused(next: boolean): void {
  if (paused === next) return;
  paused = next;
  for (const listener of [...pauseListeners]) listener();
}

/** Subscribes to temporary pause state changes (for `useSyncExternalStore`). */
export function subscribeAdvanceOnSendPaused(listener: () => void): () => void {
  pauseListeners.add(listener);
  return () => pauseListeners.delete(listener);
}

/** Announces a confirmed user send or card submission in `threadId`. */
export function notifyThreadSubmitted(threadId: string): void {
  dismissedUntil.delete(threadId);
  for (const listener of [...listeners]) listener(threadId);
}

/** Announces a confirmed new-thread submission from the New thread composer. */
export function notifyNewThreadSubmitted(): void {
  for (const listener of [...listeners]) listener(null);
}

export function subscribeThreadSubmitted(listener: SubmitListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Marks `threadId` as holding a live Workstreams pending-interaction renderer
 * so `AdvanceOnSend` waits for its explicit submit instead of reacting to BB's
 * `hasPendingInteraction` transition (which also flips on dismiss or failure).
 */
export function trackWorkstreamsInteraction(threadId: string): () => void {
  mountedInteractions.set(
    threadId,
    (mountedInteractions.get(threadId) ?? 0) + 1,
  );
  return () => {
    const next = (mountedInteractions.get(threadId) ?? 0) - 1;
    if (next <= 0) mountedInteractions.delete(threadId);
    else mountedInteractions.set(threadId, next);
  };
}

export function hasWorkstreamsInteraction(threadId: string): boolean {
  return (mountedInteractions.get(threadId) ?? 0) > 0;
}

/**
 * Records that the user dismissed or cancelled a Workstreams interaction on
 * `threadId`, preventing the resulting native waiter release from matching the
 * native-interaction transition check after the renderer unmounts.
 */
export function markWorkstreamsInteractionDismissed(
  threadId: string,
  now = Date.now(),
): void {
  dismissedUntil.set(threadId, now + DISMISS_SUPPRESS_MS);
}

export function wasWorkstreamsInteractionDismissed(
  threadId: string,
  now = Date.now(),
): boolean {
  const until = dismissedUntil.get(threadId);
  if (until === undefined) return false;
  if (until <= now) {
    dismissedUntil.delete(threadId);
    return false;
  }
  return true;
}

/** Resets module state between tests. */
export function resetAdvanceOnSendState(): void {
  listeners.clear();
  mountedInteractions.clear();
  dismissedUntil.clear();
  enabled = false;
  paused = false;
  pauseListeners.clear();
}
