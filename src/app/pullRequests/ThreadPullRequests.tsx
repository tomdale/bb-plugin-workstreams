/**
 * The pull requests a thread links, as a quiet row of chips just above its
 * composer: each chip's glyph, number, and title, and a word when the pull
 * request asks for something (a re-review, conflicts, failing checks) or has
 * settled. A chip opens its pull request in the thread's side panel. A thread
 * that links none draws nothing, so the composer keeps its place.
 */
import { memo } from "react";
import {
  experimental_useAppPanel,
  useBbNavigate,
  useComposer,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import { Hint } from "../Hint.tsx";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import {
  checkSummary,
  isStale,
  pullRequestCue,
  pullRequestShape,
  pullRequestSubPath,
  reReviewReason,
  reviewDecisionLabel,
  statusTone,
  unresolvedThreadsNote,
} from "./model.ts";
import { openPullRequestTab } from "./panel.ts";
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
  const panel = experimental_useAppPanel();
  const navigate = useBbNavigate();
  const cue = pullRequestCue(pr);
  const title = pr.title.trim() || `Pull request ${pr.number}`;
  return (
    <Hint side="top" label={<PullRequestHint pr={pr} title={title} />}>
      <button
        type="button"
        data-status={pr.status}
        data-tone={statusTone(pr.status)}
        aria-label={`Pull request ${pr.number}: ${title}${cue ? `, ${cue.text}` : ""}`}
        className="ws-thread-pr-chip ws-pr-toned"
        onClick={() => {
          // Without a side panel, the pull request opens on the Workstreams page.
          if (!openPullRequestTab(panel, pr))
            navigate.toPluginPanel("home", {
              subPath: pullRequestSubPath(pr.id),
            });
        }}
      >
        <span className="ws-thread-pr-icon" aria-hidden>
          <Icon
            name={PULL_REQUEST_ICON[pullRequestShape(pr.status)]}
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
        {cue ? (
          <span
            className="ws-thread-pr-cue ws-pr-toned"
            data-tone={cue.tone}
            aria-hidden
          >
            {cue.text}
          </span>
        ) : null}
      </button>
    </Hint>
  );
});

/** What a chip's hover says, one fact to a line. */
function PullRequestHint({
  pr,
  title,
}: {
  pr: TrackedPullRequest;
  title: string;
}) {
  const lines = [
    reReviewReason(pr),
    pr.reason,
    checkSummary(pr.checks),
    reviewDecisionLabel(pr.reviewDecision),
    unresolvedThreadsNote(pr),
    isStale(pr) ? `Can’t refresh: ${pr.error}` : null,
  ].filter((line): line is string => Boolean(line?.trim()));
  return (
    <span className="flex flex-col gap-0.5">
      <span className="text-muted-foreground tabular-nums">
        {pr.repository} #{pr.number}
      </span>
      <span className="font-medium">{title}</span>
      {lines.map((line, index) => (
        <span key={index}>{line}</span>
      ))}
    </span>
  );
}
