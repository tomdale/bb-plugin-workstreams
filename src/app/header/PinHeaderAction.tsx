import {
  useSdk,
  type PluginThreadHeaderActionProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Hint } from "../Hint.tsx";
import { usePrefs } from "../prefs.ts";
import { toggleThreadPin } from "../thread/pinAction.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";

/**
 * Icon-only Pin toggle in the thread header; the Threads settings section
 * turns it off. Uses BB's pin and unpin mutations directly, matching row hover
 * and thread menus, and lights up while the thread is pinned. Hidden for
 * threads outside the active sidebar list.
 */
export function PinHeaderAction({ threadId }: PluginThreadHeaderActionProps) {
  const { prefs } = usePrefs();
  const sdk = useSdk();
  const thread = useSidebarThread(threadId);

  // Hidden until preferences load, so a turned-off button never flashes.
  // Hidden and archived threads aren't in the sidebar, so there's nothing
  // to pin them into.
  if (!prefs?.threads.showPinButton || !thread) return null;

  const pinned = thread.isPinned;
  const label = pinned ? "Unpin" : "Pin";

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
        onClick={() => toggleThreadPin(sdk, thread)}
      >
        <Icon name="Pin" className="size-4" />
      </button>
    </Hint>
  );
}

/** Shared geometry with the Snooze and Archive header buttons. */
const buttonClass =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
