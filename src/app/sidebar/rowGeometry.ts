import { FULL_SLOT_PX, childIndent } from "./statusSlot.ts";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";

/** Children indent at most this many levels; deeper rows stay put. */
export const MAX_INDENT = 3;

type RowHeight = (typeof SIDEBAR_GEOMETRY.row)["rootHeight" | "childHeight"];

/**
 * The Tailwind class for each one-line row height token. Tailwind generates
 * only classes spelled out in source, so a token cannot build its class at
 * run time; a token value without an entry here fails the typecheck.
 */
const ROW_HEIGHT_CLASS = {
  24: "h-6",
} as const satisfies Record<RowHeight, string>;

/**
 * The layout values a sidebar row derives from its depth and location: its left
 * padding, its height and line-height classes, and whether its hover actions
 * draw at the compact size.
 *
 * Compact 1-line rows share one uniform height (`24px`) and title line height
 * (`18px`) for both root and nested child rows. Multi-line rows size
 * themselves cleanly from their content lines.
 */
export function rowGeometry(options: {
  depth: number;
  /** The width of the list's status slot; children indent past it. */
  slotWidth?: number;
  inGroup?: boolean;
  /**
   * Rows sit inside a boxed card (Up Next, Pinned) whose heading uses
   * `overlayInset`. Defaults to `!inGroup` when omitted.
   */
  boxed?: boolean;
  hasSubtitle?: boolean;
  multiline?: boolean;
}): {
  paddingLeft: number;
  heightClass: string;
  leadingClass: string;
  compactActions: boolean;
} {
  // Unboxed rows (workstreams and plain sections) share `rootInset` with their
  // 10px headings; boxed cards (Up Next, Pinned) use `overlayInset`.
  const boxed = options.boxed ?? !options.inGroup;
  const baseIndent = boxed
    ? SIDEBAR_GEOMETRY.row.overlayInset
    : SIDEBAR_GEOMETRY.row.rootInset;
  const paddingLeft =
    baseIndent +
    Math.min(options.depth, MAX_INDENT) *
      childIndent(options.slotWidth ?? FULL_SLOT_PX);

  const isMultiline = Boolean(options.multiline || options.hasSubtitle);
  const heightClass = isMultiline
    ? ""
    : `${
        ROW_HEIGHT_CLASS[
          options.depth > 0
            ? SIDEBAR_GEOMETRY.row.childHeight
            : SIDEBAR_GEOMETRY.row.rootHeight
        ]
      } items-center`;

  // Native BB sidebar scale: 13px title on an 18px (`leading-[18px]`) line
  // across root, nested, and multi-line rows.
  const leadingClass = "leading-[18px]";

  const compactActions = true;

  return { paddingLeft, heightClass, leadingClass, compactActions };
}
