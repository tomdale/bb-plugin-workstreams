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
  briefTurnIds: ReadonlySet<string>;
};

const EMPTY_SET: ReadonlySet<string> = new Set();
const UNLOADED_STATUS: ThreadPresentationStatus = {
  loaded: false,
  enabled: true,
  checking: false,
  pendingTurnIds: EMPTY_SET,
  briefTurnIds: EMPTY_SET,
};

const listeners = new Set<() => void>();
const statuses = new Map<string, ThreadPresentationStatus>();
/** Ref-counted mounted enhanced responses keyed by `${threadId}:${turnId}` (supports split panes). */
const mountedBriefTurns = new Map<string, number>();
/** Ref-counted mounted enhanced responses that are currently the latest row of `threadId`. */
const mountedLatestBriefByThread = new Map<string, number>();
/** Pending question IDs where the user clicked "Show now" on the composing placeholder. */
const shownNowIds = new Set<string>();
/** Pending question IDs where focus is currently inside the standalone fallback form. */
const focusedStandaloneIds = new Set<string>();
type PresentationRefresher = (
  threadId: string,
) => Promise<ReadonlySet<string> | null>;

let refreshThreadFn: PresentationRefresher | null = null;
let version = 0;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

function turnKey(threadId: string, turnId: string): string {
  return `${threadId}:${turnId}`;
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
    briefTurnIds: Iterable<string>;
  },
): void {
  const pendingTurnIds = new Set(next.pendingTurnIds);
  const briefTurnIds = new Set(next.briefTurnIds);
  const prev = statuses.get(threadId);
  if (
    prev &&
    prev.loaded &&
    prev.enabled === next.enabled &&
    prev.checking === next.checking &&
    sameSet(prev.pendingTurnIds, pendingTurnIds) &&
    sameSet(prev.briefTurnIds, briefTurnIds)
  ) {
    return;
  }
  statuses.set(threadId, {
    loaded: true,
    enabled: next.enabled,
    checking: next.checking,
    pendingTurnIds,
    briefTurnIds,
  });
  emit();
}

/** Clears cached presentation status across all threads (e.g. prefs toggled). */
export function clearAllPresentationStatuses(): void {
  if (statuses.size === 0) return;
  statuses.clear();
  emit();
}

/**
 * Registers a live enhanced response currently mounted in the timeline DOM for
 * `(threadId, turnId)`. Reference-counted so split views unmounting one pane
 * keep the other pane's brief registered.
 */
export function registerMountedBrief(
  threadId: string,
  turnId: string,
  isLatestRow: boolean,
): () => void {
  const key = turnKey(threadId, turnId);
  const prev = mountedBriefTurns.get(key) ?? 0;
  mountedBriefTurns.set(key, prev + 1);
  let latestChanged = false;
  if (isLatestRow) {
    const prevLatest = mountedLatestBriefByThread.get(threadId) ?? 0;
    mountedLatestBriefByThread.set(threadId, prevLatest + 1);
    latestChanged = prevLatest === 0;
  }
  if (prev === 0 || latestChanged) emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = (mountedBriefTurns.get(key) ?? 1) - 1;
    let changed = false;
    if (next <= 0) {
      mountedBriefTurns.delete(key);
      changed = true;
    } else {
      mountedBriefTurns.set(key, next);
    }
    if (isLatestRow) {
      const nextLatest = (mountedLatestBriefByThread.get(threadId) ?? 1) - 1;
      if (nextLatest <= 0) {
        mountedLatestBriefByThread.delete(threadId);
        changed = true;
      } else {
        mountedLatestBriefByThread.set(threadId, nextLatest);
      }
    }
    if (changed) emit();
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
  if (focusedStandaloneIds.delete(pendingId)) changed = true;
  if (changed) emit();
}

/** Tracks whether focus currently sits inside a standalone fallback form. */
export function setStandaloneFormFocused(
  pendingId: string,
  focused: boolean,
): void {
  const had = focusedStandaloneIds.has(pendingId);
  if (focused === had) return;
  if (focused) focusedStandaloneIds.add(pendingId);
  else focusedStandaloneIds.delete(pendingId);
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

/**
 * True when a live enhanced response matching `(threadId, turnId)` is currently
 * mounted in the timeline DOM and able to host the inline form.
 */
export function useIsBriefHostingForm(
  threadId: string | null,
  turnId: string | null,
  pendingId: string | null,
): boolean {
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion);
  if (!threadId) return false;
  if (pendingId && focusedStandaloneIds.has(pendingId)) return false;
  if (turnId !== null) {
    return (mountedBriefTurns.get(turnKey(threadId, turnId)) ?? 0) > 0;
  }
  return (mountedLatestBriefByThread.get(threadId) ?? 0) > 0;
}

/** True when the user clicked "Show now" for `pendingId`. */
export function useIsShownNow(pendingId: string | null): boolean {
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion);
  return pendingId !== null && shownNowIds.has(pendingId);
}

/** True when focus currently sits inside the standalone form for `pendingId`. */
export function useIsStandaloneFormFocused(pendingId: string | null): boolean {
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion);
  return pendingId !== null && focusedStandaloneIds.has(pendingId);
}

/** Resets module state between unit tests. */
export function resetBriefFormStateForTest(): void {
  statuses.clear();
  mountedBriefTurns.clear();
  mountedLatestBriefByThread.clear();
  shownNowIds.clear();
  focusedStandaloneIds.clear();
  refreshThreadFn = null;
  version = 0;
}
