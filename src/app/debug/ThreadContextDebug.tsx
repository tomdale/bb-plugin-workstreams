/**
 * The thread Info tab and thread context card's "Workstreams debug" section:
 * collapsed by default to keep the card compact, and when expanded shows
 * classification facts (status, workstream and provenance, settled title,
 * latest analysis run), recap and fallback next-action diagnostics, Up Next
 * priority factors, pull request diagnostics, full-width goal and context
 * digest prose (clamped to two lines with click-to-expand in the narrow
 * context card, expanded in full in the wider Info tab), paired labeled action
 * buttons to inspect the latest trace or start a debug thread, and a
 * collapsed-by-default Activity disclosure below. Shown with the debug UI
 * only; the slots are feature-detected, so bb builds without them skip the
 * registrations.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  UrlLink,
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadContextCardProps,
  type ExperimentalThreadInfoProps,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { isCurrent, type StoredAnalysis } from "../../domain/analysis.ts";
import {
  recapDisplayLabel,
  type NextAction,
  type Recap,
} from "../../domain/recap.ts";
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
import {
  relativeAge,
  relativeAgeLabel,
  workStateLabel,
} from "../../domain/presentation.ts";
import { formatRelativeSchedule } from "../../domain/pullRequestDebug.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
} from "../../domain/workstreamColor.ts";
import type {
  AssignmentProvenance,
  WorkstreamAssignment,
  WorkstreamState,
} from "../../domain/workstreams.ts";
import {
  parsePullRequestUrl,
  viewerRole,
  type TrackedPullRequest,
} from "../../domain/pullRequests.ts";
import {
  SIMILAR_THREAD_REASON_LABEL,
  SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX,
  SIMILAR_THREADS_PROMOTE_ARCHIVED_PR_SCORE,
  SIMILAR_THREADS_PROMOTE_ARCHIVED_SCORE,
  THREAD_EMBEDDING_STATUS_LABEL,
  shouldPromoteArchivedSimilarThread,
  type SimilarThreadDebugMatch,
  type SimilarThreadsDebugSnapshot,
} from "../../domain/similarThreads.ts";
import type { PrWatchSummary, RpcContract } from "../../server/contract.ts";
import { useReconnected } from "../useChanged.ts";
import {
  AnimatedClamp,
  AnimatedCollapse,
  Disclosure,
  DisclosureChevron,
  DisclosureContent,
  DisclosureTrigger,
  TimeHint,
} from "../primitives/index.ts";
import { KeyValueList, KeyValueRow } from "../layout/index.ts";
import {
  checkSummary,
  formatPrWatchEvents,
  hasLeftSidebar,
  isSettled,
  LINK_ROLE_LABEL,
  LINK_SOURCE_PHRASE,
  popoverReason,
  prWatchAutoArchiveLabel,
  PULL_REQUEST_DETAIL_LABEL,
  pullRequestShape,
  pullRequestTone,
  reReviewReason,
  reviewDecisionLabel,
  safeExternalUrl,
  statusHeading,
  statusReason,
  VIEWER_ROLE_LABEL,
} from "../pullRequests/model.ts";
import {
  linkedPullRequests,
  usePullRequestSelector,
} from "../pullRequests/store.ts";
import { usePrefsSelector } from "../prefs.ts";
import { useRecapPrefs } from "../recap/prefs.ts";
import {
  useSharedServerStateSelector,
  useThreadRecordSelector,
} from "../serverState.ts";
import { useSidebarThread } from "../useStableSidebarThreads.ts";
import { PULL_REQUEST_ICON } from "../workstream-icon.ts";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { useDebugMode } from "./debug.ts";
import { analysisSubject } from "./subjects.ts";
import { DebugThreadButton } from "./DebugThreadButton.tsx";
import { InspectButton } from "./InspectButton.tsx";
import { ThreadActivity } from "./ThreadActivity.tsx";

/** Value-cell text: the compact label size, with long identifiers wrapping anywhere. */
const VALUE_CLASS =
  "text-xs leading-[1.0625rem] text-foreground [overflow-wrap:anywhere]";

const PROVENANCE_TITLE: Record<AssignmentProvenance, string> = {
  manual: "Moved by you",
  inherited: "Inherited",
  automatic: "Chosen automatically",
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
      <AnimatedClamp
        as="span"
        expanded={expanded}
        clampClassName="line-clamp-2"
        resetKey={text}
        contentClassName="ws-debug-prose"
      >
        {text}
      </AnimatedClamp>
    </button>
  );
}

function DebugSubsection({
  label,
  summary,
  summaryClassName,
  preview,
  entry,
  first = false,
  children,
}: {
  label: string;
  summary?: ReactNode;
  summaryClassName?: string;
  /** Compact glance content shown under the heading only while collapsed. */
  preview?: ReactNode;
  entry: string;
  first?: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col",
        !first && "border-t border-border/60 pt-1.5",
      )}
      data-ws-context-debug-entry={entry}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={() => setExpanded((open) => !open)}
        className="group/sub -mx-1.5 flex cursor-pointer flex-col gap-0.5 self-stretch rounded-md px-1.5 py-1 text-left transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium leading-4 text-muted-foreground transition-colors group-hover/sub:text-foreground">
            <DisclosureChevron open={expanded} className="text-current" />
            <span className="truncate">{label}</span>
          </span>
          {summary ? (
            <span
              className={cn(
                "shrink-0 text-xs leading-4 tabular-nums",
                summaryClassName ?? "font-medium text-foreground",
              )}
            >
              {summary}
            </span>
          ) : null}
        </span>
        {!expanded && preview ? (
          <span className="flex min-w-0 flex-col gap-0.5 pl-5 text-[11px] leading-4 text-muted-foreground">
            {preview}
          </span>
        ) : null}
      </button>
      <AnimatedCollapse open={expanded} id={contentId}>
        <div className="mt-1.5 flex min-w-0 flex-col gap-2 pl-5 pb-1">
          {children}
        </div>
      </AnimatedCollapse>
    </div>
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
  const summary = priority ? (
    <>
      {priority.score}
      {clamped ? (
        <span className="ml-1 text-[11px] font-normal text-muted-foreground">
          (raw {priority.raw.toFixed(1)})
        </span>
      ) : null}
    </>
  ) : (
    fallbackTier
  );
  const categoryGlance = category ? category.replaceAll(" · ", ", ") : null;
  const topFactor = priority?.factors.reduce<
    UpNextPriority["factors"][number] | null
  >(
    (best, factor) =>
      best === null || Math.abs(factor.points) > Math.abs(best.points)
        ? factor
        : best,
    null,
  );
  const preview =
    categoryGlance || escalation || topFactor ? (
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate">
          {categoryGlance ?? (topFactor ? topFactor.label : "")}
        </span>
        {escalation ? (
          <span className="shrink-0 font-medium text-(--ws-needs-input-text)">
            {escalation.escalated ? "Escalated" : "Protected"}
          </span>
        ) : topFactor ? (
          <span
            className={cn(
              "shrink-0 tabular-nums",
              topFactor.points > 0
                ? "text-(--ws-complete-text)"
                : topFactor.points < 0
                  ? "text-muted-foreground"
                  : "text-subtle-foreground",
            )}
          >
            {formatSignedPoints(topFactor.points)}
          </span>
        ) : null}
      </span>
    ) : null;
  return (
    <DebugSubsection
      label="Up Next priority"
      summary={summary}
      summaryClassName={
        priority
          ? "font-semibold text-foreground"
          : "font-medium text-muted-foreground"
      }
      preview={preview}
      entry="Up Next priority"
    >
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
          className="flex min-w-0 flex-col gap-1 border-t border-border/50 pt-1.5 text-[11px] leading-4 text-muted-foreground"
          data-ws-context-debug-entry="Up Next escalation"
        >
          <span className="font-medium text-foreground">
            {escalation.escalated
              ? `Escalated (${escalation.tier})`
              : `Pending escalation (${escalation.tier})`}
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
        <Disclosure
          open={showAllSignals}
          onOpenChange={setShowAllSignals}
          className="flex min-w-0 flex-col pt-0.5"
        >
          <DisclosureTrigger
            chevronClassName="size-3 text-current"
            className="flex w-full items-center gap-1 text-[11px] leading-4 text-muted-foreground hover:text-foreground"
          >
            <span className="min-w-0 flex-1">
              {showAllSignals ? "Hide" : "Show"} all 8 System One signals
            </span>
            <span className="shrink-0 tabular-nums">
              {relativeAge(upNextSignals.at, Date.now())}
            </span>
          </DisclosureTrigger>
          <DisclosureContent className="pt-1">
            <ul className="m-0 flex list-none flex-col gap-0.5 border-t border-border/50 pt-1.5 p-0 text-[11px] leading-4">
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
          </DisclosureContent>
        </Disclosure>
      ) : null}
    </DebugSubsection>
  );
}

function capitalizeFirst(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

function WatchDetail({
  watch,
  now,
  parentError,
}: {
  watch: PrWatchSummary;
  now: number;
  parentError: string | null;
}) {
  const state =
    watch.status === "active"
      ? watch.waitingForSpendCap
        ? {
            label: "Wake deferred by spend cap",
            className: "font-medium text-(--ws-needs-input-text)",
          }
        : {
            label: "Active",
            className: "font-medium text-(--ws-waiting-text)",
          }
      : watch.status === "triggered"
        ? {
            label: "Triggered",
            className: "font-medium text-(--ws-complete-text)",
          }
        : watch.status === "failed"
          ? {
              label: "Failed",
              className: "font-medium text-(--ws-failed-text)",
            }
          : watch.status === "cancelled"
            ? { label: "Cancelled", className: "text-muted-foreground" }
            : { label: "Expired", className: "text-muted-foreground" };

  const autoArchiveLabel = prWatchAutoArchiveLabel(watch);
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
        <span className={state.className}>{state.label}</span>
        {watch.status === "active" && watch.expiresAt !== null ? (
          <TimeHint
            at={watch.expiresAt}
            text={`Expires ${formatRelativeSchedule(watch.expiresAt, now)}`}
            className="shrink-0 text-[11px] leading-4 text-muted-foreground"
          />
        ) : watch.triggeredAt !== null ? (
          <TimeHint
            at={watch.triggeredAt}
            text={relativeAgeLabel(watch.triggeredAt, now)}
            className="shrink-0 text-[11px] leading-4 text-muted-foreground"
          />
        ) : null}
      </div>
      <span className="ws-debug-sub">
        Wakes on {formatPrWatchEvents(watch.events)}
      </span>
      {watch.pausesStatusCheck ? (
        <span className="ws-debug-sub">Pauses Waiting recap timer</span>
      ) : null}
      {autoArchiveLabel ? (
        <span className="ws-debug-sub">{autoArchiveLabel}</span>
      ) : null}
      {watch.triggerSummary ? (
        <span className="ws-debug-sub text-foreground">
          {watch.triggerSummary}
        </span>
      ) : null}
      {watch.note ? (
        <span className="ws-debug-sub">On wake: {watch.note}</span>
      ) : null}
      {watch.readError && watch.readError !== parentError ? (
        <span className="ws-debug-sub text-(--ws-failed-text)">
          Read failed: {watch.readError}
        </span>
      ) : null}
    </div>
  );
}

function PullRequestEntry({
  pr,
  threadId,
  watches,
  now,
  separated,
}: {
  pr: TrackedPullRequest;
  threadId: string;
  watches: readonly PrWatchSummary[];
  now: number;
  separated: boolean;
}) {
  const link = pr.links.find((entry) => entry.threadId === threadId);
  const shape = pullRequestShape(pr.status);
  const tone = pullRequestTone(pr);
  const heading = statusHeading(pr, now);
  const settled = isSettled(pr);
  const safeUrl = safeExternalUrl(pr.url);
  const reviewLabel = !settled ? reviewDecisionLabel(pr.reviewDecision) : null;
  const showReviewLabel =
    reviewLabel !== null && reviewLabel.toLowerCase() !== heading.toLowerCase();
  const checksDetail =
    !settled && pr.checks.length > 0 ? checkSummary(pr.checks) : null;
  const extraReason = !settled
    ? checksDetail
      ? popoverReason(pr, heading)
      : statusReason(pr, heading)
    : null;
  const reReview = !settled ? reReviewReason(pr) : null;
  const sidebarNotice =
    settled && pr.expiresAt !== null
      ? hasLeftSidebar(pr, now)
        ? "Left sidebar"
        : `Leaves sidebar ${formatRelativeSchedule(pr.expiresAt, now)}`
      : null;
  const viewer = viewerRole(pr);

  return (
    <li
      data-ws-context-debug-pr={pr.id}
      className={cn(
        "flex min-w-0 flex-col gap-1.5",
        separated && "border-t border-border/50 pt-2.5",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className="ws-pr-toned inline-flex shrink-0 items-center"
          data-tone={tone}
        >
          <Icon
            name={PULL_REQUEST_ICON[shape]}
            aria-hidden
            className="size-3.5 text-[color:var(--ws-pr-tone)]"
          />
        </span>
        {safeUrl ? (
          <UrlLink
            href={safeUrl}
            className="min-w-0 truncate text-xs font-medium leading-4 text-foreground hover:underline"
          >
            {pr.repository}#{pr.number}
          </UrlLink>
        ) : (
          <span className="min-w-0 truncate text-xs font-medium leading-4 text-foreground">
            {pr.repository}#{pr.number}
          </span>
        )}
      </div>

      <KeyValueList divided={false}>
        <KeyValueRow label="Status" valueClassName={VALUE_CLASS}>
          <span
            className="ws-pr-toned font-medium text-[color:var(--ws-pr-tone)]"
            data-tone={tone}
          >
            {heading}
          </span>
          {checksDetail ? (
            <span className="ws-debug-sub">{checksDetail}</span>
          ) : null}
          {extraReason ? (
            <span className="ws-debug-sub">{extraReason}</span>
          ) : null}
          {showReviewLabel ? (
            <span className="ws-debug-sub">{reviewLabel}</span>
          ) : null}
          {reReview ? <span className="ws-debug-sub">{reReview}</span> : null}
          {sidebarNotice ? (
            <span className="ws-debug-sub">{sidebarNotice}</span>
          ) : null}
        </KeyValueRow>

        <KeyValueRow label="Synced" valueClassName={VALUE_CLASS}>
          {pr.error ? (
            <>
              <span className="font-medium text-(--ws-failed-text)">
                Read failed
              </span>
              <span className="ws-debug-sub">{pr.error}</span>
              {pr.lastSuccessAt > 0 ? (
                <span className="ws-debug-sub">
                  Last synced{" "}
                  <TimeHint
                    at={pr.lastSuccessAt}
                    text={relativeAgeLabel(pr.lastSuccessAt, now)}
                  />
                </span>
              ) : null}
            </>
          ) : pr.lastSuccessAt > 0 ? (
            <TimeHint
              at={pr.lastSuccessAt}
              text={capitalizeFirst(relativeAgeLabel(pr.lastSuccessAt, now))}
            />
          ) : (
            <span className="text-muted-foreground">Not yet synced</span>
          )}
          {pr.unavailable.length > 0 ? (
            <span className="ws-debug-sub">
              Unavailable:{" "}
              {pr.unavailable
                .map((detail) => PULL_REQUEST_DETAIL_LABEL[detail])
                .join(", ")}
            </span>
          ) : null}
        </KeyValueRow>

        {link ? (
          <>
            <KeyValueRow label="Linked" valueClassName={VALUE_CLASS}>
              {LINK_SOURCE_PHRASE[link.source]}
            </KeyValueRow>

            <KeyValueRow label="Role" valueClassName={VALUE_CLASS}>
              {link.role ? (
                LINK_ROLE_LABEL[link.role]
              ) : (
                <>
                  <span className="text-muted-foreground">Not set</span>
                  {viewer !== "other" ? (
                    <span className="ws-debug-sub">
                      GitHub role: {VIEWER_ROLE_LABEL[viewer]}
                    </span>
                  ) : null}
                </>
              )}
            </KeyValueRow>
          </>
        ) : null}

        {watches.length > 0 || !settled ? (
          <>
            <KeyValueRow
              label={watches.length > 1 ? "Watches" : "Watch"}
              valueClassName={VALUE_CLASS}
            >
              {watches.length === 0 ? (
                <span className="text-muted-foreground">None</span>
              ) : (
                <div className="flex min-w-0 flex-col gap-1.5">
                  {watches.map((watch) => (
                    <WatchDetail
                      key={watch.id}
                      watch={watch}
                      now={now}
                      parentError={pr.error}
                    />
                  ))}
                </div>
              )}
            </KeyValueRow>
          </>
        ) : null}
      </KeyValueList>
    </li>
  );
}

function OrphanWatchEntry({
  watch,
  now,
  separated,
}: {
  watch: PrWatchSummary;
  now: number;
  separated: boolean;
}) {
  const parsed = parsePullRequestUrl(watch.url);
  const targetLabel = parsed.ok
    ? `${parsed.target.repository}#${parsed.target.number}`
    : watch.prId;
  const safeUrl = parsed.ok ? safeExternalUrl(parsed.target.url) : null;

  return (
    <li
      data-ws-context-debug-watch={watch.id}
      className={cn(
        "flex min-w-0 flex-col gap-1.5",
        separated && "border-t border-border/50 pt-2.5",
      )}
    >
      {safeUrl ? (
        <UrlLink
          href={safeUrl}
          className="min-w-0 truncate text-xs font-medium leading-4 text-foreground hover:underline"
        >
          {targetLabel}
        </UrlLink>
      ) : (
        <span className="min-w-0 truncate text-xs font-medium leading-4 text-foreground">
          {targetLabel}
        </span>
      )}
      <KeyValueList divided={false}>
        <KeyValueRow
          label="Linked"
          valueClassName={cn(VALUE_CLASS, "text-muted-foreground")}
        >
          Not linked to this thread
        </KeyValueRow>
        <KeyValueRow label="Watch" valueClassName={VALUE_CLASS}>
          <WatchDetail watch={watch} now={now} parentError={null} />
        </KeyValueRow>
      </KeyValueList>
    </li>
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

  const watchesByPrId = new Map<string, PrWatchSummary[]>();
  const orphanWatches: PrWatchSummary[] = [];
  const prIds = new Set(pullRequests.map((pr) => pr.id));
  const prByUrl = new Map(pullRequests.map((pr) => [pr.url, pr.id]));
  for (const watch of watches) {
    const targetId = prIds.has(watch.prId)
      ? watch.prId
      : prByUrl.get(watch.url);
    if (targetId) {
      const list = watchesByPrId.get(targetId);
      if (list) list.push(watch);
      else watchesByPrId.set(targetId, [watch]);
    } else {
      orphanWatches.push(watch);
    }
  }

  const totalCount = pullRequests.length + orphanWatches.length;
  const firstPr = pullRequests[0];
  const firstWatch = orphanWatches[0];
  const anyError =
    pullRequests.some((pr) => Boolean(pr.error)) ||
    watches.some((w) => Boolean(w.readError));
  const anyActiveWatch = watches.some((w) => w.status === "active");
  const prPreview = firstPr ? (
    <span className="flex min-w-0 items-baseline justify-between gap-2">
      <span className="min-w-0 truncate">
        {firstPr.repository}#{firstPr.number}
        {totalCount > 1 ? ` +${totalCount - 1}` : ""}
      </span>
      <span
        className={cn(
          "shrink-0",
          firstPr.error
            ? "text-destructive-text"
            : anyActiveWatch
              ? "text-foreground"
              : "text-muted-foreground",
        )}
      >
        {firstPr.error
          ? "Read error"
          : anyActiveWatch
            ? "Watching"
            : statusHeading(firstPr, now)}
      </span>
    </span>
  ) : firstWatch ? (
    <span className="flex min-w-0 items-baseline justify-between gap-2">
      <span className="min-w-0 truncate">{firstWatch.prId}</span>
      <span
        className={cn(
          "shrink-0",
          firstWatch.readError ? "text-destructive-text" : "text-foreground",
        )}
      >
        {firstWatch.readError ? "Read error" : "Unlinked watch"}
      </span>
    </span>
  ) : null;

  return (
    <DebugSubsection
      label="Pull requests"
      summary={totalCount}
      summaryClassName={
        anyError
          ? "font-medium text-destructive-text"
          : "font-medium text-foreground"
      }
      preview={prPreview}
      entry="Pull requests"
    >
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => navigate.toPluginPanel("home", { subPath: "github" })}
          className="cursor-pointer text-[11px] font-medium text-foreground/80 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          Open GitHub debug
        </button>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {pullRequests.map((pr, index) => (
          <PullRequestEntry
            key={pr.id}
            pr={pr}
            threadId={threadId}
            watches={watchesByPrId.get(pr.id) ?? []}
            now={now}
            separated={index > 0}
          />
        ))}
        {orphanWatches.map((watch, index) => (
          <OrphanWatchEntry
            key={watch.id}
            watch={watch}
            now={now}
            separated={pullRequests.length > 0 || index > 0}
          />
        ))}
      </ul>
    </DebugSubsection>
  );
}

const PENDING_CARD_LABEL: Record<PendingQuestionKind, string> = {
  question: "question card",
  "pull-request-approval": "PR approval card",
  "pull-request-review": "PR review card",
  "review-triage": "review triage card",
};

function actionLabel(action: NextAction): { title: string; message: string } {
  return typeof action === "string"
    ? { title: action, message: action }
    : { title: action.title, message: action.message };
}

function RecapDiagnostics({
  recap,
  recapDismissed,
  recapHasEnhancedResponse,
  recapRequired,
  analysis,
  liveThread,
  hasPendingInteraction,
  pendingQuestionKind,
  now,
}: {
  recap: Recap | undefined;
  recapDismissed: boolean;
  recapHasEnhancedResponse: boolean;
  recapRequired: boolean | null;
  analysis: StoredAnalysis | undefined;
  liveThread: PluginSidebarThread | undefined;
  hasPendingInteraction: boolean;
  pendingQuestionKind: PendingQuestionKind | undefined;
  now: number;
}) {
  if (!recap && !analysis) return null;

  const pendingLabel = pendingQuestionKind
    ? PENDING_CARD_LABEL[pendingQuestionKind]
    : "interactive card";
  const analysisCurrent =
    analysis !== undefined &&
    (liveThread === undefined || isCurrent(analysis, liveThread));
  const fallbackNext =
    !recap && analysis && !analysis.reported ? (analysis.next ?? []) : [];
  const actions: readonly NextAction[] = recap ? recap.next : fallbackNext;

  const summary = recap
    ? "WorkstreamsRecap"
    : fallbackNext.length > 0
      ? "Turn-end fallback"
      : "Not called";

  const recapFlags = recap
    ? [
        ...(recapDismissed ? ["Dismissed"] : []),
        ...(recap.cancelled ? ["Check cancelled"] : []),
      ]
    : [];

  let surfaceValue: string;
  let surfaceSub: string | null = null;
  let surfaceSecondary: string | null = null;
  if (recap) {
    if (hasPendingInteraction) {
      surfaceValue = "Hidden";
      surfaceSub = `Pending ${pendingLabel}`;
    } else if (recapDismissed) {
      surfaceValue = "Dismissed";
    } else if (recapHasEnhancedResponse && recap.state !== "waiting") {
      surfaceValue = "Composer crown";
    } else {
      surfaceValue = "Recap card";
    }
  } else if (recapRequired === false) {
    surfaceValue = "Disabled";
    surfaceSub = "End turns with a recap is off";
  } else if (hasPendingInteraction) {
    surfaceValue = "Suppressed";
    surfaceSub = `Pending ${pendingLabel}`;
  } else if (analysis && !analysisCurrent) {
    surfaceValue = "Stale";
    surfaceSub = "Waiting for latest turn analysis";
  } else if (analysis?.nextDismissed) {
    surfaceValue = "Dismissed";
    surfaceSub = "Hidden for this turn";
  } else if (fallbackNext.length > 0) {
    surfaceValue = "Composer crown";
    surfaceSub = `${fallbackNext.length} ${fallbackNext.length === 1 ? "action" : "actions"} from turn-end`;
    if (analysis?.state === "complete") {
      surfaceSecondary = "Archive offered when eligible";
    }
  } else if (analysis?.state === "complete" && !analysis.reported) {
    surfaceValue = "Archive only";
    surfaceSub = "No next actions synthesized";
    surfaceSecondary = "Archive offered when eligible";
  } else {
    surfaceValue = "None";
    surfaceSub = "No next actions synthesized";
  }

  const glanceRight =
    recap?.state === "waiting"
      ? recap.cancelled
        ? "Cancelled"
        : recap.timeout
          ? `${recap.timeout}s wait`
          : "Waiting"
      : actions.length > 0
        ? `${actions.length} ${actions.length === 1 ? "action" : "actions"}`
        : "No actions";
  const showGlanceTitles =
    actions.length > 0 &&
    !hasPendingInteraction &&
    !(recap ? recapDismissed : Boolean(analysis?.nextDismissed)) &&
    (recap !== undefined || (recapRequired !== false && analysisCurrent));

  const preview = (
    <>
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate">
          {surfaceValue === "Hidden" || surfaceValue === "Suppressed"
            ? surfaceSub
            : surfaceValue}
        </span>
        <span className="shrink-0 tabular-nums">{glanceRight}</span>
      </span>
      {showGlanceTitles ? (
        <span className="truncate text-foreground/80">
          {actions.map((action) => actionLabel(action).title).join(", ")}
        </span>
      ) : null}
    </>
  );

  return (
    <DebugSubsection
      label="Recap"
      summary={summary}
      summaryClassName={
        recap || fallbackNext.length > 0
          ? "font-medium text-foreground"
          : "font-normal text-muted-foreground"
      }
      preview={preview}
      entry="Recap"
    >
      <KeyValueList divided={false}>
        <KeyValueRow label="Source" valueClassName={VALUE_CLASS}>
          {recap ? (
            <>
              <div className="flex min-w-0 items-baseline justify-between gap-2">
                <span className="font-medium">WorkstreamsRecap</span>
                <time
                  dateTime={new Date(recap.at).toISOString()}
                  className="shrink-0 text-[11px] leading-4 tabular-nums text-muted-foreground"
                >
                  {relativeAge(recap.at, now)}
                </time>
              </div>
              <span className="ws-debug-sub">{recapDisplayLabel(recap)}</span>
              {recapFlags.length > 0 ? (
                <span className="ws-debug-sub">{recapFlags.join(", ")}</span>
              ) : null}
            </>
          ) : (
            <>
              <span>None</span>
              <span className="ws-debug-sub">WorkstreamsRecap not called</span>
            </>
          )}
        </KeyValueRow>

        <KeyValueRow
          label={recap ? "Surface" : "Fallback"}
          valueClassName={VALUE_CLASS}
        >
          <span>{surfaceValue}</span>
          {surfaceSub ? (
            <span className="ws-debug-sub">{surfaceSub}</span>
          ) : null}
          {surfaceSecondary ? (
            <span className="ws-debug-sub">{surfaceSecondary}</span>
          ) : null}
        </KeyValueRow>

        <KeyValueRow label="Next" valueClassName={VALUE_CLASS}>
          {actions.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {actions.map((action, index) => {
                const { title, message } = actionLabel(action);
                return (
                  <li key={index} className="min-w-0">
                    <span className="block font-medium">{title}</span>
                    {message !== title ? (
                      <span className="ws-debug-sub">{message}</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <span className="text-muted-foreground">None</span>
          )}
        </KeyValueRow>

        {recap && recap.links.length > 0 ? (
          <>
            <KeyValueRow label="Links" valueClassName={VALUE_CLASS}>
              <span>{recap.links.length}</span>
              <span className="ws-debug-sub">
                {recap.links.map((link) => link.title).join(", ")}
              </span>
            </KeyValueRow>
          </>
        ) : null}

        {recap && recap.state === "waiting" ? (
          <>
            <KeyValueRow label="Waiting" valueClassName={VALUE_CLASS}>
              <span>
                {recap.timeout ? `${recap.timeout}s timeout` : "No timeout"}
              </span>
              {recap.waitingAgents?.length ? (
                <span className="ws-debug-sub">
                  {recap.waitingAgents.length} awaited{" "}
                  {recap.waitingAgents.length === 1 ? "agent" : "agents"}
                </span>
              ) : null}
              {recap.cancelled ? (
                <span className="ws-debug-sub">Status check cancelled</span>
              ) : null}
            </KeyValueRow>
          </>
        ) : null}
      </KeyValueList>
    </DebugSubsection>
  );
}

function formatSimilarReasons(
  reasons: SimilarThreadDebugMatch["reasons"],
): string {
  return reasons
    .map((reason) => SIMILAR_THREAD_REASON_LABEL[reason])
    .join(", ");
}

function SimilarThreadsDiagnostics({
  snapshot,
}: {
  snapshot: SimilarThreadsDebugSnapshot | null;
}) {
  const navigate = useBbNavigate();
  const [showNearMisses, setShowNearMisses] = useState(false);

  if (!snapshot) return null;

  const { embedding, signals, threshold, matches, nearMisses } = snapshot;
  const now = Date.now();
  const statusTone =
    embedding.status === "embedded"
      ? "font-medium text-(--ws-complete-text)"
      : embedding.status === "deferred"
        ? "font-medium text-(--ws-needs-input-text)"
        : embedding.status === "stale" || embedding.status === "pending"
          ? "font-medium text-(--ws-waiting-text)"
          : "text-muted-foreground";

  const signalParts: string[] = [];
  if (signals.pullRequests > 0) {
    signalParts.push(
      `${signals.pullRequests} linked ${signals.pullRequests === 1 ? "PR" : "PRs"}`,
    );
  }
  if (signals.outgoingMentions.length > 0) {
    signalParts.push(
      `references ${signals.outgoingMentions.length} ${signals.outgoingMentions.length === 1 ? "thread" : "threads"}`,
    );
  }
  if (signals.incomingMentions.length > 0) {
    signalParts.push(
      `referenced by ${signals.incomingMentions.length} ${signals.incomingMentions.length === 1 ? "thread" : "threads"}`,
    );
  }

  const summary = snapshot.eligible
    ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}`
    : "Excluded";
  const topMatch = matches[0];
  const preview = !snapshot.eligible ? (
    <span className="truncate text-muted-foreground">
      Child threads excluded
    </span>
  ) : topMatch ? (
    <span className="flex min-w-0 items-baseline justify-between gap-2">
      <span className="min-w-0 truncate text-muted-foreground">
        {THREAD_EMBEDDING_STATUS_LABEL[embedding.status]} · {topMatch.title}
      </span>
      <span className="shrink-0 tabular-nums text-foreground">
        {topMatch.score.toFixed(2)}
      </span>
    </span>
  ) : (
    <span className="truncate text-muted-foreground">
      {THREAD_EMBEDDING_STATUS_LABEL[embedding.status]} ·{" "}
      {embedding.indexEmbedded.toLocaleString("en-US")}/
      {embedding.indexTotal.toLocaleString("en-US")} indexed
    </span>
  );

  return (
    <DebugSubsection
      label="Similar threads"
      summary={summary}
      summaryClassName={
        snapshot.eligible && matches.length > 0
          ? "font-medium text-foreground"
          : "font-medium text-muted-foreground"
      }
      preview={preview}
      entry="Similar threads"
    >
      {!snapshot.eligible && snapshot.ineligibleReason ? (
        <p className="m-0 text-xs leading-4 text-muted-foreground">
          {snapshot.ineligibleReason}
        </p>
      ) : null}

      <KeyValueList divided={false}>
        <KeyValueRow label="Embedding" valueClassName={VALUE_CLASS}>
          <div className="flex min-w-0 items-baseline justify-between gap-2">
            <span className={statusTone}>
              {THREAD_EMBEDDING_STATUS_LABEL[embedding.status]}
            </span>
            {embedding.embeddedAt !== null ? (
              <TimeHint
                at={embedding.embeddedAt}
                text={relativeAge(embedding.embeddedAt, now)}
                className="shrink-0 text-[11px] leading-4 text-muted-foreground"
              />
            ) : null}
          </div>
          <span className="ws-debug-sub">
            {embedding.model} ({embedding.dimensions}d,{" "}
            {embedding.indexEmbedded.toLocaleString("en-US")}/
            {embedding.indexTotal.toLocaleString("en-US")} indexed)
          </span>
          {embedding.backfillRunning ? (
            <span className="ws-debug-sub">Backfill in progress</span>
          ) : embedding.backfillDeferred ? (
            <span className="ws-debug-sub text-(--ws-needs-input-text)">
              Backfill paused by spend cap
            </span>
          ) : null}
        </KeyValueRow>

        <KeyValueRow label="Signals" valueClassName={VALUE_CLASS}>
          {signalParts.length > 0 ? (
            <span>{capitalizeFirst(signalParts.join(", "))}</span>
          ) : (
            <span className="text-muted-foreground">
              None (semantic similarity only)
            </span>
          )}
          <span className="ws-debug-sub">
            Semantic cutoff {threshold.toFixed(2)}, archived promoted at{" "}
            {SIMILAR_THREADS_PROMOTE_ARCHIVED_SCORE.toFixed(2)} (
            {SIMILAR_THREADS_PROMOTE_ARCHIVED_PR_SCORE.toFixed(2)} PR, max{" "}
            {SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX})
            {embedding.docChars > 0
              ? `, ${embedding.docChars.toLocaleString("en-US")} summary chars`
              : ""}
          </span>
        </KeyValueRow>
      </KeyValueList>

      {snapshot.eligible && matches.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[11px] leading-4">
          {(() => {
            let promotedCount = 0;
            return matches.map((match) => {
              const promoted =
                match.isArchived &&
                promotedCount < SIMILAR_THREADS_PROMOTE_ARCHIVED_MAX &&
                shouldPromoteArchivedSimilarThread(match);
              if (promoted) promotedCount++;
              return (
                <li
                  key={match.threadId}
                  className="flex min-w-0 flex-col gap-0.5 rounded border border-border/50 px-2 py-1"
                >
                  <div className="flex min-w-0 items-baseline justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate.toThread(match.threadId)}
                      className="min-w-0 cursor-pointer truncate text-left font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {match.title}
                    </button>
                    <span className="shrink-0 tabular-nums text-foreground">
                      {match.score.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex min-w-0 items-baseline justify-between gap-2 text-muted-foreground">
                    <span className="min-w-0 truncate">
                      {formatSimilarReasons(match.reasons)}
                      {match.isArchived
                        ? promoted
                          ? " (Archived, promoted)"
                          : " (Archived)"
                        : ""}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      sem {match.semanticScore.toFixed(2)}
                    </span>
                  </div>
                </li>
              );
            });
          })()}
        </ul>
      ) : null}

      {snapshot.eligible && nearMisses.length > 0 ? (
        <Disclosure
          open={showNearMisses}
          onOpenChange={setShowNearMisses}
          className="flex flex-col"
        >
          <DisclosureTrigger
            chevronClassName="size-3 shrink-0"
            className="-mx-1 flex items-center gap-1 rounded px-1 py-0.5 text-[11px] leading-4 text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground"
          >
            <span>
              {showNearMisses
                ? "Hide near misses"
                : `Near misses (${nearMisses.length})`}
            </span>
          </DisclosureTrigger>
          <DisclosureContent className="pt-1">
            <ul className="m-0 flex list-none flex-col gap-0.5 rounded border border-border/60 px-2 py-1.5 p-0 text-[11px] leading-4">
              {nearMisses.map((miss) => (
                <li
                  key={miss.threadId}
                  className="flex min-w-0 items-baseline justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => navigate.toThread(miss.threadId)}
                    className="min-w-0 cursor-pointer truncate text-left text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {miss.title}
                    {miss.isArchived ? " (Archived)" : ""}
                  </button>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {miss.semanticScore.toFixed(2)}
                  </span>
                </li>
              ))}
            </ul>
          </DisclosureContent>
        </Disclosure>
      ) : null}
    </DebugSubsection>
  );
}

function DebugBody({
  threadId,
  surface,
  liveThread,
  analysis,
  recap,
  recapDismissed,
  recapHasEnhancedResponse,
  recapRequired,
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
  similarDebug,
}: {
  threadId: string;
  surface: "card" | "info";
  liveThread: PluginSidebarThread | undefined;
  analysis: StoredAnalysis | undefined;
  recap: Recap | undefined;
  recapDismissed: boolean;
  recapHasEnhancedResponse: boolean;
  recapRequired: boolean | null;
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
  similarDebug: SimilarThreadsDebugSnapshot | null;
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
    recap ||
    assignment ||
    upNextSignals ||
    priority ||
    pullRequests.length > 0 ||
    watches.length > 0 ||
    similarDebug,
  );
  const hasProse = Boolean(analysis?.goal || analysis?.digest);
  const hasActions = showInspect || showDiscuss;

  const hasClassification = Boolean(analysis || assignment);
  const classificationSummary = analysis ? (
    <span className="ws-debug-status font-medium" data-state={analysis.state}>
      {workStateLabel(analysis.state)}
    </span>
  ) : hasWorkstream && assignment?.label ? (
    assignment.label
  ) : assignment ? (
    "No workstream"
  ) : undefined;
  const classificationPreview = (
    <>
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 truncate">
          {hasWorkstream && assignment?.label ? (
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
              <span className="font-medium text-foreground">
                {assignment.label}
              </span>
            )
          ) : (
            <span>No workstream</span>
          )}
        </span>
        {analysis ? (
          <span className="shrink-0">
            {analysis.reported ? "Reported" : "Inferred"}
          </span>
        ) : assignment?.provenance ? (
          <span className="shrink-0">
            {assignment.provenance === "manual" && !hasWorkstream
              ? "Set by you"
              : PROVENANCE_TITLE[assignment.provenance]}
          </span>
        ) : null}
      </span>
      {analysis?.ask ? (
        <span className="line-clamp-1 text-foreground/80">{analysis.ask}</span>
      ) : null}
    </>
  );

  return (
    <div
      className={cn(
        "ws-layout-container flex min-w-0 flex-col gap-1.5 pt-0.5 pb-1",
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
              className="border-b border-border/60 pb-2 text-xs leading-4 text-destructive-text"
              data-ws-context-debug-entry="Workstream error"
            >
              <p className="m-0 mb-0.5 font-medium">Workstream error</p>
              <p className="m-0 break-words">{analysis.workstreamError}</p>
            </div>
          ) : null}

          {hasClassification ? (
            <DebugSubsection
              label="Classification"
              summary={classificationSummary}
              preview={classificationPreview}
              entry="Classification"
              first
            >
              <KeyValueList divided={false}>
                {analysis ? (
                  <>
                    <KeyValueRow
                      label="Status"
                      valueClassName={VALUE_CLASS}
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
                    </KeyValueRow>
                  </>
                ) : null}

                {assignment ? (
                  <>
                    <KeyValueRow
                      label="Workstream"
                      valueClassName={VALUE_CLASS}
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
                          <span className="font-medium">
                            {assignment.label}
                          </span>
                        )
                      ) : (
                        <span>No workstream</span>
                      )}
                      {assignment.provenance ? (
                        <span className="ws-debug-sub" data-inline="true">
                          {assignment.provenance === "manual" && !hasWorkstream
                            ? "Set by you"
                            : PROVENANCE_TITLE[assignment.provenance]}
                        </span>
                      ) : null}
                    </KeyValueRow>
                  </>
                ) : null}

                {analysis?.title ? (
                  <>
                    <KeyValueRow
                      label="Title"
                      valueClassName={VALUE_CLASS}
                      data-ws-context-debug-entry="Title"
                    >
                      {analysis.title}
                    </KeyValueRow>
                  </>
                ) : null}

                {analysis ? (
                  <>
                    <KeyValueRow
                      label="Analyzed"
                      valueClassName={VALUE_CLASS}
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
                    </KeyValueRow>
                  </>
                ) : null}
              </KeyValueList>

              {hasProse ? (
                <div className="flex min-w-0 flex-col gap-2 border-t border-border/50 pt-2">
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
            </DebugSubsection>
          ) : null}

          <RecapDiagnostics
            recap={recap}
            recapDismissed={recapDismissed}
            recapHasEnhancedResponse={recapHasEnhancedResponse}
            recapRequired={recapRequired}
            analysis={analysis}
            liveThread={liveThread}
            hasPendingInteraction={Boolean(
              effectiveThread?.hasPendingInteraction || hasPendingQuestion,
            )}
            pendingQuestionKind={pendingQuestionKind}
            now={now}
          />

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

          <SimilarThreadsDiagnostics snapshot={similarDebug} />
        </>
      )}

      <ThreadActivity key={threadId} threadId={threadId} />

      {hasFacts && hasActions && (analysis || upNextSignals?.traceId) ? (
        <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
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
  const recapDismissed = useSharedServerStateSelector((server) =>
    Boolean(
      server.recaps[threadId] &&
      (server.dismissedRecaps ?? []).includes(server.recaps[threadId].id),
    ),
  );
  const recapHasEnhancedResponse = useSharedServerStateSelector((server) =>
    Boolean(
      server.recaps[threadId] &&
      (server.enhancedResponseRecaps ?? []).includes(
        server.recaps[threadId].id,
      ),
    ),
  );
  const { prefs: recapPrefs } = useRecapPrefs();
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

  const rpc = useRpc<RpcContract>();
  const [similarDebug, setSimilarDebug] = useState<{
    threadId: string;
    snapshot: SimilarThreadsDebugSnapshot;
  } | null>(null);
  const [similarTick, setSimilarTick] = useState(0);
  const refreshSimilarDebug = useCallback(() => {
    setSimilarTick((tick) => tick + 1);
  }, []);
  useRealtime("similarThreads", refreshSimilarDebug);
  useReconnected(refreshSimilarDebug);
  useEffect(() => {
    let cancelled = false;
    void rpc.call("similarThreadsDebug", { threadId }).then(
      (snapshot) => {
        if (!cancelled) setSimilarDebug({ threadId, snapshot });
      },
      () => {
        if (!cancelled) setSimilarDebug(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rpc, threadId, similarTick]);

  return (
    <DebugBody
      key={threadId}
      threadId={threadId}
      surface={surface}
      liveThread={liveThread}
      analysis={analysis}
      recap={recap}
      recapDismissed={recapDismissed}
      recapHasEnhancedResponse={recapHasEnhancedResponse}
      recapRequired={recapPrefs?.required ?? null}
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
      similarDebug={
        similarDebug?.threadId === threadId ? similarDebug.snapshot : null
      }
    />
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
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  if (!debug) return null;
  return (
    <section aria-label="Workstreams debug" className="min-w-0">
      <div
        className={cn(
          "flex min-h-5 min-w-0 items-center justify-between gap-3",
          expanded && "mb-1",
          surface === "card" && "px-2",
        )}
      >
        <div className="flex min-w-0 items-center">
          <h3 className="m-0 flex min-w-0 items-center text-xs font-medium leading-5 text-muted-foreground">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={contentId}
              onClick={() => setExpanded((open) => !open)}
              className="-mx-1.5 -my-0.5 flex min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:pointer-coarse:min-h-8"
            >
              <span className="truncate">Workstreams debug</span>
              <DisclosureChevron open={expanded} className="text-current" />
            </button>
          </h3>
        </div>
      </div>
      <AnimatedCollapse open={expanded} id={contentId}>
        <WorkstreamsDebugContent threadId={threadId} surface={surface} />
      </AnimatedCollapse>
    </section>
  );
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
