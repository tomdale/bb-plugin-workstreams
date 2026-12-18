import { useState, type CSSProperties } from "react";
import {
  UrlLink,
  experimental_DetailRow as DetailRow,
  useBbNavigate,
  type ExperimentalThreadInfoProps,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import {
  colorForWorkstream,
  workstreamColorStyle,
} from "../../domain/workstreamColor.ts";
import { overviewSubPath } from "../page/overview/route.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { LinkPullRequestForm } from "../pullRequests/LinkPullRequestForm.tsx";
import { PullRequestPopover } from "../pullRequests/PullRequestPopover.tsx";
import {
  pullRequestCue,
  pullRequestShape,
  pullRequestTone,
  safeExternalUrl,
} from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { PULL_REQUEST_ICON, WORKSTREAM_ICON } from "../workstream-icon.ts";
import { ThreadMentionText } from "./ThreadMentionMarkdown.tsx";
import { ThreadWorkstream } from "./ThreadWorkstream.tsx";

export function ThreadWorkstreamRow({ threadId }: ExperimentalThreadInfoProps) {
  const navigate = useBbNavigate();
  const tree = useSharedServerStateSelector((server) => server.tree);
  const ownAssignment = useThreadRecordSelector(
    threadId,
    (record) => record.assignment,
  );
  const parentId = ownAssignment?.inheritedFrom ?? null;
  const parentAssignment = useThreadRecordSelector(
    parentId,
    (record) => record.assignment,
  );
  // The snapshot's ancestry can end at an archived parent. Its own record
  // resolves through to the top-level thread, including archived ancestors.
  const assignment = parentId ? parentAssignment : ownAssignment;
  if (assignment === undefined) return null;

  const workstreamId = assignment.workstreamId;
  const workstream = tree?.workstreams.find(({ id }) => id === workstreamId);
  const category = workstreamId
    ? tree?.categories?.[workstreamId]?.categories.find(({ threadIds }) =>
        threadIds.includes(threadId),
      )
    : undefined;
  const hasWorkstream = Boolean(workstreamId && assignment.label);
  return (
    <DetailRow label="Workstream" icon={WORKSTREAM_ICON}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
        {hasWorkstream && workstreamId && assignment.label ? (
          <button
            type="button"
            className="min-w-0 cursor-pointer rounded-sm break-words text-left hover:underline hover:underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
            style={
              workstreamColorStyle(
                colorForWorkstream(workstreamId, tree, workstreamId),
              ) as CSSProperties
            }
            onClick={() =>
              navigate.toPluginPanel("home", {
                subPath: overviewSubPath(workstreamId),
              })
            }
          >
            <WorkstreamName
              name={assignment.label}
              accent
              prefixColor={
                workstream?.parentId
                  ? colorForWorkstream(
                      workstream.parentId,
                      tree,
                      workstream.parentId,
                    )
                  : undefined
              }
            />
          </button>
        ) : parentId ? (
          <span>No workstream</span>
        ) : (
          <ThreadWorkstream
            key={threadId}
            threadId={threadId}
            inlineTrigger="No workstream"
          />
        )}
        {category ? (
          <span className="ml-1 text-muted-foreground">{category.name}</span>
        ) : null}
        {parentId ? (
          <span className="ml-1 text-muted-foreground">(follows parent)</span>
        ) : hasWorkstream ? (
          <ThreadWorkstream
            key={threadId}
            threadId={threadId}
            inlineTrigger="icon"
          />
        ) : null}
      </div>
    </DetailRow>
  );
}

export function ThreadGoalRow({ threadId }: ExperimentalThreadInfoProps) {
  const goal = useSharedServerStateSelector(
    (server) => server.analysis[threadId]?.goal,
  );
  if (!goal) return null;
  return (
    <DetailRow label="Goal" align="start" icon="ArrowRight">
      <span className="break-words">
        <ThreadMentionText text={goal} />
      </span>
    </DetailRow>
  );
}

/**
 * The pull requests the thread links, each showing the lightweight PR popover
 * on hover and opening on GitHub in the browser on click, plus a way to link
 * another. A thread that links none shows no row; `bb workstreams pr track`
 * still links one.
 */
export function ThreadPullRequestsRow({
  threadId,
}: ExperimentalThreadInfoProps) {
  const [linking, setLinking] = useState(false);
  const items = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId,
  );
  if (items.length === 0) return null;
  return (
    <DetailRow
      label={items.length === 1 ? "Pull request" : "Pull requests"}
      icon={PULL_REQUEST_ICON.open}
      align="start"
    >
      <div className="grid min-w-0 gap-1">
        <ul
          aria-label="Linked pull requests"
          className="m-0 grid list-none gap-0.5 p-0"
        >
          {items.map((pr) => {
            const url = safeExternalUrl(pr.url);
            const shape = pullRequestShape(pr.status);
            const tone = pullRequestTone(pr);
            const cue = pullRequestCue(pr);
            const title = pr.title.trim() || `Pull request ${pr.number}`;
            const label = `Pull request ${pr.number}: ${title}${cue ? `, ${cue}` : ""}`;
            const content = (
              <>
                <span
                  aria-hidden
                  className="inline-flex shrink-0 text-[color:var(--ws-pr-tone)]"
                >
                  <Icon
                    name={PULL_REQUEST_ICON[shape]}
                    aria-hidden
                    className="size-3.5"
                  />
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  #{pr.number}
                </span>
                <span className="min-w-0 truncate">{title}</span>
              </>
            );
            return (
              <li key={pr.id} className="min-w-0">
                <PullRequestPopover
                  pr={pr}
                  shape={shape}
                  tone={tone}
                  side="left"
                  align="start"
                >
                  {(trigger) => (
                    <span className="inline-flex max-w-full min-w-0">
                      {url ? (
                        <UrlLink
                          href={url}
                          data-tone={tone}
                          aria-label={label}
                          aria-describedby={trigger["aria-describedby"]}
                          onClick={trigger.close}
                          onPointerEnter={trigger.onPointerEnter}
                          onPointerLeave={trigger.onPointerLeave}
                          onFocus={trigger.onFocus}
                          onBlur={trigger.onBlur}
                          onKeyDown={trigger.onKeyDown}
                          className="ws-pr-toned flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left text-foreground no-underline hover:underline hover:underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {content}
                        </UrlLink>
                      ) : (
                        <button
                          type="button"
                          data-tone={tone}
                          aria-label={label}
                          onPointerEnter={trigger.onPointerEnter}
                          onPointerLeave={trigger.onPointerLeave}
                          onFocus={trigger.onFocus}
                          onBlur={trigger.onBlur}
                          onKeyDown={trigger.onKeyDown}
                          className="ws-pr-toned flex min-w-0 items-center gap-1.5 rounded-sm border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {content}
                        </button>
                      )}
                    </span>
                  )}
                </PullRequestPopover>
              </li>
            );
          })}
        </ul>
        {linking ? (
          <LinkPullRequestForm
            threadId={threadId}
            autoFocus
            onCancel={() => setLinking(false)}
            onLinked={() => setLinking(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setLinking(true)}
            className="w-fit cursor-pointer rounded-sm text-[12px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            Link pull request
          </button>
        )}
      </div>
    </DetailRow>
  );
}
