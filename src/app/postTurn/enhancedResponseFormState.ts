/**
 * Coordinates inline interactive forms between `PostTurnDocuments` (which
 * embeds a pending form inside its turn's enhanced response) and `QuestionAnchor`
 * (which shows the composing placeholder while a brief is generating and
 * falls back to a standalone inline form when no brief is produced).
 */
import { useSyncExternalStore } from "react";

export type ThreadPresentationStatus = {
  loaded: boolean;
  enabled: boolean;
  checking: boolean;
  pendingTurnIds: ReadonlySet<string>;
  enhancedResponseTurnIds: ReadonlySet<string>;
};

const EMPTY_SET: ReadonlySet<string> = new Set();
const UNLOADED_STATUS: ThreadPresentationStatus = {
  loaded: false,
  enabled: true,
  checking: false,
  pendingTurnIds: EMPTY_SET,
  enhancedResponseTurnIds: EMPTY_SET,
};

const listeners = new Set<() => void>();
const statuses = new Map<string, ThreadPresentationStatus>();
const inlineFormHosts = new Set<{
  threadId: string;
  formId: string;
  row: HTMLElement;
}>();
/** Pending question IDs where the user clicked "Show now" on the composing placeholder. */
const shownNowIds = new Set<string>();
/** Pending question IDs where focus is currently inside the standalone fallback form. */
const focusedStandaloneAnchors = new Map<string, HTMLElement>();
type PresentationRefresher = (
  threadId: string,
) => Promise<ReadonlySet<string> | null>;

let refreshThreadFn: PresentationRefresher | null = null;
let version = 0;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

export function threadPane(element: HTMLElement | null): Element | null {
  return (
    element?.closest("[data-thread-window]") ??
    element?.closest("[data-split-pane-id]") ??
    element?.closest(".thread-scrollbar") ??
    null
  );
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

/** Registers `PostTurnDocuments`'s invalidation trigger so `QuestionAnchor` can force a fresh read after idle. */
export function registerPresentationRefresher(
  fn: PresentationRefresher | null,
): void {
  refreshThreadFn = fn;
}

/**
 * Requests a fresh `presentations` load for `threadId`. Resolves with the
 * refreshed `docTurns` set when `PostTurnDocuments` completes the scan, `null`
 * if the load failed or unmounted, or `undefined` when no refresher is mounted.
 */
export function requestPresentationRefresh(
  threadId: string,
): Promise<ReadonlySet<string> | null | undefined> {
  return Promise.resolve(refreshThreadFn?.(threadId));
}

/** Records the latest `presentations` status loaded for `threadId`. */
export function setThreadPresentationStatus(
  threadId: string,
  next: {
    enabled: boolean;
    checking: boolean;
    pendingTurnIds: Iterable<string>;
    enhancedResponseTurnIds: Iterable<string>;
  },
): void {
  const pendingTurnIds = new Set(next.pendingTurnIds);
  const enhancedResponseTurnIds = new Set(next.enhancedResponseTurnIds);
  const prev = statuses.get(threadId);
  if (
    prev &&
    prev.loaded &&
    prev.enabled === next.enabled &&
    prev.checking === next.checking &&
    sameSet(prev.pendingTurnIds, pendingTurnIds) &&
    sameSet(prev.enhancedResponseTurnIds, enhancedResponseTurnIds)
  ) {
    return;
  }
  statuses.set(threadId, {
    loaded: true,
    enabled: next.enabled,
    checking: next.checking,
    pendingTurnIds,
    enhancedResponseTurnIds,
  });
  emit();
}

/** Clears cached presentation status across all threads (e.g. prefs toggled). */
export function clearAllPresentationStatuses(): void {
  if (statuses.size === 0) return;
  statuses.clear();
  emit();
}

export function registerInlineFormHost(
  threadId: string,
  formId: string,
  row: HTMLElement,
): () => void {
  const host = { threadId, formId, row };
  inlineFormHosts.add(host);
  emit();
  return () => {
    if (inlineFormHosts.delete(host)) emit();
  };
}

/** User clicked "Show now" on the composing placeholder for `pendingId`. */
export function markShowFormNow(pendingId: string): void {
  if (shownNowIds.has(pendingId)) return;
  shownNowIds.add(pendingId);
  emit();
}

/** Clears a "Show now" override (for example once the pending form settles). */
export function clearShowFormNow(pendingId: string): void {
  let changed = false;
  if (shownNowIds.delete(pendingId)) changed = true;
  if (focusedStandaloneAnchors.delete(pendingId)) changed = true;
  if (changed) emit();
}

/** Tracks whether focus currently sits inside a standalone fallback form. */
export function setStandaloneFormFocused(
  pendingId: string,
  anchor: HTMLElement,
  focused: boolean,
): void {
  if (focused === (focusedStandaloneAnchors.get(pendingId) === anchor)) return;
  if (focused) focusedStandaloneAnchors.set(pendingId, anchor);
  else focusedStandaloneAnchors.delete(pendingId);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshotVersion(): number {
  return version;
}

/** Presentation load/composing status for `threadId`. */
export function useThreadPresentationStatus(
  threadId: string | null,
): ThreadPresentationStatus {
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion);
  if (!threadId) return UNLOADED_STATUS;
  return statuses.get(threadId) ?? UNLOADED_STATUS;
}

export function useIsEnhancedResponseHostingForm(
  threadId: string | null,
  formId: string | null,
  anchor: HTMLElement | null,
): boolean {
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion);
  if (!anchor || !formId) return false;
  const pane = threadPane(anchor);
  for (const host of inlineFormHosts) {
    if (
      host.threadId === threadId &&
      host.formId === formId &&
      host.row.isConnected &&
      threadPane(host.row) === pane
    )
      return true;
  }
  return false;
}

/** True when the user clicked "Show now" for `pendingId`. */
export function useIsShownNow(pendingId: string | null): boolean {
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion);
  return pendingId !== null && shownNowIds.has(pendingId);
}

/** True when focus currently sits inside the standalone form for `pendingId`. */
export function useIsStandaloneFormFocused(
  pendingId: string | null,
  row: HTMLElement | null,
): boolean {
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion);
  if (!row) return false;
  const anchor = pendingId && focusedStandaloneAnchors.get(pendingId);
  return !!anchor && threadPane(anchor) === threadPane(row);
}

/** Resets module state between unit tests. */
export function resetEnhancedResponseFormStateForTest(): void {
  statuses.clear();
  inlineFormHosts.clear();
  shownNowIds.clear();
  focusedStandaloneAnchors.clear();
  refreshThreadFn = null;
  version = 0;
}
