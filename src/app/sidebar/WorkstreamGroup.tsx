import { useCallback, useRef, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { CountPill } from "../primitives/CountPill.tsx";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";
import { headerCounts } from "./presentation.ts";
import { FULL_SLOT_PX, childIndent } from "./statusSlot.ts";
import { HeaderMenu } from "./RowMenu.tsx";
import { IncomingThread, type DragHandle } from "./dnd.tsx";
import { SnoozeAction } from "./SnoozeAction.tsx";
import { WorkstreamName } from "../WorkstreamName.tsx";
import { useSpringCollapse, useSpringMarginTop } from "./motion.ts";
import { FocusIcon } from "./FocusIcon.tsx";
import { FoldBody, FoldChevron, useFoldFocusRestore } from "./Fold.tsx";
import {
  HoverAction,
  RowActions,
  RowPressButton,
  rowActionClass,
} from "./HoverActions.tsx";
import {
  colorForWorkstream,
  workstreamColorStyle,
  type WorkstreamColor,
} from "../../domain/workstreamColor.ts";
import { useLatest } from "../useLatest.ts";
import { usePrefs } from "../prefs.ts";
import { useOverviewOpen } from "../page/overview/route.ts";
import type { GroupSnooze, ThreadNode } from "./types.ts";
import { needYouLabel } from "../../domain/presentation.ts";

export type GroupProps = {
  group: ThreadNode;
  /**
   * A workstream: its block starts one step in, where its parent's name does,
   * and its name reads as a label, smaller and muted.
   */
  nested?: boolean;
  /** A nested header's left padding: the step its parent's rows indent by. */
  /** Left padding when nested; inherits `--ws-group-slot-indent` by default. */
  nestedIndent?: number | string;
  collapsed: boolean;
  toggle: (allSiblings?: boolean) => void;
  onNewThread?: () => void;
  onToggleFocus?: () => void;
  /** Opens the workstream's Overview when its name is pressed. */
  onOpenOverview?: () => void;
  /** Snoozes every thread the group lists; absent while it lists none. */
  snooze?: GroupSnooze;
  muted?: boolean;
  /** Drag-and-drop wiring: the section moves, the header drags it. */
  sectionRef?: (element: HTMLElement | null) => void;
  color?: WorkstreamColor;
  /** The color of the container the label's prefix names, when it has one. */
  prefixColor?: WorkstreamColor;
  /** Top gap separating this group from the group above, animated by spring. */
  marginTop?: number;
  style?: CSSProperties;
  handle?: DragHandle;
  children: ReactNode;
};

export function WorkstreamGroup({
  group,
  nested = false,
  nestedIndent = `var(--ws-group-slot-indent, ${childIndent(FULL_SLOT_PX)}px)`,
  collapsed,
  toggle,
  onNewThread,
  onToggleFocus,
  onOpenOverview,
  snooze,
  muted,
  sectionRef,
  color,
  prefixColor,
  marginTop = 0,
  style,
  handle,
  children,
}: GroupProps) {
  const { prefs } = usePrefs();
  const overviewOpen = useOverviewOpen(group.id) && Boolean(onOpenOverview);
  const bodyRef = useRef<HTMLUListElement | null>(null);
  const section = useRef<HTMLElement>(null);
  useFoldFocusRestore({
    open: !collapsed,
    root: () => section.current,
    contents: () => bodyRef.current,
  });
  const label = group.label;
  const isWorkstream = group.hasSection;
  const counts = headerCounts(group, collapsed, prefs?.sidebar);
  const fold = useSpringCollapse(!collapsed);
  const refSection = useLatest(sectionRef);
  const setSection = useCallback(
    (element: HTMLElement | null) => {
      section.current = element;
      refSection.current?.(element);
    },
    [refSection],
  );
  useSpringMarginTop(section, marginTop);
  // Positioned so the row's fill (a positioned pseudo-element) paints beneath it.
  const headingClass = "relative flex min-w-0 flex-1 items-center gap-1";
  const heading = (
    <WorkstreamName
      name={label}
      prefixColor={prefixColor}
      muted={muted || nested}
      accent={isWorkstream}
      className={
        nested && !isWorkstream
          ? "text-[11px] font-semibold uppercase tracking-wide" // slop-ok: 1 the product's section-label style
          : "ws-text-workstream"
      }
    />
  );
  const focusAction = onToggleFocus ? (
    <HoverAction
      compact
      revealed={group.focused}
      pressed={group.focused}
      label={
        group.focused
          ? `Stop focusing on ${group.name}`
          : `Focus on ${group.name}`
      }
      hint={group.focused ? "Stop focusing" : "Focus"}
      onClick={onToggleFocus}
      className={group.focused ? "text-foreground/70" : undefined}
    >
      <FocusIcon filled={group.focused} className="size-3.5" />
    </HoverAction>
  ) : null;
  return (
    <IncomingThread groupId={group.id}>
      {(incoming) => (
        <section
          ref={setSection}
          aria-label={group.name}
          data-flip-key={`group:${group.id}`}
          data-focused={group.focused ? "" : undefined}
          data-drop-target={incoming ? "" : undefined}
          className={cn(
            "rounded-md",
            nested && "pt-1",
            incoming && "bg-sidebar-accent/60",
          )}
          style={
            {
              ...style,
              ...workstreamColorStyle(color ?? colorForWorkstream(group.id)),
            } as CSSProperties
          }
        >
          <HeaderMenu
            onOverview={onOpenOverview}
            focus={
              onToggleFocus
                ? { focused: group.focused, toggle: onToggleFocus }
                : undefined
            }
            onNewWork={onNewThread}
            snooze={snooze}
          >
            {/* Row-surface pointer shortcut; keyboard users activate the heading/overview buttons inside. */}
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
            <div
              ref={handle?.ref}
              {...handle?.listeners}
              // Anywhere on the row opens the Overview, as a thread row opens
              // its thread; the row's own buttons keep their own presses.
              onClick={
                onOpenOverview
                  ? (event) => {
                      if (!(event.target as Element).closest("button"))
                        onOpenOverview();
                    }
                  : undefined
              }
              className={cn(
                "group/row relative flex items-center gap-1.5 rounded-md pr-2 transition-[padding] duration-[180ms] ease-out motion-reduce:transition-none",
                // The same hover and selected fills as a thread row.
                onOpenOverview && "ws-row cursor-pointer",
                overviewOpen && "ws-row-active",
              )}
              style={{
                height: SIDEBAR_GEOMETRY.workstreamHeader.height,
                paddingLeft: nested
                  ? nestedIndent
                  : SIDEBAR_GEOMETRY.workstreamHeader.indent,
              }}
            >
              <span className={headingClass}>
                {/* A press on the name opens the Overview, and the chevron
              folds the group. The name leaves pointer downs to the row,
              which stays the workstream's drag handle: a drag that starts
              on the name moves the workstream and opens nothing. */}
                {onOpenOverview ? (
                  <button
                    type="button"
                    onClick={onOpenOverview}
                    aria-label={`Overview of ${group.name}`}
                    aria-current={overviewOpen ? "page" : undefined}
                    className="flex min-w-0 cursor-pointer rounded-sm text-left focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {heading}
                  </button>
                ) : (
                  heading
                )}
                <RowPressButton
                  aria-expanded={!collapsed}
                  aria-label={
                    collapsed ? `Expand ${label}` : `Collapse ${label}`
                  }
                  onClick={(event) => toggle(event.shiftKey)}
                  data-fold-control=""
                  className={cn(rowActionClass, "size-5")}
                >
                  <FoldChevron open={!collapsed} />
                </RowPressButton>
              </span>
              {/* Keep the always-visible action at the trailing edge so revealing
            other actions cannot move it underneath the pointer. */}
              <RowActions>
                {onNewThread ? (
                  <HoverAction
                    compact
                    label={`New work in ${group.name}`}
                    onClick={onNewThread}
                  >
                    <Icon name="Plus" className="size-3.5" />
                  </HoverAction>
                ) : null}
                {snooze ? (
                  <SnoozeAction
                    compact
                    kind="snooze"
                    action={`Snooze ${snooze.subject}`}
                    prefs={snooze.prefs}
                    onSnooze={snooze.snooze}
                    menu={snooze.menu}
                  />
                ) : null}
                {focusAction}
              </RowActions>
              {/* The header's details, as a thread row's age. */}
              <span className="flex shrink-0 items-center gap-1 empty:hidden">
                {counts.needsYou ? (
                  <CountPill // slop-ok: 2 the product's need-you count pill, an established header pattern
                    className="transition-colors duration-300"
                    title={needYouLabel(group.needsYou)}
                  >
                    {group.needsYou}
                  </CountPill>
                ) : null}
                {counts.total ? (
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {group.total}
                  </span>
                ) : null}
              </span>
            </div>
          </HeaderMenu>
          <FoldBody fold={fold} listRef={bodyRef} listClassName="list-none">
            {children}
          </FoldBody>
        </section>
      )}
    </IncomingThread>
  );
}
