import {
  experimental_showErrorToast,
  type useSdk,
} from "@get-bb/plugin-sdk/app";

type Sdk = ReturnType<typeof useSdk>;

const inFlight = new Set<string>();

/** Toggles BB's pin state for one thread, ignoring overlapping clicks. */
export function toggleThreadPin(
  sdk: Sdk,
  thread: { id: string; isPinned: boolean },
): void {
  if (inFlight.has(thread.id)) return;
  inFlight.add(thread.id);
  const pinned = thread.isPinned;
  const mutation = pinned
    ? sdk.threads.unpin({ threadId: thread.id })
    : sdk.threads.pin({ threadId: thread.id });
  void mutation
    .catch((error) =>
      experimental_showErrorToast({
        error,
        fallbackMessage: pinned
          ? "Failed to unpin thread."
          : "Failed to pin thread.",
      }),
    )
    .finally(() => {
      inFlight.delete(thread.id);
    });
}
