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
import { useMemo, useState, type CSSProperties } from "react";
import {
  experimental_InfoSection as InfoSection,
  useBbNavigate,
  type ExperimentalThreadContextCardProps,
  type ExperimentalThreadInfoProps,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { StoredAnalysis } from "../../domain/analysis.ts";
import type { Recap } from "../../domain/recap.ts";
import { isSnoozed } from "../../domain/snooze.ts";
import { upNextKind, workView } from "../../domain/status.ts";
import { agedKind, UP_NEXT_FRESH_WINDOWS } from "../../domain/upNext.ts";
import {
  computeUpNextPriority,
  describeUpNextCategory,
  explainUpNextEscalation,
  type UpNextEscalationExplanation,
  type UpNextPriority,
} from "../../domain/upNextPriority.ts";
import {
  classifyUpNextSignals,
  UP_NEXT_SIGNAL_NAMES,
  type PendingQuestionKind,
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
import type { TrackedPullRequest } from "../../domain/pullRequests.ts";
import type { PrWatchSummary } from "../../server/contract.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { usePrefsSelector } from "../prefs.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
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

function formatSignedPoints(points: number): string {
  const abs = Math.abs(points).toFixed(1);
  return points > 0 ? `+${abs}` : points < 0 ? `-${abs}` : "0.0";
}

function UpNextPriorityDiagnostics({
  priority,
  category,
  escalation,
  upNextSignals,
}: {
  priority: UpNextPriority | null;
  category: string | null;
  escalation: UpNextEscalationExplanation | null;
  upNextSignals: StoredUpNextSignals | undefined;
}) {
  const [showAllSignals, setShowAllSignals] = useState(false);
  if (!priority && !upNextSignals) return null;
  const clamped =
    priority !== null &&
    (priority.raw < 0 || priority.raw > 100) &&
    Math.abs(priority.raw - priority.score) >= 0.5;
  const fallbackTier = upNextSignals
    ? classifyUpNextSignals(upNextSignals.probs)
    : null;
  return (
    <div
      className="flex min-w-0 flex-col gap-1.5 border-t border-border/60 pt-2.5"
      data-ws-context-debug-entry="Up Next priority"
    >
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="text-xs font-medium leading-4 text-muted-foreground">
          Up Next priority
        </span>
        {priority ? (
          <span className="text-xs font-semibold leading-4 tabular-nums text-foreground">
            {priority.score}
            {clamped ? (
              <span className="ml-1 font-normal text-[11px] text-muted-foreground">
                (raw {priority.raw.toFixed(1)})
              </span>
            ) : null}
          </span>
        ) : fallbackTier ? (
          <span className="text-xs font-medium leading-4 text-foreground">
            {fallbackTier}
          </span>
        ) : null}
      </div>

      {category || (priority && priority.signalsStatus !== "current") ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
          {category ? <span>{category}</span> : null}
          {priority && priority.signalsStatus !== "current" ? (
            <span>signals: {priority.signalsStatus}</span>
          ) : null}
        </div>
      ) : null}

      {escalation ? (
        <div
          className="flex min-w-0 flex-col gap-1 rounded border border-border/60 bg-muted/25 px-2 py-1.5 text-[11px] leading-4 text-muted-foreground"
          data-ws-context-debug-entry="Up Next escalation"
        >
          <span className="font-medium text-foreground">
            {escalation.escalated
              ? `Escalated (${escalation.tier})`
              : `Protected in grace (${escalation.tier})`}
          </span>
          <p className="m-0">
            <span className="font-medium text-foreground/80">Origin:</span>{" "}
            {escalation.origin}
          </p>
          <p className="m-0">
            <span className="font-medium text-foreground/80">Timing:</span>{" "}
            {escalation.timing}
          </p>
          {escalation.impacts.length > 0 ? (
            <ul className="m-0 flex list-disc flex-col gap-0.5 pl-3.5">
              {escalation.impacts.map((impact) => (
                <li key={impact}>{impact}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {priority ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[11px] leading-4">
          <li className="flex min-w-0 items-baseline justify-between gap-2 text-muted-foreground">
            <span className="min-w-0 truncate">Baseline</span>
            <span className="shrink-0 tabular-nums">
              {priority.base.toFixed(1)}
            </span>
          </li>
          {priority.factors.map((factor) => (
            <li
              key={factor.id}
              className="flex min-w-0 items-baseline justify-between gap-2"
            >
              <span className="min-w-0 truncate text-foreground">
                {factor.label}
                {factor.detail ? (
                  <span className="ml-1.5 text-muted-foreground">
                    {factor.detail}
                  </span>
                ) : null}
              </span>
              <span
                className={cn(
                  "shrink-0 tabular-nums",
                  factor.points > 0
                    ? "text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {formatSignedPoints(factor.points)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {upNextSignals ? (
        <div className="flex min-w-0 flex-col gap-1 pt-0.5">
          <button
            type="button"
            aria-expanded={showAllSignals}
            onClick={() => setShowAllSignals((open) => !open)}
            className="flex w-full cursor-pointer items-baseline justify-between gap-2 text-left text-[11px] leading-4 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <span>
              {showAllSignals ? "Hide" : "Show"} all 8 System One signals
            </span>
            <span className="shrink-0 tabular-nums">
              {relativeAge(upNextSignals.at, Date.now())}
            </span>
          </button>
          {showAllSignals ? (
            <ul className="m-0 flex list-none flex-col gap-0.5 rounded border border-border/60 px-2 py-1.5 p-0 text-[11px] leading-4">
              {UP_NEXT_SIGNAL_NAMES.map((name) => {
                const value = upNextSignals.probs[name];
                return (
                  <li
                    key={name}
                    className="flex min-w-0 items-baseline justify-between gap-2"
                  >
                    <span className="min-w-0 truncate text-muted-foreground">
                      {name}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 tabular-nums",
                        value >= 0.7
                          ? "font-medium text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {value.toFixed(2)}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PullRequestDiagnostics({
  threadId,
  pullRequests,
  watches,
}: {
  threadId: string;
  pullRequests: readonly TrackedPullRequest[];
  watches: readonly PrWatchSummary[];
}) {
  const navigate = useBbNavigate();
  if (pullRequests.length === 0 && watches.length === 0) return null;
  const now = Date.now();
  return (
    <div
      className="flex min-w-0 flex-col gap-1.5 border-t border-border/60 pt-2.5"
      data-ws-context-debug-entry="Pull requests"
    >
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="text-xs font-medium leading-4 text-muted-foreground">
          Pull requests
        </span>
        <button
          type="button"
          onClick={() => navigate.toPluginPanel("home", { subPath: "github" })}
          className="cursor-pointer text-[11px] font-medium text-foreground/80 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          Open GitHub debug
        </button>
      </div>
      {pullRequests.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[11px] leading-4">
          {pullRequests.map((pr) => {
            const link = pr.links.find((l) => l.threadId === threadId);
            return (
              <li
                key={pr.id}
                className="flex min-w-0 items-baseline justify-between gap-2"
              >
                <span className="min-w-0 truncate text-foreground">
                  {pr.repository}#{pr.number}
                  {link ? (
                    <span className="ml-1.5 text-muted-foreground">
                      {link.source}
                      {link.role ? `, ${link.role}` : ""}
                    </span>
                  ) : null}
                </span>
                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    pr.error
                      ? "text-(--ws-failed-text)"
                      : "text-muted-foreground",
                  )}
                >
                  {pr.error
                    ? "read error"
                    : `${pr.status}, ${relativeAge(pr.lastSuccessAt, now)}`}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {watches.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[11px] leading-4 text-muted-foreground">
          {watches.map((watch) => (
            <li
              key={watch.id}
              className="flex min-w-0 items-baseline justify-between gap-2"
            >
              <span className="min-w-0 truncate">
                Watch: {watch.events.join(", ")}
              </span>
              <span className="shrink-0">
                {watch.waitingForSpendCap
                  ? "deferred"
                  : watch.pausesStatusCheck
                    ? "pauses timer"
                    : "active"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function DebugBody({
  threadId,
  surface,
  liveThread,
  analysis,
  recap,
  hasPendingQuestion,
  pendingQuestionKind,
  snoozed,
  upNextSignals,
  protectWaiting,
  shownLimit,
  unreadFirst,
  freshWithinMs,
  assignment,
  tree,
  pullRequests,
  watches,
}: {
  threadId: string;
  surface: "card" | "info";
  liveThread: PluginSidebarThread | undefined;
  analysis: StoredAnalysis | undefined;
  recap: Recap | undefined;
  hasPendingQuestion: boolean;
  pendingQuestionKind: PendingQuestionKind | undefined;
  snoozed: boolean;
  upNextSignals: StoredUpNextSignals | undefined;
  protectWaiting: boolean;
  shownLimit: number;
  unreadFirst: boolean;
  freshWithinMs: number;
  assignment: WorkstreamAssignment | undefined;
  tree: WorkstreamState | undefined;
  pullRequests: readonly TrackedPullRequest[];
  watches: readonly PrWatchSummary[];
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

  const inspectEnabled = useDebugMode("inspect");
  const discussEnabled = useDebugMode("discuss");
  const showInspect =
    Boolean(analysis?.traceId || upNextSignals?.traceId) && inspectEnabled;
  const showDiscuss = Boolean(analysis) && discussEnabled;
  const now = Date.now();
  const effectiveThread = liveThread
    ? hasPendingQuestion
      ? { ...liveThread, hasPendingInteraction: true }
      : liveThread
    : undefined;
  const liveWork = effectiveThread
    ? workView(effectiveThread, analysis, recap)
    : undefined;
  const liveKind =
    effectiveThread && liveWork
      ? agedKind(effectiveThread, upNextKind(effectiveThread, liveWork), now)
      : null;
  const priority =
    effectiveThread && liveKind
      ? computeUpNextPriority({
          thread: effectiveThread,
          kind: liveKind,
          signals: upNextSignals,
          recap,
          pendingKind: pendingQuestionKind,
          protectWaiting,
          now,
        })
      : null;
  const upNextCategory =
    effectiveThread && liveKind && priority
      ? describeUpNextCategory({
          status: effectiveThread.status,
          isArchived: effectiveThread.isArchived,
          isHidden: effectiveThread.isHidden,
          parentThreadId: effectiveThread.parentThreadId,
          snoozed,
          hasPendingInteraction: effectiveThread.hasPendingInteraction,
          deferredReviewCard: priority.deferredReviewCard,
          isUnread: effectiveThread.isUnread,
          kind: liveKind,
          protection: priority.protection,
          escalated: priority.escalated,
          unreadFirst,
          fresh:
            freshWithinMs > 0 &&
            now - effectiveThread.latestAttentionAt <= freshWithinMs,
          freshWithinMs,
          latestAttentionAt: effectiveThread.latestAttentionAt,
          now,
        })
      : null;
  const escalation =
    effectiveThread && priority
      ? explainUpNextEscalation({
          priority,
          signals: upNextSignals,
          isUnread: effectiveThread.isUnread,
          hasPendingInteraction: effectiveThread.hasPendingInteraction,
          latestAttentionAt: effectiveThread.latestAttentionAt,
          now,
          shownLimit,
        })
      : null;
  const hasFacts = Boolean(
    analysis ||
    assignment ||
    upNextSignals ||
    priority ||
    pullRequests.length > 0 ||
    watches.length > 0,
  );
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
          </dl>

          <UpNextPriorityDiagnostics
            priority={priority}
            category={upNextCategory}
            escalation={escalation}
            upNextSignals={upNextSignals}
          />

          <PullRequestDiagnostics
            threadId={threadId}
            pullRequests={pullRequests}
            watches={watches}
          />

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
  const liveThread = useSidebarThread(threadId);
  const analysis = useSharedServerStateSelector(
    (server) => server.analysis[threadId],
  );
  const recap = useSharedServerStateSelector(
    (server) => server.recaps[threadId],
  );
  const hasPendingQuestion = useSharedServerStateSelector(
    (server) => server.pendingQuestions?.includes(threadId) ?? false,
  );
  const pendingQuestionKind = useSharedServerStateSelector(
    (server) => server.pendingQuestionKinds?.[threadId],
  );
  const snooze = useSharedServerStateSelector(
    (server) => server.snoozes[threadId],
  );
  const upNextSignals = useSharedServerStateSelector(
    (server) => server.upNextSignals?.[threadId],
  );
  const tree = useSharedServerStateSelector((server) => server.tree);
  const assignment = useThreadRecordSelector(
    threadId,
    (record) => record.assignment,
  );
  const protectWaiting = usePrefsSelector(
    (prefs) => prefs?.upNext.protectWaiting ?? true,
  );
  const shownLimit = usePrefsSelector((prefs) => prefs?.upNext.shown ?? 5);
  const unreadFirst = usePrefsSelector(
    (prefs) => prefs?.upNext.unreadFirst ?? true,
  );
  const freshWindow = usePrefsSelector(
    (prefs) => prefs?.upNext.freshWindow ?? "off",
  );
  const pullRequests = usePullRequestSelector(
    (state) => linkedPullRequests(state, threadId),
    threadId,
  );
  const allWatches = useSharedServerStateSelector(
    (server) => server.pullRequestWatches,
  );
  const threadWatches = useMemo(
    () => (allWatches ?? []).filter((w) => w.threadId === threadId),
    [allWatches, threadId],
  );

  return (
    <InfoSection label="Workstreams debug">
      <DebugBody
        key={threadId}
        threadId={threadId}
        surface={surface}
        liveThread={liveThread}
        analysis={analysis}
        recap={recap}
        hasPendingQuestion={hasPendingQuestion}
        pendingQuestionKind={pendingQuestionKind}
        snoozed={isSnoozed(snooze, Date.now())}
        upNextSignals={upNextSignals}
        protectWaiting={protectWaiting}
        shownLimit={shownLimit}
        unreadFirst={unreadFirst}
        freshWithinMs={UP_NEXT_FRESH_WINDOWS[freshWindow]}
        assignment={assignment}
        tree={tree}
        pullRequests={pullRequests}
        watches={threadWatches}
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
