/**
 * Side-panel Commit tab references and a lightweight per-thread surface
 * registry for overlay callers.
 *
 * Components inside a thread view (like `RecapCard` or `ArchiveHeaderAction`)
 * sit under BB's `AppNavigationSurfaceProvider` and hold that thread's
 * `ExperimentalPanelController` and `BbNavigate`. `PostTurnDocuments` and
 * `SubagentDeliveries` run in `experimental_appOverlay` outside the thread's
 * React subtree, where BB's default navigation host rejects `openTab`,
 * `openFilePreview`, and `openUrl`. Registering each open thread's panel and
 * navigator lets SHAs, file links, and URLs inside overlay-portaled enhanced responses
 * open on that thread's surface.
 */
import { useEffect } from "react";
import {
  experimental_useAppPanel,
  useBbNavigate,
  type BbNavigate,
  type ExperimentalFilePreviewOptions,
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
const threadNavigates = new Map<string, Set<BbNavigate>>();

/**
 * Registers the current thread surface's side-panel controller and navigator
 * for `experimental_appOverlay` callers.
 */
export function useRegisterThreadPanel(threadId: string | null): void {
  const panel = experimental_useAppPanel();
  const navigate = useBbNavigate();
  useEffect(() => {
    if (!threadId) return;
    let panels = threadPanels.get(threadId);
    if (!panels) {
      panels = new Set();
      threadPanels.set(threadId, panels);
    }
    panels.add(panel);
    let navigates = threadNavigates.get(threadId);
    if (!navigates) {
      navigates = new Set();
      threadNavigates.set(threadId, navigates);
    }
    navigates.add(navigate);
    return () => {
      panels.delete(panel);
      if (panels.size === 0) threadPanels.delete(threadId);
      navigates.delete(navigate);
      if (navigates.size === 0) threadNavigates.delete(threadId);
    };
  }, [threadId, panel, navigate]);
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

/**
 * Opens a live file preview in the thread's surface, trying `directNavigate`
 * first when provided and falling back to any registered navigator for
 * `threadId` (for `experimental_appOverlay` callers outside
 * `AppNavigationSurfaceProvider`).
 */
export function openThreadFilePreview(
  threadId: string | null,
  options: ExperimentalFilePreviewOptions,
  directNavigate?: BbNavigate,
): boolean {
  if (directNavigate?.experimental_openFilePreview(options)) {
    return true;
  }
  if (!threadId) return false;
  const registered = threadNavigates.get(threadId);
  if (!registered) return false;
  for (const navigate of registered) {
    if (navigate.experimental_openFilePreview(options)) {
      return true;
    }
  }
  return false;
}

/**
 * Opens an HTTP(S) URL through the thread's registered surface navigator so
 * BB's in-app browser routing applies even from `experimental_appOverlay`.
 */
export function openThreadUrl(
  threadId: string | null,
  url: string,
  directNavigate?: BbNavigate,
): boolean {
  if (!/^https?:/i.test(url)) return false;
  if (directNavigate?.openUrl(url)) {
    return true;
  }
  if (!threadId) return false;
  const registered = threadNavigates.get(threadId);
  if (!registered) return false;
  for (const navigate of registered) {
    if (navigate.openUrl(url)) {
      return true;
    }
  }
  return false;
}
