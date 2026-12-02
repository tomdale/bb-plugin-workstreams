import type { CSSProperties } from "react";
import {
  experimental_DetailRow as DetailRow,
  useBbNavigate,
  type ExperimentalThreadInfoProps,
} from "@get-bb/plugin-sdk/app";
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
import { WORKSTREAM_ICON } from "../workstream-icon.ts";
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
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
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
            inlineLabel="No workstream"
          />
        )}
        {category ? (
          <span className="text-muted-foreground">{category.name}</span>
        ) : null}
        {parentId ? (
          <span className="text-muted-foreground">(follows parent)</span>
        ) : hasWorkstream ? (
          <ThreadWorkstream
            key={threadId}
            threadId={threadId}
            inlineLabel="Move to"
            inlineMuted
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
