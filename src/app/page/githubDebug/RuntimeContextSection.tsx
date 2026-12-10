/**
 * Runtime, hosts, GitHub context cache, snooze PR wake checks, and Waiting
 * recap PR coverage section of the GitHub debug view.
 */
import { useMemo } from "react";
import {
  formatRelativeSchedule,
  type PullRequestDebugSnapshot,
} from "../../../domain/pullRequestDebug.ts";
import { relativeAge } from "../../../domain/presentation.ts";
import { KeyValueList, KeyValueRow } from "../../layout/KeyValueList.tsx";
import {
  DebugToneBadge,
  ExternalPrLink,
  ThreadLinkButton,
  TimeHint,
} from "./shared.tsx";

export function RuntimeContextSection({
  snapshot,
  query,
  now,
}: {
  snapshot: PullRequestDebugSnapshot;
  query: string;
  now: number;
}) {
  const needle = query.trim().toLowerCase();

  const hosts = useMemo(
    () =>
      snapshot.hosts.filter((host) => {
        if (!needle) return true;
        return (
          host.hostId.toLowerCase().includes(needle) ||
          (host.name ?? "").toLowerCase().includes(needle) ||
          host.status.toLowerCase().includes(needle)
        );
      }),
    [snapshot.hosts, needle],
  );

  const cacheEntries = useMemo(
    () =>
      snapshot.githubContextCache.filter((entry) => {
        if (!needle) return true;
        return (
          entry.url.toLowerCase().includes(needle) ||
          (entry.repository ?? "").toLowerCase().includes(needle) ||
          (entry.title ?? "").toLowerCase().includes(needle) ||
          (entry.failure ?? "").toLowerCase().includes(needle)
        );
      }),
    [snapshot.githubContextCache, needle],
  );

  const snoozeChecks = useMemo(
    () =>
      snapshot.snoozePrChecks.filter((entry) => {
        if (!needle) return true;
        return (
          entry.threadId.toLowerCase().includes(needle) ||
          (entry.lastAttention ?? "").toLowerCase().includes(needle)
        );
      }),
    [snapshot.snoozePrChecks, needle],
  );

  const waitingCoverage = useMemo(
    () =>
      snapshot.waitingRecapCoverage.filter((entry) => {
        if (!needle) return true;
        return (
          entry.threadId.toLowerCase().includes(needle) ||
          entry.headline.toLowerCase().includes(needle)
        );
      }),
    [snapshot.waitingRecapCoverage, needle],
  );

  const { runtime, settings } = snapshot;
  const enabledSnoozeEvents = [
    settings.snoozeEvents.changesRequested ? "changes-requested" : null,
    settings.snoozeEvents.checksFailed ? "checks-failed" : null,
    settings.snoozeEvents.readyToMerge ? "ready-to-merge" : null,
  ].filter((v): v is string => v !== null);

  return (
    <div
      className="flex min-w-0 flex-col gap-6"
      data-ws-github-runtime-context=""
    >
      <section className="grid gap-6 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="m-0 text-[13px] font-medium text-foreground">
            Scheduler and runtime
          </h2>
          <KeyValueList labelWidth="wide" className="text-xs">
            <KeyValueRow label="Tracker state">
              {runtime.trackerStarting
                ? "Waiting for startup thread reconciliation"
                : runtime.trackerTicking
                  ? "Poll pass running"
                  : "Idle"}
            </KeyValueRow>
            <KeyValueRow label="Next tracker poll">
              {runtime.trackerNextTimerAt !== null ? (
                <TimeHint
                  at={runtime.trackerNextTimerAt}
                  text={formatRelativeSchedule(runtime.trackerNextTimerAt, now)}
                />
              ) : (
                "No timer armed"
              )}
            </KeyValueRow>
            <KeyValueRow label="Reads in flight">
              {runtime.trackerInFlightUrls.length} tracker,{" "}
              {runtime.githubContextInFlightUrls.length} context
            </KeyValueRow>
            <KeyValueRow label="Next watch expiry">
              {runtime.watchNextExpiryAt !== null ? (
                <TimeHint
                  at={runtime.watchNextExpiryAt}
                  text={formatRelativeSchedule(runtime.watchNextExpiryAt, now)}
                />
              ) : (
                "None"
              )}
            </KeyValueRow>
            <KeyValueRow label="Watch wakes">
              {runtime.watchDeliveringCount} sending,{" "}
              {runtime.watchDeferredCount} deferred
              {runtime.spendPaused ? " (spend cap active)" : ""}
            </KeyValueRow>
          </KeyValueList>
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="m-0 text-[13px] font-medium text-foreground">
            Integration settings
          </h2>
          <KeyValueList labelWidth="wide" className="text-xs">
            <KeyValueRow label="Sidebar badges">
              {settings.showSidebarBadges ? "On" : "Off"}
            </KeyValueRow>
            <KeyValueRow label="Watch by default">
              {settings.watchByDefault ? "On" : "Off"}
            </KeyValueRow>
            <KeyValueRow label="Snooze PR wakes">
              {enabledSnoozeEvents.length > 0
                ? enabledSnoozeEvents.join(", ")
                : "All off"}
            </KeyValueRow>
            <KeyValueRow label="Spend guard">
              {runtime.spendPaused ? (
                <span className="text-(--ws-needs-input-text)">
                  Paused (watch wakes deferred)
                </span>
              ) : (
                "Active"
              )}
            </KeyValueRow>
          </KeyValueList>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-2">
        <h2 className="m-0 text-[13px] font-medium text-foreground">
          Machines
        </h2>
        {hosts.length === 0 ? (
          <p className="py-3 text-xs text-muted-foreground">
            No machines reported.
          </p>
        ) : (
          <ul
            role="list"
            className="m-0 flex list-none flex-col divide-y divide-border/60 border-t border-border/60 p-0"
          >
            {hosts.map((host) => (
              <li
                key={host.hostId}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                data-ws-github-host-row={host.hostId}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <DebugToneBadge
                    tone={host.availableForReads ? "complete" : "failed"}
                  >
                    {host.availableForReads ? "Ready" : "Unavailable"}
                  </DebugToneBadge>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium text-foreground">
                      {host.name ?? host.hostId}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {host.hostId}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                  <span>
                    {host.status}
                    {host.lifecyclePhase ? ` (${host.lifecyclePhase})` : ""}
                  </span>
                  <span className="tabular-nums">
                    {host.trackedPrCount} tracked ({host.activePolledPrCount}{" "}
                    polling)
                  </span>
                  {host.ghMissingUntil !== null ? (
                    <span className="text-(--ws-failed-text)">
                      gh missing backoff{" "}
                      <TimeHint
                        at={host.ghMissingUntil}
                        text={formatRelativeSchedule(host.ghMissingUntil, now)}
                      />
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex min-w-0 flex-col gap-2">
        <h2 className="m-0 text-[13px] font-medium text-foreground">
          GitHub context cache
        </h2>
        {runtime.githubContextInFlightUrls.length > 0 ? (
          <p className="m-0 text-xs text-(--ws-waiting-text)">
            In-flight lookups:{" "}
            <span className="break-all text-[11px]">
              {runtime.githubContextInFlightUrls.join(", ")}
            </span>
          </p>
        ) : null}
        {cacheEntries.length === 0 ? (
          <p className="py-3 text-xs text-muted-foreground">
            {snapshot.githubContextCache.length === 0
              ? "GitHub context cache is empty."
              : "No cache entries match this filter."}
          </p>
        ) : (
          <ul
            role="list"
            className="m-0 flex list-none flex-col divide-y divide-border/60 border-t border-border/60 p-0"
          >
            {cacheEntries.map((entry) => {
              const target =
                entry.repository && entry.number !== null
                  ? `${entry.repository}#${entry.number}`
                  : entry.url;
              return (
                <li
                  key={entry.url}
                  className="flex items-start justify-between gap-2.5 py-2 text-xs"
                  data-ws-github-cache-row={entry.url}
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div className="w-20 shrink-0 pt-0.5">
                      <DebugToneBadge
                        tone={entry.outcome === "found" ? "complete" : "failed"}
                      >
                        {entry.outcome === "found"
                          ? "Found"
                          : (entry.failure ?? "Failed")}
                      </DebugToneBadge>
                    </div>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium text-foreground">
                          {target}
                        </span>
                        {entry.state ? (
                          <span className="text-[11px] text-muted-foreground">
                            {entry.state}
                            {entry.isDraft ? " (draft)" : ""}
                          </span>
                        ) : null}
                      </div>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {entry.outcome === "found"
                          ? entry.title
                          : entry.message}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                    <TimeHint
                      at={entry.expiresAt}
                      text={`TTL ${formatRelativeSchedule(entry.expiresAt, now)}`}
                    />
                    <ExternalPrLink
                      url={entry.url}
                      label={`Open ${target} on GitHub`}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="grid gap-6 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="m-0 text-[13px] font-medium text-foreground">
            Waiting recap PR coverage
          </h2>
          {waitingCoverage.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              No active Waiting recaps with linked pull requests or watches.
            </p>
          ) : (
            <ul
              role="list"
              className="m-0 flex list-none flex-col divide-y divide-border/60 border-t border-border/60 p-0"
            >
              {waitingCoverage.map((row) => (
                <li
                  key={row.threadId}
                  className="flex flex-col gap-1 py-2 text-xs"
                  data-ws-github-waiting-row={row.threadId}
                >
                  <div className="flex items-center justify-between gap-2">
                    <ThreadLinkButton
                      threadId={row.threadId}
                      className="font-medium"
                    />
                    <DebugToneBadge
                      tone={
                        row.waitingCancelled
                          ? "muted"
                          : row.watchesCover
                            ? "waiting"
                            : "needsInput"
                      }
                    >
                      {row.waitingCancelled
                        ? "Cancelled"
                        : row.watchesCover
                          ? "Covered by watches"
                          : "Timer active"}
                    </DebugToneBadge>
                  </div>
                  <p className="m-0 truncate text-[11px] text-muted-foreground">
                    {row.headline}
                  </p>
                  <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                    <span>
                      {row.linkedPrIds.length} PRs, {row.activeWatchIds.length}{" "}
                      watches
                    </span>
                    {row.waitingNextAt !== null && !row.watchesCover ? (
                      <span>
                        Next check{" "}
                        <TimeHint
                          at={row.waitingNextAt}
                          text={formatRelativeSchedule(row.waitingNextAt, now)}
                        />
                      </span>
                    ) : null}
                    {row.waitingSendFailures > 0 ? (
                      <span className="text-(--ws-failed-text)">
                        {row.waitingSendFailures} send failures
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="m-0 text-[13px] font-medium text-foreground">
            Snooze PR wake checks
          </h2>
          {snoozeChecks.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              No snoozed threads waiting on pull request events.
            </p>
          ) : (
            <ul
              role="list"
              className="m-0 flex list-none flex-col divide-y divide-border/60 border-t border-border/60 p-0"
            >
              {snoozeChecks.map((row) => (
                <li
                  key={row.threadId}
                  className="flex flex-col gap-1 py-2 text-xs"
                  data-ws-github-snooze-row={row.threadId}
                >
                  <div className="flex items-center justify-between gap-2">
                    <ThreadLinkButton
                      threadId={row.threadId}
                      className="font-medium"
                    />
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {row.recorded
                        ? (row.lastAttention ?? "No PR")
                        : "Unchecked"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
                    <span>
                      Snoozed{" "}
                      <TimeHint
                        at={row.snoozedAt}
                        text={relativeAge(row.snoozedAt, now)}
                      />
                    </span>
                    {row.lastCheckedAt !== null ? (
                      <span>
                        Checked{" "}
                        <TimeHint
                          at={row.lastCheckedAt}
                          text={relativeAge(row.lastCheckedAt, now)}
                        />
                      </span>
                    ) : null}
                    {row.nextCheckAt !== null ? (
                      <span>
                        Next{" "}
                        <TimeHint
                          at={row.nextCheckAt}
                          text={formatRelativeSchedule(row.nextCheckAt, now)}
                        />
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
