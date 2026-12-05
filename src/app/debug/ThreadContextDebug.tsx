/**
 * The thread Info tab and thread context card's "Workstreams debug" section:
 * classification facts (status, workstream and provenance, settled title,
 * latest analysis run), full-width goal and context digest prose (clamped to
 * two lines with click-to-expand in the narrow context card, expanded in full
 * in the wider Info tab), paired labeled action buttons to inspect the latest
 * trace or start a debug thread, and a collapsed-by-default Activity
 * disclosure below. Shown with the debug UI only; the slots are
 * feature-detected, so bb builds without them skip the registrations.
 */
import { useState, type CSSProperties } from "react";
import {
  experimental_InfoSection as InfoSection,
  type ExperimentalThreadContextCardProps,
  type ExperimentalThreadInfoProps,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import {
  classifyUpNextSignals,
  UP_NEXT_SIGNAL_NAMES,
  type StoredUpNextSignals,
} from "../../domain/upNextSignals.ts";
import { relativeAge, workStateLabel } from "../../domain/presentation.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
} from "../../domain/workstreamColor.ts";
import type {
  WorkstreamAssignment,
  WorkstreamState,
} from "../../domain/workstreams.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { useDebugMode } from "./debug.ts";
import { analysisSubject } from "./subjects.ts";
import { DebugThreadButton } from "./DebugThreadButton.tsx";
import { InspectButton } from "./InspectButton.tsx";
import { ThreadActivity } from "./ThreadActivity.tsx";

const PROVENANCE_TITLE: Record<string, string> = {
  manual: "Moved by you",
  inherited: "Inherited",
  automatic: "Chosen automatically",
  composer: "From earlier draft",
};

function ProseField({
  label,
  text,
  collapsible,
}: {
  label: string;
  text: string;
  collapsible: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!collapsible) {
    return (
      <div
        className="flex min-w-0 flex-col gap-0.5"
        data-ws-context-debug-entry={label}
      >
        <span className="text-xs font-medium leading-4 text-muted-foreground">
          {label}
        </span>
        <p className="ws-debug-prose">{text}</p>
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={() => setExpanded((open) => !open)}
      data-ws-context-debug-entry={label}
      className="-mx-1.5 flex min-w-0 cursor-pointer flex-col gap-0.5 self-stretch rounded-md px-1.5 py-1 text-left transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <span className="text-xs font-medium leading-4 text-muted-foreground">
        {label}
      </span>
      <span className={cn("ws-debug-prose block", !expanded && "line-clamp-2")}>
        {text}
      </span>
    </button>
  );
}

function DebugBody({
  threadId,
  surface,
  analysis,
  upNextSignals,
  assignment,
  tree,
}: {
  threadId: string;
  surface: "card" | "info";
  analysis: StoredAnalysis | undefined;
  upNextSignals: StoredUpNextSignals | undefined;
  assignment: WorkstreamAssignment | undefined;
  tree: WorkstreamState | undefined;
}) {
  const workstreamId = assignment?.workstreamId ?? null;
  const workstream = workstreamId
    ? tree?.workstreams.find(({ id }) => id === workstreamId)
    : undefined;
  const hasWorkstream =
    assignment !== undefined &&
    assignment.status !== "none" &&
    Boolean(assignment.label);
  const workstreamStyle =
    hasWorkstream && workstreamId && tree
      ? (workstreamColorStyle(
          colorForWorkstream(workstreamId, tree, workstreamId),
        ) as CSSProperties)
      : undefined;
  const prefixColor =
    workstream?.parentId && tree
      ? colorForWorkstream(workstream.parentId, tree, workstream.parentId)
      : undefined;

  const showInspect =
    Boolean(analysis?.traceId || upNextSignals?.traceId) &&
    useDebugMode("inspect");
  const showDiscuss = Boolean(analysis) && useDebugMode("discuss");
  const hasFacts = Boolean(analysis || assignment || upNextSignals);
  const signalTier = upNextSignals
    ? classifyUpNextSignals(upNextSignals.probs)
    : null;
  const topSignals = upNextSignals
    ? UP_NEXT_SIGNAL_NAMES.filter((name) => upNextSignals.probs[name] >= 0.5)
        .map((name) => `${name} ${upNextSignals.probs[name].toFixed(2)}`)
        .join(", ")
    : "";
  const hasProse = Boolean(analysis?.goal || analysis?.digest);
  const hasActions = showInspect || showDiscuss;

  return (
    <div
      className={cn(
        "ws-layout-container flex min-w-0 flex-col gap-3 pt-0.5 pb-1",
        surface === "card" && "px-2",
      )}
      data-ws-context-debug=""
      data-surface={surface}
    >
      {!hasFacts ? (
        <p className="m-0 text-xs leading-4 text-muted-foreground">
          No analysis recorded for this thread.
        </p>
      ) : (
        <>
          {analysis?.workstreamError ? (
            <div
              role="alert"
              className="border-b border-border/60 pb-2.5 text-xs leading-4 text-destructive-text"
              data-ws-context-debug-entry="Workstream error"
            >
              <p className="m-0 mb-0.5 font-medium">Workstream error</p>
              <p className="m-0 break-words">{analysis.workstreamError}</p>
            </div>
          ) : null}

          <dl className="ws-debug-facts">
            {analysis ? (
              <>
                <dt className="ws-debug-label">Status</dt>
                <dd
                  className="ws-debug-value"
                  data-ws-context-debug-entry="Status"
                >
                  <span
                    className="ws-debug-status font-medium"
                    data-state={analysis.state}
                  >
                    {workStateLabel(analysis.state)}
                  </span>
                  <span className="ws-debug-sub" data-inline="true">
                    {analysis.reported ? "Reported by agent" : "Inferred"}
                  </span>
                  {analysis.ask ? (
                    <span className="ws-debug-sub">{analysis.ask}</span>
                  ) : null}
                </dd>
              </>
            ) : null}

            {assignment ? (
              <>
                <dt className="ws-debug-label">Workstream</dt>
                <dd
                  className="ws-debug-value"
                  data-ws-context-debug-entry="Workstream"
                >
                  {hasWorkstream && assignment.label ? (
                    workstreamStyle ? (
                      <span
                        className="inline-block max-w-full align-baseline"
                        style={workstreamStyle}
                      >
                        <WorkstreamName
                          name={assignment.label}
                          accent
                          prefixColor={prefixColor}
                          className="font-medium leading-4"
                        />
                      </span>
                    ) : (
                      <span className="font-medium">{assignment.label}</span>
                    )
                  ) : (
                    <span>No workstream</span>
                  )}
                  {assignment.provenance ? (
                    <span className="ws-debug-sub" data-inline="true">
                      {PROVENANCE_TITLE[assignment.provenance] ??
                        assignment.provenance}
                    </span>
                  ) : null}
                </dd>
              </>
            ) : null}

            {analysis?.title ? (
              <>
                <dt className="ws-debug-label">Title</dt>
                <dd
                  className="ws-debug-value"
                  data-ws-context-debug-entry="Title"
                >
                  {analysis.title}
                </dd>
              </>
            ) : null}

            {analysis ? (
              <>
                <dt className="ws-debug-label">Analyzed</dt>
                <dd
                  className="ws-debug-value"
                  data-ws-context-debug-entry="Analyzed"
                >
                  <div className="flex min-w-0 items-baseline justify-between gap-2">
                    <span className="min-w-0 break-words">
                      {analysis.model}
                    </span>
                    <time
                      dateTime={new Date(analysis.at).toISOString()}
                      className="shrink-0 text-[11px] leading-4 tabular-nums text-muted-foreground"
                    >
                      {relativeAge(analysis.at, Date.now())}
                    </time>
                  </div>
                </dd>
              </>
            ) : null}
            {upNextSignals ? (
              <>
                <dt className="ws-debug-label">Up Next</dt>
                <dd
                  className="ws-debug-value"
                  data-ws-context-debug-entry="Up Next"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span>
                      {signalTier}
                      {upNextSignals.dismissedRevision !== undefined &&
                      upNextSignals.dismissedRevision !== null &&
                      upNextSignals.dismissedRevision >= upNextSignals.revision
                        ? " (dismissed)"
                        : ""}
                    </span>
                    {topSignals ? (
                      <span className="text-[11px] leading-4 text-muted-foreground">
                        {topSignals}
                      </span>
                    ) : null}
                  </div>
                </dd>
              </>
            ) : null}
          </dl>

          {hasProse ? (
            <div className="flex min-w-0 flex-col gap-2 border-t border-border/60 pt-2.5">
              {analysis?.goal ? (
                <ProseField
                  label="Goal"
                  text={analysis.goal}
                  collapsible={surface === "card"}
                />
              ) : null}
              {analysis?.digest ? (
                <ProseField
                  label="Digest"
                  text={analysis.digest}
                  collapsible={surface === "card"}
                />
              ) : null}
            </div>
          ) : null}

          {hasActions && (analysis || upNextSignals?.traceId) ? (
            <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2.5">
              {analysis?.traceId ? (
                <InspectButton
                  target={{ traceIds: [analysis.traceId] }}
                  title={`Analysis for ${analysis.title ?? "thread"}`}
                  label="Inspect latest analysis trace"
                  text="Inspect trace"
                  className="ws-debug-action-btn"
                />
              ) : null}
              {upNextSignals?.traceId ? (
                <InspectButton
                  target={{ traceIds: [upNextSignals.traceId] }}
                  title={`Up Next signals for ${analysis?.title ?? "thread"}`}
                  label="Inspect Up Next signals trace"
                  text="Signals trace"
                  className="ws-debug-action-btn"
                />
              ) : null}
              {analysis ? (
                <DebugThreadButton
                  subject={analysisSubject({ threadId, analysis, assignment })}
                  label="Debug in new thread"
                  text="Debug thread"
                  className="ws-debug-action-btn"
                />
              ) : null}
            </div>
          ) : null}
        </>
      )}

      <ThreadActivity key={threadId} threadId={threadId} />
    </div>
  );
}

function WorkstreamsDebugContent({
  threadId,
  surface,
}: {
  threadId: string;
  surface: "card" | "info";
}) {
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[threadId],
  );
  const upNextSignals = useSharedServerStateSelector(
    (server) => server.upNextSignals?.[threadId],
  );
  const tree = useSharedServerStateSelector((server) => server.tree);
  const assignment = useThreadRecordSelector(
    threadId,
    (record) => record.assignment,
  );

  return (
    <InfoSection label="Workstreams debug">
      <DebugBody
        key={threadId}
        threadId={threadId}
        surface={surface}
        analysis={analysis}
        upNextSignals={upNextSignals}
        assignment={assignment}
        tree={tree}
      />
    </InfoSection>
  );
}

function WorkstreamsDebugSection({
  threadId,
  surface,
}: {
  threadId: string;
  surface: "card" | "info";
}) {
  const debug = useDebugMode("threadInfo");
  if (!debug) return null;
  return <WorkstreamsDebugContent threadId={threadId} surface={surface} />;
}

export function ThreadContextDebugSection({
  threadId,
}: ExperimentalThreadContextCardProps) {
  return <WorkstreamsDebugSection threadId={threadId} surface="card" />;
}

export function ThreadInfoDebugSection({
  threadId,
}: ExperimentalThreadInfoProps) {
  return <WorkstreamsDebugSection threadId={threadId} surface="info" />;
}
