/**
 * Tracked pull requests section of the GitHub debug view: shows every tracked
 * PR with its derived GitHub status, polling lifecycle and cadence, host
 * binding, consecutive failure backoff, linked threads (active vs archived),
 * checks, review state, and on-demand Refresh control.
 */
import { useMemo, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  formatRelativeSchedule,
  type PullRequestDebugHost,
  type PullRequestDebugTracked,
  type PullRequestDebugWatch,
} from "../../../domain/pullRequestDebug.ts";
import {
  hasMergeConflicts,
  isTerminalStatus,
  needsReReview,
  viewerRole,
} from "../../../domain/pullRequests.ts";
import { relativeAge } from "../../../domain/presentation.ts";
import { Diffstat } from "../../kits/code/index.ts";
import { KeyValueList, KeyValueRow } from "../../layout/KeyValueList.tsx";
import {
  DisclosureChevron,
  EmptyState,
  InlineError,
  TimeHint,
} from "../../primitives/index.ts";
import {
  autoMergeLabel,
  checkSummary,
  pullRequestShape,
  pullRequestTone,
  reviewDecisionLabel,
  statusHeading,
} from "../../pullRequests/model.ts";
import { PULL_REQUEST_ICON } from "../../workstream-icon.ts";
import { ExternalPrLink, JsonDisclosure, ThreadLinkButton } from "./shared.tsx";

type TrackedFilter = "all" | "open" | "errors" | "paused" | "ended";

const LINK_SOURCE_LABEL: Record<string, string> = {
  explicit: "Explicit track",
  prompt: "Prompt mention",
  approval: "Approval card",
};

function pollScheduleText(row: PullRequestDebugTracked, now: number): string {
  if (row.pollState === "in-flight") return "Reading now";
  if (row.pollState === "terminal") {
    if (row.hasLeftSidebar) return "Left sidebar";
    if (row.item.expiresAt !== null) {
      return `Leaves sidebar ${formatRelativeSchedule(row.item.expiresAt, now)}`;
    }
    return "Stopped";
  }
  if (row.pollState === "paused-archived") return "All threads archived";
  if (row.nextPollAt !== null) {
    return `Next ${formatRelativeSchedule(row.nextPollAt, now)}`;
  }
  return "Unscheduled";
}

export function TrackedPrSection({
  rows,
  hosts,
  watches,
  query,
  now,
  refreshingIds,
  onRefreshPr,
}: {
  rows: readonly PullRequestDebugTracked[];
  hosts: readonly PullRequestDebugHost[];
  watches: readonly PullRequestDebugWatch[];
  query: string;
  now: number;
  refreshingIds: ReadonlySet<string>;
  onRefreshPr: (id: string) => void;
}) {
  const [filter, setFilter] = useState<TrackedFilter>("all");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const hostById = useMemo(
    () => new Map(hosts.map((host) => [host.hostId, host])),
    [hosts],
  );
  const watchesByPr = useMemo(() => {
    const map = new Map<string, PullRequestDebugWatch[]>();
    for (const watch of watches) {
      const list = map.get(watch.prId) ?? [];
      list.push(watch);
      map.set(watch.prId, list);
    }
    return map;
  }, [watches]);

  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      rows.filter((row) => {
        if (filter === "open" && isTerminalStatus(row.item.status))
          return false;
        if (filter === "errors" && row.item.error === null) return false;
        if (filter === "paused" && row.pollState !== "paused-archived")
          return false;
        if (filter === "ended" && !isTerminalStatus(row.item.status))
          return false;
        if (!needle) return true;
        const hostName = hostById.get(row.item.hostId)?.name ?? "";
        return (
          row.item.repository.toLowerCase().includes(needle) ||
          row.item.title.toLowerCase().includes(needle) ||
          `#${row.item.number}`.includes(needle) ||
          row.item.url.toLowerCase().includes(needle) ||
          row.item.hostId.toLowerCase().includes(needle) ||
          hostName.toLowerCase().includes(needle) ||
          row.links.some((link) => link.threadId.toLowerCase().includes(needle))
        );
      }),
    [rows, filter, needle, hostById],
  );

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-3" data-ws-github-tracked="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filter tracked pull requests"
          className="inline-flex flex-wrap rounded-md border border-border/70 p-0.5 text-xs"
        >
          {(
            [
              ["all", "All"],
              ["open", "Open"],
              ["errors", "Errors"],
              ["paused", "Paused"],
              ["ended", "Ended"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={cn(
                "cursor-pointer rounded px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                filter === value
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState>
          {rows.length === 0
            ? "No pull requests are currently tracked."
            : "No tracked pull requests match this filter."}
        </EmptyState>
      ) : (
        <ul
          role="list"
          className="m-0 flex list-none flex-col divide-y divide-border/60 rounded-lg border border-border/70 p-0"
        >
          {visible.map((row) => (
            <TrackedPrRow
              key={row.item.id}
              row={row}
              host={hostById.get(row.item.hostId) ?? null}
              watches={watchesByPr.get(row.item.id) ?? []}
              now={now}
              expanded={expanded.has(row.item.id)}
              refreshing={refreshingIds.has(row.item.id) || row.inFlight}
              onToggle={() => toggle(row.item.id)}
              onRefresh={() => onRefreshPr(row.item.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function TrackedPrRow({
  row,
  host,
  watches,
  now,
  expanded,
  refreshing,
  onToggle,
  onRefresh,
}: {
  row: PullRequestDebugTracked;
  host: PullRequestDebugHost | null;
  watches: readonly PullRequestDebugWatch[];
  now: number;
  expanded: boolean;
  refreshing: boolean;
  onToggle: () => void;
  onRefresh: () => void;
}) {
  const { item } = row;
  const shape = pullRequestShape(item.status);
  const tone = pullRequestTone(item);
  const heading = statusHeading(item, now);
  const role = viewerRole(item);
  const reReview = needsReReview(item);
  const conflicts = hasMergeConflicts(item);
  const failingOrRunning = item.checks.filter(
    (check) => check.state === "failed" || check.state === "running",
  );
  const hostLabel = host?.name ?? item.hostId;
  const activeLinks = row.links.filter((link) => link.threadActive).length;

  return (
    <li className="flex min-w-0 flex-col" data-ws-github-pr-row={item.id}>
      <div className="flex min-w-0 items-start gap-2.5 px-3 py-2.5 hover:bg-state-hover">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? `Hide details for ${item.repository}#${item.number}`
              : `Show details for ${item.repository}#${item.number}`
          }
          onClick={onToggle}
          className="mt-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <DisclosureChevron open={expanded} className="text-current" />
        </button>

        <div
          className="ws-pr-toned flex w-20 shrink-0 items-center gap-1.5 pt-0.5 text-xs font-medium tabular-nums"
          data-tone={tone}
        >
          <Icon
            name={PULL_REQUEST_ICON[shape]}
            aria-hidden
            className="size-3.5 shrink-0 text-[color:var(--ws-pr-tone)]"
          />
          <span className="truncate text-[color:var(--ws-pr-tone)]">
            #{item.number}
          </span>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate text-[13px] font-medium leading-[18px] text-foreground">
              {item.title || `${item.repository}#${item.number}`}
            </span>
            <span className="max-w-52 shrink-0 truncate text-[11px] leading-4 text-muted-foreground">
              {item.repository}
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <span
              className="ws-pr-toned font-medium text-[color:var(--ws-pr-tone)]"
              data-tone={tone}
            >
              {heading}
            </span>
            <span>{checkSummary(item.checks)}</span>
            {row.activeWatchCount > 0 ? (
              <span className="text-(--ws-waiting-text)">
                {row.activeWatchCount}{" "}
                {row.activeWatchCount === 1 ? "watch" : "watches"}
              </span>
            ) : null}
            <span>
              {activeLinks} of {row.links.length}{" "}
              {row.links.length === 1 ? "thread" : "threads"} active
            </span>
            {item.error ? (
              <span className="text-(--ws-failed-text)">Read error</span>
            ) : null}
          </div>
        </div>

        <div className="hidden w-36 shrink-0 flex-col items-end gap-0.5 pt-0.5 text-right text-[11px] leading-4 sm:flex">
          <span
            className={cn(
              "font-medium",
              row.pollState === "error-backoff"
                ? "text-(--ws-failed-text)"
                : row.pollState === "in-flight"
                  ? "text-(--ws-waiting-text)"
                  : "text-foreground",
            )}
          >
            {row.pollCadence}
          </span>
          <span className="tabular-nums text-muted-foreground">
            {pollScheduleText(row, now)}
          </span>
        </div>

        <div className="hidden w-28 shrink-0 flex-col items-end gap-0.5 pt-0.5 text-right text-[11px] leading-4 md:flex">
          <span
            className={cn(
              "max-w-full truncate",
              host && !host.availableForReads
                ? "text-(--ws-failed-text)"
                : "text-muted-foreground",
            )}
          >
            {hostLabel}
          </span>
          <TimeHint
            at={item.lastSuccessAt}
            text={relativeAge(item.lastSuccessAt, now)}
            className="text-muted-foreground"
          />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            aria-label={`Refresh ${item.repository}#${item.number}`}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded border border-border/70 px-2 text-[11px] text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
          >
            {refreshing ? (
              <Icon
                name="Loading"
                aria-hidden
                className="size-3 animate-spin motion-reduce:animate-none"
              />
            ) : null}
            <span>{refreshing ? "Reading" : "Refresh"}</span>
          </button>
          <ExternalPrLink
            url={item.url}
            label={`Open ${item.repository}#${item.number} on GitHub`}
          />
        </div>
      </div>

      {expanded ? (
        <div
          className="flex flex-col gap-4 border-t border-border/60 bg-muted/25 px-10 py-3 text-xs"
          data-ws-github-pr-detail={item.id}
        >
          {item.error ? (
            <InlineError className="m-0 leading-4">
              Latest read failed: {item.error}
            </InlineError>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <h3 className="m-0 text-xs font-medium text-foreground">
                Polling lifecycle
              </h3>
              <KeyValueList labelWidth="wide">
                <KeyValueRow label="State">
                  {row.pollState} ({row.pollCadence})
                </KeyValueRow>
                <KeyValueRow label="Next poll">
                  {row.nextPollAt !== null ? (
                    <TimeHint
                      at={row.nextPollAt}
                      text={formatRelativeSchedule(row.nextPollAt, now)}
                    />
                  ) : (
                    "None"
                  )}
                </KeyValueRow>
                <KeyValueRow label="Last read">
                  <TimeHint
                    at={item.lastSuccessAt}
                    text={relativeAge(item.lastSuccessAt, now)}
                  />
                </KeyValueRow>
                <KeyValueRow label="Failures">{row.failures}</KeyValueRow>
                <KeyValueRow label="Host">
                  <span>{item.hostId}</span>
                  {host?.name ? ` (${host.name})` : ""}
                  {host && !host.availableForReads ? " (unavailable)" : ""}
                </KeyValueRow>
                <KeyValueRow label="Viewer">
                  {item.viewerLogin ?? "Unknown"} ({role}
                  {reReview ? ", re-review owed" : ""})
                </KeyValueRow>
                {item.expiresAt !== null ? (
                  <KeyValueRow label="Sidebar TTL">
                    <TimeHint
                      at={item.expiresAt}
                      text={
                        row.hasLeftSidebar
                          ? `Expired ${formatRelativeSchedule(item.expiresAt, now)}`
                          : `Expires ${formatRelativeSchedule(item.expiresAt, now)}`
                      }
                    />
                  </KeyValueRow>
                ) : null}
                {item.unavailable.length > 0 ? (
                  <KeyValueRow label="Unavailable">
                    {item.unavailable.join(", ")}
                  </KeyValueRow>
                ) : null}
              </KeyValueList>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <h3 className="m-0 text-xs font-medium text-foreground">
                GitHub state
              </h3>
              <KeyValueList labelWidth="wide">
                <KeyValueRow label="Branches">
                  <span className="break-all">
                    {item.headRefName || "unknown"} {"->"}{" "}
                    {item.baseRefName || "unknown"}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Head SHA">
                  <span className="font-mono text-[11px]">
                    {item.headRefOid ? item.headRefOid.slice(0, 10) : "unknown"}
                  </span>{" "}
                  ({item.commitsCount}{" "}
                  {item.commitsCount === 1 ? "commit" : "commits"})
                </KeyValueRow>
                <KeyValueRow label="Mergeability">
                  {item.mergeable ?? "UNKNOWN"} (
                  {item.mergeStateStatus ?? "UNKNOWN"}
                  {conflicts ? ", conflicting" : ""})
                </KeyValueRow>
                <KeyValueRow label="Review">
                  {reviewDecisionLabel(item.reviewDecision) ?? "None"} (
                  {item.reviewsTotal} submitted, {item.reviewRequests.length}{" "}
                  requested)
                </KeyValueRow>
                <KeyValueRow label="Conversation">
                  {item.commentsTotal} comments, {item.unresolvedReviewThreads}{" "}
                  unresolved of {item.reviewThreadsTotal} review threads
                </KeyValueRow>
                <KeyValueRow label="Auto-merge">
                  {autoMergeLabel(item.autoMerge) ?? "Off"}
                </KeyValueRow>
                <KeyValueRow label="Diff">
                  <Diffstat
                    additions={item.additions}
                    deletions={item.deletions}
                    showZero
                  />{" "}
                  across {item.changedFiles}{" "}
                  {item.changedFiles === 1 ? "file" : "files"}
                </KeyValueRow>
              </KeyValueList>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5 border-t border-border/50 pt-2.5">
            <h3 className="m-0 text-xs font-medium text-foreground">
              Linked threads
            </h3>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[11px]">
              {row.links.map((link) => (
                <li
                  key={link.threadId}
                  className="flex min-w-0 flex-wrap items-baseline justify-between gap-2"
                >
                  <div className="flex min-w-0 items-baseline gap-2">
                    <ThreadLinkButton
                      threadId={link.threadId}
                      className="max-w-72 text-xs font-medium"
                    />
                    <span className="text-[11px] text-muted-foreground">
                      {link.threadId}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-baseline gap-3 text-muted-foreground">
                    <span>{LINK_SOURCE_LABEL[link.source] ?? link.source}</span>
                    <span>{link.role ?? "no role"}</span>
                    <span
                      className={
                        link.threadActive
                          ? "text-(--ws-complete-text)"
                          : "text-muted-foreground"
                      }
                    >
                      {link.threadActive ? "Active" : "Archived"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {failingOrRunning.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-1.5 border-t border-border/50 pt-2.5">
              <h3 className="m-0 text-xs font-medium text-foreground">
                Failing and running checks
              </h3>
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[11px]">
                {failingOrRunning.slice(0, 12).map((check) => (
                  <li
                    key={check.id}
                    className="flex min-w-0 items-center justify-between gap-2"
                  >
                    <span className="min-w-0 truncate text-foreground">
                      {check.name}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className={
                          check.state === "failed"
                            ? "text-(--ws-failed-text)"
                            : "text-(--ws-waiting-text)"
                        }
                      >
                        {check.state}
                      </span>
                      <ExternalPrLink
                        url={check.url}
                        label={`Open check ${check.name}`}
                      />
                    </div>
                  </li>
                ))}
                {failingOrRunning.length > 12 ? (
                  <li className="text-muted-foreground">
                    And {failingOrRunning.length - 12} more checks
                  </li>
                ) : null}
              </ul>
            </div>
          ) : null}

          {watches.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-1 border-t border-border/50 pt-2.5 text-[11px] text-muted-foreground">
              <h3 className="m-0 text-xs font-medium text-foreground">
                Watches on this pull request
              </h3>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {watches.map((watch) => (
                  <li
                    key={watch.id}
                    className="flex flex-wrap items-baseline justify-between gap-2"
                  >
                    <span className="text-foreground">{watch.id}</span>
                    <span>
                      {watch.status}: {watch.events.join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <JsonDisclosure label="Raw tracked PR JSON" value={row} />
        </div>
      ) : null}
    </li>
  );
}
