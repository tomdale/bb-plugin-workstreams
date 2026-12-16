import {
  experimental_useThreadRequests,
  type PluginThreadHeaderActionProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { requestArchive } from "../archive/actions.ts";
import { useRegisterThreadPanel } from "../commit/panel.ts";
import { usePrefs } from "../prefs.ts";
import { HeaderActionButton } from "../primitives/index.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";

/**
 * Icon-only Archive button in the thread header; the Threads settings section
 * turns it off. It archives through BB's own flow, as the sidebar row's
 * Archive does, so the confirmation for threads with children, the Undo toast,
 * and the move off the archived thread behave as they do everywhere else.
 * `archive` reports no result, so the button can't tell whether the user
 * confirmed and leaves where they land to BB (docs/bb-sdk-wishlist.md). The
 * recap card's Archive is a separate path: it goes through the server and is
 * offered only once the work is confirmed finished.
 */
export function ArchiveHeaderAction({
  threadId,
}: PluginThreadHeaderActionProps) {
  useRegisterThreadPanel(threadId);
  const { prefs } = usePrefs();
  const listed = useSidebarThread(threadId) !== undefined;
  const threadRequests = experimental_useThreadRequests();

  // Hidden until the preferences load, so a turned-off button never flashes.
  // Archived threads aren't in the active list, and BB's optimistic archive
  // drops the thread from it at once, which retires the button with it.
  if (!prefs?.threads.showArchiveButton || !listed) return null;

  return (
    <HeaderActionButton
      label="Archive"
      onClick={() => void requestArchive(threadRequests, [threadId])}
    >
      <Icon name="Archive" className="size-4" />
    </HeaderActionButton>
  );
}
