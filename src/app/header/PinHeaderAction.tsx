import {
  experimental_showErrorToast,
  useSdk,
  type PluginThreadHeaderActionProps,
} from "@get-bb/plugin-sdk/app";
import { useRef } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";
import { usePrefs } from "../prefs.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";

/**
 * Icon-only Pin toggle in the thread header; the Threads settings section
 * turns it off. Uses BB's pin and unpin mutations directly, matching the
 * sidebar row menu, and lights up while the thread is pinned. Hidden for
 * threads outside the active sidebar list.
 */
export function PinHeaderAction({ threadId }: PluginThreadHeaderActionProps) {
  const { prefs } = usePrefs();
  const sdk = useSdk();
  const thread = useSidebarThread(threadId);
  const inFlight = useRef(new Set<string>());

  // Hidden until preferences load, so a turned-off button never flashes.
  // Hidden and archived threads aren't in the sidebar, so there's nothing
  // to pin them into.
  if (!prefs?.threads.showPinButton || !thread) return null;

  const pinned = thread.isPinned;
  const label = pinned ? "Unpin" : "Pin";

  const toggle = () => {
    if (inFlight.current.has(threadId)) return;
    inFlight.current.add(threadId);
    const mutation = pinned
      ? sdk.threads.unpin({ threadId })
      : sdk.threads.pin({ threadId });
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
        inFlight.current.delete(threadId);
      });
  };

  return (
    <Hint label={label} side="bottom">
      <button
        type="button"
        className={cn(
          buttonClass,
          pinned
            ? "bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.12]"
            : "text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
        aria-label={label}
        aria-pressed={pinned}
        onClick={toggle}
      >
        <Icon name="Pin" className="size-4" />
      </button>
    </Hint>
  );
}

/** Shared geometry with the Snooze and Archive header buttons. */
const buttonClass =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
