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

export type ThreadSubmitOptions = {
  /**
   * True when an interactive card submitted outside the thread composer, so
   * `AdvanceOnSend` stays put if the composer holds an unsent draft.
   */
  readonly preserveComposerDraft?: boolean;
};

type SubmitListener = (
  threadId: string | null,
  options?: ThreadSubmitOptions,
) => void;
type ToggleHandler = () => void;
type DraftReader = () => boolean;

const listeners = new Set<SubmitListener>();
const mountedInteractions = new Map<string, number>();
const dismissedUntil = new Map<string, number>();
const composerDraftReaders = new Map<string, Set<DraftReader>>();
let toggleHandler: ToggleHandler | null = null;

/** How long a Workstreams interaction dismissal suppresses native-transition detection. */
export const DISMISS_SUPPRESS_MS = 3_000;

/** Registers the app-wide handler invoked by `toggleAdvanceOnSend`. */
export function registerAdvanceOnSendToggler(
  handler: ToggleHandler,
): () => void {
  toggleHandler = handler;
  return () => {
    if (toggleHandler === handler) toggleHandler = null;
  };
}

/** Whether `Workstreams: toggle Advance after sending` can run right now. */
export function isAdvanceOnSendToggleAvailable(): boolean {
  return toggleHandler !== null;
}

/** Toggles Advance after sending on or off via the registered app-wide handler. */
export function toggleAdvanceOnSend(): void {
  toggleHandler?.();
}

/** Announces a confirmed user send or card submission in `threadId`. */
export function notifyThreadSubmitted(
  threadId: string,
  options?: ThreadSubmitOptions,
): void {
  dismissedUntil.delete(threadId);
  for (const listener of [...listeners]) listener(threadId, options);
}

/**
 * Registers a live check for whether `threadId`'s primary composer holds an
 * unsent draft (text, mentions, or attachments). Uses a callback ref so
 * `AdvanceOnSend` can read draft state at submit time without re-rendering on
 * keystrokes.
 */
export function registerThreadComposerDraft(
  threadId: string,
  hasDraft: DraftReader,
): () => void {
  let readers = composerDraftReaders.get(threadId);
  if (!readers) {
    readers = new Set();
    composerDraftReaders.set(threadId, readers);
  }
  readers.add(hasDraft);
  return () => {
    const current = composerDraftReaders.get(threadId);
    if (!current) return;
    current.delete(hasDraft);
    if (current.size === 0) composerDraftReaders.delete(threadId);
  };
}

export function hasThreadComposerDraft(threadId: string): boolean {
  const readers = composerDraftReaders.get(threadId);
  if (!readers) return false;
  for (const read of readers) {
    if (read()) return true;
  }
  return false;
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
  composerDraftReaders.clear();
  toggleHandler = null;
}
