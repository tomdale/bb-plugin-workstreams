import { useState, type CSSProperties } from "react";
import {
  experimental_DetailRow as DetailRow,
  experimental_useAppPanel,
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
import {
  pullRequestShape,
  pullRequestSubPath,
  statusTone,
} from "../pullRequests/model.ts";
import { openPullRequestTab } from "../pullRequests/panel.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { PULL_REQUEST_ICON, WORKSTREAM_ICON } from "../workstream-icon.ts";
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
      <span className="break-words">{goal}</span>
    </DetailRow>
  );
}

/**
 * The pull requests the thread links, each opening in the side panel's Pull
 * request tab, and a way to link another. A thread that links none shows no
 * row; its side panel tab and `bb workstreams pr track` still link one.
 */
export function ThreadPullRequestsRow({
  threadId,
}: ExperimentalThreadInfoProps) {
  const panel = experimental_useAppPanel();
  const navigate = useBbNavigate();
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
          {items.map((pr) => (
            <li key={pr.id} className="min-w-0">
              <button
                type="button"
                data-tone={statusTone(pr.status)}
                onClick={() => {
                  if (!openPullRequestTab(panel, pr))
                    navigate.toPluginPanel("home", {
                      subPath: pullRequestSubPath(pr.id),
                    });
                }}
                className="ws-pr-toned flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left hover:underline hover:underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span
                  aria-hidden
                  className="inline-flex shrink-0 text-[color:var(--ws-pr-tone)]"
                >
                  <Icon
                    name={PULL_REQUEST_ICON[pullRequestShape(pr.status)]}
                    aria-hidden
                    className="size-3.5"
                  />
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  #{pr.number}
                </span>
                <span className="min-w-0 truncate">{pr.title}</span>
              </button>
            </li>
          ))}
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
