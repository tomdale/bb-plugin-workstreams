import { useMemo, useState } from "react";
import {
  useBbNavigate,
  useRpc,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { RpcContract } from "../../server/contract.ts";
import type { Row } from "../../domain/project.ts";
import type { WorkstreamColor } from "../../domain/workstreamColor.ts";
import type { UpNextProtectionTier } from "../../domain/upNextSignals.ts";
import {
  safeTodoUrl,
  type Todo,
  type TodoUpNextPriority,
} from "../../domain/todos.ts";
import {
  selectUpNextWithTodos,
  type UpNextThreadPriority,
  type UpNextTodoItem,
} from "../../domain/upNextTodos.ts";
import type { ServerState, WorkView } from "../useWorkstreams.ts";
import { CountPill, PaginationControls } from "../primitives/index.ts";
import { hasStatusMark } from "../sidebar/presentation.ts";
import { FocusIcon } from "../sidebar/FocusIcon.tsx";
import { UpNextAdvanceSwitch } from "../upNext/UpNextAdvanceSwitch.tsx";
import { completeTodoWithUndo, openTodoTarget } from "../todos/actions.ts";
import { HIDDEN_NOW, HomeThreadRow } from "./HomeRow.tsx";
import { presenceProps, useSpringList } from "../sidebar/motion.ts";
import { counted } from "../../domain/plural.ts";

/** One of Up Next's slots on Home: a thread row, a todo row, or Show more below them. */
type Item =
  | { readonly kind: "row"; readonly row: Row<PluginSidebarThread> }
  | {
      readonly kind: "todo";
      readonly key: string;
      readonly todo: Todo;
      readonly priority: TodoUpNextPriority;
    }
  | { readonly kind: "more"; readonly count: number };
const MORE_KEY = ":more";
const itemKey = (item: Item) =>
  item.kind === "row"
    ? item.row.thread.id
    : item.kind === "todo"
      ? item.key
      : MORE_KEY;

/**
 * Up Next on Home: the rows `selectUpNext` chose, in the sidebar's Up
 * Next block, with Show more for the trimmed threads still unread or blocked on
 * the user. Each row names its workstream in the workstream's hue. Rows and
 * Show more move as in the sidebar (see `useSpringList`).
 */
export function UpNextBlock({
  rows: kept,
  more,
  trimmed,
  todos = [],
  shownLimit,
  fill,
  focusedWorkstreamIds,
  threadPriorityOf,
  rankingNow,
  current,
  focused,
  work,
  analysis,
  recaps,
  pendingQuestionPrompts,
  protectionOf,
  workstreamOf,
  now,
  showAge,
}: {
  rows: readonly Row<PluginSidebarThread>[];
  /** What Show more reveals below `rows`. */
  more: readonly Row<PluginSidebarThread>[];
  /** Every thread the row limit kept out, `more` included. */
  trimmed: readonly Row<PluginSidebarThread>[];
  /** Open todos eligible for Up Next. */
  todos?: readonly Todo[];
  shownLimit?: number;
  fill?: boolean;
  focusedWorkstreamIds?: ReadonlySet<string>;
  threadPriorityOf?: (thread: PluginSidebarThread) => UpNextThreadPriority;
  rankingNow?: number;
  /** Each visible row by thread id, for drawing a row on its way out. */
  current: ReadonlyMap<string, Row<PluginSidebarThread>>;
  /** Focus left other workstreams' threads out. */
  focused: boolean;
  work: (thread: PluginSidebarThread) => WorkView;
  analysis: ServerState["analysis"];
  recaps: ServerState["recaps"];
  pendingQuestionPrompts?: ServerState["pendingQuestionPrompts"];
  protectionOf?: (thread: PluginSidebarThread) => UpNextProtectionTier;
  workstreamOf: (row: Row<PluginSidebarThread>) => {
    name: string;
    color: WorkstreamColor;
  } | null;
  now: number;
  showAge: boolean;
}) {
  const rpc = useRpc<RpcContract>();
  const navigate = useBbNavigate();
  const [showMore, setShowMore] = useState(false);
  const mixed = useMemo(
    () =>
      todos.length === 0
        ? null
        : selectUpNextWithTodos({ rows: kept, more, trimmed, focused }, todos, {
            now: rankingNow ?? (now === HIDDEN_NOW ? Date.now() : now),
            shown: shownLimit ?? Math.max(kept.length, 5),
            fill,
            focusedWorkstreamIds,
            threadPriorityOf,
          }),
    [
      todos,
      kept,
      more,
      trimmed,
      focused,
      now,
      rankingNow,
      shownLimit,
      fill,
      focusedWorkstreamIds,
      threadPriorityOf,
    ],
  );
  const effectiveMoreCount = mixed ? mixed.more.length : more.length;
  // With nothing left to reveal Show more closes, so the next reveal starts
  // collapsed, as in the sidebar.
  if (showMore && effectiveMoreCount === 0) setShowMore(false);
  const rows = useMemo(
    () => (showMore ? [...kept, ...more] : kept),
    [showMore, kept, more],
  );
  const visibleMixed = useMemo(
    () =>
      mixed ? (showMore ? [...mixed.items, ...mixed.more] : mixed.items) : null,
    [mixed, showMore],
  );
  const marks =
    rows.some((row) => hasStatusMark(row.thread, work(row.thread))) ||
    Boolean(visibleMixed?.some((item) => item.kind === "todo"));
  const items = useMemo<Item[]>(() => {
    const base: Item[] = visibleMixed
      ? visibleMixed.map((item) =>
          item.kind === "thread"
            ? { kind: "row" as const, row: item.row }
            : {
                kind: "todo" as const,
                key: item.key,
                todo: item.todo,
                priority: item.priority,
              },
        )
      : rows.map((row) => ({ kind: "row" as const, row }));
    return [
      ...base,
      ...(effectiveMoreCount > 0
        ? [{ kind: "more" as const, count: effectiveMoreCount }]
        : []),
    ];
  }, [visibleMixed, rows, effectiveMoreCount]);
  const hidden = useMemo(() => {
    const shown = new Set(items.filter((i) => i.kind !== "more").map(itemKey));
    if (mixed) {
      return new Set([...mixed.trimmedKeys].filter((k) => !shown.has(k)));
    }
    return new Set(
      trimmed.map((row) => row.thread.id).filter((id) => !shown.has(id)),
    );
  }, [items, mixed, trimmed]);
  const visibleCount = items.filter((item) => item.kind !== "more").length;
  const slots = useSpringList(items, itemKey, {
    trimmed: hidden,
    edge: MORE_KEY,
    immediate: String(showMore),
    arranged: (item) => item.kind === "more",
  });
  return (
    <section aria-label="Up Next" className="ws-home-up-next ws-needs">
      <div className="ws-home-up-next-head">
        <h2 className="ws-home-up-next-title">
          <span>Up Next</span>
          {focused ? (
            <span
              role="img"
              aria-label="Showing focused workstreams"
              className="ws-home-flag"
            >
              <FocusIcon className="ws-home-flag-icon" />
            </span>
          ) : null}
        </h2>
        <div className="ws-home-up-next-controls">
          <UpNextAdvanceSwitch className="mr-0" />
          {visibleCount > 1 ? (
            <CountPill variant="mono">
              <span aria-hidden="true">{visibleCount}</span>
              <span className="sr-only">, {counted(visibleCount, "item")}</span>
            </CountPill>
          ) : null}
        </div>
      </div>
      <ul className="ws-home-rows" role="list">
        {slots.map((slot) => {
          if (slot.item.kind === "more")
            return (
              <li
                key={slot.key}
                ref={slot.ref}
                className="ws-home-more-slot"
                {...presenceProps(slot.leaving ? "leave" : "idle")}
              >
                <PaginationControls
                  variant="home"
                  nextCount={slot.item.count}
                  expanded={showMore}
                  onMore={() => setShowMore(true)}
                  onLess={() => setShowMore(false)}
                />
              </li>
            );
          if (slot.item.kind === "todo") {
            const todoItem: UpNextTodoItem = slot.item;
            const isCrit =
              todoItem.todo.priority === "critical" ||
              todoItem.priority.overdue;
            const hasUrl = Boolean(safeTodoUrl(todoItem.todo.url));
            return (
              <li
                key={slot.key}
                ref={slot.ref}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-sidebar-accent/60"
                {...presenceProps(slot.leaving ? "leave" : "idle")}
              >
                <button
                  type="button"
                  aria-label={`Mark "${todoItem.todo.title}" done`}
                  onClick={() => void completeTodoWithUndo(rpc, todoItem.todo)}
                  className={cn(
                    "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border",
                    isCrit
                      ? "border-(--ws-blocked) text-(--ws-blocked-text)"
                      : todoItem.priority.dueSoon
                        ? "border-(--ws-needs-input) text-(--ws-needs-input-text)"
                        : "border-muted-foreground/60 text-muted-foreground",
                  )}
                >
                  <Icon name="Check" className="size-2.5 opacity-60" />
                </button>
                <button
                  type="button"
                  onClick={() => openTodoTarget(todoItem.todo, navigate)}
                  className="flex min-w-0 flex-1 cursor-pointer flex-col items-start text-left"
                >
                  <span className="flex w-full min-w-0 items-center gap-1.5 text-[13px] font-medium text-foreground">
                    <span className="truncate">{todoItem.todo.title}</span>
                    {hasUrl && !todoItem.todo.threadId ? (
                      <Icon
                        name="ExternalLink"
                        className="size-3 shrink-0 text-muted-foreground/70"
                      />
                    ) : null}
                  </span>
                  {todoItem.priority.cue ? (
                    <span
                      className={cn(
                        "text-[11px]",
                        isCrit
                          ? "text-(--ws-blocked-text)"
                          : todoItem.priority.dueSoon
                            ? "text-(--ws-needs-input-text)"
                            : "text-muted-foreground",
                      )}
                    >
                      {todoItem.priority.cue}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          }
          const row = current.get(slot.item.row.thread.id) ?? slot.item.row;
          const workstream = workstreamOf(row);
          return (
            <HomeThreadRow
              key={slot.key}
              slotRef={slot.ref}
              leaving={slot.leaving}
              thread={row.thread}
              analysis={analysis[row.thread.id]}
              recap={recaps[row.thread.id]}
              pendingPrompt={pendingQuestionPrompts?.[row.thread.id]}
              protection={protectionOf?.(row.thread)}
              now={showAge ? now : HIDDEN_NOW}
              variant="attention"
              showMarkSlot={marks}
              showAge={showAge}
              workstreamName={workstream?.name}
              workstreamHue={workstream?.color.hue}
              workstreamLevel={workstream?.color.level}
            />
          );
        })}
      </ul>
    </section>
  );
}
