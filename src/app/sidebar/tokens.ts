/**
 * Sidebar geometry, in pixels, shared by the workstream list's layout code.
 * Each group names the element it sizes (see ThreadList for the markup).
 */
export const SIDEBAR_GEOMETRY = {
  container: { paddingX: 8, paddingTop: 4, paddingBottom: 12 },
  sectionHeading: { height: 13, topMargin: 8, bottomMargin: 9, leftInset: 10 },
  workstreamHeader: { height: 22, indent: 10 },
  row: {
    rootHeight: 24,
    childHeight: 24,
    /** Aligned with section and workstream headers so marks never protrude left. */
    rootInset: 10,
    /** A row's left padding inside a boxed card (Up Next, Pinned), matching its heading inset. */
    overlayInset: 6,
  },
  category: {
    height: 14,
    firstTopGap: 4,
    /** Top margin for subsequent categories: 4px catGap + 4px categoryBetween = 8px. */
    betweenGap: 8,
    afterGap: 2,
  },
  gaps: {
    item: 14,
    /** Between two sidebar sections, above the later heading's own margin. */
    betweenSections: 12,
    inlineBoundary: 22,
    collapsedInlineBoundary: 4,
    sameParentCollapsed: 0,
  },
  lowerToggle: { height: 15.2, topMargin: 16, bottomMargin: 10, inset: 6 },
} as const;
