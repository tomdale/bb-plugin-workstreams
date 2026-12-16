/**
 * Debug-only Priority tab on the Workstreams page: lists every active
 * top-level thread with its live Up Next placement, Up Next category, computed
 * 0–100 priority score, inline top factors, and an expandable breakdown of
 * every scoring factor and all 8 System One predicates.
 */
import { useCallback, useMemo, useState, type CSSProperties } from "react";
import {
  useBbNavigate,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";
import { DisclosureChevron, EmptyState } from "../primitives/index.ts";
import { relativeAge } from "../../domain/presentation.ts";
import { UP_NEXT_FRESH_WINDOWS } from "../../domain/upNext.ts";
import { upNextFocus } from "../../domain/upNextNavigation.ts";
import {
  buildUpNextPriorityRows,
  type UpNextPlacement,
  type UpNextPriorityRow,
} from "../../domain/upNextPriority.ts";
import { UP_NEXT_SIGNAL_NAMES } from "../../domain/upNextSignals.ts";
import { computeTodoUpNextPriority, isTodoActive } from "../../domain/todos.ts";
import {
  colorForWorkstream,
  workstreamColorStyle,
} from "../../domain/workstreamColor.ts";
import { workstreamIndex } from "../../domain/workstream-path.ts";
import { InspectButton } from "../debug/InspectButton.tsx";
import { useDebugMode } from "../debug/debug.ts";
import { usePrefs } from "../prefs.ts";
import type { useWorkstreams } from "../useWorkstreams.ts";

type WorkstreamsState = ReturnType<typeof useWorkstreams>;
type SortMode = "up-next" | "score";
type FilterMode = "all" | "up-next" | "protected" | "escalated";

function formatSigned(points: number): string {
  const abs = Math.abs(points).toFixed(1);
  return points > 0 ? `+${abs}` : points < 0 ? `-${abs}` : "0.0";
}

function placementLabel(
  placement: UpNextPlacement,
  rank: number | null,
): string {
  if (placement === "up-next" && rank !== null) return `#${rank}`;
  if (placement === "more" && rank !== null) return `More #${rank}`;
  if (placement === "trimmed") return "Trimmed";
  return "Excluded";
}

export function PriorityView({ ws }: { ws: WorkstreamsState }) {
  const navigate = useBbNavigate();
  const { prefs } = usePrefs();
  const showInspect = useDebugMode("inspect");
  const [sort, setSort] = useState<SortMode>("up-next");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [query, setQuery] = useState("");
  const [showGuide, setShowGuide] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const protectWaiting = prefs?.upNext.protectWaiting ?? true;
  const unreadFirst = prefs?.upNext.unreadFirst ?? true;
  const freshWindow = prefs?.upNext.freshWindow ?? "off";
  const freshWithinMs = UP_NEXT_FRESH_WINDOWS[freshWindow];
  const shownLimit = prefs?.upNext.shown ?? 5;
  const floorSlots = Math.min(2, Math.floor(shownLimit / 2));
  const maxEscalated = Math.min(3, Math.ceil(shownLimit / 2));

  const focusedSet = useMemo(
    () => upNextFocus(ws.projection, ws.server.order.focused, ws.workstreams),
    [ws.projection, ws.server.order.focused, ws.workstreams],
  );

  const wsIndex = useMemo(
    () => workstreamIndex(ws.server.tree?.workstreams ?? []),
    [ws.server.tree?.workstreams],
  );
  const sectionNames = useMemo(
    () => new Map(ws.sections.map((section) => [section.id, section.name])),
    [ws.sections],
  );
  const treeGroups = ws.server.tree?.groups;
  const workstreamPathOf = useCallback(
    (sectionId: string | null): string | null => {
      if (!sectionId) return null;
      const wsId = treeGroups?.[sectionId] ?? sectionId;
      if (wsIndex.byId.has(wsId)) return wsIndex.path(wsId);
      return sectionNames.get(sectionId) ?? null;
    },
    [treeGroups, wsIndex, sectionNames],
  );

  const diagnostics = useMemo(
    () =>
      buildUpNextPriorityRows({
        threads: ws.threads,
        projection: ws.projection,
        upNextOptions: ws.upNextOptions,
        focused: focusedSet,
        analysis: ws.server.analysis,
        upNextSignals: ws.server.upNextSignals,
        recaps: ws.server.recaps,
        snoozes: ws.server.snoozes,
        pendingQuestions: ws.server.pendingQuestions,
        pendingQuestionKinds: ws.server.pendingQuestionKinds,
        protectWaiting,
        unreadFirst,
        freshWithinMs,
        sort,
      }),
    [
      ws.threads,
      ws.projection,
      ws.upNextOptions,
      focusedSet,
      ws.server.analysis,
      ws.server.upNextSignals,
      ws.server.recaps,
      ws.server.snoozes,
      ws.server.pendingQuestions,
      ws.server.pendingQuestionKinds,
      protectWaiting,
      unreadFirst,
      freshWithinMs,
      sort,
    ],
  );

  const needle = query.trim().toLowerCase();
  const visibleRows = useMemo(
    () =>
      diagnostics.rows.filter((row) => {
        if (
          filter === "up-next" &&
          row.placement !== "up-next" &&
          row.placement !== "more"
        )
          return false;
        if (filter === "protected" && row.priority.protection === "normal")
          return false;
        if (filter === "escalated" && !row.priority.escalated) return false;
        if (!needle) return true;
        const wsName = workstreamPathOf(row.workstreamId) ?? "";
        return (
          row.thread.displayTitle.toLowerCase().includes(needle) ||
          wsName.toLowerCase().includes(needle) ||
          row.category.toLowerCase().includes(needle)
        );
      }),
    [diagnostics.rows, filter, needle, workstreamPathOf],
  );

  const activeTodos = useMemo(
    () =>
      ws.todos
        .filter((todo) => isTodoActive(todo, ws.now))
        .map((todo) => ({
          todo,
          priority: computeTodoUpNextPriority(todo, ws.now),
        }))
        .sort((a, b) => b.priority.raw - a.priority.raw),
    [ws.todos, ws.now],
  );

  const toggleRow = (threadId: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      return next;
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-3" data-ws-priority-debug="">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          <span>{diagnostics.rows.length} active</span>
          <span>
            {diagnostics.shownCount} in Up Next
            {diagnostics.moreCount > 0
              ? ` (+${diagnostics.moreCount} more)`
              : ""}
          </span>
          <span>{diagnostics.protectedCount} protected</span>
          <span>{diagnostics.escalatedCount} escalated</span>
          {activeTodos.length > 0 ? (
            <span>{activeTodos.length} active todos</span>
          ) : null}
          {diagnostics.focused ? <span>Focus active</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span>Shown: {shownLimit}</span>
          <span>Unread first: {unreadFirst ? "On" : "Off"}</span>
          <span>Recent: {freshWindow === "off" ? "Off" : freshWindow}</span>
          <span>Handoff protection: {protectWaiting ? "On" : "Off"}</span>
          <button
            type="button"
            aria-expanded={showGuide}
            onClick={() => setShowGuide((open) => !open)}
            className="inline-flex cursor-pointer items-center gap-1 font-medium text-foreground/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <DisclosureChevron open={showGuide} className="text-current" />
            <span>How escalation works</span>
          </button>
        </div>
      </div>

      {showGuide ? (
        <section
          aria-label="How escalation and Up Next ranking work"
          className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/25 px-3.5 py-2.5 text-[11px] leading-4 text-muted-foreground"
        >
          <p className="m-0">
            <strong className="font-medium text-foreground">
              What “Escalated” means:
            </strong>{" "}
            A protected thread whose turn ended past its escalation delay
            without a reply, snooze, archive, or dismissal. Escalation stops
            churn from burying waiting handoffs behind Show more.
          </p>
          <p className="m-0">
            <strong className="font-medium text-foreground">Origin:</strong>{" "}
            After an idle turn ends, System One (
            <code>openai/gpt-6-luna-decisions</code>) scores 8 factual
            predicates. Threads with <code>alreadyCompleted &lt; 0.70</code>{" "}
            qualify for{" "}
            <span className="text-foreground">colleague-waiting</span> (15m
            delay: <code>replyOwedToPerson</code> +{" "}
            <code>quickActionRemaining</code> &ge; 0.70),{" "}
            <span className="text-foreground">staged-handoff</span> (30m delay:
            own <code>undeliveredHandoff</code> +{" "}
            <code>quickActionRemaining</code> &ge; 0.70), or{" "}
            <span className="text-foreground">mid-task-unblock</span> (30m
            delay: <code>midTaskUnblock</code> &ge; 0.70). General channel-pool
            PR reviews without <code>replyOwedToPerson</code> stay normal.
          </p>
          <p className="m-0">
            <strong className="font-medium text-foreground">
              Ranking impact:
            </strong>{" "}
            Within each <em>Prioritize recent threads</em> window, Up Next ranks{" "}
            <span className="text-foreground">Pending cards</span> &rarr;{" "}
            <span className="text-foreground">
              Escalated (up to {maxEscalated} of {shownLimit} rows)
            </span>{" "}
            &rarr; <span className="text-foreground">Normal unread</span> &rarr;{" "}
            <span className="text-foreground">Unescalated read protected</span>{" "}
            &rarr; <span className="text-foreground">Normal read</span>. Before
            escalation, a{" "}
            <span className="text-foreground">{floorSlots}-row floor</span>{" "}
            keeps protected threads inside Up Next, and protected threads stay
            eligible even after BB marks them read. Within each tier, threads
            sort by computed priority score (including post-escalation
            waiting-age points).
          </p>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Sort threads"
            className="inline-flex rounded-md border border-border/70 p-0.5 text-xs"
          >
            {(
              [
                ["up-next", "Up Next order"],
                ["score", "Score"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={sort === value}
                onClick={() => setSort(value)}
                className={cn(
                  "cursor-pointer rounded px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  sort === value
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Filter threads"
            className="inline-flex rounded-md border border-border/70 p-0.5 text-xs"
          >
            {(
              [
                ["all", "All"],
                ["up-next", "In Up Next"],
                ["protected", "Protected"],
                ["escalated", "Escalated"],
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

        <input
          type="search"
          aria-label="Filter active threads"
          placeholder="Filter by title, workstream, or category…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-7 w-60 max-w-full rounded-md border border-border/70 bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>

      {activeTodos.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h2 className="text-xs font-semibold text-muted-foreground">
            Active todos feeding into Up Next
          </h2>
          <ul
            role="list"
            className="m-0 flex list-none flex-col divide-y divide-border/60 rounded-lg border border-border/70 p-0"
          >
            {activeTodos.map(({ todo, priority }) => (
              <li
                key={todo.id}
                className="flex flex-wrap items-center gap-2.5 px-3 py-2 text-xs"
              >
                <span className="w-8 shrink-0 font-semibold tabular-nums text-foreground">
                  {priority.score}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    navigate.toPluginPanel("home", {
                      subPath: `todos/${todo.id}`,
                    })
                  }
                  className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium text-foreground hover:underline"
                >
                  {todo.title}
                </button>
                <span className="text-[11px] text-muted-foreground">
                  {priority.protected
                    ? "Protected todo"
                    : priority.escalated
                      ? "Escalated todo"
                      : `${todo.priority} todo`}
                </span>
                <span className="flex flex-wrap gap-1.5 text-[11px] tabular-nums text-muted-foreground">
                  {priority.factors.map((f) => (
                    <span key={f.id}>
                      {f.label} {formatSigned(f.points)}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {visibleRows.length === 0 ? (
        <EmptyState>No active threads match this filter.</EmptyState>
      ) : (
        <ul
          role="list"
          className="m-0 flex list-none flex-col divide-y divide-border/60 rounded-lg border border-border/70 p-0"
        >
          {visibleRows.map((row) => (
            <PriorityThreadRow
              key={row.thread.id}
              row={row}
              now={ws.now}
              tree={ws.server.tree}
              workstreamPath={workstreamPathOf(row.workstreamId)}
              expanded={expanded.has(row.thread.id)}
              showInspect={showInspect}
              onToggle={() => toggleRow(row.thread.id)}
              onOpen={() => navigate.toThread(row.thread.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function PriorityThreadRow({
  row,
  now,
  tree,
  workstreamPath,
  expanded,
  showInspect,
  onToggle,
  onOpen,
}: {
  row: UpNextPriorityRow<PluginSidebarThread>;
  now: number;
  tree: WorkstreamsState["server"]["tree"];
  workstreamPath: string | null;
  expanded: boolean;
  showInspect: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { thread, priority, placement, rank, category, signals, escalation } =
    row;
  const clamped =
    (priority.raw < 0 || priority.raw > 100) &&
    Math.abs(priority.raw - priority.score) >= 0.5;
  const resolvedWsId = row.workstreamId
    ? (tree?.groups?.[row.workstreamId] ?? row.workstreamId)
    : null;
  const wsStyle =
    row.workstreamId && tree
      ? (workstreamColorStyle(
          colorForWorkstream(row.workstreamId, tree, resolvedWsId),
        ) as CSSProperties)
      : undefined;
  const topFactors = priority.factors.slice(0, 4);

  return (
    <li className="flex min-w-0 flex-col" data-ws-priority-row={thread.id}>
      <div className="flex min-w-0 items-start gap-2.5 px-3 py-2.5 hover:bg-state-hover">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? `Hide score details for ${thread.displayTitle}`
              : `Show score details for ${thread.displayTitle}`
          }
          onClick={onToggle}
          className="mt-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <DisclosureChevron open={expanded} className="text-current" />
        </button>

        <div className="w-16 shrink-0 pt-0.5 text-xs tabular-nums">
          <span
            className={cn(
              placement === "up-next"
                ? "font-semibold text-foreground"
                : "text-muted-foreground",
            )}
          >
            {placementLabel(placement, rank)}
          </span>
        </div>

        <div className="w-16 shrink-0 pt-0.5 text-right tabular-nums">
          <span className="text-sm font-semibold leading-4 text-foreground">
            {priority.score}
          </span>
          {clamped ? (
            <span className="block text-[10px] leading-3 text-muted-foreground">
              raw {priority.raw.toFixed(1)}
            </span>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-baseline justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-2">
              <button
                type="button"
                onClick={onOpen}
                className="min-w-0 cursor-pointer truncate text-left text-[13px] font-medium leading-[18px] text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {thread.displayTitle}
              </button>
              {workstreamPath ? (
                <span
                  style={wsStyle}
                  className="ws-workstream-name shrink-0 truncate text-[11px] leading-4"
                >
                  {workstreamPath}
                </span>
              ) : null}
            </div>
            <span className="shrink-0 text-[11px] leading-4 tabular-nums text-muted-foreground">
              {relativeAge(thread.latestAttentionAt, now)}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-medium text-foreground/80">{category}</span>
              {escalation?.counterfactual?.deltaLabel ? (
                <span className="tabular-nums text-foreground/70">
                  {escalation.counterfactual.deltaLabel}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 tabular-nums">
              {topFactors.map((factor) => (
                <span key={factor.id}>
                  {factor.label}{" "}
                  <span
                    className={
                      factor.points > 0
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }
                  >
                    {formatSigned(factor.points)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {expanded ? (
        <div className="flex flex-col gap-3 border-t border-border/60 bg-muted/25 px-10 py-3 text-xs">
          {escalation ? (
            <div
              className="flex flex-col gap-1 rounded-md border border-border/60 bg-background/60 px-3 py-2 text-[11px] leading-4"
              data-ws-priority-escalation={thread.id}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium text-foreground">
                  {escalation.escalated
                    ? `Escalated (${escalation.tier})`
                    : `Pending escalation (${escalation.tier})`}
                </span>
                {escalation.counterfactual ? (
                  <span className="tabular-nums text-muted-foreground">
                    {escalation.counterfactual.summary}
                  </span>
                ) : null}
              </div>
              <p className="m-0 text-muted-foreground">
                <span className="font-medium text-foreground/80">Origin:</span>{" "}
                {escalation.origin}
              </p>
              <p className="m-0 text-muted-foreground">
                <span className="font-medium text-foreground/80">Timing:</span>{" "}
                {escalation.timing}
              </p>
              {escalation.impacts.length > 0 ? (
                <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-muted-foreground">
                  {escalation.impacts.map((impact) => (
                    <li key={impact}>{impact}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-baseline justify-between text-[11px] font-medium text-muted-foreground">
                <span>Score factors</span>
                <span className="tabular-nums">
                  Raw {priority.raw.toFixed(1)} → {priority.score}
                </span>
              </div>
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
                      {formatSigned(factor.points)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-baseline justify-between text-[11px] font-medium text-muted-foreground">
                <span>System One signals ({priority.signalsStatus})</span>
                {signals ? (
                  <span className="tabular-nums">
                    {relativeAge(signals.at, now)}
                  </span>
                ) : null}
              </div>
              {signals ? (
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[11px] leading-4">
                  {UP_NEXT_SIGNAL_NAMES.map((name) => {
                    const value = signals.probs[name];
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
              ) : (
                <p className="m-0 text-[11px] leading-4 text-muted-foreground">
                  No System One signals stored for this thread yet.
                </p>
              )}

              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={onOpen}
                  className="inline-flex h-6 cursor-pointer items-center justify-center rounded border border-border/70 px-2 text-[11px] font-medium text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ws-debug-action-btn"
                >
                  Open thread
                </button>
                {showInspect && signals?.traceId ? (
                  <InspectButton
                    target={{ traceIds: [signals.traceId] }}
                    title={`Up Next signals for ${thread.displayTitle}`}
                    label="Inspect Up Next signals trace"
                    text="Signals trace"
                    className="ws-debug-action-btn"
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </li>
  );
}
