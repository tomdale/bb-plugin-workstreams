/**
 * A sidebar thread row's clickable pull request badge and its floating hover /
 * focus details popover (shared via `PullRequestPopover`).
 *
 * Inline on the row, the badge draws only the status-colored PR icon (open,
 * draft, merged, or closed shape) paired with the neutral muted `#ID` (plus
 * `+N` when more PRs are linked). Clicking opens the PR on GitHub in the
 * browser without starting a row drag or selecting the thread.
 */
import { Icon } from "@/components/ui/icon";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { PullRequestPopover } from "../pullRequests/PullRequestPopover.tsx";
import type { ThreadPullRequestBadge } from "../pullRequests/model.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { useFoldPhase } from "./Fold.tsx";
import { RowPressButton } from "./HoverActions.tsx";

export function RowPullRequestBadge({
  primary,
  badge,
  others,
  onOpen,
}: {
  primary: TrackedPullRequest;
  badge: ThreadPullRequestBadge;
  others: readonly TrackedPullRequest[];
  onOpen: (url: string) => void;
}) {
  const leaving = useFoldPhase() === "leave";

  return (
    <PullRequestPopover
      pr={primary}
      shape={badge.shape}
      tone={badge.tone}
      others={others}
      side="right"
      align="start"
      closeWhen={leaving}
    >
      {(trigger) => (
        <RowPressButton
          aria-label={badge.label}
          aria-describedby={trigger["aria-describedby"]}
          data-tone={badge.tone}
          data-pr-badge=""
          className="ws-row-pr ws-pr-toned"
          onClick={() => {
            trigger.close();
            onOpen(primary.url);
          }}
          onPointerEnter={trigger.onPointerEnter}
          onPointerLeave={trigger.onPointerLeave}
          onFocus={trigger.onFocus}
          onBlur={trigger.onBlur}
          onKeyDown={trigger.onKeyDown}
        >
          <span className="ws-row-pr-icon" aria-hidden>
            <Icon name={PULL_REQUEST_ICON[badge.shape]} className="size-3" />
          </span>
          <span aria-hidden>#{badge.number}</span>
          {badge.more > 0 ? <span aria-hidden>+{badge.more}</span> : null}
        </RowPressButton>
      )}
    </PullRequestPopover>
  );
}
