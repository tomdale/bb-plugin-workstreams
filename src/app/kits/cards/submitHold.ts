/**
 * Manages the five-second undoable submission hold for review modals
 * (`PrReviewForm`, `ReviewTriageForm`).
 *
 * Submitting closes the modal immediately so it does not keep blocking the
 * screen, then runs the countdown in a Sonner toast with an Undo action.
 * Keeping the timer outside component state lets the countdown and submission
 * finish cleanly even if the user switches to another thread before it ends.
 */
import { useSyncExternalStore } from "react";
import { toast } from "sonner";

export interface StartSubmitHoldOptions {
  /** Unique key per review session, e.g. `pr-review:<sessionId>`. */
  readonly key: string;
  /** Whole seconds to wait before calling `commit`. */
  readonly seconds: number;
  /** Builds the toast title for the current remaining seconds. */
  readonly formatMessage: (remaining: number) => string;
  /** Short context line shown below the toast title. */
  readonly description?: string;
  /** Brief confirmation toast shown if Undo is clicked after the form unmounts. */
  readonly cancelledMessage?: string;
  /** Invoked when the countdown finishes without being undone. */
  readonly commit: () => void;
}

interface ActiveHold {
  readonly key: string;
  readonly toastId: string;
  readonly formatMessage: (remaining: number) => string;
  readonly description?: string;
  readonly cancelledMessage?: string;
  readonly commit: () => void;
  remaining: number;
  toastDismissed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const holds = new Map<string, ActiveHold>();
const undoHandlers = new Map<string, () => void>();
const listeners = new Map<string, Set<() => void>>();

function toastIdFor(key: string): string {
  return `ws-submit-hold:${key}`;
}

function notify(key: string): void {
  const subs = listeners.get(key);
  if (!subs) return;
  for (const listener of subs) listener();
}

function renderHoldToast(entry: ActiveHold): void {
  toast(entry.formatMessage(entry.remaining), {
    id: entry.toastId,
    duration: Infinity,
    ...(entry.description ? { description: entry.description } : {}),
    action: {
      label: "Undo",
      onClick: () => {
        undoSubmitHoldFromToast(entry.key);
      },
    },
    onDismiss: () => {
      if (holds.get(entry.key) === entry) {
        entry.toastDismissed = true;
      }
    },
  });
}

function scheduleTick(entry: ActiveHold): void {
  entry.timer = setTimeout(() => {
    if (holds.get(entry.key) !== entry) return;
    entry.remaining -= 1;
    if (entry.remaining <= 0) {
      entry.timer = null;
      holds.delete(entry.key);
      notify(entry.key);
      toast.dismiss(entry.toastId);
      entry.commit();
      return;
    }
    notify(entry.key);
    if (!entry.toastDismissed) {
      renderHoldToast(entry);
    }
    scheduleTick(entry);
  }, 1000);
}

/** Starts (or replaces) an undoable countdown hold and shows its toast. */
export function startSubmitHold(options: StartSubmitHoldOptions): void {
  cancelSubmitHold(options.key);
  if (options.seconds <= 0) {
    options.commit();
    return;
  }
  const entry: ActiveHold = {
    key: options.key,
    toastId: toastIdFor(options.key),
    formatMessage: options.formatMessage,
    ...(options.description ? { description: options.description } : {}),
    ...(options.cancelledMessage
      ? { cancelledMessage: options.cancelledMessage }
      : {}),
    commit: options.commit,
    remaining: options.seconds,
    toastDismissed: false,
    timer: null,
  };
  holds.set(options.key, entry);
  notify(options.key);
  renderHoldToast(entry);
  scheduleTick(entry);
}

/** Cancels an active hold, clears its timer, and dismisses its toast. */
export function cancelSubmitHold(key: string): boolean {
  const entry = holds.get(key);
  if (!entry) return false;
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  holds.delete(key);
  notify(key);
  toast.dismiss(entry.toastId);
  return true;
}

/** Handles clicking Undo inside the toast: cancels the hold and reopens the modal if mounted. */
function undoSubmitHoldFromToast(key: string): boolean {
  const entry = holds.get(key);
  if (!entry) return false;
  const { cancelledMessage } = entry;
  cancelSubmitHold(key);
  const onUndo = undoHandlers.get(key);
  if (onUndo) {
    onUndo();
  } else if (cancelledMessage) {
    toast(cancelledMessage);
  }
  return true;
}

/** Registers a mounted form's callback to reopen its modal when Undo is clicked in the toast. */
export function setSubmitHoldUndoHandler(
  key: string,
  handler: (() => void) | null,
): void {
  if (handler) undoHandlers.set(key, handler);
  else undoHandlers.delete(key);
}

/** Returns the remaining hold seconds for `key`, or `null` when idle. */
export function useSubmitHold(key: string): number | null {
  return useSyncExternalStore(
    (onStoreChange) => {
      let subs = listeners.get(key);
      if (!subs) {
        subs = new Set();
        listeners.set(key, subs);
      }
      subs.add(onStoreChange);
      return () => {
        subs.delete(onStoreChange);
        if (subs.size === 0) listeners.delete(key);
      };
    },
    () => holds.get(key)?.remaining ?? null,
    () => null,
  );
}

/** @internal Clears every active hold and timer (for test teardown). */
export function clearAllSubmitHolds(): void {
  for (const key of [...holds.keys()]) {
    cancelSubmitHold(key);
  }
  undoHandlers.clear();
}
