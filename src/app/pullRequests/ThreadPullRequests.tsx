/**
 * The pull requests a thread links, as a quiet row of chips just above its
 * composer: each chip's status-colored glyph, number, and title, with the
 * shared lightweight PR popover on hover or focus. Clicking opens the pull
 * request's GitHub URL in the browser. A thread that links none draws nothing,
 * so the composer keeps its place.
 */
import { memo } from "react";
import { UrlLink, useComposer } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { PullRequestPopover } from "./PullRequestPopover.tsx";
import {
  pullRequestCue,
  pullRequestShape,
  pullRequestTone,
  safeExternalUrl,
} from "./model.ts";
import { linkedPullRequests, usePullRequestSelector } from "./store.ts";

/**
 * Above any other banner but the fused recap crown, which stays flush with
 * the composer (`RecapCard`'s `CROWN_ORDER`).
 */
const ORDER = { order: 5 } as const;

export function ThreadPullRequests() {
  const { scope } = useComposer();
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  const items = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId ?? "",
  );
  if (items.length === 0) return null;
  return (
    <ul
      aria-label="Linked pull requests"
      data-ws-thread-prs=""
      data-multiple={items.length > 1 ? "" : undefined}
      className="ws-thread-prs"
      style={ORDER}
    >
      {items.map((pr) => (
        <li key={pr.id} className="ws-thread-pr-item">
          <PullRequestChip pr={pr} />
        </li>
      ))}
    </ul>
  );
}

const PullRequestChip = memo(function PullRequestChip({
  pr,
}: {
  pr: TrackedPullRequest;
}) {
  const cue = pullRequestCue(pr);
  const title = pr.title.trim() || `Pull request ${pr.number}`;
  const url = safeExternalUrl(pr.url);
  const label = `Pull request ${pr.number}: ${title}${cue ? `, ${cue.text}` : ""}`;
  const tone = pullRequestTone(pr);
  const shape = pullRequestShape(pr.status);
  const content = (
    <>
      <span className="ws-thread-pr-icon" aria-hidden>
        <Icon
          name={PULL_REQUEST_ICON[shape]}
          aria-hidden
          className="size-3.5"
        />
      </span>
      <span className="ws-thread-pr-id" aria-hidden>
        #{pr.number}
      </span>
      <span className="ws-thread-pr-title" aria-hidden>
        {title}
      </span>
    </>
  );
  return (
    <PullRequestPopover
      pr={pr}
      shape={shape}
      tone={tone}
      side="top"
      align="start"
    >
      {(trigger) => (
        <span className="inline-flex max-w-full min-w-0">
          {url ? (
            <UrlLink
              href={url}
              data-status={pr.status}
              data-tone={tone}
              aria-label={label}
              className="ws-thread-pr-chip ws-pr-toned"
              onClick={trigger.close}
              onPointerEnter={trigger.onPointerEnter}
              onPointerLeave={trigger.onPointerLeave}
              onFocus={trigger.onFocus}
              onBlur={trigger.onBlur}
              onKeyDown={trigger.onKeyDown}
            >
              {content}
            </UrlLink>
          ) : (
            <span
              data-status={pr.status}
              data-tone={tone}
              aria-label={label}
              className="ws-thread-pr-chip ws-pr-toned"
              onPointerEnter={trigger.onPointerEnter}
              onPointerLeave={trigger.onPointerLeave}
            >
              {content}
            </span>
          )}
        </span>
      )}
    </PullRequestPopover>
  );
});
