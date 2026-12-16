/**
 * The phone Home screen. On a phone BB's new-thread view is the composer
 * pinned to the bottom with a flat list of recent threads above it. This
 * section, registered as BB's `homepageSection`, replaces that list with Up
 * Next, styled like the sidebar's Up Next block, over the threads grouped by workstream.
 * See `layout.ts` for how it takes BB's list's place, and `home.css` for the
 * rules that do. Wide windows render nothing: the sidebar is there.
 */
import {
  Component,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PluginHomepageSectionProps } from "@get-bb/plugin-sdk/app";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { colorForWorkstream } from "../../domain/workstreamColor.ts";
import { isTodoActive } from "../../domain/todos.ts";
import { usePrefs } from "../prefs.ts";
import { useNow, useWorkstreams } from "../useWorkstreams.ts";
import { buildUpNextThreadPriority } from "../sharedProjection.ts";
import { WorkstreamGroups, type HomeEnv } from "./Groups.tsx";
import { PinnedBlock } from "./PinnedBlock.tsx";
import { UpNextBlock } from "./UpNextBlock.tsx";
import { HIDDEN_NOW } from "./HomeRow.tsx";
import { detectPlacement, homeMode, type RowLocation } from "./layout.ts";
import { planHome, focusedSet } from "./model.ts";
import { useHomeState } from "./useHomeState.ts";
import { useSettled } from "./useSettled.ts";
import { rowsById } from "../sidebar/rows.ts";
import "./home.css";

export function HomeSection(_props: PluginHomepageSectionProps) {
  const narrowViewport = useIsCompactViewport();
  const probe = useRef<HTMLSpanElement>(null);
  const [placement, setPlacement] = useState<RowLocation | null>(null);
  // Layout effects run before paint, so BB's own list never flashes.
  useLayoutEffect(
    () => setPlacement(detectPlacement(probe.current, narrowViewport)),
    [narrowViewport],
  );
  return (
    <>
      <span ref={probe} hidden data-ws-home-probe="" />
      {placement && placement !== "wide" ? (
        <HomeBoundary>
          <HomeScreen placement={placement} />
        </HomeBoundary>
      ) : (
        <span hidden data-ws-home="hidden" />
      )}
    </>
  );
}

/** A failure here must never take BB's own Recent list down with it. */
class HomeBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error) {
    console.warn(
      "[workstreams] The Home screen failed; BB's Recent list stays.",
      error,
    );
  }

  override render() {
    return this.state.failed ? (
      <span hidden data-ws-home="hidden" />
    ) : (
      this.props.children
    );
  }
}

function HomeScreen({
  placement,
}: {
  placement: Exclude<RowLocation, "wide">;
}) {
  const ws = useWorkstreams();
  const displayNow = useNow();
  const { prefs } = usePrefs();
  const state = useHomeState();
  const { server, sections, projection } = ws;
  const focused = useMemo(
    () => focusedSet(server.order, sections),
    [server.order, sections],
  );
  const groupSort = prefs?.sidebar.groupSort ?? "alphabetical";
  const focusedWorkstreamIds = useMemo(() => {
    const out = new Set<string>();
    const bindings = ws.server.tree?.groups;
    for (const sectionId of focused) {
      out.add(bindings?.[sectionId] ?? sectionId);
    }
    return out;
  }, [focused, ws.server.tree?.groups]);
  const threadPriorityOf = useMemo(
    () =>
      buildUpNextThreadPriority(
        ws.upNextOptions.kindOf,
        server,
        prefs?.upNext.protectWaiting ?? true,
        ws.now,
      ),
    [ws.upNextOptions.kindOf, server, prefs?.upNext.protectWaiting, ws.now],
  );
  const currentRows = useMemo(() => rowsById(projection), [projection]);
  const plan = useMemo(
    () =>
      planHome(projection, {
        ...ws.upNextOptions,
        focused,
        groupSort,
        showUpNext: ws.showForYou,
        showSnoozed: ws.showSnoozed,
        workstreams: ws.workstreams,
      }),
    [
      projection,
      ws.upNextOptions,
      focused,
      groupSort,
      ws.showForYou,
      ws.showSnoozed,
      ws.workstreams,
    ],
  );
  // Preferences and plugin state arrive after the first frame, and drawing
  // that frame from their defaults would show the wrong lists, and take BB's
  // list's place when the user turned this off. Until both are in, hold the
  // takeover's placeholder; a read that never answers stops being waited for.
  const settled = useSettled(prefs !== null && server.ready === true);
  const status = ws.status === "ready" && !settled ? "loading" : ws.status;
  const hasActiveTodos =
    ws.showForYou && ws.todos.some((todo) => isTodoActive(todo, ws.now));
  const mode = homeMode({
    placement,
    enabled: prefs?.sidebar.phoneHome ?? true,
    status,
    hasContent: !plan.isEmpty || hasActiveTodos,
  });
  if (mode === "hidden") return <span hidden data-ws-home="hidden" />;

  const nameOf = new Map(sections.map((section) => [section.id, section.name]));
  const env: HomeEnv = {
    now: displayNow,
    analysis: server.analysis,
    recaps: server.recaps,
    work: ws.work,
    snoozeOf: ws.snoozeOf,
    showAge: (prefs?.sidebar.timestamps ?? "show") === "show",
    threadCount: prefs?.sidebar.threadCount ?? "collapsed",
    needsYouCount: prefs?.sidebar.needsYouCount ?? "collapsed",
    colorOf: (sectionId, workstreamId) =>
      colorForWorkstream(sectionId, ws.server.tree, workstreamId),
    ...state,
  };
  return (
    <div className="ws-home" data-ws-home={mode}>
      {status === "loading" ? (
        <div role="status" className="ws-home-skeleton">
          <span className="sr-only">Loading threads…</span>
          <span aria-hidden="true" />
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </div>
      ) : status === "error" ? (
        <p role="alert" className="ws-home-error">
          Couldn't load threads.
        </p>
      ) : (
        <>
          {plan.upNext || (ws.showForYou && ws.todos.length > 0) ? (
            <UpNextBlock
              rows={plan.upNext?.rows ?? []}
              more={plan.upNext?.more ?? []}
              trimmed={plan.upNext?.trimmed ?? []}
              todos={ws.todos}
              shownLimit={ws.upNextOptions.shown}
              fill={ws.upNextOptions.fill}
              focusedWorkstreamIds={focusedWorkstreamIds}
              threadPriorityOf={threadPriorityOf}
              rankingNow={ws.now}
              current={currentRows}
              focused={plan.focus.active}
              work={ws.work}
              analysis={server.analysis}
              recaps={server.recaps}
              pendingQuestionPrompts={server.pendingQuestionPrompts}
              protectionOf={ws.upNextOptions.protectionOf}
              workstreamOf={(row) => {
                const name = row.workstreamId
                  ? nameOf.get(row.workstreamId)
                  : undefined;
                return row.workstreamId && name
                  ? {
                      name,
                      color: colorForWorkstream(
                        row.workstreamId,
                        ws.server.tree,
                      ),
                    }
                  : null;
              }}
              now={env.showAge ? displayNow : HIDDEN_NOW}
              showAge={env.showAge}
            />
          ) : null}
          {plan.pinnedThreads.length > 0 ? (
            <PinnedBlock
              rows={plan.pinnedThreads}
              work={ws.work}
              analysis={server.analysis}
              recaps={server.recaps}
              workstreamOf={(row) => {
                const name = row.workstreamId
                  ? nameOf.get(row.workstreamId)
                  : undefined;
                return row.workstreamId && name
                  ? {
                      name,
                      color: colorForWorkstream(
                        row.workstreamId,
                        ws.server.tree,
                      ),
                    }
                  : null;
              }}
              now={env.showAge ? displayNow : HIDDEN_NOW}
              showAge={env.showAge}
            />
          ) : null}
          <WorkstreamGroups plan={plan} env={env} />
        </>
      )}
    </div>
  );
}
