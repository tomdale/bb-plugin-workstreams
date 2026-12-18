import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/icon";
import {
  AnimatedCollapse,
  AnimatedHeight,
  DisclosureChevron,
} from "../primitives/index.ts";
import { relativeAge } from "../../domain/presentation.ts";
import { TRACE_KIND_TITLE, type TraceSummary } from "../../domain/trace.ts";
import type { RpcContract } from "../../server/contract.ts";
import type { JournalEntry } from "../../server/journal.ts";
import { shareJson } from "../structuralSharing.ts";
import {
  ACTION_LABEL,
  ENTRY_STATUS,
  SOURCE_LABEL,
} from "../page/activityLabels.ts";
import { activityEntrySubject, modelCallSubject } from "./subjects.ts";
import type { DebugSubject } from "../../domain/debug-thread.ts";
import type { InspectTarget } from "./debug.ts";
import { DebugThreadButton } from "./DebugThreadButton.tsx";
import { TraceInspector } from "./Inspector.tsx";
import { MentionText } from "../sidebar/MentionText.tsx";

/** Rows shown initially when Activity is expanded before offering "Show N more". */
const DEFAULT_LIMIT = 5;

type ActivityResult = {
  entries: JournalEntry[];
  traces: TraceSummary[];
};

type ActivityItem = {
  key: string;
  at: number;
  label: string;
  detail: string;
  failed: boolean;
  target: InspectTarget;
  /** What a debug thread about this item would say. */
  subject: DebugSubject;
};

const TURN_END_OUTCOMES: Record<string, string> = {
  "needs-input": "needs input",
  blocked: "blocked",
  review: "ready for review",
  complete: "complete",
  reported: "reported by the agent",
};

function traceDetail(trace: TraceSummary): string {
  if (trace.error) return trace.error;
  const summary = trace.summary?.split(" · ")[0];
  if (!summary) return trace.label;
  const outcome =
    trace.kind === "turn-end" ? TURN_END_OUTCOMES[summary] : undefined;
  return outcome ? `Work status: ${outcome}` : summary;
}

function itemsOf(result: ActivityResult | null): ActivityItem[] {
  if (!result) return [];
  return [
    ...result.entries.map((entry) => ({
      key: `entry:${entry.id}`,
      at: entry.at,
      label: ACTION_LABEL[entry.action],
      detail: entry.rationale,
      failed: entry.status === "failed" || entry.status === "partial",
      target: {
        link: { kind: "entry", ref: entry.id },
      } satisfies InspectTarget,
      subject: activityEntrySubject(
        entry,
        ACTION_LABEL[entry.action],
        SOURCE_LABEL[entry.source],
        ENTRY_STATUS[entry.status].label,
      ),
    })),
    ...result.traces.map((trace) => ({
      key: `trace:${trace.id}`,
      at: trace.at,
      label: TRACE_KIND_TITLE[trace.kind],
      detail: traceDetail(trace),
      failed: trace.status !== "ok",
      target: { traceIds: [trace.id] } satisfies InspectTarget,
      subject: modelCallSubject(trace),
    })),
  ].sort((a, b) => b.at - a.at);
}

/*
 * The thread-scoped activity list sits below Workstreams' accumulated metadata,
 * collapsed by default behind a single disclosure row. It reuses the trace
 * inspector rather than duplicating prompt and response rendering in the
 * narrower Info tab and context card.
 */
export function ThreadActivity({ threadId }: { threadId: string }) {
  const rpc = useRpc<RpcContract>();
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [result, setResult] = useState<ActivityResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ActivityItem | null>(null);
  const [open, setOpen] = useState(false);
  const generation = useRef(0);
  const active = useRef<Promise<void> | null>(null);
  const trailing = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(
    function load(): Promise<void> {
      if (active.current) {
        trailing.current = true;
        return active.current;
      }
      const request = ++generation.current;
      const running = (async () => {
        try {
          const next = await rpc.call("threadActivity", { threadId });
          if (request !== generation.current) return;
          setResult((previous) => shareJson(previous, next));
          setError(null);
        } catch (cause) {
          if (request === generation.current)
            setError(cause instanceof Error ? cause.message : String(cause));
        }
      })();
      active.current = running;
      void running.then(() => {
        if (active.current !== running) return;
        active.current = null;
        if (!trailing.current) return;
        trailing.current = false;
        void load();
      });
      return running;
    },
    [rpc, threadId],
  );

  const resetPending = useCallback(() => {
    generation.current++;
    active.current = null;
    trailing.current = false;
  }, []);
  const [prevThreadId, setPrevThreadId] = useState(threadId);
  if (prevThreadId !== threadId) {
    setPrevThreadId(threadId);
    setResult(null);
    setError(null);
    setExpanded(false);
    setShowAll(false);
  }
  useEffect(() => {
    void Promise.resolve().then(() => load());
    return resetPending;
  }, [load, resetPending]);

  useRealtime(
    "changed",
    useCallback(() => {
      void load();
    }, [load]),
  );

  const items = useMemo(() => itemsOf(result), [result]);
  const visible = showAll ? items : items.slice(0, DEFAULT_LIMIT);
  const hiddenCount = items.length - visible.length;
  const now = Date.now();
  const showCount = result !== null && (!expanded || hiddenCount > 0);
  const latestItem = items[0] ?? null;

  return (
    <div
      className="flex min-w-0 flex-col border-t border-border/60 pt-1.5"
      data-ws-thread-activity=""
    >
      <button
        ref={toggle}
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((isOpen) => !isOpen)}
        className="group/sub -mx-1.5 flex cursor-pointer flex-col gap-0.5 self-stretch rounded-md px-1.5 py-1 text-left transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium leading-4 text-muted-foreground transition-colors group-hover/sub:text-foreground">
            <DisclosureChevron open={expanded} className="text-current" />
            <span>Activity</span>
          </span>
          {showCount ? (
            <span className="shrink-0 text-xs font-medium leading-4 tabular-nums text-foreground">
              {items.length}
            </span>
          ) : null}
        </span>
        {!expanded && latestItem ? (
          <span className="flex min-w-0 items-baseline justify-between gap-2 pl-5 text-[11px] leading-4 text-muted-foreground">
            <span
              className={cn(
                "min-w-0 truncate",
                latestItem.failed && "text-destructive-text",
              )}
            >
              {latestItem.label}
            </span>
            <time
              dateTime={new Date(latestItem.at).toISOString()}
              className="shrink-0 tabular-nums"
            >
              {relativeAge(latestItem.at, now)}
            </time>
          </span>
        ) : null}
      </button>

      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive-text">
          {error}
        </p>
      ) : null}

      <AnimatedCollapse open={expanded}>
        <AnimatedHeight
          watchKey={`${Boolean(result)}:${error ? "err" : "ok"}:${visible.length}`}
        >
          {!result && !error ? (
            <p className="mt-1 pl-5 text-xs text-muted-foreground">
              Loading activity…
            </p>
          ) : null}
          {result && items.length === 0 && !error ? (
            <p className="mt-1 pl-5 text-xs text-muted-foreground">
              No activity recorded for this thread.
            </p>
          ) : null}
          {visible.length > 0 ? (
            <ul
              aria-label="Thread activity"
              className="mt-1 flex flex-col divide-y divide-border/50"
            >
              {visible.map((item) => {
                const date = new Date(item.at);
                return (
                  <li
                    key={item.key}
                    className="group/row -mx-1.5 flex items-start rounded-md transition-colors hover:bg-state-hover"
                  >
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      aria-expanded={open && selected?.key === item.key}
                      onClick={(event) => {
                        returnFocus.current = event.currentTarget;
                        setSelected(item);
                        setOpen(true);
                      }}
                      className="group/activity flex min-w-0 flex-1 cursor-pointer items-start justify-between gap-x-2 rounded-md py-1.5 pl-1.5 pr-1.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium leading-4">
                          {item.label}
                        </span>
                        <span
                          className={cn(
                            "mt-0.5 line-clamp-2 block break-words text-[11px] leading-4 text-muted-foreground",
                            item.failed && "text-destructive-text",
                          )}
                        >
                          <MentionText text={item.detail} />
                        </span>
                      </span>
                      <span className="relative min-w-6 shrink-0 pt-0.5 text-right">
                        <time
                          dateTime={date.toISOString()}
                          aria-label={date.toLocaleString()}
                          className="block text-[11px] leading-4 tabular-nums text-muted-foreground group-hover/activity:invisible group-focus-visible/activity:invisible"
                        >
                          {relativeAge(item.at, now)}
                        </time>
                        <span
                          aria-hidden
                          data-activity-chevron=""
                          className="absolute right-0 top-0.5 hidden size-3.5 text-muted-foreground group-hover/activity:block group-focus-visible/activity:block"
                        >
                          <Icon name="ChevronRight" className="size-3.5" />
                        </span>
                      </span>
                    </button>
                    <span className="flex w-0 shrink-0 items-center overflow-hidden pt-1 opacity-0 transition-opacity group-hover/row:w-auto group-hover/row:pr-1 group-hover/row:opacity-100 group-focus-within/row:w-auto group-focus-within/row:pr-1 group-focus-within/row:opacity-100">
                      <DebugThreadButton subject={item.subject} />
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="-mx-1.5 mt-1 self-start cursor-pointer rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              Show {hiddenCount} more
            </button>
          ) : null}
        </AnimatedHeight>
      </AnimatedCollapse>

      {selected ? (
        <TraceInspector
          open={open}
          onOpenChange={setOpen}
          target={selected.target}
          title={`${selected.label}: ${selected.detail}`}
          returnFocus={() => {
            const button = returnFocus.current;
            if (button?.isConnected) button.focus();
            else toggle.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
