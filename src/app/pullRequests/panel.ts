/**
 * The thread side panel's Pull request tab: how a thread surface opens one of
 * its pull requests there, and what the tab's params hold. The tab is an
 * action tab, so each pull request opened this way gets its own instance,
 * titled by its number, as the Commit tab does for each commit.
 */
import type {
  ExperimentalPanelController,
  JsonValue,
} from "@get-bb/plugin-sdk/app";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";

export const THREAD_PULL_REQUEST_TAB = {
  id: "pull-request",
  context: { kind: "thread" as const },
  availability: "action" as const,
};

/** The tab's params: the tracked pull request it shows. */
export type PullRequestTabParams = { id: string };

export function parsePullRequestTabParams(
  raw: JsonValue | null | undefined,
): PullRequestTabParams | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = (raw as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? { id } : null;
}

/**
 * Opens a pull request in the thread's side panel. False when the surface
 * declined: it has no side panel, or this BB lacks the tab.
 */
export function openPullRequestTab(
  panel: ExperimentalPanelController,
  pr: Pick<TrackedPullRequest, "id" | "number">,
): boolean {
  return panel.openTab({
    tab: THREAD_PULL_REQUEST_TAB,
    params: { id: pr.id },
    title: `#${pr.number}`,
  });
}
