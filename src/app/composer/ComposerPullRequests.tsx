/**
 * Compact chips above the New thread prompt box showing GitHub pull requests
 * detected in the draft and fetched via `gh`: status icon and color, `#number`,
 * and title, each linking to GitHub.
 */
import { memo } from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import type { PreviewPullRequest } from "../../domain/githubContext.ts";
import { Hint } from "../Hint.tsx";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";

export type ComposerPullRequestState = "open" | "draft" | "merged" | "closed";

export function composerPullRequestStatus(
  pr: Pick<PreviewPullRequest, "state" | "isDraft">,
): { shape: ComposerPullRequestState; label: string } {
  if (pr.state === "MERGED") return { shape: "merged", label: "Merged" };
  if (pr.state === "CLOSED") return { shape: "closed", label: "Closed" };
  if (pr.isDraft) return { shape: "draft", label: "Draft" };
  return { shape: "open", label: "Open" };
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
        const { shape, label } = composerPullRequestStatus(pr);
        const title = pr.title.trim() || `Pull request #${pr.number}`;
        return (
          <li key={pr.url} className="ws-composer-pr-item">
            <Hint
              side="top"
              label={
                <span className="flex flex-col gap-0.5">
                  <span className="text-muted-foreground">
                    {pr.repository}#{pr.number} ({label})
                  </span>
                  <span>{title}</span>
                </span>
              }
            >
              <UrlLink
                href={pr.url}
                data-pr-state={shape}
                aria-label={`PR #${pr.number}: ${title} (${pr.repository}, ${label})`}
                className="ws-composer-pr-chip"
              >
                <span className="ws-composer-pr-icon" aria-hidden>
                  <Icon
                    name={PULL_REQUEST_ICON[shape]}
                    aria-hidden
                    className="size-3.5"
                  />
                </span>
                <span className="ws-composer-pr-id" aria-hidden>
                  #{pr.number}
                </span>
                <span className="ws-composer-pr-title" aria-hidden>
                  {title}
                </span>
              </UrlLink>
            </Hint>
          </li>
        );
      })}
    </ul>
  );
});
