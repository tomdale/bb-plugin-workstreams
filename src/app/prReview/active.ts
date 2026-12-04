/**
 * Per-thread bridge from BB's pending-interaction mount to the review card.
 *
 * BB hands `submit` and `cancel` only to the component it mounts in its
 * pending-interaction shell, but the card has been open above the composer
 * since the first finding streamed in. The shell's component registers its
 * callbacks here, and the composer card picks them up without remounting, so
 * the reviewer's place, edits, and expanded dialog survive the handoff.
 */
import { useSyncExternalStore } from "react";
import type { JsonValue } from "@get-bb/plugin-sdk";

export interface LiveReview {
  interactionId: string;
  session: string;
  submit: (value: JsonValue) => Promise<void>;
  cancel: () => Promise<void>;
}

const live = new Map<string, LiveReview>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Registers the live interaction for a thread; returns its unregister. */
export function registerLiveReview(
  threadId: string,
  review: LiveReview,
): () => void {
  live.set(threadId, review);
  emit();
  return () => {
    if (live.get(threadId) !== review) return;
    live.delete(threadId);
    emit();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLiveReview(threadId: string | null): LiveReview | null {
  return useSyncExternalStore(
    subscribe,
    () => (threadId ? (live.get(threadId) ?? null) : null),
    () => null,
  );
}
