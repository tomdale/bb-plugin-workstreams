import { FULL_SLOT_PX, childIndent } from "./statusSlot.ts";
import { SIDEBAR_GEOMETRY } from "./tokens.ts";

/** Children indent at most this many levels; deeper rows stay put. */
export const MAX_INDENT = 3;

type RowHeight =
  | typeof SIDEBAR_GEOMETRY.row.rootHeight
  | typeof SIDEBAR_GEOMETRY.row.childHeight;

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
 * (`16px`) for both root and nested child rows. Multi-line Micro-Dense rows
 * size themselves cleanly from their content lines.
 */
export function rowGeometry(options: {
  depth: number;
  /** The width of the list's status slot; children indent past it. */
  slotWidth?: number;
  inGroup?: boolean;
  hasSubtitle?: boolean;
  multiline?: boolean;
}): {
  paddingLeft: number;
  heightClass: string;
  leadingClass: string;
  compactActions: boolean;
} {
  // A workstream's top-level threads share one inset whether or not a
  // category heading sits over them; overlay bands have their own.
  const baseIndent = options.inGroup
    ? SIDEBAR_GEOMETRY.row.rootInset
    : SIDEBAR_GEOMETRY.row.overlayInset;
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

  // Micro-Dense type scale: 12px title on a 16px (`leading-4`) line across
  // root, nested, and multi-line rows.
  const leadingClass = "leading-4";

  const compactActions = true;

  return { paddingLeft, heightClass, leadingClass, compactActions };
}
