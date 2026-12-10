import {
  cloneElement,
  memo,
  useCallback,
  useMemo,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import type { WorkstreamColor } from "../../domain/workstreamColor.ts";
import { DropTarget, Sortable, groupKey, type DragHandle } from "./dnd.tsx";
import { GroupBody, type GroupBodyProps } from "./GroupBody.tsx";
import type { CollapseScope } from "./useGroupCollapse.ts";
import { useScopedCollapse } from "./useCollapsed.ts";
import { foldKey } from "./rows.ts";
import type { ThreadNode } from "./types.ts";
import { WorkstreamGroup, type GroupProps } from "./WorkstreamGroup.tsx";

/** Which list of the arrangement a group sits in (see `arrangeGroups`). */
export type GroupList = "focused" | "populated" | "dormant" | "other";

/** How a list's groups fold: Dormant's start closed, the lower tier's per reveal. */
export const collapseScopeOf = (list: GroupList): CollapseScope => ({
  byDefault: list === "dormant",
  lower: list === "populated" || list === "other",
});

export type ListedWorkstreamProps = Omit<
  GroupBodyProps,
  "collapsed" | "toggleGroup" | "isCollapsed" | "groupCollapsed"
> & {
  groupCollapseKey: (group: ThreadNode) => string;
  list: GroupList;
  collapsed: boolean;
  /** The gap above the group (see `workstreamGap`); 0 for none. */
  marginTop: number;
  /** Whether the header drags the workstream (manual sort only). */
  headersDrag: boolean;
  prefixColorOf: (group: ThreadNode) => WorkstreamColor | undefined;
  toggleFocus: (group: ThreadNode) => void;
  toggleGroup: (
    group: ThreadNode,
    options?: {
      list?: GroupList;
      allSiblings?: boolean;
      siblings?: readonly ThreadNode[];
    },
  ) => void;
};

/**
 * One workstream in the thread list: its header and body, sortable by the
 * header, or for Other a drop target only. Every prop is a value or a
 * callback with a stable identity, so a list render that leaves the group's
 * own inputs alone skips the header, its drag wiring, and its body.
 */
export const ListedWorkstream = memo(function ListedWorkstream({
  group,
  list,
  collapsed,
  marginTop,
  headersDrag,
  prefixColorOf,
  toggleFocus,
  toggleGroup,
  renderRow,
  choosingWorkstream,
  colorOf,
  newThreadIn,
  openOverview,
  groupSnoozeOf,
  groupCollapseKey,
}: ListedWorkstreamProps) {
  const foldKeys = useMemo(() => {
    const keys: string[] = [];
    function visit(node: ThreadNode) {
      for (const row of node.rows)
        if (row.hasChildren) keys.push(foldKey("group", row.thread.id));
      for (const child of node.workstreams) {
        if (!child.inline) keys.push(child.id, groupCollapseKey(child));
        visit(child);
      }
    }
    visit(group);
    return keys;
  }, [group, groupCollapseKey]);
  const isCollapsed = useScopedCollapse(foldKeys);
  const groupCollapsed = useCallback(
    (node: ThreadNode) =>
      isCollapsed(groupCollapseKey(node), isCollapsed(node.id)),
    [isCollapsed, groupCollapseKey],
  );
  const other = list === "other";
  const toggle = useCallback(
    (allSiblings = false) => toggleGroup(group, { list, allSiblings }),
    [toggleGroup, group, list],
  );
  const toggleNested = useCallback(
    (node: ThreadNode, siblings?: readonly ThreadNode[]) =>
      toggleGroup(node, {
        allSiblings: Boolean(siblings?.length),
        siblings,
      }),
    [toggleGroup],
  );
  const onToggleFocus = useMemo(
    () => (other ? undefined : () => toggleFocus(group)),
    [other, toggleFocus, group],
  );
  const onNewThread = useMemo(
    () => (other ? undefined : newThreadIn(group)),
    [other, newThreadIn, group],
  );
  const onOpenOverview = useMemo(
    () => openOverview?.(group),
    [openOverview, group],
  );
  const color = useMemo(
    () => (other ? undefined : colorOf(group)),
    [other, colorOf, group],
  );
  const prefixColor = useMemo(
    () => (other ? undefined : prefixColorOf(group)),
    [other, prefixColorOf, group],
  );
  const snooze = useMemo(() => groupSnoozeOf(group), [groupSnoozeOf, group]);
  const header = useCallback(
    (wiring: Pick<GroupProps, "handle" | "sectionRef">) => (
      <WorkstreamGroup
        group={group}
        collapsed={collapsed}
        toggle={toggle}
        onToggleFocus={onToggleFocus}
        onNewThread={onNewThread}
        onOpenOverview={onOpenOverview}
        muted={list === "dormant" || other ? true : undefined}
        color={color}
        prefixColor={prefixColor}
        snooze={snooze}
        marginTop={marginTop}
        {...wiring}
      >
        <GroupBody
          group={group}
          collapsed={collapsed}
          renderRow={renderRow}
          choosingWorkstream={choosingWorkstream}
          colorOf={colorOf}
          newThreadIn={newThreadIn}
          openOverview={openOverview}
          groupSnoozeOf={groupSnoozeOf}
          isCollapsed={isCollapsed}
          groupCollapsed={groupCollapsed}
          toggleGroup={toggleNested}
        />
      </WorkstreamGroup>
    ),
    [
      group,
      list,
      other,
      collapsed,
      toggle,
      onToggleFocus,
      onNewThread,
      onOpenOverview,
      color,
      prefixColor,
      snooze,
      marginTop,
      renderRow,
      choosingWorkstream,
      colorOf,
      newThreadIn,
      openOverview,
      groupSnoozeOf,
      isCollapsed,
      groupCollapsed,
      toggleNested,
    ],
  );
  const content = useCallback(
    ({ handle }: { handle: DragHandle }) => header({ handle }),
    [header],
  );
  const surface = useCallback(
    ({
      ref,
      style: sortableStyle,
      children,
    }: {
      ref: (element: HTMLElement | null) => void;
      style: CSSProperties;
      children: ReactNode;
    }) =>
      cloneElement(children as ReactElement<GroupProps>, {
        sectionRef: ref,
        style: sortableStyle,
      }),
    [],
  );
  if (other)
    return (
      <DropTarget
        id={groupKey(group.id)}
        data={{ type: "target", groupId: group.id }}
      >
        {(ref) => header({ sectionRef: ref })}
      </DropTarget>
    );
  return (
    <Sortable
      id={groupKey(group.id)}
      data={{ type: "group", groupId: group.id, focused: group.focused }}
      disabled={!headersDrag}
      surface={surface}
    >
      {content}
    </Sortable>
  );
});
