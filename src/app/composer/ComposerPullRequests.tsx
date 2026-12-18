/**
 * Compact chips above the New thread prompt box showing GitHub pull requests
 * detected in the draft and fetched via `gh`: status icon and color, `#number`,
 * and title, each linking to GitHub.
 */
import { memo } from "react";
import type { PreviewPullRequest } from "../../domain/githubContext.ts";
import {
  PullRequestBarChipContent,
  PullRequestChip,
} from "../pullRequests/PullRequestChip.tsx";
import type { PullRequestTone } from "../pullRequests/model.ts";

export type ComposerPullRequestState = "open" | "draft" | "merged" | "closed";

export function composerPullRequestStatus(
  pr: Pick<PreviewPullRequest, "state" | "isDraft">,
): { shape: ComposerPullRequestState; tone: PullRequestTone; label: string } {
  if (pr.state === "MERGED")
    return { shape: "merged", tone: "merged", label: "Merged" };
  if (pr.state === "CLOSED")
    return { shape: "closed", tone: "failing", label: "Closed" };
  if (pr.isDraft) return { shape: "draft", tone: "muted", label: "Draft" };
  return { shape: "open", tone: "ready", label: "Open" };
}

export const ComposerPullRequests = memo(function ComposerPullRequests({
  pullRequests,
}: {
  pullRequests: readonly PreviewPullRequest[];
}) {
  if (pullRequests.length === 0) return null;
  const multiple = pullRequests.length > 1;
  return (
    <ul
      aria-label="Attached pull requests"
      data-ws-composer-prs=""
      data-ws-composer-prs-multiple={multiple ? "" : undefined}
      className="ws-composer-prs"
    >
      {pullRequests.map((pr) => {
        const { shape, tone, label } = composerPullRequestStatus(pr);
        const title = pr.title.trim() || `Pull request #${pr.number}`;
        return (
          <li key={pr.url} className="ws-thread-pr-item">
            <PullRequestChip
              variant="bar"
              href={pr.url}
              tone={tone}
              shape={shape}
              ariaLabel={`PR #${pr.number}: ${title} (${pr.repository}, ${label})`}
              hint={
                <span className="flex flex-col gap-0.5">
                  <span className="text-muted-foreground">
                    {pr.repository}#{pr.number} ({label})
                  </span>
                  <span>{title}</span>
                </span>
              }
            >
              <PullRequestBarChipContent
                shape={shape}
                number={pr.number}
                title={title}
              />
            </PullRequestChip>
          </li>
        );
      })}
    </ul>
  );
});
