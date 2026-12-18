import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  useRealtime,
  useRpc,
  type PluginSidebarSection,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@/lib/utils";
import { KeyValueList, KeyValueRow } from "../layout/index.ts";
import {
  TRACE_KINDS,
  TRACE_KIND_TITLE,
  costText,
  type TraceKind,
  type TraceSummary,
} from "../../domain/trace.ts";
import type { RpcContract } from "../../server/contract.ts";
import { InspectButton } from "../debug/InspectButton.tsx";
import { DebugThreadButton } from "../debug/DebugThreadButton.tsx";
import {
  ACTION_HELP,
  ACTION_LABEL,
  ENTRY_STATUS,
  SOURCE_LABEL,
} from "./activityLabels.ts";
import { activityEntrySubject } from "../debug/subjects.ts";
import { useDebugMode } from "../debug/debug.ts";
import { CallRow } from "./CallRow.tsx";
import { ActivityTerm } from "./ActivityTerm.tsx";
import { ThreadChip } from "../thread/ThreadChip.tsx";
import { ThreadMentionText } from "../thread/ThreadMentionMarkdown.tsx";
import { compareGroupNames } from "../../domain/group-name-order.ts";
import { shareJson } from "../structuralSharing.ts";
import {
  ActionButton,
  AnimatedCollapse,
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
  EmptyState,
  InlineError,
  TimeHint,
} from "../primitives/index.ts";
import { SelectField } from "../SelectField.tsx";
import {
  createActivityLoader,
  TRACE_PAGE,
  type ActivityEntry as JournalEntry,
} from "./activityLoader.ts";

/** The filter row's compact selects, sized to their chosen option. */
const filterSelectClass = "h-7 w-auto px-2 text-xs";

/** An older day's heading, such as "Tue, Mar 3"; one formatter serves every heading. */
const DAY_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

/** The day heading for a time, relative to when the list is grouped. */
function dayLabels(): (at: number) => string {
  const today = new Date();
  const todayKey = today.toDateString();
  const yesterdayKey = new Date(today.getTime() - 86_400_000).toDateString();
  return (at) => {
    const date = new Date(at);
    const key = date.toDateString();
    if (key === todayKey) return "Today";
    if (key === yesterdayKey) return "Yesterday";
    return DAY_FORMAT.format(date);
  };
}

const NO_CALLS: TraceSummary[] = [];

/** The action filter's value for model calls (debug UI). */
const MODEL_CALLS = "model-call";

type Item =
  | { kind: "entry"; at: number; entry: JournalEntry }
  | { kind: "call"; at: number; trace: TraceSummary };

const ActivityEntryRow = memo(function ActivityEntryRow({
  entry,
  focused,
  undo,
}: {
  entry: JournalEntry;
  focused: boolean;
  undo: (entry: JournalEntry) => Promise<void>;
}) {
  // An entry's technical details and the calls behind it are the inspect
  // surface, which Activity's own model-call list does not depend on.
  const inspect = useDebugMode("inspect");
  const clock = useMemo(
    () =>
      new Date(entry.at).toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
      }),
    [entry.at],
  );
  return (
    <li
      className={cn(
        "group/entry flex items-baseline gap-x-3 rounded-md px-2 py-2 text-[13px] hover:bg-state-hover/50",
        (entry.status === "undone" || entry.status === "declined") &&
          "opacity-60",
        focused && "rounded-md bg-state-hover",
      )}
    >
      <TimeHint
        at={entry.at}
        text={clock}
        className="w-14 shrink-0 whitespace-nowrap text-[11px] text-muted-foreground"
      />
      <div className="min-w-0 flex-1">
        <div className="break-words">
          <span className="mr-1.5 text-xs text-muted-foreground">
            <ActivityTerm
              label={ACTION_LABEL[entry.action]}
              description={ACTION_HELP[entry.action]}
              quiet
            />
          </span>
          <span>
            <ThreadMentionText text={entry.rationale} />
          </span>
          {entry.threads.length ? (
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
              {entry.threads.map((thread) => (
                <ThreadChip
                  key={thread.id}
                  threadId={thread.id}
                  fallback={thread.name}
                />
              ))}
            </div>
          ) : null}

          {entry.detail ? (
            <span className="block text-xs text-muted-foreground">
              <ThreadMentionText text={entry.detail} />
            </span>
          ) : null}
          {inspect ? (
            <Disclosure className="mt-1 text-xs text-muted-foreground data-[state=closed]:opacity-0 focus-within:opacity-100 group-hover/entry:opacity-100">
              <DisclosureTrigger className="inline-flex w-fit items-center gap-1 rounded hover:text-foreground">
                Technical details
              </DisclosureTrigger>
              <DisclosureContent>
                {entry.traceIds?.length ? (
                  <div className="mt-2 flex items-center gap-2">
                    <InspectButton
                      target={{ link: { kind: "entry", ref: entry.id } }}
                      title={`Model traces behind: ${entry.rationale}`}
                      label="Inspect supporting model traces"
                      text="Inspect traces"
                    />
                  </div>
                ) : null}
                <KeyValueList
                  divided={false}
                  labelWidth="compact"
                  className="my-2 text-xs"
                >
                  <KeyValueRow label="Source" className="py-0.5">
                    {SOURCE_LABEL[entry.source]}
                  </KeyValueRow>
                  <KeyValueRow
                    label="Event ID"
                    className="py-0.5"
                    valueClassName="break-all"
                  >
                    <span translate="no">{entry.id}</span>
                  </KeyValueRow>
                </KeyValueList>
                <Disclosure>
                  <DisclosureTrigger className="inline-flex items-center gap-1 rounded hover:text-foreground">
                    Raw event JSON
                  </DisclosureTrigger>
                  <DisclosureContent>
                    <pre className="mt-1 max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-state-hover p-2">
                      {JSON.stringify(entry, null, 2)}
                    </pre>
                  </DisclosureContent>
                </Disclosure>
              </DisclosureContent>
            </Disclosure>
          ) : null}
        </div>
      </div>
      <span className="flex shrink-0 items-center gap-2 text-xs">
        {entry.status !== "applied" ? (
          <span
            className={cn(
              "text-muted-foreground",
              (entry.status === "failed" || entry.status === "partial") &&
                "text-destructive",
            )}
          >
            <ActivityTerm {...ENTRY_STATUS[entry.status]} />
          </span>
        ) : null}
        {entry.undo &&
        ["applied", "partial", "failed"].includes(entry.status) ? (
          <button
            type="button"
            onClick={() => void undo(entry)}
            className="text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/entry:opacity-100"
          >
            Undo
          </button>
        ) : null}
        <span className="flex w-0 shrink-0 items-center overflow-hidden opacity-0 transition-opacity group-hover/entry:w-auto group-hover/entry:opacity-100 group-focus-within/entry:w-auto group-focus-within/entry:opacity-100">
          <DebugThreadButton
            subject={activityEntrySubject(
              entry,
              ACTION_LABEL[entry.action],
              SOURCE_LABEL[entry.source],
              ENTRY_STATUS[entry.status].label,
            )}
          />
        </span>
      </span>
    </li>
  );
});

/**
 * The Activity log: every change Workstreams made or observed, with filters
 * by workstream and action.
 * With the debug UI on it also lists each model call in place, with what the
 * model decided.
 */
export function Activity({
  rpc,
  focus = null,
  modelCalls = false,
  sections = [],
  workstreamOf,
}: {
  rpc: ReturnType<typeof useRpc<RpcContract>>;
  /** An activity entry to highlight. */
  focus?: string | null;
  /** Show model calls initially (debug UI links). */
  modelCalls?: boolean;
  sections?: readonly PluginSidebarSection[];
  /** A thread's workstream, for filtering model calls by workstream. */
  workstreamOf?: (threadId: string) => string | null;
}) {
  const debug = useDebugMode("activity");
  const [external, setExternal] = useState(false);
  const [workstream, setWorkstream] = useState("");
  const [action, setAction] = useState("");
  const [showCalls, setShowCalls] = useState(modelCalls);
  const [callKind, setCallKind] = useState<TraceKind | "">("");
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [traceLimit, setTraceLimit] = useState(TRACE_PAGE);
  const [moreCalls, setMoreCalls] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [entries, setEntries] = useState<JournalEntry[] | null>(null);
  const [calls, setCalls] = useState<TraceSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const loader = useMemo(
    () =>
      createActivityLoader(
        {
          journal: (input) =>
            rpc.call("journal", input).then((result) => result.entries),
          traces: (input) =>
            rpc.call("traces", input).then((result) => result.traces),
        },
        {
          entries: (entries) =>
            setEntries((previous) => shareJson(previous, entries)),
          calls: (calls, more) => {
            setCalls((previous) => shareJson(previous, calls));
            setMoreCalls(more);
          },
          error: setError,
        },
      ),
    [rpc],
  );
  const load = useCallback(
    () => loader.load({ external, debug, traceLimit, callKind }),
    [loader, external, debug, traceLimit, callKind],
  );
  const refresh = useCallback(
    () => loader.refresh({ external, debug, traceLimit, callKind }),
    [loader, external, debug, traceLimit, callKind],
  );
  useRealtime("changed", () => {
    void refresh();
  });
  useEffect(() => {
    void load();
    return () => loader.cancel();
  }, [load, loader]);
  const [prevDebug, setPrevDebug] = useState(debug);
  if (prevDebug !== debug) {
    setPrevDebug(debug);
    if (!debug) {
      setShowCalls(false);
      setCallKind("");
      setFailuresOnly(false);
      if (action === MODEL_CALLS) setAction("");
    }
  }

  const clearTraces = async () => {
    setClearing(true);
    setError(null);
    try {
      await rpc.call("traceClear", null);
      setConfirmClear(false);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setClearing(false);
    }
  };

  const undo = useCallback(
    async (entry: JournalEntry) => {
      setError(null);
      try {
        await rpc.call("undo", { entryId: entry.id });
        await load();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [rpc, load],
  );

  const shownEntries = useMemo(
    () =>
      (entries ?? []).filter(
        (entry) =>
          !(debug && (action === MODEL_CALLS || failuresOnly || callKind)) &&
          (!workstream || entry.workstreams.some((w) => w.id === workstream)) &&
          (!action ||
            (!debug && action === MODEL_CALLS) ||
            entry.action === action),
      ),
    [entries, debug, action, failuresOnly, callKind, workstream],
  );
  // Only the workstream filter reads `workstreamOf`, and only for model
  // calls, so a new page render's lookup reaches nothing else.
  const callWorkstreamOf = workstream ? workstreamOf : undefined;
  const { shownCalls, callCost } = useMemo(() => {
    const shownCalls =
      debug && showCalls && (!action || action === MODEL_CALLS)
        ? calls.filter(
            (trace) =>
              (!callKind || trace.kind === callKind) &&
              (!failuresOnly || trace.status !== "ok") &&
              (!workstream ||
                trace.threads.some(
                  (id) => callWorkstreamOf?.(id) === workstream,
                )),
          )
        : NO_CALLS;
    // The sum of the costs that were reported. Calls that reported none add
    // nothing, and when no shown call reported one there is no sum to show.
    const costs = shownCalls.flatMap((trace) => trace.usage?.cost ?? []);
    const callCost =
      shownCalls.length && !costs.length
        ? null
        : costs.reduce((sum, cost) => sum + cost, 0);
    return { shownCalls, callCost };
  }, [
    calls,
    debug,
    action,
    failuresOnly,
    callKind,
    workstream,
    showCalls,
    callWorkstreamOf,
  ]);
  const { items, hasAnyVisibleActivity, days } = useMemo(() => {
    const items: Item[] = [
      ...shownEntries.map((entry) => ({
        kind: "entry" as const,
        at: entry.at,
        entry,
      })),
      ...shownCalls.map((trace) => ({
        kind: "call" as const,
        at: trace.at,
        trace,
      })),
    ].sort((a, b) => b.at - a.at);
    const hasAnyVisibleActivity =
      (entries?.length ?? 0) > 0 ||
      (debug && calls.length > 0) ||
      Boolean(workstream || action || (debug && (callKind || failuresOnly)));
    const days: { label: string; items: Item[] }[] = [];
    const dayOf = dayLabels();
    for (const item of items) {
      const label = dayOf(item.at);
      const last = days[days.length - 1];
      if (last?.label === label) last.items.push(item);
      else days.push({ label, items: [item] });
    }
    return { items, hasAnyVisibleActivity, days };
  }, [
    shownEntries,
    shownCalls,
    entries,
    calls,
    debug,
    workstream,
    action,
    callKind,
    failuresOnly,
  ]);

  return (
    <div className="mt-5">
      <div
        role="group"
        aria-label="Activity filters"
        className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground"
      >
        <SelectField
          label="Filter by workstream"
          value={workstream}
          options={[
            { value: "", label: "All workstreams" },
            ...[...sections]
              .sort((a, b) => compareGroupNames(a.name, b.name))
              .map((s) => ({ value: s.id, label: s.name })),
          ]}
          onChange={setWorkstream}
          className={filterSelectClass}
        />
        <SelectField
          label="Filter by action"
          value={action}
          options={[
            { value: "", label: "All actions" },
            ...Object.entries(ACTION_LABEL).map(([value, label]) => ({
              value,
              label,
            })),
            ...(debug ? [{ value: MODEL_CALLS, label: "Model traces" }] : []),
          ]}
          onChange={(next) => {
            setAction(next);
            setCallKind("");
            setFailuresOnly(false);
            if (next === MODEL_CALLS) setShowCalls(true);
          }}
          className={filterSelectClass}
        />
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={external}
            onChange={(event) => setExternal(event.target.checked)}
          />
          Outside changes
        </label>
        {debug ? (
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={showCalls}
              onChange={(event) => {
                setShowCalls(event.target.checked);
                if (!event.target.checked) {
                  setCallKind("");
                  setFailuresOnly(false);
                  if (action === MODEL_CALLS) setAction("");
                }
              }}
            />
            Show model traces
          </label>
        ) : null}
      </div>
      <AnimatedCollapse open={Boolean(debug && showCalls)}>
        <div className="mt-3 rounded-md border border-border bg-state-hover/30 p-3 text-xs text-muted-foreground">
          <ActivityTerm
            label="Model traces"
            description="Each model call Workstreams made appears beside the changes it led to. A call may propose a change without applying it. Expand Technical details for measurements and the full prompt. Model traces are kept for 7 days, up to 1,000 of them."
          />
          <div className="mt-2 grid grid-cols-1 items-center gap-3 sm:flex sm:flex-wrap">
            <SelectField<TraceKind | "">
              label="Filter by trace kind"
              value={callKind}
              options={[
                { value: "", label: "All trace kinds" },
                ...TRACE_KINDS.map((kind) => ({
                  value: kind,
                  label: TRACE_KIND_TITLE[kind],
                })),
              ]}
              onChange={(next) => {
                setCallKind(next);
                setTraceLimit(TRACE_PAGE);
                setShowCalls(true);
                setAction(MODEL_CALLS);
              }}
              className={filterSelectClass}
            />
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={failuresOnly}
                onChange={(event) => {
                  setFailuresOnly(event.target.checked);
                  if (event.target.checked) {
                    setShowCalls(true);
                    setAction(MODEL_CALLS);
                  }
                }}
              />
              Failures only
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
            <span className="tabular-nums">
              {shownCalls.length} model traces shown · {costText(callCost)}
            </span>
            {confirmClear ? (
              <span className="flex items-center gap-1.5">
                Delete all model traces? Activity changes are kept.
                <ActionButton
                  variant="outline"
                  size="sm"
                  disabled={clearing}
                  onClick={() => void clearTraces()}
                >
                  Delete model traces
                </ActionButton>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  disabled={clearing}
                  onClick={() => setConfirmClear(false)}
                >
                  Cancel
                </ActionButton>
              </span>
            ) : (
              <ActionButton
                variant="ghost"
                size="sm"
                onClick={() => setConfirmClear(true)}
              >
                Delete model traces…
              </ActionButton>
            )}
          </div>
        </div>
      </AnimatedCollapse>
      {error ? <InlineError className="mt-3">{error}</InlineError> : null}
      {entries && items.length === 0 ? (
        <EmptyState className="mt-2">
          {hasAnyVisibleActivity ? "No matching activity." : "No activity yet."}
        </EmptyState>
      ) : null}
      {days.map(({ label, items: list }) => (
        <section key={label} className="mt-6">
          <h3 className="mb-1 px-2 text-xs font-medium text-muted-foreground">
            {label}
          </h3>
          <ul>
            {list.map((item) => {
              if (item.kind === "call")
                return <CallRow key={item.trace.id} trace={item.trace} />;
              return (
                <ActivityEntryRow
                  key={item.entry.id}
                  entry={item.entry}
                  focused={focus !== null && item.entry.id === focus}
                  undo={undo}
                />
              );
            })}
          </ul>
        </section>
      ))}
      {debug &&
      showCalls &&
      (!action || action === MODEL_CALLS) &&
      moreCalls ? (
        <ActionButton
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => setTraceLimit((limit) => limit + TRACE_PAGE)}
        >
          Load older model traces
        </ActionButton>
      ) : null}
    </div>
  );
}
