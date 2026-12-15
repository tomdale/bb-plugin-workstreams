import { useCallback, type Dispatch, type SetStateAction } from "react";
import { useStableCallback } from "../useLatest.ts";
import { groupCollapseKey, useCollapsed } from "./useCollapsed.ts";
import type { WorkstreamState } from "../../domain/workstreams.ts";

/** What names a group's collapse state: its section, and its workstream when it has one. */
export type CollapseRef = {
  readonly id: string;
  readonly workstreamId?: string | null;
};

export type CollapseScope = {
  /** Collapsed until the user opens it. */
  byDefault?: boolean;
  /**
   * A workstream below the focused ones. While focus tiers the list, these
   * start collapsed on every reveal and open only for this session (see
   * `lowerExpanded`); otherwise they fold like any other group.
   */
  lower?: boolean;
};

export type ExpandTarget = {
  readonly group: CollapseRef;
  readonly scope?: CollapseScope;
};

/**
 * Every group fold in the thread list. A group's stored state follows its
 * workstream record, so it survives its section being deleted and recreated;
 * a group header has no section to look up its record by, so it supplies its id.
 * Folded threads and bands use the stored state directly (`isCollapsed`,
 * `toggle`).
 */
export function useGroupCollapse({
  groups,
  tiered,
  lowerExpanded,
  setLowerExpanded,
}: {
  /**
   * The workstream tree's section-to-workstream bindings. Only these name a fold, so a
   * workstream tree change elsewhere leaves the fold callbacks as they were.
   */
  groups: WorkstreamState["groups"] | undefined;
  tiered: boolean;
  lowerExpanded: ReadonlySet<string>;
  setLowerExpanded: Dispatch<SetStateAction<ReadonlySet<string>>>;
}) {
  const { isCollapsed, toggle, toggleAll, expand } = useCollapsed();
  const keyOf = useCallback(
    (group: CollapseRef) =>
      groupCollapseKey(group.id, group.workstreamId ?? groups?.[group.id]),
    [groups],
  );
  const stored = useCallback(
    (group: CollapseRef, byDefault: boolean) =>
      isCollapsed(keyOf(group), isCollapsed(group.id, byDefault)),
    [isCollapsed, keyOf],
  );
  const groupCollapsed = useCallback(
    (
      group: CollapseRef,
      { byDefault = false, lower = false }: CollapseScope = {},
    ) =>
      lower && tiered
        ? !lowerExpanded.has(keyOf(group))
        : stored(group, byDefault),
    [keyOf, lowerExpanded, stored, tiered],
  );
  const toggleGroup = useStableCallback(
    (
      group: CollapseRef,
      { byDefault = false, lower = false }: CollapseScope = {},
      siblings?: readonly CollapseRef[],
    ) => {
      const key = keyOf(group);
      if (!(lower && tiered)) {
        const fallback = stored(group, byDefault);
        if (!siblings?.length) return toggle(key, fallback);
        return toggleAll(key, siblings.map(keyOf), fallback);
      }
      setLowerExpanded((current) => {
        const next = new Set(current);
        if (!siblings?.length) {
          if (!next.delete(key)) next.add(key);
          return next;
        }
        const nextCollapsed = current.has(key);
        const targets = [key, ...siblings.map(keyOf)];
        for (const target of targets) {
          if (nextCollapsed) next.delete(target);
          else next.add(target);
        }
        return next;
      });
    },
  );
  const expandGroups = useStableCallback(
    (targets: readonly ExpandTarget[]): boolean => {
      const persisted: string[] = [];
      const lowerKeys: string[] = [];
      for (const { group, scope = {} } of targets) {
        if (!groupCollapsed(group, scope)) continue;
        const key = keyOf(group);
        if (scope.lower && tiered) lowerKeys.push(key);
        else persisted.push(key);
      }
      if (persisted.length === 0 && lowerKeys.length === 0) return false;
      if (persisted.length > 0) expand(persisted);
      if (lowerKeys.length > 0) {
        setLowerExpanded((current) => {
          const next = new Set(current);
          for (const key of lowerKeys) next.add(key);
          return next;
        });
      }
      return true;
    },
  );
  return {
    isCollapsed,
    toggle,
    toggleAll,
    groupCollapsed,
    toggleGroup,
    expandGroups,
    keyOf,
  };
}
