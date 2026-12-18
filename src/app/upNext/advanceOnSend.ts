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
  /**
   * True when the user held Option (Alt) or ran the invert-advance composer
   * command for this submission: stays in the current thread while Auto is on,
   * and advances once to the next Up Next thread while Auto is off.
   */
  readonly invertAdvance?: boolean;
};

type SubmitListener = (
  threadId: string | null,
  options?: ThreadSubmitOptions,
) => void;
type ToggleHandler = () => void;
type DraftReader = () => boolean;
type NewThreadSubmitter = () => Promise<void>;

const NEW_THREAD_KEY = Symbol("new-thread");
type InvertKey = string | typeof NEW_THREAD_KEY;
type ArmedInvert = { readonly expiresAt: number | null };

const listeners = new Set<SubmitListener>();
const mountedInteractions = new Map<string, number>();
const dismissedUntil = new Map<string, number>();
const composerDraftReaders = new Map<string, Set<DraftReader>>();
const armedInverts = new Map<InvertKey, ArmedInvert>();
const newThreadSubmitters = new Map<string, NewThreadSubmitter>();
let toggleHandler: ToggleHandler | null = null;
let altKeyDown = false;
let currentEventAlt = false;

/** How long a Workstreams interaction dismissal suppresses native-transition detection. */
export const DISMISS_SUPPRESS_MS = 3_000;

/**
 * How long an Option-click on BB's native composer Send button stays armed
 * waiting for `composer.onSubmitted` before expiring without leaking to a
 * later plain send.
 */
export const SEND_CLICK_INVERT_MS = 1_500;

const SEND_BUTTON_SELECTOR =
  '[data-promptbox-submit-action], button[type="submit"]';

function invertKeyOf(threadId: string | null): InvertKey {
  return threadId === null ? NEW_THREAD_KEY : threadId;
}

/**
 * Arms a one-shot Auto-advance inversion for the next submission on `threadId`
 * (or the New thread composer when `null`), expiring after `SEND_CLICK_INVERT_MS`.
 */
export function armNextSubmitInvert(
  threadId: string | null,
  now = Date.now(),
): void {
  armedInverts.set(invertKeyOf(threadId), {
    expiresAt: now + SEND_CLICK_INVERT_MS,
  });
}

/** Clears any unconsumed one-shot Auto-advance inversion for `threadId`. */
export function clearArmedSubmitInvert(threadId: string | null): void {
  armedInverts.delete(invertKeyOf(threadId));
}

function consumeArmedInvert(
  threadId: string | null,
  now = Date.now(),
): boolean {
  const key = invertKeyOf(threadId);
  const armed = armedInverts.get(key);
  if (!armed) return false;
  armedInverts.delete(key);
  return armed.expiresAt === null || armed.expiresAt > now;
}

/**
 * Runs a composer submit with a scoped one-shot Auto-advance inversion that
 * stays armed across async upload/send work and clears automatically if the
 * submission fails before `onSubmitted` fires.
 */
export async function runWithInvertedAdvance<T>(
  threadId: string | null,
  submit: () => Promise<T>,
): Promise<T> {
  const key = invertKeyOf(threadId);
  const entry: ArmedInvert = { expiresAt: null };
  armedInverts.set(key, entry);
  try {
    return await submit();
  } finally {
    if (armedInverts.get(key) === entry) armedInverts.delete(key);
  }
}

/**
 * Watches a primary composer container so Option-clicking BB's native Send
 * button inverts Auto-advance for that send, while plain clicks or plain Enter
 * clear any stale armed inversion (for example after a blocked click).
 */
export function observeComposerSendModifier(
  primary: HTMLElement,
  threadId: string | null,
): () => void {
  const onClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest(SEND_BUTTON_SELECTOR);
    if (
      !button ||
      button.closest("[data-app-composer-role]") !== primary ||
      button.closest('[role="dialog"], [data-inline-message-editor-frame]')
    ) {
      return;
    }
    if (event.altKey) armNextSubmitInvert(threadId);
    else clearArmedSubmitInvert(threadId);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (
      !(target instanceof Element) ||
      target.closest("[data-app-composer-role]") !== primary ||
      target.closest('[role="dialog"], [data-inline-message-editor-frame]')
    ) {
      return;
    }
    clearArmedSubmitInvert(threadId);
  };
  primary.addEventListener("click", onClick, true);
  primary.addEventListener("keydown", onKeyDown, true);
  return () => {
    primary.removeEventListener("click", onClick, true);
    primary.removeEventListener("keydown", onKeyDown, true);
    clearArmedSubmitInvert(threadId);
  };
}

/**
 * Registers the New thread composer's routed submitter so the invert-advance
 * composer command sends with Workstreams' workstream routing metadata.
 */
export function registerNewThreadSubmitter(
  draftKey: string,
  submit: NewThreadSubmitter,
): () => void {
  newThreadSubmitters.set(draftKey, submit);
  return () => {
    if (newThreadSubmitters.get(draftKey) === submit) {
      newThreadSubmitters.delete(draftKey);
    }
  };
}

/** Invokes the registered routed submitter for a New thread draft, if mounted. */
export function submitNewThreadDraft(draftKey: string): Promise<void> | null {
  const submit = newThreadSubmitters.get(draftKey);
  return submit ? submit() : null;
}

/**
 * Tracks whether the Option (Alt) modifier is active during the current user
 * gesture so interactive cards whose submit callbacks omit the raw DOM event
 * can read `isAltModifierActive()` synchronously when submission starts.
 */
export function trackAltModifier(): () => void {
  if (typeof window === "undefined") return () => {};
  const onKeyDown = (event: KeyboardEvent) => {
    altKeyDown = event.altKey || event.key === "Alt";
  };
  const onKeyUp = (event: KeyboardEvent) => {
    altKeyDown = event.altKey && event.key !== "Alt";
  };
  const onPointer = (event: MouseEvent | PointerEvent) => {
    if (!event.altKey) return;
    currentEventAlt = true;
    queueMicrotask(() => {
      currentEventAlt = false;
    });
  };
  const onBlur = () => {
    altKeyDown = false;
    currentEventAlt = false;
  };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("click", onPointer, true);
  window.addEventListener("blur", onBlur);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("click", onPointer, true);
    window.removeEventListener("blur", onBlur);
    altKeyDown = false;
    currentEventAlt = false;
  };
}

/** True when Option (Alt) is held on the current click or keyboard gesture. */
export function isAltModifierActive(): boolean {
  return altKeyDown || currentEventAlt;
}

/**
 * True when an open composer typeahead menu or an inline sent-message editor
 * owns Enter, so Workstreams' invert-advance composer command yields to BB.
 */
export function isComposerSendShortcutBlocked(): boolean {
  if (typeof document === "undefined") return false;
  if (document.querySelector("[data-promptbox-typeahead-menu]") !== null) {
    return true;
  }
  return (
    document.activeElement?.closest("[data-inline-message-editor-frame]") !==
    null
  );
}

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
  const invertAdvance =
    options?.invertAdvance === true || consumeArmedInvert(threadId);
  const effectiveOptions = invertAdvance
    ? { ...options, invertAdvance: true }
    : options;
  for (const listener of [...listeners]) listener(threadId, effectiveOptions);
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
export function notifyNewThreadSubmitted(
  options?: Pick<ThreadSubmitOptions, "invertAdvance">,
): void {
  const invertAdvance =
    options?.invertAdvance === true || consumeArmedInvert(null);
  const effectiveOptions = invertAdvance ? { invertAdvance: true } : options;
  for (const listener of [...listeners]) listener(null, effectiveOptions);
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
  armedInverts.clear();
  newThreadSubmitters.clear();
  toggleHandler = null;
  altKeyDown = false;
  currentEventAlt = false;
}
