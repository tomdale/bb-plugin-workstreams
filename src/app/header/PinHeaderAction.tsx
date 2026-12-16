import {
  useSdk,
  type PluginThreadHeaderActionProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { usePrefs } from "../prefs.ts";
import { HeaderActionButton } from "../primitives/index.ts";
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
    <HeaderActionButton
      label={label}
      active={pinned}
      aria-pressed={pinned}
      onClick={() => toggleThreadPin(sdk, thread)}
    >
      <Icon name="Pin" className="size-4" />
    </HeaderActionButton>
  );
}
