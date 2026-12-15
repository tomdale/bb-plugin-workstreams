/**
 * Pull request watches section of the GitHub debug view: shows active watches,
 * spend-cap deferred wakes, triggered/superseded wakes, and recent cancelled,
 * expired, or failed watches, with Check now and Cancel controls and full
 * baseline inspection.
 */
import { useMemo, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  formatRelativeSchedule,
  watchLifecycleLabel,
  watchLifecycleTone,
  type PullRequestDebugWatch,
} from "../../../domain/pullRequestDebug.ts";
import { relativeAge } from "../../../domain/presentation.ts";
import { DisclosureChevron } from "../../Disclosure.tsx";
import { KeyValueList, KeyValueRow } from "../../layout/KeyValueList.tsx";
import {
  formatPrWatchEvents,
  PR_WATCH_EVENT_LABEL,
  prWatchAutoArchiveLabel,
} from "../../pullRequests/model.ts";
import {
  DebugToneBadge,
  ExternalPrLink,
  JsonDisclosure,
  ThreadLinkButton,
  TimeHint,
} from "./shared.tsx";

type WatchFilter = "active" | "triggered" | "ended" | "all";

export function WatchesSection({
  watches,
  query,
  now,
  busyIds,
  onCheckNow,
  onCancel,
}: {
  watches: readonly PullRequestDebugWatch[];
  query: string;
  now: number;
  busyIds: ReadonlySet<string>;
  onCheckNow: (id: string) => void;
  onCancel: (id: string) => void;
}) {
  const [filter, setFilter] = useState<WatchFilter>("all");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      watches.filter((w) => {
        if (filter === "active" && w.status !== "active") return false;
        if (filter === "triggered" && w.status !== "triggered") return false;
        if (
          filter === "ended" &&
          (w.status === "active" || w.status === "triggered")
        )
          return false;
        if (!needle) return true;
        return (
          w.id.toLowerCase().includes(needle) ||
          w.url.toLowerCase().includes(needle) ||
          w.threadId.toLowerCase().includes(needle) ||
          (w.repository ?? "").toLowerCase().includes(needle) ||
          (w.number !== null && `#${w.number}`.includes(needle)) ||
          w.events.some(
            (event) =>
              event.toLowerCase().includes(needle) ||
              PR_WATCH_EVENT_LABEL[event].toLowerCase().includes(needle),
          ) ||
          (w.note ?? "").toLowerCase().includes(needle)
        );
      }),
    [watches, filter, needle],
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
    <div className="flex min-w-0 flex-col gap-3" data-ws-github-watches="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filter pull request watches"
          className="inline-flex flex-wrap rounded-md border border-border/70 p-0.5 text-xs"
        >
          {(
            [
              ["all", "All"],
              ["active", "Active"],
              ["triggered", "Triggered"],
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
        <p className="py-8 text-center text-xs text-muted-foreground">
          {watches.length === 0
            ? "No pull request watches recorded."
            : "No pull request watches match this filter."}
        </p>
      ) : (
        <ul
          role="list"
          className="m-0 flex list-none flex-col divide-y divide-border/60 rounded-lg border border-border/70 p-0"
        >
          {visible.map((watch) => (
            <WatchRow
              key={watch.id}
              watch={watch}
              now={now}
              busy={busyIds.has(watch.id)}
              expanded={expanded.has(watch.id)}
              onToggle={() => toggle(watch.id)}
              onCheckNow={() => onCheckNow(watch.id)}
              onCancel={() => onCancel(watch.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function WatchRow({
  watch,
  now,
  busy,
  expanded,
  onToggle,
  onCheckNow,
  onCancel,
}: {
  watch: PullRequestDebugWatch;
  now: number;
  busy: boolean;
  expanded: boolean;
  onToggle: () => void;
  onCheckNow: () => void;
  onCancel: () => void;
}) {
  const targetLabel =
    watch.repository && watch.number !== null
      ? `${watch.repository}#${watch.number}`
      : watch.url;
  const label = watchLifecycleLabel(watch);
  const tone = watchLifecycleTone(watch);
  const autoArchiveLabel = prWatchAutoArchiveLabel(watch);
  const autoArchiveDetail =
    watch.archiveOnClose && watch.archiveOnTimeout
      ? "On close or timeout (when no active watches remain)"
      : watch.archiveOnClose
        ? "On close (when no active watches remain)"
        : watch.archiveOnTimeout
          ? "On timeout (when no active watches remain)"
          : "Off";

  return (
    <li className="flex min-w-0 flex-col" data-ws-github-watch-row={watch.id}>
      <div className="flex min-w-0 items-start gap-2.5 px-3 py-2.5 hover:bg-state-hover">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? `Hide details for watch on ${targetLabel}`
              : `Show details for watch on ${targetLabel}`
          }
          onClick={onToggle}
          className="mt-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <DisclosureChevron open={expanded} className="text-current" />
        </button>

        <div className="w-32 shrink-0 pt-0.5">
          <DebugToneBadge tone={tone}>{label}</DebugToneBadge>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="truncate text-[13px] font-medium leading-[18px] text-foreground">
              {targetLabel}
            </span>
            <ThreadLinkButton
              threadId={watch.threadId}
              className="max-w-64 text-xs text-muted-foreground"
            />
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <span className="break-words">
              Wakes on {formatPrWatchEvents(watch.events)}
            </span>
            {watch.pausesStatusCheck ? (
              <span className="text-foreground">Pauses Waiting countdown</span>
            ) : null}
            {autoArchiveLabel ? (
              <span className="text-foreground">{autoArchiveLabel}</span>
            ) : null}
            {watch.readError ? (
              <span className="text-(--ws-failed-text)">PR read error</span>
            ) : null}
          </div>
          {watch.triggerSummary ? (
            <p className="m-0 text-[11px] leading-4 text-foreground">
              {watch.triggerSummary}
            </p>
          ) : watch.pendingWakeSummary ? (
            <p className="m-0 text-[11px] leading-4 text-(--ws-needs-input-text)">
              Pending wake: {watch.pendingWakeSummary}
            </p>
          ) : null}
        </div>

        <div className="hidden w-28 shrink-0 flex-col items-end gap-0.5 pt-0.5 text-right text-[11px] leading-4 text-muted-foreground sm:flex">
          {watch.status === "active" && watch.expiresAt !== null ? (
            <TimeHint
              at={watch.expiresAt}
              text={`Expires ${formatRelativeSchedule(watch.expiresAt, now)}`}
            />
          ) : watch.triggeredAt !== null ? (
            <TimeHint
              at={watch.triggeredAt}
              text={relativeAge(watch.triggeredAt, now)}
            />
          ) : (
            <TimeHint
              at={watch.createdAt}
              text={relativeAge(watch.createdAt, now)}
            />
          )}
          <TimeHint
            at={watch.baseline.capturedAt}
            text={`Base ${relativeAge(watch.baseline.capturedAt, now)}`}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {watch.status === "active" ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onCheckNow}
                aria-label={`Check watch on ${targetLabel} now`}
                className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded border border-border/70 px-2 text-[11px] text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
              >
                {busy ? (
                  <Icon
                    name="Loading"
                    aria-hidden
                    className="size-3 animate-spin motion-reduce:animate-none"
                  />
                ) : null}
                <span>Check now</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                aria-label={`Cancel watch on ${targetLabel}`}
                className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded border border-border/70 px-2 text-[11px] text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
              >
                Cancel
              </button>
            </>
          ) : null}
          <ExternalPrLink
            url={watch.url}
            label={`Open ${targetLabel} on GitHub`}
          />
        </div>
      </div>

      {expanded ? (
        <div
          className="flex flex-col gap-4 border-t border-border/60 bg-muted/25 px-10 py-3 text-xs"
          data-ws-github-watch-detail={watch.id}
        >
          {watch.readError ? (
            <p
              role="alert"
              className="m-0 text-xs leading-4 text-(--ws-failed-text)"
            >
              Pull request read error: {watch.readError}
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <h3 className="m-0 text-xs font-medium text-foreground">
                Watch lifecycle
              </h3>
              <KeyValueList labelWidth="wide">
                <KeyValueRow label="Watch ID">
                  <span className="break-all text-foreground">{watch.id}</span>
                </KeyValueRow>
                <KeyValueRow label="Thread">
                  <ThreadLinkButton
                    threadId={watch.threadId}
                    className="font-medium"
                  />{" "}
                  <span className="text-[11px] text-muted-foreground">
                    {watch.threadId}
                  </span>
                </KeyValueRow>
                <KeyValueRow label="Created">
                  <TimeHint
                    at={watch.createdAt}
                    text={relativeAge(watch.createdAt, now)}
                  />
                </KeyValueRow>
                <KeyValueRow label="Expires">
                  {watch.expiresAt !== null ? (
                    <TimeHint
                      at={watch.expiresAt}
                      text={formatRelativeSchedule(watch.expiresAt, now)}
                    />
                  ) : (
                    "Never"
                  )}
                </KeyValueRow>
                {watch.triggeredAt !== null ? (
                  <KeyValueRow label="Triggered">
                    <TimeHint
                      at={watch.triggeredAt}
                      text={relativeAge(watch.triggeredAt, now)}
                    />
                  </KeyValueRow>
                ) : null}
                {watch.supersededAt !== null ? (
                  <KeyValueRow label="Superseded">
                    <TimeHint
                      at={watch.supersededAt}
                      text={relativeAge(watch.supersededAt, now)}
                    />
                  </KeyValueRow>
                ) : null}
                <KeyValueRow label="Note">{watch.note ?? "None"}</KeyValueRow>
                <KeyValueRow label="Waiting recap">
                  {watch.pausesStatusCheck
                    ? "Covers Waiting recap (pauses countdown)"
                    : "Independent"}
                </KeyValueRow>
                <KeyValueRow label="Auto-archive">
                  {autoArchiveDetail}
                </KeyValueRow>
              </KeyValueList>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <h3 className="m-0 text-xs font-medium text-foreground">
                Diff baseline
              </h3>
              <KeyValueList labelWidth="wide">
                <KeyValueRow label="Captured">
                  <TimeHint
                    at={watch.baseline.capturedAt}
                    text={relativeAge(watch.baseline.capturedAt, now)}
                  />
                </KeyValueRow>
                <KeyValueRow label="Status">
                  {watch.baseline.status}
                  {watch.baseline.isDraft ? " (draft)" : ""}
                </KeyValueRow>
                <KeyValueRow label="Head SHA">
                  <span className="font-mono text-[11px]">
                    {watch.baseline.headRefOid
                      ? watch.baseline.headRefOid.slice(0, 10)
                      : "unknown"}
                  </span>{" "}
                  ({watch.baseline.commitsCount} commits)
                </KeyValueRow>
                <KeyValueRow label="Mergeability">
                  {watch.baseline.mergeable ?? "UNKNOWN"} (
                  {watch.baseline.mergeStateStatus ?? "UNKNOWN"})
                </KeyValueRow>
                <KeyValueRow label="Checks">
                  {watch.baseline.failedChecks.length} failed,{" "}
                  {watch.baseline.runningChecksCount} running
                </KeyValueRow>
                <KeyValueRow label="Reviews">
                  {watch.baseline.reviews.length} latest verdicts,{" "}
                  {watch.baseline.reviewsTotal ?? "unknown"} total,{" "}
                  {watch.baseline.reviewRequests.length} requested
                </KeyValueRow>
                <KeyValueRow label="Comments">
                  {watch.baseline.commentsTotal} issue,{" "}
                  {watch.baseline.reviewThreadsTotal} review threads
                </KeyValueRow>
                <KeyValueRow label="Re-review">
                  {watch.baseline.needsReReview ? "Owed" : "Not owed"} (viewer{" "}
                  {watch.baseline.viewerLogin ?? "unknown"})
                </KeyValueRow>
                {watch.baseline.unknown.length > 0 ? (
                  <KeyValueRow label="Unknown fields">
                    {watch.baseline.unknown.join(", ")}
                  </KeyValueRow>
                ) : null}
              </KeyValueList>
            </div>
          </div>

          <JsonDisclosure label="Raw watch and baseline JSON" value={watch} />
        </div>
      ) : null}
    </li>
  );
}
