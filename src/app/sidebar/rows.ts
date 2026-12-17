import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import {
  OTHER_NAME,
  type Group,
  type Projection,
  type Row,
} from "../../domain/project.ts";
import { groupThreads, type WorkstreamNode } from "../../domain/groups.ts";
import { paginateWindow } from "../../domain/upNext.ts";
import type { BandSort } from "./useBandOptions.ts";

export type ThreadRow = Row<PluginSidebarThread>;
export type RowLocation =
  "group" | "up-next" | "pinned" | "recent" | "snoozed" | "archived";
type SnoozeOf = (
  thread: PluginSidebarThread,
) => { until: number | null } | undefined;

/**
 * What a location changes about how its rows draw and what they offer. Every
 * row reads these from here, so a location's behavior is one table entry rather
 * than a set of flags set at each call site.
 */
export type RowLocationTraits = {
  /**
   * A flat band over the workstream list: each row is drawn at depth 0 with
   * its children, when expanded, indented relative to it, and its children
   * start folded.
   */
  readonly overlay: boolean;
  /** Up Next: every row needs the user, so rows read at full strength. */
  readonly attention: boolean;
  /**
   * Whether the location adds a second description line: always (Up Next, even
   * while rows are Compact), only in Full mode, or never (Archived, whose rows
   * have no live status or recap in the client snapshot).
   */
  readonly subtitle: "always" | "full" | "never";
  readonly showPin: boolean;
  /** Whether the row offers a Pin/Unpin hover button (every non-archived row). */
  readonly canPin: boolean;
  readonly showArchive: boolean;
  /** Rows sit inside a workstream's group and indent from its header. */
  readonly inGroup: boolean;
  /** Rows sit inside a boxed card (Up Next, Pinned) with its own inner inset. */
  readonly boxed: boolean;
  /** Rows can have child threads to fold. */
  readonly disclosure: boolean;
  /** The hover button after Archive: snooze, or wake while snoozed. */
  readonly snooze: "snooze" | "wake" | null;
};

const band = {
  overlay: true,
  attention: false,
  subtitle: "full",
  showPin: false,
  canPin: true,
  showArchive: true,
  inGroup: false,
  boxed: false,
  disclosure: true,
  snooze: "snooze",
} as const satisfies RowLocationTraits;

export const LOCATION_TRAITS: Record<RowLocation, RowLocationTraits> = {
  group: {
    ...band,
    overlay: false,
    showPin: true,
    inGroup: true,
  },
  "up-next": { ...band, boxed: true, attention: true, subtitle: "always" },
  pinned: { ...band, boxed: true },
  recent: band,
  snoozed: { ...band, overlay: false, snooze: "wake" },
  archived: {
    ...band,
    overlay: false,
    subtitle: "never",
    canPin: false,
    showArchive: false,
    snooze: null,
  },
};

/** A row drawn outside any location, such as a row in isolation. */
export const STANDALONE_TRAITS: RowLocationTraits = {
  ...LOCATION_TRAITS.group,
  inGroup: false,
};

/** Overlay copies fold independently of the thread's workstream row. */
export const foldKey = (placement: RowLocation, id: string) =>
  placement === "group" ? `thread:${id}` : `${placement}:thread:${id}`;
export const foldDefault = (placement: RowLocation) =>
  LOCATION_TRAITS[placement].overlay;

/** A row as drawn: how deep it sits in its list, and its list key. */
export type RowEntry = {
  readonly row: ThreadRow;
  readonly depth: number;
  readonly key: string;
  readonly disclosureExpanded?: boolean;
};

/**
 * The rows of one tree (its top thread first, then descendants in tree order)
 * as a location draws them, skipping folded rows' descendants. An overlay
 * rebases depth on the top thread, and keys children under it because a child
 * can also be a row of its own in the same band.
 */
export function visibleEntries(
  tree: readonly ThreadRow[],
  placement: RowLocation,
  folded: (id: string) => boolean,
): RowEntry[] {
  const topRow = tree[0];
  if (!topRow) return [];
  const { overlay } = LOCATION_TRAITS[placement];
  return unfoldedRows(tree, folded).map((row) => ({
    row,
    disclosureExpanded:
      LOCATION_TRAITS[placement].disclosure && row.hasChildren
        ? !folded(row.thread.id)
        : undefined,
    depth: overlay ? row.depth - topRow.depth : row.depth,
    key:
      overlay && row !== topRow
        ? `${topRow.thread.id}/${row.thread.id}`
        : row.thread.id,
  }));
}

export function treesOf(rows: readonly ThreadRow[]): ThreadRow[][] {
  const trees: ThreadRow[][] = [];
  for (const row of rows) {
    if (row.depth === 0 || trees.length === 0) trees.push([row]);
    else trees.at(-1)!.push(row);
  }
  return trees;
}

/**
 * Every visible row in the projection's groups by thread id. An animated
 * list draws a row it still shows, such as one leaving Up Next, from here,
 * so the row's marks stay current while it moves.
 */
export function rowsById<T extends PluginSidebarThread>(
  projection: Pick<Projection<T>, "groups" | "other" | "dormant">,
): Map<string, Row<T>> {
  return new Map(
    [...projection.groups, projection.other, ...projection.dormant]
      .flatMap((group) => group.rows)
      .map((row) => [row.thread.id, row]),
  );
}

export function descendantsOf(
  lists: readonly (readonly ThreadRow[])[],
): Map<string, ThreadRow[]> {
  const out = new Map<string, ThreadRow[]>();
  for (const rows of lists)
    rows.forEach((row, index) => {
      const below: ThreadRow[] = [];
      for (let next = index + 1; next < rows.length; next++) {
        const child = rows[next]!;
        if (child.depth <= row.depth) break;
        below.push(child);
      }
      if (below.length) out.set(row.thread.id, below);
    });
  return out;
}

/** Hide descendants until the next sibling; input order is the projection's tree order. */
export function unfoldedRows(
  rows: readonly ThreadRow[],
  folded: (id: string) => boolean,
): ThreadRow[] {
  const out: ThreadRow[] = [];
  let hideBelow: number | null = null;
  for (const row of rows) {
    if (hideBelow !== null && row.depth > hideBelow) continue;
    hideBelow = null;
    out.push(row);
    if (folded(row.thread.id)) hideBelow = row.depth;
  }
  return out;
}

function compareBandRows(
  a: ThreadRow,
  b: ThreadRow,
  sort: BandSort,
  snoozeOf: SnoozeOf,
): number {
  let difference: number;
  if (sort === "title")
    difference = a.thread.displayTitle.localeCompare(b.thread.displayTitle);
  else if (sort === "wake")
    difference =
      (snoozeOf(a.thread)?.until ?? Infinity) -
      (snoozeOf(b.thread)?.until ?? Infinity);
  else if (sort === "archived")
    difference = (b.thread.archivedAt ?? 0) - (a.thread.archivedAt ?? 0);
  else difference = b.thread.latestAttentionAt - a.thread.latestAttentionAt;
  return difference || a.thread.id.localeCompare(b.thread.id);
}

/**
 * One section of a band's rows: a workstream's trees, or every tree in one
 * section with no workstream (`id` and `name` null) while the band is not
 * grouped.
 */
export type BandGroupPlan = {
  readonly id: string | null;
  readonly name: string | null;
  readonly trees: ThreadRow[][];
};

function groupOrderedTrees(
  ordered: readonly ThreadRow[][],
  grouped: boolean,
  nameOf: ReadonlyMap<string, string>,
): BandGroupPlan[] {
  if (!grouped) return [{ id: null, name: null, trees: [...ordered] }];
  const groups = new Map<string | null, ThreadRow[][]>();
  for (const tree of ordered) {
    // A workstream the sidebar doesn't list falls under Other.
    const workstreamId = tree[0]!.workstreamId;
    const id = workstreamId && nameOf.has(workstreamId) ? workstreamId : null;
    const group = groups.get(id) ?? [];
    group.push(tree);
    groups.set(id, group);
  }
  const name = (id: string | null) =>
    id ? (nameOf.get(id) ?? OTHER_NAME) : OTHER_NAME;
  return [...groups]
    .sort(([a], [b]) => name(a).localeCompare(name(b)))
    .map(([id, trees]) => ({ id, name: name(id), trees }));
}

/**
 * Sort band rows as trees so child threads stay under their parent even when
 * grouped: snoozed rows already arrive flattened in tree order, while recent
 * top-level rows attach their descendants from the projection.
 */
export function planBandRows(
  rows: readonly ThreadRow[],
  placement: "recent" | "snoozed" | "archived",
  options: { sort: BandSort; grouped: boolean },
  snoozeOf: SnoozeOf,
  nameOf: ReadonlyMap<string, string>,
  descendants?: ReadonlyMap<string, readonly ThreadRow[]>,
): BandGroupPlan[] {
  const trees =
    placement === "snoozed"
      ? treesOf(rows)
      : placement === "recent" && descendants
        ? rows.map((row) => [row, ...(descendants.get(row.thread.id) ?? [])])
        : rows.map((row) => [row]);
  const ordered = [...trees].sort((a, b) =>
    compareBandRows(a[0]!, b[0]!, options.sort, snoozeOf),
  );
  return groupOrderedTrees(ordered, options.grouped, nameOf);
}

/**
 * Sorts a band's top-level thread trees, slices them to `pages` batches of
 * `pageSize`, and optionally groups the visible window by workstream.
 */
export function paginateBandRows(
  rows: readonly ThreadRow[],
  placement: "snoozed" | "archived",
  options: { sort: BandSort; grouped: boolean },
  snoozeOf: SnoozeOf,
  nameOf: ReadonlyMap<string, string>,
  pageSize: number,
  pages: number,
): {
  readonly planned: BandGroupPlan[];
  readonly visibleRows: ThreadRow[];
  readonly pages: number;
  readonly remaining: number;
  readonly nextCount: number;
  readonly expanded: boolean;
} {
  const trees =
    placement === "snoozed" ? treesOf(rows) : rows.map((row) => [row]);
  const ordered = [...trees].sort((a, b) =>
    compareBandRows(a[0]!, b[0]!, options.sort, snoozeOf),
  );
  const window = paginateWindow(ordered, pageSize, pages);
  return {
    planned: groupOrderedTrees(window.rows, options.grouped, nameOf),
    visibleRows: window.rows.flat(),
    pages: window.pages,
    remaining: window.remaining,
    nextCount: window.nextCount,
    expanded: window.expanded,
  };
}

/**
 * The archived threads as flat rows. An archived child inherits its parent
 * thread's workstream, even across section changes, and a workstream the
 * sidebar doesn't list falls under none.
 */
export function planArchived(
  threads: readonly PluginSidebarThread[],
  sections: readonly { id: string }[],
  show: boolean,
) {
  const visible = show
    ? threads.filter((t) => t.isArchived && !t.isHidden)
    : [];
  const byId = new Map(visible.map((t) => [t.id, t]));
  const known = new Set(sections.map((section) => section.id));
  const rows: ThreadRow[] = visible.map((thread) => {
    let topThread = thread;
    const seen = new Set([thread.id]);
    while (topThread.parentThreadId && !seen.has(topThread.parentThreadId)) {
      const parent = byId.get(topThread.parentThreadId);
      if (!parent) break;
      seen.add(parent.id);
      topThread = parent;
    }
    return {
      thread,
      depth: 0,
      hasChildren: false,
      workstreamId:
        topThread.sectionId && known.has(topThread.sectionId)
          ? topThread.sectionId
          : null,
      needsYou: false,
    };
  });
  return { threads: visible, rows };
}

/**
 * Count every displayed descendant, but send only top-level threads to the
 * subtree snooze operation.
 */
export function groupSnoozeRequest(
  group: Group<PluginSidebarThread> | WorkstreamNode<PluginSidebarThread>,
) {
  if (group.total === 0) return undefined;
  const count = `${group.total} ${group.total === 1 ? "thread" : "threads"}`;
  return {
    threads: groupThreads(group),
    subject: `${count} in ${group.name}`,
    label: `Snooze ${count}`,
  };
}
