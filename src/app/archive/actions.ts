/**
 * Coordination between surfaces that initiate an archive and
 * `AdvanceAfterLeaving`:
 *
 * - `requestArchive` wraps BB's `requestArchive` flow (header button, sidebar
 *   row) so `AdvanceAfterLeaving` knows an in-app BB archive is still in
 *   flight while BB's optimistic update has already removed the thread from
 *   the sidebar.
 * - `markRecapArchive` marks archives initiated from the recap card, which
 *   archive through the plugin server rather than BB's `ThreadActionsProvider`,
 *   so BB neither navigates away nor posts its own archive toast.
 */
import type { ExperimentalThreadRequests } from "@get-bb/plugin-sdk/app";

const inFlightRequests = new Map<string, number>();
const requestListeners = new Set<() => void>();

/**
 * Threads archived from the recap card in the last minute, awaiting the
 * sidebar update that drops them from view.
 */
const recapArchives = new Map<string, number>();
const RECAP_ARCHIVE_TTL_MS = 60_000;

/**
 * Invokes BB's archive flow and tracks the affected thread ids until the
 * promise settles (including any child-thread confirmation dialog and the
 * server request).
 */
export function requestArchive(
  threadRequests: Pick<ExperimentalThreadRequests, "requestArchive">,
  threadIds: readonly string[],
): Promise<void> {
  const unique = [...new Set(threadIds)];
  for (const id of unique) {
    inFlightRequests.set(id, (inFlightRequests.get(id) ?? 0) + 1);
  }
  const release = () => {
    for (const id of unique) {
      const next = (inFlightRequests.get(id) ?? 1) - 1;
      if (next <= 0) inFlightRequests.delete(id);
      else inFlightRequests.set(id, next);
    }
    for (const listener of requestListeners) listener();
  };
  let result: Promise<void>;
  try {
    result = Promise.resolve(threadRequests.requestArchive(threadIds));
  } catch (cause) {
    release();
    return Promise.reject(cause);
  }
  return result.finally(release);
}

/** Whether any thread id in `ids` has an in-flight `requestArchive` call. */
export function hasPendingArchiveRequest(ids: Iterable<string>): boolean {
  for (const id of ids) {
    if ((inFlightRequests.get(id) ?? 0) > 0) return true;
  }
  return false;
}

/** Notifies when a tracked `requestArchive` call settles. */
export function subscribeArchiveRequests(listener: () => void): () => void {
  requestListeners.add(listener);
  return () => {
    requestListeners.delete(listener);
  };
}

/** Records that the recap card is archiving `threadId` via the plugin server. */
export function markRecapArchive(threadId: string, now = Date.now()): void {
  recapArchives.set(threadId, now);
}

/** Clears a recap archive mark if the server call fails before archiving. */
export function clearRecapArchive(threadId: string): void {
  recapArchives.delete(threadId);
}

/**
 * Returns whether the recap card recently archived `threadId`, consuming the
 * mark so a later unarchive and re-archive through BB is not mistaken for one.
 */
export function consumeRecapArchive(
  threadId: string,
  now = Date.now(),
): boolean {
  for (const [id, at] of recapArchives) {
    if (now - at > RECAP_ARCHIVE_TTL_MS) recapArchives.delete(id);
  }
  return recapArchives.delete(threadId);
}
