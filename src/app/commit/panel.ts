/**
 * Side-panel Commit tab references and a lightweight per-thread panel registry.
 *
 * Components inside a thread view (like `RecapCard` or `ArchiveHeaderAction`)
 * hold that thread's `ExperimentalPanelController` from `experimental_useAppPanel()`.
 * `PostTurnDocuments` runs in an `experimental_appOverlay` outside the thread's
 * React subtree, so registering each open thread's panel controller lets SHAs
 * inside enhanced documents open the Commit tab on that thread's side panel.
 */
import { useEffect } from "react";
import {
  experimental_useAppPanel,
  type ExperimentalPanelController,
} from "@get-bb/plugin-sdk/app";

export const THREAD_COMMIT_TAB = {
  id: "commit",
  context: { kind: "thread" as const },
  availability: "action" as const,
};

export const HOME_COMMIT_TAB = {
  id: "commit",
  context: { kind: "nav-panel" as const, panelId: "home" },
  availability: "action" as const,
};

const threadPanels = new Map<string, Set<ExperimentalPanelController>>();

/** Registers the current thread surface's side-panel controller for overlay callers. */
export function useRegisterThreadPanel(threadId: string | null): void {
  const panel = experimental_useAppPanel();
  useEffect(() => {
    if (!threadId) return;
    let set = threadPanels.get(threadId);
    if (!set) {
      set = new Set();
      threadPanels.set(threadId, set);
    }
    set.add(panel);
    return () => {
      set.delete(panel);
      if (set.size === 0) threadPanels.delete(threadId);
    };
  }, [threadId, panel]);
}

export function openCommitTab(
  panel: ExperimentalPanelController,
  tab: typeof THREAD_COMMIT_TAB | typeof HOME_COMMIT_TAB,
  sha: string,
  environmentId: string,
): boolean {
  const cleanSha = sha.trim();
  if (!cleanSha || !environmentId) return false;
  return panel.openTab({
    tab,
    params: { sha: cleanSha, environmentId },
    title: cleanSha.slice(0, 7),
  });
}

/**
 * Opens a commit in the thread's side panel, trying `directPanel` first (when
 * already inside a thread surface) and falling back to any registered panel
 * controller for `threadId` (for `experimental_appOverlay` callers).
 */
export function openThreadCommitTab(
  threadId: string | null,
  sha: string,
  environmentId: string,
  directPanel?: ExperimentalPanelController,
): boolean {
  if (
    directPanel &&
    openCommitTab(directPanel, THREAD_COMMIT_TAB, sha, environmentId)
  ) {
    return true;
  }
  if (!threadId) return false;
  const registered = threadPanels.get(threadId);
  if (!registered) return false;
  for (const controller of registered) {
    if (openCommitTab(controller, THREAD_COMMIT_TAB, sha, environmentId)) {
      return true;
    }
  }
  return false;
}
