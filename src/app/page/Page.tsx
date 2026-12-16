/**
 * The Workstreams page opens on Queue (one thing at a time that needs the
 * user; see `Queue`) and keeps a top tab bar for direct switching between
 * Queue, Activity (the journal), Organize (organizing suggestions and every
 * workstream and group), Usage (what the plugin's model calls cost), and,
 * with the debug UI on, debug-badged Traces and Gallery tabs.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { PluginNavPanelProps, useRpc } from "@get-bb/plugin-sdk/app";
import type { RpcContract } from "../../server/contract.ts";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { useWorkstreams } from "../useWorkstreams.ts";
import { useDebugMode, useDebugUi } from "../debug/debug.ts";
import { Activity } from "./Activity.tsx";
import { GalleryView } from "./GalleryView.tsx";
import { GitHubDebugView } from "./githubDebug/GitHubDebugView.tsx";
import { OrganizeTab } from "./organize/OrganizeTab.tsx";
import { PriorityView } from "./PriorityView.tsx";
import { Queue } from "./queue/Queue.tsx";
import { TodosView } from "./TodosView.tsx";
import { Usage } from "./Usage.tsx";
import { UsageMark } from "../usage/UsageMark.tsx";
import { useUsageIndicator } from "../usage/useUsage.ts";
import { Overview } from "./overview/Overview.tsx";
import { PageFrame } from "../layout/PageFrame.tsx";
import { setOpenOverview } from "./overview/route.ts";
import { isTodoActive } from "../../domain/todos.ts";

type View =
  | { kind: "queue" }
  | { kind: "todos"; focus: string | null }
  | { kind: "organize" }
  | { kind: "usage" }
  | { kind: "priority" }
  | { kind: "github" }
  | { kind: "gallery"; page: string | null }
  | { kind: "overview"; id: string }
  | { kind: "activity"; focus: string | null; modelCalls: boolean };

type TabId =
  | "queue"
  | "todos"
  | "activity"
  | "organize"
  | "usage"
  | "traces"
  | "priority"
  | "github"
  | "gallery";

/**
 * `subPath` deep links open a view: `activity[/<entry>]`, `debug` / `traces`
 * (recorded model traces), `priority` (Up Next priority scores), `github` /
 * `prs` (GitHub and pull request diagnostics), `gallery` (design system
 * gallery), `organize`, `usage`, and `overview/<workstream>` (a sidebar
 * workstream's id, or `other` for Other).
 */
function viewOf(subPath: string): View {
  const [head, ...rest] = subPath.split("/");
  if (head === "todos") return { kind: "todos", focus: rest.join("/") || null };
  if (head === "organize") return { kind: "organize" };
  if (head === "activity")
    return {
      kind: "activity",
      focus: rest.join("/") || null,
      modelCalls: false,
    };
  if (head === "usage") return { kind: "usage" };
  if (head === "priority") return { kind: "priority" };
  if (head === "github" || head === "prs") return { kind: "github" };
  if (head === "gallery")
    return {
      kind: "gallery",
      page: rest.length ? decodeURIComponent(rest.join("/")) : null,
    };
  if (head === "overview" && rest.length)
    return { kind: "overview", id: decodeURIComponent(rest.join("/")) };
  if (head === "debug" || head === "traces")
    return { kind: "activity", focus: null, modelCalls: true };
  return { kind: "queue" };
}

function activeTabOf(view: View, debugActivity: boolean): TabId | null {
  switch (view.kind) {
    case "queue":
      return "queue";
    case "todos":
      return "todos";
    case "organize":
      return "organize";
    case "usage":
      return "usage";
    case "priority":
      return "priority";
    case "github":
      return "github";
    case "gallery":
      return "gallery";
    case "activity":
      return view.modelCalls && debugActivity ? "traces" : "activity";
    case "overview":
      return null;
  }
}

export function WorkstreamsPage({
  subPath = "",
}: Partial<PluginNavPanelProps>) {
  const ws = useWorkstreams();
  const [view, setView] = useState<View>(() => viewOf(subPath));
  const [prevSubPath, setPrevSubPath] = useState(subPath);
  if (prevSubPath !== subPath) {
    setPrevSubPath(subPath);
    setView(viewOf(subPath));
  }
  const debugUi = useDebugUi();
  const debugActivity = useDebugMode("activity");
  const effectiveView: View =
    view.kind === "todos" && !ws.todosEnabled ? { kind: "queue" } : view;
  const { projection } = ws;
  // The sidebar marks the workstream whose Overview is open.
  const overviewId =
    effectiveView.kind === "overview" ? effectiveView.id : null;
  useEffect(() => {
    setOpenOverview(overviewId);
    return () => setOpenOverview(null);
  }, [overviewId]);
  const workstreamOf = useCallback(
    (id: string) => projection.rowOf.get(id)?.workstreamId ?? null,
    [projection],
  );
  const activeTab = activeTabOf(effectiveView, debugActivity);
  const openTodoCount = ws.todosEnabled
    ? ws.todos.filter((t) => isTodoActive(t, ws.now)).length
    : 0;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <PageTabs
        active={activeTab}
        rpc={ws.rpc}
        debugUi={debugUi}
        debugActivity={debugActivity}
        todosEnabled={ws.todosEnabled}
        openTodoCount={openTodoCount}
        onSelect={setView}
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        {effectiveView.kind === "queue" ? (
          <Queue ws={ws} onOrganize={() => setView({ kind: "organize" })} />
        ) : effectiveView.kind === "overview" ? (
          <Overview
            ws={ws}
            id={effectiveView.id}
            onBack={() => setView({ kind: "queue" })}
          />
        ) : effectiveView.kind === "gallery" ? (
          <GalleryView initialPage={effectiveView.page ?? undefined} />
        ) : effectiveView.kind === "priority" ? (
          <PageFrame width="wide">
            <h1 className="text-[15px] font-semibold tracking-tight">
              {VIEW_TITLES.priority}
            </h1>
            <PriorityView ws={ws} />
          </PageFrame>
        ) : effectiveView.kind === "github" ? (
          <PageFrame width="wide">
            <h1 className="text-[15px] font-semibold tracking-tight">
              {VIEW_TITLES.github}
            </h1>
            <GitHubDebugView rpc={ws.rpc} />
          </PageFrame>
        ) : (
          <PageFrame width="reading">
            <h1 className="text-[15px] font-semibold tracking-tight">
              {effectiveView.kind === "activity" &&
              effectiveView.modelCalls &&
              debugActivity
                ? "Traces"
                : VIEW_TITLES[effectiveView.kind]}
            </h1>
            {effectiveView.kind === "todos" ? (
              <TodosView ws={ws} focusId={effectiveView.focus} />
            ) : effectiveView.kind === "organize" ? (
              <OrganizeTab ws={ws} query="" />
            ) : effectiveView.kind === "usage" ? (
              <Usage rpc={ws.rpc} />
            ) : (
              <Activity
                key={effectiveView.modelCalls ? "traces" : "activity"}
                rpc={ws.rpc}
                focus={effectiveView.focus}
                modelCalls={effectiveView.modelCalls}
                sections={ws.sections}
                workstreamOf={workstreamOf}
              />
            )}
          </PageFrame>
        )}
      </div>
    </div>
  );
}

const VIEW_TITLES: Record<View["kind"], string> = {
  queue: "",
  todos: "Todos",
  organize: "Organize",
  usage: "Usage",
  priority: "Up Next priority",
  github: "GitHub & pull requests",
  gallery: "Gallery",
  overview: "Overview",
  activity: "Activity",
};

type TabSpec = {
  id: TabId;
  label: string;
  debug?: boolean;
  view: View;
};

/**
 * Top tab strip for switching between Workstreams views. Its Usage tab carries
 * a mark while model calls are paused, a warning is reached, or flags are
 * raised. Debug-only tabs (Traces and Gallery) sit after a subtle hairline and
 * show the debug Bug icon.
 */
function PageTabs({
  active,
  rpc,
  debugUi,
  debugActivity,
  todosEnabled,
  openTodoCount,
  onSelect,
}: {
  active: TabId | null;
  rpc: ReturnType<typeof useRpc<RpcContract>>;
  debugUi: boolean;
  debugActivity: boolean;
  todosEnabled: boolean;
  openTodoCount: number;
  onSelect: (view: View) => void;
}) {
  const usage = useUsageIndicator(rpc);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const primaryTabs: TabSpec[] = [
    { id: "queue", label: "Queue", view: { kind: "queue" } },
    ...(todosEnabled
      ? [
          {
            id: "todos" as const,
            label: "Todos",
            view: { kind: "todos" as const, focus: null },
          },
        ]
      : []),
    {
      id: "activity",
      label: "Activity",
      view: { kind: "activity", focus: null, modelCalls: false },
    },
    { id: "organize", label: "Organize", view: { kind: "organize" } },
    { id: "usage", label: "Usage", view: { kind: "usage" } },
  ];
  const debugTabs: TabSpec[] = [
    ...(debugActivity
      ? [
          {
            id: "traces" as const,
            label: "Traces",
            debug: true,
            view: { kind: "activity", focus: null, modelCalls: true } as const,
          },
        ]
      : []),
    ...(debugUi
      ? [
          {
            id: "priority" as const,
            label: "Priority",
            debug: true,
            view: { kind: "priority" } as const,
          },
          {
            id: "github" as const,
            label: "GitHub",
            debug: true,
            view: { kind: "github" } as const,
          },
          {
            id: "gallery" as const,
            label: "Gallery",
            debug: true,
            view: { kind: "gallery", page: null } as const,
          },
        ]
      : []),
  ];
  const tabs = [...primaryTabs, ...debugTabs];

  const onKeyDown = (
    index: number,
    event: KeyboardEvent<HTMLButtonElement>,
  ) => {
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft")
      next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const target = tabs[next]!;
    onSelect(target.view);
    tabRefs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Workstreams views"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border/70 bg-background px-5 pt-2"
    >
      {tabs.map((tab, index) => {
        const selected = active === tab.id;
        const firstDebug = tab.debug && index === primaryTabs.length;
        return (
          <div key={tab.id} className="flex shrink-0 items-center">
            {firstDebug ? (
              <span
                aria-hidden="true"
                className="mx-1 mb-2 h-3.5 w-px shrink-0 bg-border/80"
              />
            ) : null}
            <button
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected || (active === null && index === 0) ? 0 : -1}
              onClick={() => onSelect(tab.view)}
              onKeyDown={(event) => onKeyDown(index, event)}
              className={cn(
                "relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap px-2.5 pt-1 pb-2.5 text-[13px] font-medium leading-[18px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                selected
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.debug ? (
                <Icon
                  name="Bug"
                  aria-hidden
                  data-ws-debug-badge=""
                  className={cn(
                    "size-3.5 shrink-0",
                    selected
                      ? "text-foreground/80"
                      : "text-muted-foreground/80",
                  )}
                />
              ) : null}
              <span>{tab.label}</span>
              {tab.id === "todos" && openTodoCount > 0 ? (
                <span className="text-[11px] font-normal tabular-nums text-muted-foreground">
                  {openTodoCount}
                </span>
              ) : null}
              {tab.id === "usage" ? <UsageMark indicator={usage} /> : null}
              {selected ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-foreground"
                />
              ) : null}
            </button>
          </div>
        );
      })}
    </div>
  );
}
